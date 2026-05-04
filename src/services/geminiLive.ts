import { EventEmitter } from 'node:events';
import { config } from '../config';
import {
  assistantProfiles,
  executeAssistantTool,
  getAssistantProfile,
  type AssistantId,
  type AssistantProfile,
} from './assistantProfiles';
import { logger } from '../utils/logger';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyMessage = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GeminiSession = any;

export interface BridgeOptions {
  assistantId: AssistantId;
  conversationId: string;
  previousContext?: string;
  resumeHandle?: string;
}

interface SupplementalAttachment {
  name: string;
  mimeType: string;
  data: string;
}

function mergeTranscript(current: string, incoming: string): string {
  const prev = current.trim();
  const next = incoming.trim();

  if (!next) return prev;
  if (!prev) return next;
  if (prev === next) return prev;
  if (next.startsWith(prev) || next.includes(prev)) return next;
  if (prev.startsWith(next) || prev.includes(next)) return prev;

  const maxOverlap = Math.min(prev.length, next.length);
  for (let i = maxOverlap; i > 0; i--) {
    if (prev.slice(-i) === next.slice(0, i)) {
      return `${prev}${next.slice(i)}`.trim();
    }
  }

  return `${prev} ${next}`.replace(/\s+/g, ' ').trim();
}

export class GeminiLiveBridge extends EventEmitter {
  private session: GeminiSession | null = null;
  private tFirstChunkStart: number | null = null;
  private conversationId: string = '';
  private assistantId: AssistantId = 'hermes';
  private assistantProfile: AssistantProfile = assistantProfiles.hermes;
  private lastResumeHandle: string | null = null;
  private reconnectCount = 0;
  private options: BridgeOptions | null = null;
  private _closed = false;

  // Transcript accumulators — these accumulate the FULL text per turn
  private inputTranscriptAcc = '';
  private outputTranscriptAcc = '';

