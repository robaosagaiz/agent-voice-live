import fs from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type http from 'node:http';
import { GeminiLiveBridge, type BridgeOptions } from '../services/geminiLive';
import { SessionManager } from '../services/sessionManager';
import {
  createConversation,
  getConversation,
  addTurn,
  endConversation,
  updateConversation,
  type ConversationAttachment,
} from '../services/conversationStore';
import { attachContextToSession, destroySession } from '../services/lolaTools';
import { logger } from '../utils/logger';
import { ensureBase64 } from '../utils/audio';
import type { ClientEvent, ServerEvent } from '../types/events';

const UPLOAD_DIR = path.join(process.cwd(), 'data', 'uploads');
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const RECONNECT_GRACE_MS = 120000;

const pendingConversationCleanup = new Map<string, NodeJS.Timeout>();

interface ContextAttachmentInput {
  name?: string;
  mimeType?: string;
  data?: string;
  size?: number;
}

function sanitizeFilename(name: string): string {
  return path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').slice(0, 120) || 'arquivo';
}

function buildContextTurnText(text: string, attachments: Array<Pick<ConversationAttachment, 'name'>>): string {
  const parts: string[] = [];
  const trimmedText = text.trim();

  if (trimmedText) parts.push(trimmedText);
  if (attachments.length === 1) {
    parts.push(`[Arquivo anexado: ${attachments[0].name}]`);
  } else if (attachments.length > 1) {
    parts.push(`[Arquivos anexados: ${attachments.map((file) => file.name).join(', ')}]`);
  }

  return parts.join('\n\n').trim();
}

async function saveContextAttachments(
  conversationId: string,
  inputs: ContextAttachmentInput[],
): Promise<Array<ConversationAttachment & { data: string; localPath: string }>> {
  if (inputs.length > MAX_ATTACHMENTS) {
    throw new Error(`Envie no máximo ${MAX_ATTACHMENTS} arquivos por vez.`);
  }

  const convDir = path.join(UPLOAD_DIR, conversationId);
  await fs.mkdir(convDir, { recursive: true });

  const saved: Array<ConversationAttachment & { data: string; localPath: string }> = [];

  for (const [index, attachment] of inputs.entries()) {
    if (!attachment?.data) continue;

    const buffer = Buffer.from(attachment.data, 'base64');
    if (buffer.byteLength === 0) continue;
    if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`O arquivo ${attachment.name || index + 1} passou de 10 MB.`);
    }

    const safeName = sanitizeFilename(attachment.name || `arquivo-${index + 1}`);
    const storedName = `${Date.now()}-${index + 1}-${safeName}`;
    const localPath = path.join(convDir, storedName);

    await fs.writeFile(localPath, buffer);

    saved.push({
      name: safeName,
      mimeType: attachment.mimeType || 'application/octet-stream',
      size: attachment.size || buffer.byteLength,
      url: `/uploads/${conversationId}/${encodeURIComponent(storedName)}`,
      data: attachment.data,
      localPath,
    });
  }

  return saved;
}

function sendJson(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(event));
}

