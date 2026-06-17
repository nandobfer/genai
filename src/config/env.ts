import { z } from 'zod';

const booleanFromEnv = z.preprocess((value) => {
  if (typeof value !== 'string') {
    return value;
  }

  if (['true', '1', 'yes', 'on'].includes(value.toLowerCase())) {
    return true;
  }

  if (['false', '0', 'no', 'off'].includes(value.toLowerCase())) {
    return false;
  }

  return value;
}, z.boolean());

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(4007),
  HOST: z.string().default('0.0.0.0'),
  MONGODB_URI: z.string().min(1).default('mongodb://mongodb:27017/genai'),
  GENAI_API_KEY_PEPPER: z.string().min(8).default('change-me'),
  OPENCODE_DEFAULT_MODEL: z.string().min(1).default('google/gemini-2.5-flash'),
  OPENCODE_WORKDIR: z.string().min(1).default('/app/workdir'),
  OPENCODE_SERVER_ENABLED: booleanFromEnv.default(true),
  OPENCODE_SERVER_HOST: z.string().min(1).default('127.0.0.1'),
  OPENCODE_SERVER_PORT: z.coerce.number().int().positive().default(4096),
  OPENCODE_SERVER_URL: z.string().url().default('http://127.0.0.1:4096'),
  OPENCODE_SERVER_START_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  MAX_CONCURRENCY: z.coerce.number().int().positive().default(1),
  MAX_PROMPT_CHARS: z.coerce.number().int().positive().default(50_000),
  LOG_PREVIEW_CHARS: z.coerce.number().int().nonnegative().default(500),
  BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(source);
}
