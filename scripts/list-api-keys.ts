import 'dotenv/config';

import { existsSync } from 'node:fs';

import { execa } from 'execa';

import { loadEnv } from '../src/config/env.js';
import { MongoStore, type ApiKeyDocument } from '../src/db/mongo.js';

if (!isRunningInsideContainer()) {
  await runInsideComposeContainer(process.argv.slice(2));
  process.exit(0);
}

const env = loadEnv();
const store = new MongoStore(env.MONGODB_URI);

await store.connect();

try {
  const apiKeys = await store.apiKeys.find({}).sort({ appId: 1, name: 1 }).toArray();
  printApiKeys(apiKeys);
} finally {
  await store.close();
}

function printApiKeys(apiKeys: ApiKeyDocument[]): void {
  if (apiKeys.length === 0) {
    console.log('No API keys found.');
    return;
  }

  console.table(
    apiKeys.map((apiKey) => ({
      appId: apiKey.appId,
      name: apiKey.name,
      enabled: apiKey.enabled ? 'yes' : 'no',
      allowedModels: apiKey.allowedModels?.length ? apiKey.allowedModels.join(', ') : 'all',
      createdAt: formatDate(apiKey.createdAt),
      lastUsedAt: apiKey.lastUsedAt ? formatDate(apiKey.lastUsedAt) : 'never',
    })),
  );
}

function formatDate(date: Date): string {
  return new Date(date).toISOString();
}

function isRunningInsideContainer(): boolean {
  return process.env.GENAI_INSIDE_CONTAINER === 'true' || existsSync('/.dockerenv');
}

async function runInsideComposeContainer(args: string[]): Promise<void> {
  try {
    await execa('docker', ['compose', 'exec', '-T', 'genai', 'node', 'dist/scripts/list-api-keys.js', ...args], {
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
