import 'dotenv/config';

import { mkdir } from 'node:fs/promises';

import { loadEnv } from './config/env.js';
import { MongoStore } from './db/mongo.js';
import { buildApp } from './http/app.js';
import { OpencodeServerProcess } from './providers/opencode-server.js';

const env = loadEnv();
await mkdir(env.OPENCODE_WORKDIR, { recursive: true });

const opencodeServer = env.OPENCODE_SERVER_ENABLED
  ? new OpencodeServerProcess({
      hostname: env.OPENCODE_SERVER_HOST,
      port: env.OPENCODE_SERVER_PORT,
      url: env.OPENCODE_SERVER_URL,
      startTimeoutMs: env.OPENCODE_SERVER_START_TIMEOUT_MS,
    })
  : undefined;

await opencodeServer?.start();

const store = new MongoStore(env.MONGODB_URI);
await store.connect();

const app = buildApp({
  env,
  store,
  opencodeHealth: opencodeServer
    ? {
        url: opencodeServer.url,
        isHealthy: () => opencodeServer.isHealthy(),
      }
    : undefined,
});

const close = async () => {
  await app.close();
  await store.close();
  await opencodeServer?.stop();
};

process.once('SIGINT', () => {
  close().finally(() => process.exit(0));
});

process.once('SIGTERM', () => {
  close().finally(() => process.exit(0));
});

await app.listen({ port: env.PORT, host: env.HOST });
