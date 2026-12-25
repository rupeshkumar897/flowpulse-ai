import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

export const ticketsRouter = Router();

export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type Priority = 'high' | 'medium' | 'low';

export interface Ticket {
  id: string;
  customerName: string;
  customerEmail: string;
  subject: string;
  message: string;
  status: TicketStatus;
  category: 'Billing' | 'Bug' | 'Sales' | 'General';
  priority: Priority;
  sentiment: 'Angry' | 'Neutral' | 'Happy';
  aiSummary: string;
  aiSuggestedReply: string;
  finalReply?: string;
  aiSource: 'gemini' | 'rule-engine';
  createdAt: string;
  updatedAt: string;
}

const dataFile = path.join(process.cwd(), 'data', 'tickets.json');

function readTickets(): Ticket[] {
  if (!fs.existsSync(dataFile)) return [];
  const raw = fs.readFileSync(dataFile, 'utf8').trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

function writeTickets(tickets: Ticket[]) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(tickets, null, 2));
}

function fallbackAnalyze(subject: string, message: string) {
  const text = `${subject} ${message}`.toLowerCase();

  if (text.includes('payment') || text.includes('refund') || text.includes('charge') || text.includes('bill')) {
    return {
      category: 'Billing' as const,
      priority: 'high' as const,
      sentiment: 'Angry' as const,
      aiSummary: 'Customer reported a billing or payment issue requiring urgent check.',
      aiSuggestedReply:
        'Hi there, thank you for reaching out. We are checking your payment transaction right away and will share an update or initiate a refund shortly.',
      aiSource: 'rule-engine' as const,
    };
  }
  if (text.includes('bug') || text.includes('error') || text.includes('crash') || text.includes('login')) {
    return {
      category: 'Bug' as const,
      priority: 'high' as const,
      sentiment: 'Neutral' as const,
      aiSummary: 'Technical error or login issue reported by the user.',
      aiSuggestedReply:
        'Hi, sorry for the trouble! Our technical team is investigating this issue. Could you share a screenshot or browser name so we can resolve it faster?',
      aiSource: 'rule-engine' as const,
    };
  }
  if (text.includes('price') || text.includes('plan') || text.includes('demo') || text.includes('buy')) {
    return {
      category: 'Sales' as const,
      priority: 'medium' as const,
      sentiment: 'Happy' as const,
      aiSummary: 'Sales inquiry regarding pricing, demo, or plans.',
      aiSuggestedReply:
        'Hi! Thanks for your interest. I would be happy to share our pricing details and schedule a quick demo. What time works best for you?',
      aiSource: 'rule-engine' as const,
    };
  }
  return {
    category: 'General' as const,
    priority: 'low' as const,
    sentiment: 'Neutral' as const,
    aiSummary: 'General customer inquiry.',
    aiSuggestedReply:
      'Hi, thanks for contacting us! We have received your message and our team will get back to you soon.',
    aiSource: 'rule-engine' as const,
  };
}

async function analyzeWithAI(subject: string, message: string) {
  const fallback = fallbackAnalyze(subject, message);
  const apiKey = process.env.GEMINI_API_KEY;
  console.log('GEMINI_API_KEY loaded:', Boolean(apiKey));
  if (!apiKey) return fallback;

  try {
    const prompt = [
      'Analyze this customer support ticket and return STRICT JSON only with keys:',
      'category (Billing|Bug|Sales|General),',
      'priority (high|medium|low),',
      'sentiment (Angry|Neutral|Happy),',
      'aiSummary (1 short sentence),',
      'aiSuggestedReply (polite 2-3 sentence ready-to-send reply).',
      `Subject: ${subject}`,
      `Message: ${message}`,
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
if (!res.ok) {
//   console.error('Gemini API error:', res.status, await res.text());
  return fallback;
}
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return fallback;
    const parsed = JSON.parse(text);

    return {
      category: parsed.category ?? fallback.category,
      priority: parsed.priority ?? fallback.priority,
      sentiment: parsed.sentiment ?? fallback.sentiment,
      aiSummary: parsed.aiSummary ?? fallback.aiSummary,
      aiSuggestedReply: parsed.aiSuggestedReply ?? fallback.aiSuggestedReply,
      aiSource: 'gemini' as const,
    };
 } catch (err) {
  console.error('Gemini fetch failed:', err);
  return fallback;
}
}

const createSchema = z.object({
  customerName: z.string().min(2),
  customerEmail: z.string().email(),
  subject: z.string().min(3),
  message: z.string().min(5),
});

const updateSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved']).optional(),
  finalReply: z.string().optional(),
});

// GET /api/tickets/stats — Backend Aggregation
ticketsRouter.get('/stats', (_req, res) => {
  const tickets = readTickets();
  res.json({
    total: tickets.length,
    open: tickets.filter((t) => t.status === 'open').length,
    inProgress: tickets.filter((t) => t.status === 'in_progress').length,
    resolved: tickets.filter((t) => t.status === 'resolved').length,
    highPriority: tickets.filter((t) => t.priority === 'high' && t.status !== 'resolved').length,
  });
});

// GET /api/tickets?status=&priority=&q= — Server-side Filtering & Search
ticketsRouter.get('/', (req, res) => {
  let tickets = readTickets();
  const { status, priority, q } = req.query;

  if (typeof status === 'string' && status !== 'all') {
    tickets = tickets.filter((t) => t.status === status);
  }
  if (typeof priority === 'string' && priority !== 'all') {
    tickets = tickets.filter((t) => t.priority === priority);
  }
  if (typeof q === 'string' && q.trim()) {
    const term = q.trim().toLowerCase();
    tickets = tickets.filter(
      (t) =>
        t.customerName.toLowerCase().includes(term) ||
        t.subject.toLowerCase().includes(term) ||
        t.message.toLowerCase().includes(term)
    );
  }

  res.json({ tickets });
});

// POST /api/tickets — Create + AI Triage
ticketsRouter.post('/', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const ai = await analyzeWithAI(parsed.data.subject, parsed.data.message);
  const now = new Date().toISOString();

  const newTicket: Ticket = {
    id: `tkt_${Date.now()}`,
    ...parsed.data,
    status: 'open',
    ...ai,
    createdAt: now,
    updatedAt: now,
  };

  const tickets = readTickets();
  tickets.unshift(newTicket);
  writeTickets(tickets);
  res.status(201).json({ ticket: newTicket });
});

// PATCH /api/tickets/:id — Update Status / Save Reply
ticketsRouter.patch('/:id', (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid update', details: parsed.error.flatten() });
  }

  const tickets = readTickets();
  const idx = tickets.findIndex((t) => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Ticket not found' });

  tickets[idx] = {
    ...tickets[idx],
    ...(parsed.data.status ? { status: parsed.data.status } : {}),
    ...(parsed.data.finalReply !== undefined ? { finalReply: parsed.data.finalReply } : {}),
    updatedAt: new Date().toISOString(),
  };

  writeTickets(tickets);
  res.json({ ticket: tickets[idx] });
});

// DELETE /api/tickets/:id — Delete Ticket
ticketsRouter.delete('/:id', (req, res) => {
  const tickets = readTickets();
  const next = tickets.filter((t) => t.id !== req.params.id);
  if (next.length === tickets.length) return res.status(404).json({ error: 'Ticket not found' });
  writeTickets(next);
  res.json({ deleted: true });
});