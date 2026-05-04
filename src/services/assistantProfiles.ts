import { config } from '../config';
import { buildHermesSystemInstruction } from './hermesContext';
import {
  hermesToolDeclarations,
  executeTool as executeHermesTool,
  attachContextToSession as attachHermesContext,
  destroySession as destroyHermesSession,
} from './hermesTools';
import { buildLolaSystemInstruction } from './lolaContext';
import {
  lolaToolDeclarations,
  executeTool as executeLolaTool,
  attachContextToSession as attachLolaContext,
  destroySession as destroyLolaSession,
} from './lolaTools';

export type AssistantId = 'lola' | 'hermes';

export interface AssistantProfile {
  id: AssistantId;
  title: string;
  shortLabel: string;
  assistantLabel: string;
  userLabel: string;
  tagline: string;
  theme: 'lola' | 'hermes';
  voiceName: string;
  buildSystemInstruction: () => string;
  toolDeclarations: Array<{
    name: string;
    description: string;
    parameters?: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  }>;
  executeTool: (name: string, args: Record<string, unknown>, conversationId?: string) => Promise<string>;
  attachContextToSession: (conversationId: string, context: string) => void;
  destroySession: (conversationId: string) => void;
}

export const assistantProfiles: Record<AssistantId, AssistantProfile> = {
  lola: {
    id: 'lola',
    title: 'Lola Voice Live',
    shortLabel: 'Lola',
    assistantLabel: 'Lola',
    userLabel: 'Robson',
    tagline: 'Assistente pessoal/profissional via OpenClaw',
    theme: 'lola',
    voiceName: config.LOLA_GEMINI_VOICE_NAME,
    buildSystemInstruction: buildLolaSystemInstruction,
    toolDeclarations: lolaToolDeclarations,
    executeTool: executeLolaTool,
    attachContextToSession: attachLolaContext,
    destroySession: destroyLolaSession,
  },
  hermes: {
    id: 'hermes',
    title: 'Hermes Voice Live',
    shortLabel: 'H!',
    assistantLabel: 'H!',
    userLabel: 'Robson',
    tagline: 'Hermes com memória, ferramentas e raciocínio completo',
    theme: 'hermes',
    voiceName: config.GEMINI_VOICE_NAME,
    buildSystemInstruction: buildHermesSystemInstruction,
    toolDeclarations: hermesToolDeclarations,
    executeTool: executeHermesTool,
    attachContextToSession: attachHermesContext,
    destroySession: destroyHermesSession,
  },
};

export function parseAssistantId(value: unknown): AssistantId {
  return value === 'lola' ? 'lola' : 'hermes';
}

export function getAssistantProfile(value: unknown): AssistantProfile {
  return assistantProfiles[parseAssistantId(value)];
}

export function assistantSessionKey(assistantId: AssistantId, conversationId: string): string {
  return `${assistantId}:${conversationId}`;
}

export async function executeAssistantTool(
  assistantId: AssistantId,
  name: string,
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<string> {
  return assistantProfiles[assistantId].executeTool(name, args, conversationId);
}
