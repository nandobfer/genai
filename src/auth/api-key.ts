import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Collection } from 'mongodb';

import type { ApiKeyDocument } from '../db/mongo.js';
import { hashApiKey, safeEqual } from '../utils/crypto.js';

export type AuthenticatedApp = {
  appId: string;
  name: string;
  allowedModels?: string[];
};

declare module 'fastify' {
  interface FastifyRequest {
    appAuth?: AuthenticatedApp;
  }
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) {
    return null;
  }

  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return null;
  }

  return token;
}

export function createApiKeyAuthenticator(options: {
  apiKeys: Collection<ApiKeyDocument>;
  pepper: string;
}) {
  return async function authenticateApiKey(request: FastifyRequest, reply: FastifyReply) {
    const token = extractBearerToken(request.headers.authorization);

    if (!token) {
      return reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Missing bearer token.',
        },
      });
    }

    const keyHash = hashApiKey(token, options.pepper);
    const apiKey = await options.apiKeys.findOne({ enabled: true, keyHash });

    if (!apiKey || !safeEqual(apiKey.keyHash, keyHash)) {
      return reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Invalid API key.',
        },
      });
    }

    request.appAuth = {
      appId: apiKey.appId,
      name: apiKey.name,
      allowedModels: apiKey.allowedModels,
    };

    await options.apiKeys.updateOne({ keyHash }, { $set: { lastUsedAt: new Date() } });
  };
}
