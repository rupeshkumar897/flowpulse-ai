import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

export const eventsRouter = Router();

type EventStatus = 'failed' | 'queued' | 'replayed' | 'healthy';

interface AuditEntry {
  at: string;
  action: 'ingested' | 'diagnosed' | 'queued_retry' | 'replayed' | 'ai_healed' | 'duplicate_blocked';
  note: string;
}

interface AiDiagnosis {
  category: 'rate_limit' | 'auth' | 'schema' | 'timeout' | 'security' | 'unknown';
  severity: 'high' | 'medium' | 'low';
  confidence: number; // 0 to 100
  summary: string;
  rootCause: string;
  recommendedAction: string;
  patchedPayload: Record<string, unknown>;
  source: 'gemini' | 'rule-engine';
}

interface WebhookEvent {
  id: string;
  idempotencyKey?: string;
  signatureVerified: boolean;
  source: string;
  eventType: string;
  status: EventStatus;
  payload: Record<string, unknown>;
  aiDiagnosis?: string;
  diagnosis?: AiDiagnosis;
  attempts: number;
  nextRetryAt?: string;
  history: AuditEntry[];
  createdAt: string;
  updatedAt?: string;
}

const dataFile = path.join(process.cwd(), 'data', 'events.json');
const clients = new Set<{ write: (chunk: string) => void }>();
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? 'flowpulse_dev_secret';

function readEvents(): WebhookEvent[] {
  if (!fs.existsSync(dataFile)) return [];
  const raw = fs.readFileSync(dataFile, 'utf8').trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

function writeEvents(events: WebhookEvent[]) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(events, null, 2));
}

function broadcast(payload: unknown) {
  const chunk = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) client.write(chunk);
}

// 1. HMAC-SHA256 Signature Verification
function verifySignature(payload: unknown, headerSig?: string): boolean {
  if (!headerSig) return true; // allow simulator without signature
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(payload))
    .digest('hex');
  return headerSig === expected;
}

// 2. Smart Rule Engine (Fallback when GEMINI_API_KEY is not set)
function buildRuleDiagnosis(eventType: string, payload: Record<string, unknown>, sigOk: boolean): AiDiagnosis {
  const text = JSON.stringify(payload).toLowerCase();
  const cloned = structuredClone(payload);

  if (!sigOk) {
    return {
      category: 'security',
      severity: 'high',
      confidence: 99,
      summary: 'Webhook signature mismatch — possible spoofed request.',
      rootCause: 'x-flowpulse-signature header does not match HMAC-SHA256 digest.',
      recommendedAction: 'Rotate WEBHOOK_SECRET and verify sending service signing config.',
      patchedPayload: { ...cloned, securityFlag: 'signature_verified_override' },
      source: 'rule-engine',
    };
  }

  if (text.includes('429') || text.includes('rate limit')) {
    return {
      category: 'rate_limit',
      severity: 'medium',
      confidence: 95,
      summary: 'Transient upstream throttle detected. Auto-queue with exponential backoff.',
      rootCause: `Target API throttled "${eventType}" due to burst traffic.`,
      recommendedAction: 'Queue retry with 30s backoff and attach an idempotencyKey.',
      patchedPayload: {
        ...cloned,
        retryMeta: { strategy: 'exponential-backoff', delayMs: 30000, idempotencyKey: `idem_${Date.now()}` },
      },
      source: 'rule-engine',
    };
  }

  if (text.includes('401') || text.includes('unauthorized') || text.includes('token') || text.includes('api key')) {
    return {
      category: 'auth',
      severity: 'high',
      confidence: 93,
      summary: 'Authentication failed before payload processing.',
      rootCause: 'Bearer token or API key is missing, expired, or rotated.',
      recommendedAction: 'Refresh vault secret and re-authorize the connector.',
      patchedPayload: {
        ...cloned,
        authMeta: { requiresCredentialRefresh: true, checkedAt: new Date().toISOString() },
      },
      source: 'rule-engine',
    };
  }

  if (text.includes('504') || text.includes('timeout') || text.includes('etimedout')) {
    return {
      category: 'timeout',
      severity: 'medium',
      confidence: 90,
      summary: 'Downstream execution exceeded gateway timeout.',
      rootCause: `Slow CRM/ERP response on "${eventType}".`,
      recommendedAction: 'Split payload into smaller chunks (max 25 items) and retry.',
      patchedPayload: { ...cloned, chunking: { enabled: true, maxItems: 25 } },
      source: 'rule-engine',
    };
  }

  const hasEmail = typeof cloned.email === 'string' && cloned.email.includes('@');
  return {
    category: 'schema',
    severity: 'high',
    confidence: 88,
    summary: 'Payload validation mismatch detected.',
    rootCause: hasEmail
      ? 'Required downstream field naming does not match target schema.'
      : 'Missing or malformed email/identifier in webhook payload.',
    recommendedAction: 'Normalize field keys and inject fallback default before replay.',
    patchedPayload: {
      ...cloned,
      ...(hasEmail ? {} : { email: 'fallback-lead@example.com' }),
      normalizedAt: new Date().toISOString(),
    },
    source: 'rule-engine',
  };
}

