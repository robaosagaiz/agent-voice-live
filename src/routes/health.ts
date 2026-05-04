import { Router } from 'express';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'agent-voice-live', assistants: ['lola', 'hermes'], ts: Date.now() });
});
