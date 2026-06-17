import type { Collection } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';

import type { Env } from '../src/config/env.js';
import type { ApiKeyDocument, MongoStore, RunDocument, UsageDailyDocument } from '../src/db/mongo.js';
import { buildApp } from '../src/http/app.js';
import type { AiProvider } from '../src/providers/types.js';
import { ProviderError } from '../src/providers/types.js';
import { hashApiKey } from '../src/utils/crypto.js';
import { MemoryCollection } from './fakes.js';

const env: Env = {
  NODE_ENV: 'test',
  PORT: 4007,
  HOST: '0.0.0.0',
  MONGODB_URI: 'mongodb://localhost:27017/genai-test',
  GENAI_API_KEY_PEPPER: 'test-pepper',
  OPENCODE_DEFAULT_MODEL: 'google/gemini-2.5-flash',
  OPENCODE_WORKDIR: '/tmp/genai-test',
  OPENCODE_SERVER_ENABLED: true,
  OPENCODE_SERVER_HOST: '127.0.0.1',
  OPENCODE_SERVER_PORT: 4096,
  OPENCODE_SERVER_URL: 'http://127.0.0.1:4096',
  OPENCODE_SERVER_START_TIMEOUT_MS: 15_000,
  REQUEST_TIMEOUT_MS: 120_000,
  MAX_CONCURRENCY: 1,
  MAX_PROMPT_CHARS: 1000,
  LOG_PREVIEW_CHARS: 20,
  BODY_LIMIT_BYTES: 1_048_576,
};

