import { Router } from 'express';
import {
  listConversations,
  getConversation,
  updateConversation,
} from '../services/conversationStore';

export const conversationsRouter = Router();

// List all conversations
conversationsRouter.get('/api/conversations', async (_req, res) => {
  try {
    const limit = Number(_req.query.limit) || 50;
    const convos = await listConversations(limit);
    res.json({ ok: true, conversations: convos });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Get a single conversation with full transcript
conversationsRouter.get('/api/conversations/:id', async (req, res) => {
  try {
    const conv = await getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ ok: false, error: 'Conversa não encontrada' });
      return;
    }
    res.json({ ok: true, conversation: conv });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Update conversation title
conversationsRouter.patch('/api/conversations/:id', async (req, res) => {
  try {
    const conv = await getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ ok: false, error: 'Conversa não encontrada' });
      return;
    }
    const { title } = req.body;
    if (title && typeof title === 'string') {
      await updateConversation(req.params.id, { title: title.slice(0, 120) });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});
