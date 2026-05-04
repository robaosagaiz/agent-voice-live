/**
 * Assistant-scoped conversation persistence layer.
 * Uses atomic writes + per-conversation mutex to avoid corruption.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { logger } from '../utils/logger';
import type { AssistantId } from './assistantProfiles';

const DATA_ROOT = path.join(process.cwd(), 'data', 'conversations');

export interface ConversationAttachment {
  name: string;
  mimeType: string;
  size: number;
  url?: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  kind?: 'voice' | 'context';
  attachments?: ConversationAttachment[];
}

export interface ConversationMeta {
  id: string;
  assistantId: AssistantId;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: ConversationTurn[];
  hermesSessionId?: string | null;
  openclawSessionKey?: string | null;
  geminiResumeHandle: string | null;
  durationMs: number;
  status: 'active' | 'ended';
}

export interface AddTurnOptions {
  kind?: ConversationTurn['kind'];
  attachments?: ConversationAttachment[];
}

/** Per-assistant/conversation write locks to prevent race conditions */
const writeLocks = new Map<string, Promise<void>>();

function lockKey(assistantId: AssistantId, id: string): string {
  return `${assistantId}:${id}`;
}

async function withLock<T>(assistantId: AssistantId, id: string, fn: () => Promise<T>): Promise<T> {
  const key = lockKey(assistantId, id);
  const prev = writeLocks.get(key) ?? Promise.resolve();
  let resolve: () => void;
  const next = new Promise<void>((r) => { resolve = r; });
  writeLocks.set(key, next);

  try {
    await prev;
    return await fn();
  } finally {
    resolve!();
    if (writeLocks.get(key) === next) writeLocks.delete(key);
  }
}

export function conversationDir(assistantId: AssistantId): string {
  return path.join(DATA_ROOT, assistantId);
}

async function ensureDir(assistantId: AssistantId): Promise<void> {
  await fs.mkdir(conversationDir(assistantId), { recursive: true });
}

function filePath(assistantId: AssistantId, id: string): string {
  return path.join(conversationDir(assistantId), `${id}.json`);
}

async function atomicWrite(fp: string, data: string): Promise<void> {
  const tmp = `${fp}.tmp`;
  await fs.writeFile(tmp, data, 'utf-8');
  await fs.rename(tmp, fp);
}

function safeParseJSON(raw: string, assistantId: AssistantId): ConversationMeta | null {
  const normalize = (conv: ConversationMeta): ConversationMeta => ({
    ...conv,
    assistantId: conv.assistantId ?? assistantId,
    hermesSessionId: conv.hermesSessionId ?? null,
    openclawSessionKey: conv.openclawSessionKey ?? null,
  });

  try {
    return normalize(JSON.parse(raw) as ConversationMeta);
  } catch {
    let depth = 0;
    let start = -1;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (raw[i] === '}') {
        depth--;
        if (depth === 0 && start >= 0) {
          try {
            return normalize(JSON.parse(raw.slice(start, i + 1)) as ConversationMeta);
          } catch {
            // continue looking
          }
        }
      }
    }
    logger.warn({ rawLen: raw.length, assistantId }, 'Failed to parse conversation file');
    return null;
  }
}

export async function createConversation(assistantId: AssistantId): Promise<ConversationMeta> {
  await ensureDir(assistantId);
  const conv: ConversationMeta = {
    id: randomUUID(),
    assistantId,
    title: `Conversa ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    turns: [],
    hermesSessionId: null,
    openclawSessionKey: null,
    geminiResumeHandle: null,
    durationMs: 0,
    status: 'active',
  };
  await atomicWrite(filePath(assistantId, conv.id), JSON.stringify(conv, null, 2));
  logger.info({ convId: conv.id, assistantId }, 'Conversation created');
  return conv;
}

export async function getConversation(
  assistantId: AssistantId,
  id: string,
): Promise<ConversationMeta | null> {
  try {
    const raw = await fs.readFile(filePath(assistantId, id), 'utf-8');
    return safeParseJSON(raw, assistantId);
  } catch {
    return null;
  }
}

export async function updateConversation(
  assistantId: AssistantId,
  id: string,
  patch: Partial<ConversationMeta>,
): Promise<void> {
  await withLock(assistantId, id, async () => {
    const conv = await getConversation(assistantId, id);
    if (!conv) return;
    Object.assign(conv, patch, { assistantId, updatedAt: new Date().toISOString() });
    await atomicWrite(filePath(assistantId, id), JSON.stringify(conv, null, 2));
  });
}

export async function addTurn(
  assistantId: AssistantId,
  id: string,
  role: 'user' | 'assistant' | 'system',
  text: string,
  options: AddTurnOptions = {},
): Promise<void> {
  if (!text || !text.trim()) return;

  await withLock(assistantId, id, async () => {
    const conv = await getConversation(assistantId, id);
    if (!conv) {
      logger.warn({ convId: id, assistantId, role }, 'Cannot add turn — conversation not found');
      return;
    }
    conv.turns.push({
      role,
      text: text.trim(),
      timestamp: new Date().toISOString(),
      ...(options.kind ? { kind: options.kind } : {}),
      ...(options.attachments?.length ? { attachments: options.attachments } : {}),
    });
    conv.updatedAt = new Date().toISOString();

    const userTurns = conv.turns.filter((t) => t.role === 'user');
    if (userTurns.length <= 2 && role === 'user' && text.length > 10) {
      const firstSentence = text.split(/[.!?]/)[0].trim();
      conv.title = firstSentence.slice(0, 80) || conv.title;
    }

    await atomicWrite(filePath(assistantId, id), JSON.stringify(conv, null, 2));
    logger.debug({ convId: id, assistantId, role, textLen: text.length, totalTurns: conv.turns.length }, 'Turn added');
  });
}

export async function endConversation(assistantId: AssistantId, id: string): Promise<void> {
  await withLock(assistantId, id, async () => {
    const conv = await getConversation(assistantId, id);
    if (!conv) return;
    conv.status = 'ended';
    const created = new Date(conv.createdAt).getTime();
    conv.durationMs = Date.now() - created;
    conv.updatedAt = new Date().toISOString();
    await atomicWrite(filePath(assistantId, id), JSON.stringify(conv, null, 2));
    logger.info({ convId: id, assistantId, turns: conv.turns.length, durationMs: conv.durationMs }, 'Conversation ended');
  });
}

export async function listConversations(
  assistantId: AssistantId,
  limit = 50,
): Promise<Omit<ConversationMeta, 'turns'>[]> {
  await ensureDir(assistantId);
  const files = await fs.readdir(conversationDir(assistantId));
  const jsonFiles = files.filter((f) => f.endsWith('.json') && !f.endsWith('.tmp')).sort().reverse();

  const result: Omit<ConversationMeta, 'turns'>[] = [];
  for (const f of jsonFiles.slice(0, limit)) {
    try {
      const raw = await fs.readFile(path.join(conversationDir(assistantId), f), 'utf-8');
      const conv = safeParseJSON(raw, assistantId);
      if (!conv) continue;
      const { turns, ...meta } = conv;
      (meta as any).turnCount = turns.length;
      (meta as any).lastMessage = turns.length > 0 ? turns[turns.length - 1].text.slice(0, 100) : '';
      result.push(meta);
    } catch {
      // skip corrupt files
    }
  }

  result.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return result;
}