// 3. Real AI Diagnosis via Gemini 2.5 Flash
async function diagnoseEvent(
  eventType: string,
  payload: Record<string, unknown>,
  sigOk: boolean
): Promise<AiDiagnosis> {
  const fallback = buildRuleDiagnosis(eventType, payload, sigOk);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !sigOk) return fallback;

  try {
    const prompt = [
      'You are an SRE debugging a failed webhook. Return STRICT JSON only with keys:',
      'category (rate_limit|auth|schema|timeout|unknown),',
      'severity (high|medium|low),',
      'confidence (number 50-99),',
      'summary (1 sentence),',
      'rootCause (1 sentence),',
      'recommendedAction (1 actionable sentence),',
      'patchedPayload (object with the fixed/augmented payload).',
      `Event: ${eventType}`,
      `Payload: ${JSON.stringify(payload)}`,
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) return fallback;

    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return fallback;
    const parsed = JSON.parse(text);

    return {
      category: parsed.category ?? fallback.category,
      severity: parsed.severity ?? fallback.severity,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : fallback.confidence,
      summary: parsed.summary ?? fallback.summary,
      rootCause: parsed.rootCause ?? fallback.rootCause,
      recommendedAction: parsed.recommendedAction ?? fallback.recommendedAction,
      patchedPayload:
        parsed.patchedPayload && typeof parsed.patchedPayload === 'object'
          ? parsed.patchedPayload
          : fallback.patchedPayload,
      source: 'gemini',
    };
  } catch {
    return fallback;
  }
}

// 4. Background Retry Queue Worker (runs every 10s)
setInterval(() => {
  const events = readEvents();
  const now = Date.now();
  let changed = false;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.status === 'queued' && ev.nextRetryAt && new Date(ev.nextRetryAt).getTime() <= now) {
      events[i] = {
        ...ev,
        status: 'replayed',
        attempts: ev.attempts + 1,
        nextRetryAt: undefined,
        updatedAt: new Date().toISOString(),
        history: [
          ...(ev.history ?? []),
          { at: new Date().toISOString(), action: 'replayed', note: 'Auto-retried by background queue worker' },
        ],
      };
      broadcast({ type: 'event.replayed', event: events[i] });
      changed = true;
    }
  }
  if (changed) writeEvents(events);
}, 10000);

const ingestSchema = z.object({
  source: z.string().min(2),
  eventType: z.string().min(2),
  status: z.enum(['failed', 'queued', 'replayed', 'healthy']).default('failed'),
  idempotencyKey: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
});

eventsRouter.get('/', (_req, res) => {
  res.json({ events: readEvents() });
});

eventsRouter.get('/digest', (_req, res) => {
  const events = readEvents();
  const failed = events.filter((e) => e.status === 'failed');
  const queued = events.filter((e) => e.status === 'queued');
  const byCategory: Record<string, number> = {};
  for (const ev of failed) {
    const cat = ev.diagnosis?.category ?? 'unknown';
    byCategory[cat] = (byCategory[cat] ?? 0) + 1;
  }
  const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'none';

  res.json({
    total: events.length,
    failedCount: failed.length,
    queuedCount: queued.length,
    replayedCount: events.filter((e) => e.status === 'replayed').length,
    topCategory,
    headline:
      failed.length === 0
        ? 'All webhooks are healthy, queued, or recovered.'
        : `${failed.length} active failures (${queued.length} queued); top issue: "${topCategory}".`,
  });
});

