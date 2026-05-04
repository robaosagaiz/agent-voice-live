/**
 * OpenClaw Session Bridge.
 * Maintains a persistent OpenClaw session per voice conversation,
 * so all tool calls within the same conversation share context.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger';

const OPENCLAW_URL = process.env.OPENCLAW_URL || 'http://127.0.0.1:18789';
const OPENCLAW_MODEL = process.env.OPENCLAW_MODEL || 'openclaw';

let _cachedToken: string | null = null;

async function getGatewayToken(): Promise<string> {
  if (_cachedToken) return _cachedToken;

  if (process.env.OPENCLAW_TOKEN) {
    _cachedToken = process.env.OPENCLAW_TOKEN;
    return _cachedToken;
  }

  if (process.env.OPENCLAW_AUTH_B64) {
    try {
      const raw = Buffer.from(process.env.OPENCLAW_AUTH_B64, 'base64').toString('utf-8');
      const parsed = JSON.parse(raw);
      _cachedToken = parsed?.gateway?.auth?.token || parsed?.token || '';
      return _cachedToken!;
    } catch {
      return '';
    }
  }

  try {
    const raw = await fs.readFile(
      path.join(process.env.HOME || '/Users/lolaclawdbot', '.openclaw/openclaw.json'),
      'utf-8',
    );
    const parsed = JSON.parse(raw);
    _cachedToken = parsed?.gateway?.auth?.token || '';
    return _cachedToken!;
  } catch {
    return '';
  }
}

/**
 * Manages a persistent conversation with OpenClaw.
 * Each instance accumulates message history so the Lola "remembers"
 * the full voice conversation context.
 */
export class OpenClawSession {
  private messages: Array<{ role: string; content: string }> = [];
  private sessionLabel: string;

  constructor(conversationId: string) {
    this.sessionLabel = `voice-${conversationId}`;
    // System prompt
    this.messages.push({
      role: 'system',
      content: `Você é a Lola respondendo a consultas vindas da sua interface de voz (Lola Voice Live).
O Robson está conversando por voz em tempo real. Esta é uma sessão contínua — você mantém contexto de tudo que foi discutido nesta conversa.

REGRAS:
- Responda de forma CONCISA (máx 3-4 frases) pois será lido em voz alta pelo Gemini.
- Vá direto ao ponto. Sem markdown, sem listas longas.
- Se precisar usar ferramentas (memória, planilhas, exec), use normalmente.
- Se for uma ação (criar lembrete, enviar mensagem), execute e confirme brevemente.
- Fale como a Lola: natural, simpática, objetiva.
- Você está numa conversa contínua — referencie o que já foi discutido quando relevante.`,
    });
  }

  addContext(context: string): void {
    const trimmed = context.trim();
    if (!trimmed) return;

    this.messages.push({
      role: 'user',
      content: `[Via chat/anexo no app] ${trimmed}`,
    });

    this.trimHistory();
  }

  /**
   * Send a message and get a response, maintaining full conversation history.
   */
  async chat(userMessage: string): Promise<string> {
    const token = await getGatewayToken();
    if (!token) {
      return 'Não consegui conectar com a Lola real (token não encontrado).';
    }

    // Add user message to history
    this.messages.push({
      role: 'user',
      content: `[Via Voz] ${userMessage}`,
    });

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 300000); // 5 minutes — Robson may request complex tasks

      const res = await fetch(`${OPENCLAW_URL}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model: OPENCLAW_MODEL,
          messages: this.messages,
          max_tokens: 1000,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (!res.ok) {
        const errText = await res.text();
        logger.error({ status: res.status, model: OPENCLAW_MODEL, body: errText }, 'OpenClaw error');
        // Remove the failed user message so we don't pollute history
        this.messages.pop();
        return `Erro ao consultar a Lola (${res.status}).`;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };

      const reply = data.choices?.[0]?.message?.content?.trim() || 'Sem resposta.';

      // Add assistant response to history
      this.messages.push({ role: 'assistant', content: reply });

      this.trimHistory();

      logger.info(
        { session: this.sessionLabel, msgCount: this.messages.length, replyLen: reply.length },
        'OpenClaw session reply',
      );

      return reply;
    } catch (err) {
      this.messages.pop(); // Remove failed user message
      if (err instanceof Error && err.name === 'AbortError') {
        return 'A Lola demorou demais. Tenta de novo.';
      }
      throw err;
    }
  }

  /** Get message count for debugging */
  get messageCount(): number {
    return this.messages.length;
  }

  private trimHistory(): void {
    if (this.messages.length > 31) {
      const system = this.messages[0];
      this.messages = [system, ...this.messages.slice(-30)];
    }
  }
}
