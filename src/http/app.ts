import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

import { createApiKeyAuthenticator } from '../auth/api-key.js';
import type { Env } from '../config/env.js';
import type { MongoStore } from '../db/mongo.js';
import { OpencodeProvider } from '../providers/opencode.js';
import type { AiProvider } from '../providers/types.js';
import { ConcurrencyQueue } from '../queue/concurrency.js';
import { generateBodySchema, GenAiError, RunsService } from '../runs/service.js';

type OpencodeHealth = {
  url: string;
  isHealthy: () => Promise<boolean> | boolean;
};

export function buildApp(options: {
  env: Env;
  store: MongoStore;
  provider?: AiProvider;
  queue?: ConcurrencyQueue;
  opencodeHealth?: OpencodeHealth;
}): FastifyInstance {
  const app = Fastify({
    logger: options.env.NODE_ENV !== 'test',
    bodyLimit: options.env.BODY_LIMIT_BYTES,
  });

  const provider =
    options.provider ??
    new OpencodeProvider({
      cwd: options.env.OPENCODE_WORKDIR,
      timeoutMs: options.env.REQUEST_TIMEOUT_MS,
      serverUrl: options.env.OPENCODE_SERVER_ENABLED ? options.env.OPENCODE_SERVER_URL : undefined,
    });
  const queue = options.queue ?? new ConcurrencyQueue(options.env.MAX_CONCURRENCY);
  const runsService = new RunsService({
    env: options.env,
    provider,
    queue,
    runs: options.store.runs,
    usageDaily: options.store.usageDaily,
  });
  const authenticate = createApiKeyAuthenticator({
    apiKeys: options.store.apiKeys,
    pepper: options.env.GENAI_API_KEY_PEPPER,
  });

  app.register(helmet);
  app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  app.get('/health', async (request, reply) => {
    if (!options.opencodeHealth) {
      return { ok: true, opencode: { serve: false } };
    }

    const healthy = await options.opencodeHealth.isHealthy();
    const body = {
      ok: healthy,
      opencode: {
        serve: healthy,
        url: options.opencodeHealth.url,
      },
    };

    if (!healthy) {
      return reply.code(503).send(body);
    }

    return body;
  });

  app.get('/queue', async () => queue.size());

  app.post('/generate', { preHandler: authenticate }, async (request, reply) => {
    const body = generateBodySchema.parse(request.body);
    const auth = request.appAuth;

    if (!auth) {
      return reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Missing authenticated app context.',
        },
      });
    }

    const response = await runsService.generate({
      body,
      appId: auth.appId,
      allowedModels: auth.allowedModels,
    });

    return reply.send(response);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request payload.',
          details: error.issues,
        },
      });
    }

    if (error instanceof GenAiError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: error.requestId,
        },
      });
    }

    request.log.error(error);
    return reply.code(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error.',
      },
    });
  });

  return app;
}
