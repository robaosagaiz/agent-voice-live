import { Router } from 'express';
import {
  listConversations,
  getConversation,
  updateConversation,
} from '../services/conversationStore';
import { parseAssistantId } from '../services/assistantProfiles';

export const conversationsRouter = Router();

function assistantFromQuery(value: unknown) {
  return parseAssistantId(typeof value === 'string' ? value : undefined);
}

// List conversations for one assistant
conversationsRouter.get('/api/conversations', async (req, res) => {
  try {
    const assistantId = assistantFromQuery(req.query.assistant);
    const limit = Number(req.query.limit) || 50;
    const convos = await listConversations(assistantId, limit);
    res.json({ ok: true, assistantId, conversations: convos });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Get a single assistant-scoped conversation with full transcript
conversationsRouter.get('/api/conversations/:id', async (req, res) => {
  try {
    const assistantId = assistantFromQuery(req.query.assistant);
    const conv = await getConversation(assistantId, req.params.id);
    if (!conv) {
      res.status(404).json({ ok: false, error: 'Conversa não encontrada' });
      return;
    }
    res.json({ ok: true, assistantId, conversation: conv });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Update assistant-scoped conversation title
conversationsRouter.patch('/api/conversations/:id', async (req, res) => {
  try {
    const assistantId = assistantFromQuery(req.query.assistant);
    const conv = await getConversation(assistantId, req.params.id);
    if (!conv) {
      res.status(404).json({ ok: false, error: 'Conversa não encontrada' });
      return;
    }
    const { title } = req.body;
    if (title && typeof title === 'string') {
      await updateConversation(assistantId, req.params.id, { title: title.slice(0, 120) });
    }
    res.json({ ok: true, assistantId });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});
