/**
 * Tool definitions and execution for Lola Voice Live.
 * Uses persistent OpenClaw sessions per conversation.
 */
import fs from 'node:fs/promises';
import { logger } from '../utils/logger';
import { OpenClawSession } from './openclawBridge';

const WORKSPACE = process.env.LOLA_WORKSPACE || '/Users/lolaclawdbot/lola';

/** Active OpenClaw sessions keyed by conversationId */
const activeSessions = new Map<string, OpenClawSession>();

/** Get or create an OpenClaw session for a conversation */
export function getOrCreateSession(conversationId: string): OpenClawSession {
  let session = activeSessions.get(conversationId);
  if (!session) {
    session = new OpenClawSession(conversationId);
    activeSessions.set(conversationId, session);
    logger.info({ conversationId }, 'Created new OpenClaw session');
  }
  return session;
}

/** Clean up session when conversation ends */
export function destroySession(conversationId: string): void {
  activeSessions.delete(conversationId);
  logger.info({ conversationId }, 'Destroyed OpenClaw session');
}

export function attachContextToSession(conversationId: string, context: string): void {
  const session = getOrCreateSession(conversationId);
  session.addContext(context);
  logger.info({ conversationId, contextLen: context.length }, 'Attached context to OpenClaw session');
}

/** Tool declarations for Gemini Live function calling */
export const lolaToolDeclarations = [
  {
    name: 'consultar_lola',
    description:
      'Consulta a Lola real via OpenClaw para obter respostas completas sobre qualquer assunto. Use esta ferramenta quando: (1) Robson fizer uma pergunta complexa que precisa de raciocínio, (2) pedir para fazer algo (criar lembrete, consultar dados, executar ação), (3) perguntar sobre status de projetos, decisões passadas, ou qualquer coisa que precise da memória e capacidade completa da Lola. A Lola real mantém contexto de toda esta conversa, então se algo já foi discutido, ela sabe.',
    parameters: {
      type: 'object' as const,
      properties: {
        pergunta: {
          type: 'string',
          description:
            'A pergunta ou pedido do Robson, formulado de forma clara. Inclua contexto relevante da conversa.',
        },
      },
      required: ['pergunta'],
    },
  },
  {
    name: 'consultar_notas_hoje',
    description:
      'Lê as notas do dia atual rapidamente (memory/YYYY-MM-DD.md). Use para um resumo rápido do dia sem precisar chamar a Lola completa.',
    parameters: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'checar_estoque',
    description:
      'Consulta rápida do estoque da clínica (injetáveis e materiais críticos).',
    parameters: {
      type: 'object' as const,
      properties: {},
    },
  },
];

/** Execute a tool call. conversationId is injected by the bridge. */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<string> {
  logger.info({ tool: name, args, conversationId }, 'Executing tool');

  try {
    switch (name) {
      case 'consultar_lola': {
        if (!conversationId) {
          return 'Erro: conversationId não fornecido.';
        }
        const session = getOrCreateSession(conversationId);
        return await session.chat(args.pergunta as string);
      }

      case 'consultar_notas_hoje':
        return await consultarNotasHoje();

      case 'checar_estoque':
        return await checarEstoque();

      default:
        return `Ferramenta "${name}" não encontrada.`;
    }
  } catch (err) {
    logger.error({ tool: name, err }, 'Tool execution failed');
    return `Erro ao executar ${name}: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function consultarNotasHoje(): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const content = await fs.readFile(`${WORKSPACE}/memory/${today}.md`, 'utf-8');
    return content.slice(0, 2000);
  } catch {
    return `Não encontrei notas para hoje (${today}).`;
  }
}

async function checarEstoque(): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const notes = await fs.readFile(`${WORKSPACE}/memory/${today}.md`, 'utf-8');
    const estoqueMatch = notes.match(/##[^#]*Estoque[\s\S]*?(?=\n## |\n\*Criado|$)/i);
    if (estoqueMatch) return estoqueMatch[0].slice(0, 1500);
  } catch { /* no daily notes */ }

  try {
    const mem = await fs.readFile(`${WORKSPACE}/MEMORY.md`, 'utf-8');
    const match = mem.match(/## Estoque[\s\S]*?(?=\n## |$)/i);
    if (match) return match[0].slice(0, 800);
  } catch { /* ignore */ }

  return 'Não consegui acessar dados de estoque agora.';
}
