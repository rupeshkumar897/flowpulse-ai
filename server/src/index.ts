import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { eventsRouter } from './routes/events';
import { ticketsRouter } from './routes/tickets';

const app = express();
app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.use('/api/events', eventsRouter);
app.use('/api/tickets', ticketsRouter);

const PORT = Number(process.env.PORT ?? 4000);
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});