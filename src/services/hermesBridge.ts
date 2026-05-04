/**
 * Hermes backend bridge.
 * Defaults to the Hermes CLI and optionally supports an OpenAI-compatible API.
 */
import { spawn } from 'node:child_process';
import { config } from '../config';
import { logger } from '../utils/logger';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface CommandResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const SESSION_ID_RE = /(?:^|\n)\s*session_id:\s*([^\s]+)/i;

export class HermesSession {
  private readonly conversationId: string;
  private readonly messages: ChatMessage[] = [];
  private readonly contextSnippets: string[] = [];
  private sessionId: string | null = null;

  constructor(conversationId: string) {
    this.conversationId = conversationId;
    this.messages.push({
      role: 'system',
      content: [
        'Robson está falando pelo Hermes Voice Live.',
        'As respostas serão faladas em voz alta, então seja conciso, natural e direto, salvo quando ele pedir detalhe.',
        'Preserve o comportamento normal do Hermes, incluindo memória, ferramentas e ações quando forem necessárias.',
        'Nunca exponha tokens, chaves, IDs internos, logs brutos ou segredos.',
      ].join(' '),
    });
  }

  get hermesSessionId(): string | null {
    return this.sessionId;
  }

  addContext(context: string): void {
    const trimmed = context.trim();
    if (!trimmed) return;

    this.contextSnippets.push(trimmed);
    while (this.contextSnippets.length > 8) this.contextSnippets.shift();
  }

  async chat(userMessage: string): Promise<string> {
    const prompt = this.buildPrompt(userMessage);

    if (config.HERMES_BACKEND === 'api') {
      return this.chatViaApi(prompt);
    }

    return this.chatViaCli(prompt);
  }

  private buildPrompt(userMessage: string): string {
    const parts = [
      'Robson está falando pelo Hermes Voice Live.',
      'A resposta voltará para voz: seja conciso, natural e direto, salvo se ele pedir detalhes.',
      'Preserve o comportamento normal do Hermes, incluindo memória, ferramentas e ações quando forem necessárias.',
      'Não exponha tokens, chaves, IDs internos, logs brutos nem segredos.',
    ];

    if (this.contextSnippets.length > 0) {
      parts.push(
        [
          'Contexto adicional anexado nesta conversa:',
          ...this.contextSnippets.map((snippet, index) => `Contexto ${index + 1}:\n${snippet}`),
        ].join('\n\n'),
      );
    }

    parts.push(`Pedido atual do Robson:\n${userMessage}`);
    return parts.join('\n\n');
  }

  private async chatViaCli(prompt: string): Promise<string> {
    const args = [
      'chat',
      '-Q',
      '--source',
      config.HERMES_SOURCE,
      '--max-turns',
      String(config.HERMES_MAX_TURNS),
    ];

    if (config.HERMES_CLI_YOLO) {
      args.push('--yolo');
    }

    if (this.sessionId) {
      args.push('--resume', this.sessionId);
    }

    args.push('-q', prompt);

    logger.info(
      {
        conversationId: this.conversationId,
        backend: 'cli',
        resumed: Boolean(this.sessionId),
      },
      'Calling Hermes CLI',
    );

    const result = await runCommand(config.HERMES_CLI, args, config.HERMES_TIMEOUT_MS);
    const combined = `${result.stdout}\n${result.stderr}`;
    const parsedSessionId = combined.match(SESSION_ID_RE)?.[1];
    if (parsedSessionId) this.sessionId = parsedSessionId;

    if (result.timedOut) {
      logger.warn({ conversationId: this.conversationId }, 'Hermes CLI timed out');
      return 'Hermes demorou demais para responder. Tenta de novo em instantes.';
    }

    if (result.code !== 0) {
      logger.warn(
        {
          conversationId: this.conversationId,
          code: result.code,
          signal: result.signal,
          stderrLen: result.stderr.length,
        },
        'Hermes CLI failed',
      );
      return 'Não consegui consultar Hermes agora. Tenta de novo em instantes.';
    }

    const reply = cleanCliOutput(result.stdout || combined);
    if (!reply) {
      return 'Hermes respondeu sem texto útil agora. Tenta de novo.';
    }

    logger.info(
      {
        conversationId: this.conversationId,
        backend: 'cli',
        resumed: Boolean(this.sessionId),
        replyLen: reply.length,
      },
      'Hermes CLI reply',
    );

    return reply;
  }

  private async chatViaApi(prompt: string): Promise<string> {
    this.messages.push({ role: 'user', content: prompt });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.HERMES_TIMEOUT_MS);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (config.HERMES_API_KEY) {
        headers.Authorization = `Bearer ${config.HERMES_API_KEY}`;
      }

      // The API server belongs to the real H! on Robson's Mac. Reuse a stable
      // Hermes session id per voice conversation so tools, memory and session
      // history continue on the real agent instead of becoming stateless calls.
      if (!this.sessionId) {
        this.sessionId = `agent-voice-live-${this.conversationId}`;
      }
      headers['X-Hermes-Session-Id'] = this.sessionId;

      const res = await fetch(`${config.HERMES_API_URL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.HERMES_MODEL,
          messages: this.messages,
          max_tokens: 1000,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        this.messages.pop();
        logger.warn(
          { conversationId: this.conversationId, status: res.status },
          'Hermes API failed',
        );
        return `Não consegui consultar Hermes agora. O backend respondeu ${res.status}.`;
      }

      const returnedSessionId = res.headers.get('x-hermes-session-id');
      if (returnedSessionId) {
        this.sessionId = returnedSessionId;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const reply = data.choices?.[0]?.message?.content?.trim() || '';

      if (!reply) {
        this.messages.pop();
        return 'Hermes respondeu sem texto útil agora. Tenta de novo.';
      }

      this.messages.push({ role: 'assistant', content: reply });
      this.trimMessages();
      return reply;
    } catch (err) {
      this.messages.pop();
      if (err instanceof Error && err.name === 'AbortError') {
        return 'Hermes demorou demais para responder. Tenta de novo em instantes.';
      }
      logger.error({ conversationId: this.conversationId, err }, 'Hermes API request failed');
      return 'Não consegui consultar Hermes agora. Tenta de novo em instantes.';
    } finally {
      clearTimeout(timeout);
    }
  }

  private trimMessages(): void {
    if (this.messages.length > 31) {
      const system = this.messages[0];
      this.messages.splice(0, this.messages.length, system, ...this.messages.slice(-30));
    }
  }
}

function cleanCliOutput(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      if (/^session_id\s*:/i.test(trimmed)) return false;
      if (/^\[[^\]]+\]\s*(debug|info|warn|error)\b/i.test(trimmed)) return false;
      if (/^(debug|info|warn|error)\b[\s:]/i.test(trimmed)) return false;
      if (/^starting hermes\b/i.test(trimmed)) return false;
      if (/^loaded .*config/i.test(trimmed)) return false;
      if (/^using (model|source|session)\b/i.test(trimmed)) return false;
      return true;
    })
    .join('\n')
    .trim();
}

function runCommand(command: string, args: string[], timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!settled) child.kill('SIGKILL');
      }, 3000).unref();
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });

    child.on('error', (err) => {
      if (settled) return;
      clearTimeout(timeout);
      settled = true;
      resolve({
        code: 1,
        signal: null,
        stdout,
        stderr: `${stderr}\n${err.message}`,
        timedOut,
      });
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      clearTimeout(timeout);
      settled = true;
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}
