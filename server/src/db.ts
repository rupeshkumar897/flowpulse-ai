import fs from 'fs';
import path from 'path';

export interface WebhookEvent {
  id: string;
  source: string;
  eventType: string;
  status: 'failed' | 'replayed' | 'healthy';
  payload: Record<string, unknown>;
  aiDiagnosis?: string;
  attempts: number;
  createdAt: string;
}

const DB_FILE = path.join(process.cwd(), 'data', 'events.json');

export function readEvents(): WebhookEvent[] {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const seed: WebhookEvent[] = [
      {
        id: 'evt_001',
        source: 'n8n',
        eventType: 'lead.sync',
        status: 'failed',
        payload: { leadId: 'LD-904', error: 'HTTP 429 rate limit' },
        aiDiagnosis:
          'Transient upstream failure detected. Retry with exponential backoff and idempotency key.',
        attempts: 1,
        createdAt: new Date().toISOString(),
      },
    ];
    fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2));
    return seed;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')) as WebhookEvent[];
}

export function writeEvents(events: WebhookEvent[]): void {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(events, null, 2));
}