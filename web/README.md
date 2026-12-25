# DeskPulse CRM — AI-Powered Support Ticket & Triage Inbox

A full-stack customer support ticket management system built with **Next.js, Tailwind CSS, Node.js, Express, TypeScript, Zod, and Google Gemini API**. Incoming support tickets are automatically categorized, prioritized, analyzed for sentiment, summarized, and given an editable draft reply—with a built-in rule-engine fallback when AI credentials are unavailable.

## Key Features
- **Full-Stack REST API (CRUD):** Create, read, update, and delete tickets via Express endpoints (`GET`, `POST`, `PATCH`, `DELETE`).
- **AI-Powered Triage (Gemini):** Uses `gemini-3.5-flash-lite` to classify category (`Billing`, `Bug`, `Sales`, `General`), priority (`high`, `medium`, `low`), sentiment (`Angry`, `Neutral`, `Happy`), generate a concise summary, and draft a support reply.
- **Graceful Fallback:** Automatically falls back to a deterministic rule engine if `GEMINI_API_KEY` is missing or the API returns an error.
- **Live Dashboard & Filters:** KPI stats (`Total`, `Open`, `In Progress`, `Resolved`, `Urgent Active`), status tabs, priority filter, and real-time search.
- **Request Validation & Persistence:** Strict input validation using `zod` with local JSON persistence (`server/data/tickets.json`).

## Tech Stack
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS
- **Backend:** Node.js, Express, TypeScript (`tsx`), Zod, CORS, Dotenv
- **AI Integration:** Google Gemini API (`gemini-3.5-flash-lite`)

## API Endpoints
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Server health check |
| `GET` | `/api/tickets/stats` | Aggregated ticket counts by status & priority |
| `GET` | `/api/tickets?status=&priority=&q=` | List tickets with optional filtering & search |
| `POST` | `/api/tickets` | Create a ticket and run AI triage |
| `PATCH` | `/api/tickets/:id` | Update ticket status and save final reply |
| `DELETE` | `/api/tickets/:id` | Delete a ticket |

## Local Setup

### 1. Backend (`/server`)
```bash
cd server
npm install