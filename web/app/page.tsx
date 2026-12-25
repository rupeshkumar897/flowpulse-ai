'use client';

import { useCallback, useEffect, useState } from 'react';

type TicketStatus = 'open' | 'in_progress' | 'resolved';
type Priority = 'high' | 'medium' | 'low';

interface Ticket {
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

interface Stats {
  total: number;
  open: number;
  inProgress: number;
  resolved: number;
  highPriority: number;
}

const API =
  process.env.NEXT_PUBLIC_TICKETS_API_URL ?? 'http://localhost:4000/api/tickets';

const SAMPLES = [
  {
    label: 'Billing Refund',
    customerName: 'Ankit Sharma',
    customerEmail: 'ankit@example.com',
    subject: 'Double payment charged on order',
    message:
      'Mera payment do baar kat gaya hai par invoice ek hi mila. Please refund the extra charge immediately.',
  },
  {
    label: 'Login Bug',
    customerName: 'Neha Verma',
    customerEmail: 'neha@example.com',
    subject: 'Dashboard login throwing 500 error',
    message:
      'Jab bhi password reset link se login karti hoon toh crash ho raha hai. Chrome aur Edge dono mein same error hai.',
  },
  {
    label: 'Sales Demo',
    customerName: 'Vikram Singh',
    customerEmail: 'vikram@company.in',
    subject: 'Team plan pricing & onboarding',
    message:
      'Hume 15 members ke liye annual plan aur API integration details chahiye. Is week demo possible hai?',
  },
];

const statusStyle: Record<TicketStatus, string> = {
  open: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  in_progress: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  resolved: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
};

const priorityStyle: Record<Priority, string> = {
  high: 'bg-rose-500/15 text-rose-300 border-rose-500/25',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  low: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/25',
};

export default function SupportInboxPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [stats, setStats] = useState<Stats>({
    total: 0,
    open: 0,
    inProgress: 0,
    resolved: 0,
    highPriority: 0,
  });

  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  const [statusFilter, setStatusFilter] = useState<'all' | TicketStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');
  const [search, setSearch] = useState('');

  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (priorityFilter !== 'all') params.set('priority', priorityFilter);
      if (search.trim()) params.set('q', search.trim());

      const [ticketsRes, statsRes] = await Promise.all([
        fetch(`${API}?${params.toString()}`),
        fetch(`${API}/stats`),
      ]);

      if (!ticketsRes.ok || !statsRes.ok) {
        throw new Error('Backend API unreachable');
      }

      const ticketsData = await ticketsRes.json();
      const statsData = await statsRes.json();

      const list: Ticket[] = ticketsData.tickets ?? [];
      setTickets(list);
      setStats(statsData);

