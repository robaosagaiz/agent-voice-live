import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromEnv = z.preprocess((value) => {
  if (typeof value === 'string') {
    return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
  }
  return value;
}, z.boolean());

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8788),
  HOST: z.string().default('0.0.0.0'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-live-2.5-flash-preview'),
  GEMINI_VOICE_NAME: z.string().default('Charon'),
  LOLA_GEMINI_VOICE_NAME: z.string().default('Aoede'),
  ALLOWED_ORIGIN: z.string().optional(),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  HERMES_BACKEND: z.enum(['cli', 'api']).default('cli'),
  HERMES_CLI: z.string().default('hermes'),
  HERMES_SOURCE: z.string().default('agent-voice-live'),
  HERMES_MAX_TURNS: z.coerce.number().int().positive().default(90),
  HERMES_TIMEOUT_MS: z.coerce.number().int().positive().default(300000),
  HERMES_CLI_YOLO: booleanFromEnv.default(false),
  HERMES_API_URL: z.string().url().default('http://127.0.0.1:8642/v1'),
  HERMES_API_KEY: z.string().optional(),
  HERMES_MODEL: z.string().default('hermes-agent'),
});

export const config = envSchema.parse(process.env);