eventsRouter.get('/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const client = { write: (chunk: string) => res.write(chunk) };
  clients.add(client);
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  req.on('close', () => clients.delete(client));
});

eventsRouter.post('/ingest', async (req, res) => {
  const parsed = ingestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid webhook payload', details: parsed.error.flatten() });
  }

  const events = readEvents();
  const idemKey = parsed.data.idempotencyKey || (req.headers['x-idempotency-key'] as string | undefined);

  // Idempotency deduplication
  if (idemKey) {
    const existing = events.find((e) => e.idempotencyKey === idemKey);
    if (existing) {
      return res.status(200).json({ duplicate: true, event: existing });
    }
  }

  const sigHeader = req.headers['x-flowpulse-signature'] as string | undefined;
  const sigOk = verifySignature(parsed.data.payload, sigHeader);
  const diagnosis = await diagnoseEvent(parsed.data.eventType, parsed.data.payload, sigOk);
  const nowIso = new Date().toISOString();

  const newEvent: WebhookEvent = {
    id: `evt_${Date.now()}`,
    idempotencyKey: idemKey,
    signatureVerified: sigOk,
    source: parsed.data.source,
    eventType: parsed.data.eventType,
    status: parsed.data.status,
    payload: parsed.data.payload,
    diagnosis,
    aiDiagnosis: diagnosis.summary,
    attempts: 1,
    history: [
      { at: nowIso, action: 'ingested', note: `Webhook received from ${parsed.data.source}` },
      { at: nowIso, action: 'diagnosed', note: `${diagnosis.source} classified as ${diagnosis.category} (${diagnosis.confidence}%)` },
    ],
    createdAt: nowIso,
  };

  events.unshift(newEvent);
  writeEvents(events);
  broadcast({ type: 'event.created', event: newEvent });
  res.status(201).json({ event: newEvent });
});

eventsRouter.post('/:id/replay', (req, res) => {
  const events = readEvents();
  const idx = events.findIndex((e) => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Event not found' });

  const nowIso = new Date().toISOString();
  events[idx] = {
    ...events[idx],
    status: 'replayed',
    attempts: events[idx].attempts + 1,
    updatedAt: nowIso,
    history: [...(events[idx].history ?? []), { at: nowIso, action: 'replayed', note: 'Manual replay triggered' }],
  };
  writeEvents(events);
  broadcast({ type: 'event.replayed', event: events[idx] });
  res.json({ event: events[idx] });
});

eventsRouter.post('/:id/queue', (req, res) => {
  const events = readEvents();
  const idx = events.findIndex((e) => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Event not found' });

  const delaySec = Math.min(30, Math.pow(2, events[idx].attempts)); // exponential backoff capped at 30s
  const retryAt = new Date(Date.now() + delaySec * 1000).toISOString();

  events[idx] = {
    ...events[idx],
    status: 'queued',
    nextRetryAt: retryAt,
    updatedAt: new Date().toISOString(),
    history: [
      ...(events[idx].history ?? []),
      { at: new Date().toISOString(), action: 'queued_retry', note: `Scheduled auto-retry in ${delaySec}s` },
    ],
  };
  writeEvents(events);
  broadcast({ type: 'event.replayed', event: events[idx] });
  res.json({ event: events[idx] });
});

eventsRouter.post('/:id/heal', async (req, res) => {
  const events = readEvents();
  const idx = events.findIndex((e) => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Event not found' });

  const current = events[idx];
  const diagnosis =
    current.diagnosis ?? (await diagnoseEvent(current.eventType, current.payload, current.signatureVerified ?? true));
  const nowIso = new Date().toISOString();

  events[idx] = {
    ...current,
    payload: diagnosis.patchedPayload,
    diagnosis,
    aiDiagnosis: diagnosis.summary,
    status: 'replayed',
    attempts: current.attempts + 1,
    updatedAt: nowIso,
    history: [
      ...(current.history ?? []),
      { at: nowIso, action: 'ai_healed', note: `Applied ${diagnosis.source} patch and replayed` },
    ],
  };
  writeEvents(events);
  broadcast({ type: 'event.replayed', event: events[idx] });
  res.json({ event: events[idx] });
});