      setDraftReplies((prev) => {
        const next = { ...prev };
        for (const t of list) {
          if (next[t.id] === undefined) {
            next[t.id] = t.finalReply ?? t.aiSuggestedReply;
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tickets');
    }
  }, [statusFilter, priorityFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);

    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: customerName.trim(),
          customerEmail: customerEmail.trim(),
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Could not create ticket. Check fields.');
        return;
      }

      setCustomerName('');
      setCustomerEmail('');
      setSubject('');
      setMessage('');
      setNotice(`Ticket created & triaged by ${data.ticket?.aiSource ?? 'AI'}.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdate(id: string, status: TicketStatus) {
    setError('');
    setNotice('');
    setBusyId(id);
    try {
      const res = await fetch(`${API}/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          finalReply: draftReplies[id] ?? '',
        }),
      });
      if (!res.ok) {
        setError('Update failed');
        return;
      }
      setNotice(`Ticket marked as ${status.replace('_', ' ')}.`);
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setError('');
    setNotice('');
    setBusyId(id);
    try {
      const res = await fetch(`${API}/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setError('Delete failed');
        return;
      }
      setNotice('Ticket deleted.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-[#09090b]/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center font-bold text-sm">
              AI
            </div>
            <div>
              <h1 className="text-base font-semibold leading-none">
                DeskPulse <span className="text-sky-400">CRM</span>
              </h1>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Node.js + Express REST API • Gemini Triage • Support Inbox
              </p>
            </div>
          </div>
          <span className="text-xs px-3 py-1 rounded-full bg-zinc-900 border border-zinc-700 text-zinc-300 font-mono">
            GET / POST / PATCH / DELETE
          </span>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-7 space-y-6">
        <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4">
            <p className="text-xs text-zinc-400">Total Tickets</p>
            <p className="text-2xl font-bold mt-1">{stats.total}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4">
            <p className="text-xs text-zinc-400">Open</p>
            <p className="text-2xl font-bold mt-1 text-rose-400">{stats.open}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4">
            <p className="text-xs text-zinc-400">In Progress</p>
            <p className="text-2xl font-bold mt-1 text-amber-400">{stats.inProgress}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4">
            <p className="text-xs text-zinc-400">Resolved</p>
            <p className="text-2xl font-bold mt-1 text-emerald-400">{stats.resolved}</p>
          </div>
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4">
            <p className="text-xs text-zinc-400">Urgent Active</p>
            <p className="text-2xl font-bold mt-1 text-sky-400">{stats.highPriority}</p>
          </div>
        </section>

        {(error || notice) && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs border ${
              error
                ? 'bg-rose-950/50 border-rose-800 text-rose-200'
                : 'bg-emerald-950/40 border-emerald-800 text-emerald-200'
            }`}
          >
            {error || notice}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <aside className="lg:col-span-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold">New Customer Ticket</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Backend AI auto-detects category, priority, sentiment & draft reply.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {SAMPLES.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    setCustomerName(s.customerName);
                    setCustomerEmail(s.customerEmail);
                    setSubject(s.subject);
                    setMessage(s.message);
                  }}
                  className="text-xs px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 cursor-pointer"
                >
                  {s.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleCreate} className="space-y-3">
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3.5 py-2 text-sm"
              />
              <input
                required
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                placeholder="customer@email.com"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3.5 py-2 text-sm"
              />
              <input
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3.5 py-2 text-sm"
              />
              <textarea
                required
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe customer issue or inquiry..."
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3.5 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-xl py-2.5 text-sm font-medium cursor-pointer"
              >
                {submitting ? 'Triaging with AI...' : 'Submit & Triage Ticket'}
              </button>
            </form>
          </aside>

          <section className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'open', 'in_progress', 'resolved'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`text-xs px-3 py-1.5 rounded-lg capitalize cursor-pointer ${
                      statusFilter === st
                        ? 'bg-zinc-100 text-zinc-950 font-medium'
                        : 'text-zinc-400 hover:bg-zinc-800'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as 'all' | Priority)}
                  className="bg-zinc-950 border border-zinc-800 rounded-xl px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Priorities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tickets..."
                  className="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs w-44"
                />
              </div>
            </div>

            {tickets.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 p-10 text-center text-sm text-zinc-400">
                No tickets found. Click a sample on the left to test AI triage.
              </div>
            ) : (
              tickets.map((t) => (
                <article
                  key={t.id}
                  className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-zinc-100">{t.subject}</h3>
                        <span className={`text-[11px] px-2.5 py-0.5 rounded-full border ${statusStyle[t.status]}`}>
                          {t.status.replace('_', ' ')}
                        </span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border ${priorityStyle[t.priority]}`}>
                          {t.priority}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                          {t.category} • {t.sentiment} • {t.aiSource}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        {t.customerName} ({t.customerEmail})
                      </p>
                    </div>

                    <button
                      onClick={() => handleDelete(t.id)}
                      disabled={busyId === t.id}
                      className="text-xs text-rose-300 hover:text-rose-200 bg-rose-950/40 border border-rose-900/60 px-3 py-1.5 rounded-lg cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>

                  <p className="text-sm text-zinc-200 bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-3">
                    {t.message}
                  </p>

                  <div className="rounded-xl bg-indigo-950/30 border border-indigo-800/50 p-3 text-xs text-indigo-100">
                    <strong className="text-indigo-300">AI Summary:</strong> {t.aiSummary}
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] uppercase tracking-wide text-zinc-400">
                      AI Suggested / Final Reply
                    </label>
                    <textarea
                      rows={3}
                      value={draftReplies[t.id] ?? ''}
                      onChange={(e) =>
                        setDraftReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-xs text-zinc-200"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleUpdate(t.id, 'in_progress')}
                      disabled={busyId === t.id}
                      className="text-xs bg-amber-600/90 hover:bg-amber-500 text-white px-3.5 py-1.5 rounded-lg cursor-pointer"
                    >
                      Mark In Progress
                    </button>
                    <button
                      onClick={() => handleUpdate(t.id, 'resolved')}
                      disabled={busyId === t.id}
                      className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 rounded-lg cursor-pointer"
                    >
                      Save Reply & Resolve
                    </button>
                  </div>
                </article>
              ))
            )}
          </section>
        </div>
      </main>
    </div>
  );
}