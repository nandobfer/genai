import 'dotenv/config';

import { existsSync } from 'node:fs';

import { execa } from 'execa';

import { loadEnv } from '../src/config/env.js';
import { MongoStore } from '../src/db/mongo.js';
import { createApiKey, hashApiKey } from '../src/utils/crypto.js';

const [, , appId, name = appId] = process.argv;

if (!appId) {
  console.error('Usage: pnpm create-api-key <appId> [name]');
  process.exit(1);
}

if (!isRunningInsideContainer()) {
  await runInsideComposeContainer(process.argv.slice(2));
  process.exit(0);
}

const env = loadEnv();
const store = new MongoStore(env.MONGODB_URI);
const apiKey = createApiKey();

await store.connect();

try {
  await store.apiKeys.insertOne({
    appId,
    name,
    keyHash: hashApiKey(apiKey, env.GENAI_API_KEY_PEPPER),
    enabled: true,
    createdAt: new Date(),
  });

  console.log(apiKey);
} finally {
  await store.close();
}

function isRunningInsideContainer(): boolean {
  return process.env.GENAI_INSIDE_CONTAINER === 'true' || existsSync('/.dockerenv');
}

async function runInsideComposeContainer(args: string[]): Promise<void> {
  try {
    await execa('docker', ['compose', 'exec', '-T', 'genai', 'node', 'dist/scripts/create-api-key.js', ...args], {
      stdio: 'inherit',
    });
  } catch (error) {
    const exitCode = readExitCode(error);
    process.exit(exitCode ?? 1);
  }
}

function readExitCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('exitCode' in error)) {
    return undefined;
  }

  const exitCode = error.exitCode;
  return typeof exitCode === 'number' ? exitCode : undefined;
}