describe('app', () => {
  it('generates text with the default model and stores metadata only', async () => {
    const apiKey = 'genai_test_key';
    const apiKeys = new MemoryCollection<ApiKeyDocument>([
      {
        appId: 'planika',
        name: 'Planika',
        enabled: true,
        keyHash: hashApiKey(apiKey, env.GENAI_API_KEY_PEPPER),
        createdAt: new Date(),
      },
    ]);
    const runs = new MemoryCollection<RunDocument>();
    const usageDaily = new MemoryCollection<UsageDailyDocument>();
    const provider: AiProvider = {
      generate: vi.fn(async () => ({
        text: 'generated answer',
        usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
        costUsd: 0.00123,
        opencodeSessionId: 'ses_1',
      })),
    };
    const app = buildApp({ env, store: createStore(apiKeys, runs, usageDaily), provider });

    const response = await app.inject({
      method: 'POST',
      url: '/generate',
      headers: { authorization: `Bearer ${apiKey}` },
      payload: {
        prompt: 'hello world',
        metadata: { app: 'planika', feature: 'test' },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      model: env.OPENCODE_DEFAULT_MODEL,
      text: 'generated answer',
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      costUsd: 0.00123,
    });
    expect(provider.generate).toHaveBeenCalledWith({
      prompt: 'hello world',
      system: undefined,
      model: env.OPENCODE_DEFAULT_MODEL,
      temperature: undefined,
      maxOutputTokens: undefined,
    });
    expect(runs.documents).toHaveLength(1);
    expect(runs.documents[0]).toMatchObject({
      appId: 'planika',
      status: 'completed',
      inputPreview: 'GENAI EXECUTION GUAR',
      outputPreview: 'generated answer',
      costUsd: 0.00123,
      metadata: { app: 'planika', feature: 'test' },
    });
    expect(runs.documents[0].inputHash).toBeTypeOf('string');
    expect(runs.documents[0].outputHash).toBeTypeOf('string');
    expect(usageDaily.documents[0]).toMatchObject({
      appId: 'planika',
      model: env.OPENCODE_DEFAULT_MODEL,
      requests: 1,
      successes: 1,
      failures: 0,
      costUsd: 0.00123,
    });

    await app.close();
  });

  it('rejects requests without an API key', async () => {
    const app = buildApp({
      env,
      store: createStore(new MemoryCollection<ApiKeyDocument>(), new MemoryCollection<RunDocument>(), new MemoryCollection<UsageDailyDocument>()),
      provider: createProvider(),
    });

    const response = await app.inject({
      method: 'POST',
      url: '/generate',
      payload: { prompt: 'hello' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });

    await app.close();
  });

  it('rejects prompts above the configured size limit', async () => {
    const apiKey = 'genai_test_key';
    const smallEnv = { ...env, MAX_PROMPT_CHARS: 3 };
    const app = buildApp({
      env: smallEnv,
      store: createStore(
        new MemoryCollection<ApiKeyDocument>([
          {
            appId: 'planika',
            name: 'Planika',
            enabled: true,
            keyHash: hashApiKey(apiKey, env.GENAI_API_KEY_PEPPER),
            createdAt: new Date(),
          },
        ]),
        new MemoryCollection<RunDocument>(),
        new MemoryCollection<UsageDailyDocument>(),
      ),
      provider: createProvider(),
    });

    const response = await app.inject({
      method: 'POST',
      url: '/generate',
      headers: { authorization: `Bearer ${apiKey}` },
      payload: { prompt: 'too long' },
    });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ error: { code: 'PROMPT_TOO_LARGE' } });

    await app.close();
  });

  it('normalizes provider failures', async () => {
    const apiKey = 'genai_test_key';
    const provider: AiProvider = {
      generate: vi.fn(async () => {
        throw new ProviderError('The AI request timed out.', 'OPENCODE_TIMEOUT');
      }),
    };
    const runs = new MemoryCollection<RunDocument>();
    const app = buildApp({
      env,
      store: createStore(
        new MemoryCollection<ApiKeyDocument>([
          {
            appId: 'planika',
            name: 'Planika',
            enabled: true,
            keyHash: hashApiKey(apiKey, env.GENAI_API_KEY_PEPPER),
            createdAt: new Date(),
          },
        ]),
        runs,
        new MemoryCollection<UsageDailyDocument>(),
      ),
      provider,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/generate',
      headers: { authorization: `Bearer ${apiKey}` },
      payload: { prompt: 'hello' },
    });

    expect(response.statusCode).toBe(504);
    expect(response.json()).toMatchObject({ error: { code: 'OPENCODE_TIMEOUT' } });
    expect(runs.documents[0]).toMatchObject({ status: 'failed', errorCode: 'OPENCODE_TIMEOUT' });

    await app.close();
  });

  it('reports healthy opencode serve status', async () => {
    const app = buildApp({
      env,
      store: createStore(new MemoryCollection<ApiKeyDocument>(), new MemoryCollection<RunDocument>(), new MemoryCollection<UsageDailyDocument>()),
      provider: createProvider(),
      opencodeHealth: {
        url: env.OPENCODE_SERVER_URL,
        isHealthy: () => true,
      },
    });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      opencode: { serve: true, url: env.OPENCODE_SERVER_URL },
    });

    await app.close();
  });

  it('reports unhealthy opencode serve status', async () => {
    const app = buildApp({
      env,
      store: createStore(new MemoryCollection<ApiKeyDocument>(), new MemoryCollection<RunDocument>(), new MemoryCollection<UsageDailyDocument>()),
      provider: createProvider(),
      opencodeHealth: {
        url: env.OPENCODE_SERVER_URL,
        isHealthy: () => false,
      },
    });

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      ok: false,
      opencode: { serve: false, url: env.OPENCODE_SERVER_URL },
    });

    await app.close();
  });
});

function createProvider(): AiProvider {
  return {
    generate: async () => ({
      text: 'ok',
      usage: { inputTokens: null, outputTokens: null, totalTokens: null },
      costUsd: null,
    }),
  };
}

function createStore(
  apiKeys: MemoryCollection<ApiKeyDocument>,
  runs: MemoryCollection<RunDocument>,
  usageDaily: MemoryCollection<UsageDailyDocument>,
): MongoStore {
  return {
    apiKeys: apiKeys as unknown as Collection<ApiKeyDocument>,
    runs: runs as unknown as Collection<RunDocument>,
    usageDaily: usageDaily as unknown as Collection<UsageDailyDocument>,
  } as MongoStore;
}
