import type { ApiKeyDocument, UsageDailyDocument } from '../db/mongo.js';

export type UsageReportRow = {
  appId: string;
  name: string;
  enabled: string;
  requests: number;
  successes: number;
  failures: number;
  successRate: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: string;
  avgLatencyMs: number;
  lastUsedAt: string;
};

export type UsageModelReportRow = {
  appId: string;
  model: string;
  requests: number;
  successes: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: string;
  avgLatencyMs: number;
};

export type UsageSummary = {
  apps: number;
  requests: number;
  successes: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: string;
  avgLatencyMs: number;
};

type AppAggregate = {
  appId: string;
  requests: number;
  successes: number;
  failures: number;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
};

export function buildUsageReport(input: {
  apiKeys: ApiKeyDocument[];
  usageDaily: UsageDailyDocument[];
}): {
  summary: UsageSummary;
  byApp: UsageReportRow[];
  byModel: UsageModelReportRow[];
} {
  const apps = new Map<string, ApiKeyDocument>();
  const byApp = new Map<string, AppAggregate>();
  const byModel = new Map<string, AppAggregate & { model: string }>();

  for (const apiKey of input.apiKeys) {
    if (!apps.has(apiKey.appId)) {
      apps.set(apiKey.appId, apiKey);
    }
  }

  for (const item of input.usageDaily) {
    const appAggregate = getAppAggregate(byApp, item.appId);
    addUsage(appAggregate, item);

    const modelKey = `${item.appId}\u0000${item.model}`;
    const modelAggregate = getModelAggregate(byModel, item.appId, item.model, modelKey);
    addUsage(modelAggregate, item);
  }

  const appRows = [...new Set([...apps.keys(), ...byApp.keys()])]
    .sort((a, b) => a.localeCompare(b))
    .map((appId) => {
      const apiKey = apps.get(appId);
      const aggregate = byApp.get(appId) ?? emptyAggregate(appId);

      return {
        appId,
        name: apiKey?.name ?? '(unknown)',
        enabled: apiKey ? (apiKey.enabled ? 'yes' : 'no') : 'unknown',
        requests: aggregate.requests,
        successes: aggregate.successes,
        failures: aggregate.failures,
        successRate: formatPercent(aggregate.successes, aggregate.requests),
        inputTokens: aggregate.inputTokens,
        outputTokens: aggregate.outputTokens,
        totalTokens: aggregate.totalTokens,
        costUsd: formatUsd(aggregate.costUsd),
        avgLatencyMs: average(aggregate.totalLatencyMs, aggregate.requests),
        lastUsedAt: apiKey?.lastUsedAt ? formatDate(apiKey.lastUsedAt) : 'never',
      };
    });

  const modelRows = [...byModel.values()]
    .sort((a, b) => a.appId.localeCompare(b.appId) || a.model.localeCompare(b.model))
    .map((aggregate) => ({
      appId: aggregate.appId,
      model: aggregate.model,
      requests: aggregate.requests,
      successes: aggregate.successes,
      failures: aggregate.failures,
      inputTokens: aggregate.inputTokens,
      outputTokens: aggregate.outputTokens,
      totalTokens: aggregate.totalTokens,
      costUsd: formatUsd(aggregate.costUsd),
      avgLatencyMs: average(aggregate.totalLatencyMs, aggregate.requests),
    }));

  const total = [...byApp.values()].reduce(
    (acc, item) => {
      acc.requests += item.requests;
      acc.successes += item.successes;
      acc.failures += item.failures;
      acc.totalLatencyMs += item.totalLatencyMs;
      acc.inputTokens += item.inputTokens;
      acc.outputTokens += item.outputTokens;
      acc.totalTokens += item.totalTokens;
      acc.costUsd += item.costUsd;
      return acc;
    },
    emptyAggregate('total'),
  );

  return {
    summary: {
      apps: appRows.length,
      requests: total.requests,
      successes: total.successes,
      failures: total.failures,
      inputTokens: total.inputTokens,
      outputTokens: total.outputTokens,
      totalTokens: total.totalTokens,
      costUsd: formatUsd(total.costUsd),
      avgLatencyMs: average(total.totalLatencyMs, total.requests),
    },
    byApp: appRows,
    byModel: modelRows,
  };
}

function addUsage(aggregate: AppAggregate, item: UsageDailyDocument): void {
  aggregate.requests += item.requests ?? 0;
  aggregate.successes += item.successes ?? 0;
  aggregate.failures += item.failures ?? 0;
  aggregate.totalLatencyMs += item.totalLatencyMs ?? 0;
  aggregate.inputTokens += item.inputTokens ?? 0;
  aggregate.outputTokens += item.outputTokens ?? 0;
  aggregate.totalTokens += item.totalTokens ?? 0;
  aggregate.costUsd += item.costUsd ?? 0;
}

function getAppAggregate(map: Map<string, AppAggregate>, appId: string): AppAggregate {
  const existing = map.get(appId);
  if (existing) {
    return existing;
  }

  const aggregate = emptyAggregate(appId);
  map.set(appId, aggregate);
  return aggregate;
}

function getModelAggregate(
  map: Map<string, AppAggregate & { model: string }>,
  appId: string,
  model: string,
  key: string,
): AppAggregate & { model: string } {
  const existing = map.get(key);
  if (existing) {
    return existing;
  }

  const aggregate = { ...emptyAggregate(appId), model };
  map.set(key, aggregate);
  return aggregate;
}

function emptyAggregate(appId: string): AppAggregate {
  return {
    appId,
    requests: 0,
    successes: 0,
    failures: 0,
    totalLatencyMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

function average(total: number, count: number): number {
  return count > 0 ? Math.round(total / count) : 0;
}

function formatPercent(value: number, total: number): string {
  return total > 0 ? `${((value / total) * 100).toFixed(2)}%` : '0.00%';
}

function formatUsd(value: number): string {
  return `$${value.toFixed(6)}`;
}

function formatDate(date: Date): string {
  return new Date(date).toISOString();
}