export function setupLiveSocket(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/live' });
  const manager = new SessionManager<GeminiLiveBridge>();

  wss.on('connection', (ws, req) => {
    logger.info({ ip: req.socket.remoteAddress }, 'WS client connected');
    let sessionId: string | null = null;
    let conversationId: string | null = null;
    const heartbeat = setInterval(() => {
      if (ws.readyState !== ws.OPEN) return;
      try {
        ws.ping();
      } catch {
        // ignore broken sockets, close handler will clean up
      }
    }, 15000);

    const cleanup = async (options: { preserveConversation?: boolean } = {}) => {
      if (!sessionId && !conversationId) return;

      const currentSessionId = sessionId;
      const currentConversationId = conversationId;

      if (currentSessionId) {
        const bridge = manager.get(currentSessionId);
        bridge?.close();
        manager.delete(currentSessionId);
      }

      sessionId = null;
      conversationId = null;

      if (!currentConversationId) return;

      if (options.preserveConversation) {
        const existing = pendingConversationCleanup.get(currentConversationId);
        if (existing) clearTimeout(existing);

        const timer = setTimeout(() => {
          pendingConversationCleanup.delete(currentConversationId);
          endConversation(currentConversationId).catch(() => {});
          destroySession(currentConversationId);
          logger.info({ conversationId: currentConversationId }, 'Conversation cleanup grace expired');
        }, RECONNECT_GRACE_MS);

        pendingConversationCleanup.set(currentConversationId, timer);
        logger.info(
          { conversationId: currentConversationId, graceMs: RECONNECT_GRACE_MS },
          'Preserving conversation for quick reconnect',
        );
        return;
      }

      const existing = pendingConversationCleanup.get(currentConversationId);
      if (existing) {
        clearTimeout(existing);
        pendingConversationCleanup.delete(currentConversationId);
      }
      await endConversation(currentConversationId);
      destroySession(currentConversationId);
    };

    ws.on('message', async (raw: RawData) => {
      try {
        const event = JSON.parse(String(raw)) as ClientEvent;

        if (event.type === 'client.start') {
          await cleanup();

          const resumeConvId = event.payload?.conversationId as string | undefined;
          if (resumeConvId) {
            const pending = pendingConversationCleanup.get(resumeConvId);
            if (pending) {
              clearTimeout(pending);
              pendingConversationCleanup.delete(resumeConvId);
              logger.info({ convId: resumeConvId }, 'Cancelled pending cleanup after reconnect');
            }
          }

          let bridgeOptions: BridgeOptions;

          if (resumeConvId) {
            const existing = await getConversation(resumeConvId);
            if (existing) {
              conversationId = resumeConvId;
              await updateConversation(resumeConvId, { status: 'active' });
              const contextSummary = existing.turns
                .slice(-20)
                .map((t) => `${t.role === 'user' ? 'Robson' : 'Lola'}: ${t.text}`)
                .join('\n');
              bridgeOptions = {
                conversationId: resumeConvId,
                previousContext: contextSummary || undefined,
                resumeHandle: existing.geminiResumeHandle || undefined,
              };
              logger.info({ convId: resumeConvId, turns: existing.turns.length }, 'Resuming conversation');
            } else {
              const conv = await createConversation();
              conversationId = conv.id;
              bridgeOptions = { conversationId: conv.id };
            }
          } else {
            const conv = await createConversation();
            conversationId = conv.id;
            bridgeOptions = { conversationId: conv.id };
          }

          const bridge = new GeminiLiveBridge();
          sessionId = manager.create(bridge);

          bridge.on('ready', () =>
            sendJson(ws, { type: 'server.ready', payload: { conversationId } }),
          );

          bridge.on('partialText', (text) =>
            sendJson(ws, { type: 'server.partial_text', payload: { text } }),
          );

          // User turn complete — save and send to frontend
          bridge.on('userTurnComplete', async (text: string) => {
            sendJson(ws, { type: 'server.final_text', payload: { text, role: 'user' } });
            if (conversationId && text) {
              await addTurn(conversationId, 'user', text);
            }
          });

          // Assistant turn complete — save full transcript and send
          bridge.on('assistantTurnComplete', async (text: string) => {
            sendJson(ws, { type: 'server.final_text', payload: { text, role: 'assistant' } });
            if (conversationId && text) {
              await addTurn(conversationId, 'assistant', text);
              // Save resume handle
              if (bridge.resumeHandle) {
                await updateConversation(conversationId, {
                  geminiResumeHandle: bridge.resumeHandle,
                });
              }
            }
          });

          bridge.on('toolCallStart', (toolName: string) => {
            sendJson(ws, { type: 'server.state', payload: { state: 'tool_call', tool: toolName } });
          });

          bridge.on('audio', (audio, mimeType) =>
            sendJson(ws, { type: 'server.audio', payload: { audio, mimeType } }),
          );
          bridge.on('metrics', (firstByteMs) =>
            sendJson(ws, { type: 'server.metrics', payload: { firstByteMs } }),
          );
          bridge.on('reconnecting', (attempt) => {
            sendJson(ws, { type: 'server.state', payload: { state: 'reconnecting', attempt } });
          });
          bridge.on('error', (message) => {
            logger.error({ message }, 'GeminiLiveBridge error');
            sendJson(ws, { type: 'server.error', payload: { message } });
          });

          await bridge.connect(bridgeOptions);
          return;
        }

        if (!sessionId) {
          sendJson(ws, { type: 'server.error', payload: { message: 'Sessão não iniciada.' } });
          return;
        }

        const bridge = manager.get(sessionId);
        if (!bridge) return;

        if (event.type === 'client.audio') {
          const audio = ensureBase64(event.payload?.audio);
          bridge.sendAudioChunk(audio);
          return;
        }

        if (event.type === 'client.context') {
          if (!conversationId) {
            sendJson(ws, { type: 'server.error', payload: { message: 'Conversa não iniciada.' } });
            return;
          }

          const text = String(event.payload?.text || '').trim();
          const attachmentsInput = Array.isArray(event.payload?.attachments)
            ? (event.payload?.attachments as ContextAttachmentInput[])
            : [];

          if (!text && attachmentsInput.length === 0) {
            sendJson(ws, { type: 'server.error', payload: { message: 'Nada para anexar.' } });
            return;
          }

          const savedAttachments = await saveContextAttachments(conversationId, attachmentsInput);
          const transcriptText = buildContextTurnText(text, savedAttachments);

          await addTurn(conversationId, 'user', transcriptText, {
            kind: 'context',
            attachments: savedAttachments.map(({ data: _data, localPath: _localPath, ...attachment }) => attachment),
          });

          const sessionContextParts: string[] = [];
          if (text) sessionContextParts.push(text);
          if (savedAttachments.length > 0) {
            sessionContextParts.push(
              ['Arquivos anexados nesta conversa:', ...savedAttachments.map((file) => `- ${file.name} (${file.mimeType}) em ${file.localPath}`)].join('\n'),
            );
          }
          attachContextToSession(conversationId, sessionContextParts.join('\n\n'));

          bridge.sendContext({
            text,
            attachments: savedAttachments.map(({ name, mimeType, data }) => ({ name, mimeType, data })),
          });

          sendJson(ws, {
            type: 'server.context_added',
            payload: {
              role: 'user',
              kind: 'context',
              text: transcriptText,
              attachments: savedAttachments.map(({ data: _data, localPath: _localPath, ...attachment }) => attachment),
            },
          });
          return;
        }

        if (event.type === 'client.stop') {
          bridge.endUserTurn();
          return;
        }

        if (event.type === 'client.interrupt') {
          bridge.interrupt();
          sendJson(ws, { type: 'server.state', payload: { state: 'interrupted' } });
          return;
        }
      } catch (error) {
        logger.error({ err: error }, 'WS message handling failed');
        sendJson(ws, {
          type: 'server.error',
          payload: { message: error instanceof Error ? error.message : 'Erro interno' },
        });
      }
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      cleanup({ preserveConversation: true }).catch(() => {});
      logger.info('WS client disconnected');
    });

    ws.on('error', () => {
      clearInterval(heartbeat);
    });
  });

  return wss;
}