  async connect(options: BridgeOptions): Promise<void> {
    if (!config.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY ausente.');
    }

    this.options = options;
    this.assistantId = options.assistantId;
    this.assistantProfile = getAssistantProfile(options.assistantId);
    this.conversationId = options.conversationId;
    this._closed = false;

    const { GoogleGenAI, Modality, Type } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });

    const toolDecls = this.assistantProfile.toolDeclarations.map((t) => ({
      ...t,
      parameters: t.parameters
        ? {
            ...t.parameters,
            type: Type.OBJECT,
            properties: Object.fromEntries(
              Object.entries(t.parameters.properties).map(([k, v]) => {
                const prop = v as { type?: string; description?: string };
                return [k, { ...prop, type: prop.type === 'string' ? Type.STRING : Type.STRING }];
              }),
            ),
          }
        : undefined,
    }));

    let systemText = this.assistantProfile.buildSystemInstruction();
    if (options.previousContext) {
      systemText += `\n\n## Contexto da conversa anterior\n${options.previousContext}`;
    }

    const sessionConfig: Record<string, unknown> = {
      responseModalities: [Modality.AUDIO],
      systemInstruction: { parts: [{ text: systemText }] },
      speechConfig: {
        languageCode: 'pt-BR',
        voiceConfig: { prebuiltVoiceConfig: { voiceName: this.assistantProfile.voiceName } },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      tools: [{ functionDeclarations: toolDecls }],
    };

    if (options.resumeHandle) {
      (sessionConfig as any).sessionResumption = { handle: options.resumeHandle };
      logger.info({ handle: options.resumeHandle.slice(0, 12) }, 'Resuming Gemini session');
    }

    this.session = await ai.live.connect({
      model: config.GEMINI_MODEL,
      config: sessionConfig,
      callbacks: {
        onopen: () => {
          this.reconnectCount = 0;
          this.emit('ready');
        },
        onmessage: (message: AnyMessage) => this.handleMessage(message),
        onerror: (err: { message?: string }) => {
          this.emit('error', err?.message || 'Erro na conexão com Gemini Live');
        },
        onclose: (event: { code?: number; reason?: string }) => {
          this.session = null;
          if (this._closed) return;

          if (this.lastResumeHandle && this.reconnectCount < 5) {
            this.reconnectCount++;
            logger.info(
              { attempt: this.reconnectCount, handle: this.lastResumeHandle.slice(0, 12) },
              'Auto-reconnecting Gemini session',
            );
            this.emit('reconnecting', this.reconnectCount);
            const reconnectOpts: BridgeOptions = {
              ...this.options!,
              resumeHandle: this.lastResumeHandle,
            };
            setTimeout(() => {
              this.connect(reconnectOpts).catch((err) => {
                logger.error({ err }, 'Reconnect failed');
                this.emit('error', 'Reconexão falhou.');
              });
            }, 1000 * this.reconnectCount);
            return;
          }

          if (event?.code && event.code !== 1000) {
            this.emit(
              'error',
              `Conexão encerrada (${event.code})${event.reason ? `: ${event.reason}` : ''}`,
            );
          }
        },
      },
    });
  }

  sendAudioChunk(base64Pcm16: string): void {
    if (!this.session) return;
    if (this.tFirstChunkStart === null) this.tFirstChunkStart = Date.now();
    this.session.sendRealtimeInput({
      audio: { mimeType: 'audio/pcm;rate=16000', data: base64Pcm16 },
    });
  }

  endUserTurn(): void {
    if (!this.session) return;
    try { this.session.sendRealtimeInput({ audioStreamEnd: true }); } catch { /* */ }
  }

  sendContext(payload: { text?: string; attachments?: SupplementalAttachment[] }): void {
    if (!this.session) return;

    const parts: Array<Record<string, unknown>> = [];
    const text = payload.text?.trim();

    if (text) {
      parts.push({ text: `Contexto adicional enviado pelo Robson no chat do app:\n${text}` });
    }

    for (const attachment of payload.attachments ?? []) {
      parts.push({
        text: `Arquivo anexado pelo Robson: ${attachment.name} (${attachment.mimeType}). Use isso como contexto da conversa.`,
      });
      parts.push({
        inlineData: {
          mimeType: attachment.mimeType || 'application/octet-stream',
          data: attachment.data,
        },
      });
    }

    if (parts.length === 0) return;

    this.session.sendClientContent({
      turns: [{ role: 'user', parts }],
      turnComplete: false,
    });
  }

  interrupt(): void {
    this.outputTranscriptAcc = '';
  }

  close(): void {
    this._closed = true;
    try { this.session?.close(); } catch { /* */ }
    this.session = null;
    this.tFirstChunkStart = null;
  }

  get resumeHandle(): string | null {
    return this.lastResumeHandle;
  }

  private async handleMessage(message: AnyMessage): Promise<void> {
    // Track session resumption handles
    if (message.sessionResumptionUpdate?.newHandle) {
      this.lastResumeHandle = message.sessionResumptionUpdate.newHandle;
    }

    // Handle function calls
    if (message.toolCall?.functionCalls) {
      await this.handleToolCalls(message.toolCall.functionCalls);
      return;
    }

    const content = message.serverContent;
    if (!content) return;

    // Input transcription — keep the longest version seen (API may send cumulative or incremental)
    const maybeInputTx = content.inputTranscription?.text;
    if (maybeInputTx) {
      this.inputTranscriptAcc = mergeTranscript(this.inputTranscriptAcc, maybeInputTx);
      this.emit('partialText', `🎤 ${this.inputTranscriptAcc}`);
    }

    // Output transcription — keep the longest version seen
    const maybeOutputTx = content.outputTranscription?.text;
    if (maybeOutputTx) {
      this.outputTranscriptAcc = mergeTranscript(this.outputTranscriptAcc, maybeOutputTx);
      this.emit('partialText', `✨ ${this.outputTranscriptAcc}`);
    }

    // Some Gemini Live responses may carry final text in modelTurn parts rather than
    // progressively in outputTranscription. Capture any text parts and accumulate them.
    const modelTurnParts = content.modelTurn?.parts ?? [];
    for (const part of modelTurnParts) {
      if (typeof part?.text === 'string' && part.text.trim()) {
        const candidate = part.text.trim();
        this.outputTranscriptAcc = mergeTranscript(this.outputTranscriptAcc, candidate);
        this.emit('partialText', `✨ ${this.outputTranscriptAcc}`);
      }
    }

    if (content.interrupted) {
      this.emit('interrupted');
      this.outputTranscriptAcc = '';
    }

    const parts = modelTurnParts;
    for (const part of parts) {
      if (part.functionCall) {
        const fc = part.functionCall;
        await this.handleToolCalls([{ name: fc.name, args: fc.args || {}, id: fc.id || `fc-${Date.now()}` }]);
        continue;
      }
      if (part.inlineData?.data) {
        if (this.tFirstChunkStart !== null) {
          this.emit('metrics', Date.now() - this.tFirstChunkStart);
          this.tFirstChunkStart = null;
        }
        this.emit('audio', part.inlineData.data, part.inlineData.mimeType ?? 'audio/pcm;rate=24000');
      }
    }

    if (content.turnComplete) {
      // Emit the accumulated transcripts
      const userText = this.inputTranscriptAcc.trim();
      const assistantText = this.outputTranscriptAcc.trim();

      if (userText) {
        this.emit('userTurnComplete', userText);
        this.inputTranscriptAcc = '';
      }
      if (assistantText) {
        this.emit('assistantTurnComplete', assistantText);
        this.outputTranscriptAcc = '';
      }

      this.emit('partialText', ''); // clear partial
    }
  }

  /**
   * Send a keep-alive ping to prevent the Gemini Live session from
   * closing due to inactivity while a long tool call is in progress.
   * We send an empty sendClientContent which keeps the WS alive.
   */
  private startKeepAlive(): NodeJS.Timeout {
    return setInterval(() => {
      if (!this.session) return;
      try {
        // Send minimal client content to keep WebSocket alive
        this.session.sendClientContent({ turns: [] });
        logger.debug('Keep-alive ping sent');
      } catch {
        // Session may have closed
      }
    }, 8000); // every 8 seconds
  }

  private async handleToolCalls(
    calls: Array<{ name: string; args: Record<string, unknown>; id: string }>,
  ): Promise<void> {
    if (!this.session) return;

    // Start keep-alive to prevent session timeout during long tool calls
    const keepAlive = this.startKeepAlive();

    try {
      const responses: Array<{ id: string; name: string; response: { result: string } }> = [];
      for (const call of calls) {
        logger.info({ tool: call.name }, 'Tool call received');
        this.emit('toolCallStart', call.name);
        const result = await executeAssistantTool(
          this.assistantId,
          call.name,
          call.args,
          this.conversationId,
        );
        logger.info({ tool: call.name, resultLen: result.length }, 'Tool call completed');
        responses.push({ id: call.id, name: call.name, response: { result } });
      }

      if (!this.session) {
        logger.warn('Session closed during tool execution — cannot send tool response');
        return;
      }

      this.session.sendToolResponse({ functionResponses: responses });
    } catch (err) {
      logger.error({ err }, 'Failed to send tool response');
    } finally {
      clearInterval(keepAlive);
    }
  }
}
