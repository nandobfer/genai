import 'dotenv/config';

import { existsSync } from 'node:fs';

import { execa } from 'execa';

import { loadEnv } from '../src/config/env.js';
import { MongoStore } from '../src/db/mongo.js';
import { buildUsageReport } from '../src/reports/usage.js';

type Options = {
  appId?: string;
  from: string;
  to: string;
};

if (!isRunningInsideContainer()) {
  await runInsideComposeContainer(process.argv.slice(2));
  process.exit(0);
}

const options = parseOptions(process.argv.slice(2));
const env = loadEnv();
const store = new MongoStore(env.MONGODB_URI);

await store.connect();

try {
  const apiKeyFilter = options.appId ? { appId: options.appId } : {};
  const usageFilter = {
    ...(options.appId ? { appId: options.appId } : {}),
    date: { $gte: options.from, $lte: options.to },
  };
  const [apiKeys, usageDaily] = await Promise.all([
    store.apiKeys.find(apiKeyFilter).sort({ appId: 1, name: 1 }).toArray(),
    store.usageDaily.find(usageFilter).sort({ appId: 1, model: 1, date: 1 }).toArray(),
  ]);
  const report = buildUsageReport({ apiKeys, usageDaily });

  console.log('Usage report');
  console.log(`Range: ${options.from} to ${options.to}`);
  if (options.appId) {
    console.log(`App: ${options.appId}`);
  }
  console.log(`Apps: ${report.summary.apps}`);
  console.log(`Requests: ${report.summary.requests}`);
  console.log(`Successes: ${report.summary.successes}`);
  console.log(`Failures: ${report.summary.failures}`);
  console.log(`Input tokens: ${report.summary.inputTokens}`);
  console.log(`Output tokens: ${report.summary.outputTokens}`);
  console.log(`Total tokens: ${report.summary.totalTokens}`);
  console.log(`Cost USD: ${report.summary.costUsd}`);
  console.log(`Avg latency ms: ${report.summary.avgLatencyMs}`);
  console.log('');

  console.log('By app');
  console.table(report.byApp);

  console.log('By app/model');
  console.table(report.byModel);
} finally {
  await store.close();
}

function parseOptions(args: string[]): Options {
  const now = new Date();
  let days = 30;
  let from: string | undefined;
  let to: string | undefined;
  let appId: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const value = args[index + 1];

    if (arg === '--days') {
      if (!value || Number.isNaN(Number(value))) {
        fail('Expected numeric value after --days.');
      }
      days = Number(value);
      index += 1;
      continue;
    }

    if (arg === '--from') {
      if (!value || !isDateString(value)) {
        fail('Expected YYYY-MM-DD value after --from.');
      }
      from = value;
      index += 1;
      continue;
    }

    if (arg === '--to') {
      if (!value || !isDateString(value)) {
        fail('Expected YYYY-MM-DD value after --to.');
      }
      to = value;
      index += 1;
      continue;
    }

    if (arg === '--app') {
      if (!value) {
        fail('Expected appId after --app.');
      }
      appId = value;
      index += 1;
      continue;
    }

    fail(`Unknown argument: ${arg}`);
  }

  const resolvedTo = to ?? toDateString(now);
  const resolvedFrom = from ?? toDateString(daysAgo(days - 1, now));

  if (resolvedFrom > resolvedTo) {
    fail('--from must be before or equal to --to.');
  }

  return { appId, from: resolvedFrom, to: resolvedTo };
}

function daysAgo(days: number, from: Date): Date {
  const date = new Date(from);
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function fail(message: string): never {
  console.error(message);
  console.error('Usage: pnpm usage-report -- [--days N] [--from YYYY-MM-DD --to YYYY-MM-DD] [--app appId]');
  process.exit(1);
}

function isRunningInsideContainer(): boolean {
  return process.env.GENAI_INSIDE_CONTAINER === 'true' || existsSync('/.dockerenv');
}

async function runInsideComposeContainer(args: string[]): Promise<void> {
  try {
    await execa('docker', ['compose', 'exec', '-T', 'genai', 'node', 'dist/scripts/usage-report.js', ...args], {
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
