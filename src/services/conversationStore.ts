/**
 * Conversation persistence layer.
 * Uses atomic writes + per-conversation mutex to avoid corruption.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { logger } from '../utils/logger';

const DATA_DIR = path.join(process.cwd(), 'data', 'conversations');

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
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: ConversationTurn[];
  openclawSessionKey: string | null;
  geminiResumeHandle: string | null;
  durationMs: number;
  status: 'active' | 'ended';
}

export interface AddTurnOptions {
  kind?: ConversationTurn['kind'];
  attachments?: ConversationAttachment[];
}

/** Per-conversation write locks to prevent race conditions */
const writeLocks = new Map<string, Promise<void>>();

async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeLocks.get(id) ?? Promise.resolve();
  let resolve: () => void;
  const next = new Promise<void>((r) => { resolve = r; });
  writeLocks.set(id, next);

  try {
    await prev;
    return await fn();
  } finally {
    resolve!();
    // Clean up if this is still the latest lock
    if (writeLocks.get(id) === next) writeLocks.delete(id);
  }
}

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

function filePath(id: string) {
  return path.join(DATA_DIR, `${id}.json`);
}

/** Atomic write — write to .tmp then rename */
async function atomicWrite(fp: string, data: string): Promise<void> {
  const tmp = fp + '.tmp';
  await fs.writeFile(tmp, data, 'utf-8');
  await fs.rename(tmp, fp);
}

/** Robust JSON parse — handle corrupted files */
function safeParseJSON(raw: string): ConversationMeta | null {
  // Try normal parse first
  try {
    return JSON.parse(raw) as ConversationMeta;
  } catch {
    // Try to find the first complete JSON object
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
            return JSON.parse(raw.slice(start, i + 1)) as ConversationMeta;
          } catch {
            // continue looking
          }
        }
      }
    }
    logger.warn({ rawLen: raw.length }, 'Failed to parse conversation file');
    return null;
  }
}

export async function createConversation(): Promise<ConversationMeta> {
  await ensureDir();
  const conv: ConversationMeta = {
    id: randomUUID(),
    title: `Conversa ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    turns: [],
    openclawSessionKey: null,
    geminiResumeHandle: null,
    durationMs: 0,
    status: 'active',
  };
  await atomicWrite(filePath(conv.id), JSON.stringify(conv, null, 2));
  logger.info({ convId: conv.id }, 'Conversation created');
  return conv;
}

export async function getConversation(id: string): Promise<ConversationMeta | null> {
  try {
    const raw = await fs.readFile(filePath(id), 'utf-8');
    return safeParseJSON(raw);
  } catch {
    return null;
  }
}

export async function updateConversation(id: string, patch: Partial<ConversationMeta>): Promise<void> {
  await withLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) return;
    Object.assign(conv, patch, { updatedAt: new Date().toISOString() });
    await atomicWrite(filePath(id), JSON.stringify(conv, null, 2));
  });
}

export async function addTurn(
  id: string,
  role: 'user' | 'assistant' | 'system',
  text: string,
  options: AddTurnOptions = {},
): Promise<void> {
  if (!text || !text.trim()) return; // Skip empty turns
  
  await withLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) {
      logger.warn({ convId: id, role }, 'Cannot add turn — conversation not found');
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

    // Auto-title from first substantial user turn
    const userTurns = conv.turns.filter((t) => t.role === 'user');
    if (userTurns.length <= 2 && role === 'user' && text.length > 10) {
      const firstSentence = text.split(/[.!?]/)[0].trim();
      conv.title = firstSentence.slice(0, 80) || conv.title;
    }

    await atomicWrite(filePath(id), JSON.stringify(conv, null, 2));
    logger.debug({ convId: id, role, textLen: text.length, totalTurns: conv.turns.length }, 'Turn added');
  });
}

export async function endConversation(id: string): Promise<void> {
  await withLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) return;
    conv.status = 'ended';
    const created = new Date(conv.createdAt).getTime();
    conv.durationMs = Date.now() - created;
    conv.updatedAt = new Date().toISOString();
    await atomicWrite(filePath(id), JSON.stringify(conv, null, 2));
    logger.info({ convId: id, turns: conv.turns.length, durationMs: conv.durationMs }, 'Conversation ended');
  });
}

export async function listConversations(limit = 50): Promise<Omit<ConversationMeta, 'turns'>[]> {
  await ensureDir();
  const files = await fs.readdir(DATA_DIR);
  const jsonFiles = files.filter((f) => f.endsWith('.json') && !f.endsWith('.tmp')).sort().reverse();

  const result: Omit<ConversationMeta, 'turns'>[] = [];
  for (const f of jsonFiles.slice(0, limit)) {
    try {
      const raw = await fs.readFile(path.join(DATA_DIR, f), 'utf-8');
      const conv = safeParseJSON(raw);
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
