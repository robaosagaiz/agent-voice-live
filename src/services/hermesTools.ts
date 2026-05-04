/**
 * Tool definitions and execution for Hermes Voice Live.
 * Maintains one Hermes backend session per voice conversation.
 */
import { logger } from '../utils/logger';
import { HermesSession } from './hermesBridge';

const activeSessions = new Map<string, HermesSession>();

export function getOrCreateSession(conversationId: string): HermesSession {
  let session = activeSessions.get(conversationId);
  if (!session) {
    session = new HermesSession(conversationId);
    activeSessions.set(conversationId, session);
    logger.info({ conversationId }, 'Created new Hermes session');
  }
  return session;
}

export function destroySession(conversationId: string): void {
  activeSessions.delete(conversationId);
  logger.info({ conversationId }, 'Destroyed Hermes session');
}

export function attachContextToSession(conversationId: string, context: string): void {
  const session = getOrCreateSession(conversationId);
  session.addContext(context);
  logger.info({ conversationId, contextLen: context.length }, 'Attached context to Hermes session');
}

export const hermesToolDeclarations = [
  {
    name: 'consultar_hermes',
    description:
      'Consulta o Hermes real para obter contexto, memória, raciocínio, ferramentas e ações. Use quando Robson perguntar sobre projetos, decisões, arquivos, estado atual, código, pesquisa, agenda, mensagens, tarefas acionáveis ou qualquer assunto incerto.',
    parameters: {
      type: 'object' as const,
      properties: {
        pergunta: {
          type: 'string',
          description:
            'Pergunta ou pedido do Robson em linguagem natural, com o contexto relevante da conversa.',
        },
      },
      required: ['pergunta'],
    },
  },
];

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<string> {
  logger.info({ tool: name, conversationId }, 'Executing Hermes tool');

  try {
    if (name !== 'consultar_hermes') {
      return `Ferramenta "${name}" não encontrada.`;
    }

    if (!conversationId) {
      return 'Não consegui consultar Hermes porque a conversa não foi identificada.';
    }

    const pergunta = typeof args.pergunta === 'string' ? args.pergunta.trim() : '';
    if (!pergunta) {
      return 'Não consegui consultar Hermes porque a pergunta veio vazia.';
    }

    const session = getOrCreateSession(conversationId);
    return await session.chat(pergunta);
  } catch (err) {
    logger.error({ tool: name, err }, 'Hermes tool execution failed');
    return 'Não consegui consultar Hermes agora. Tenta de novo em instantes.';
  }
}
