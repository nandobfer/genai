import { describe, expect, it } from 'vitest';

import { buildUsageReport } from '../src/reports/usage.js';

describe('buildUsageReport', () => {
  it('aggregates usage by app and model', () => {
    const report = buildUsageReport({
      apiKeys: [
        {
          appId: 'dndicas',
          name: 'Dndicas',
          enabled: true,
          keyHash: 'hash',
          createdAt: new Date('2026-06-01T00:00:00.000Z'),
          lastUsedAt: new Date('2026-06-16T00:00:00.000Z'),
        },
      ],
      usageDaily: [
        {
          appId: 'dndicas',
          model: 'google/gemini-2.5-flash',
          date: '2026-06-16',
          requests: 2,
          successes: 2,
          failures: 0,
          totalLatencyMs: 2000,
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          costUsd: 0.01,
        },
        {
          appId: 'dndicas',
          model: 'google/gemini-2.5-flash',
          date: '2026-06-17',
          requests: 1,
          successes: 0,
          failures: 1,
          totalLatencyMs: 4000,
          inputTokens: 50,
          outputTokens: 0,
          totalTokens: 50,
          costUsd: 0,
        },
      ],
    });

    expect(report.summary).toEqual({
      apps: 1,
      requests: 3,
      successes: 2,
      failures: 1,
      inputTokens: 150,
      outputTokens: 20,
      totalTokens: 170,
      costUsd: '$0.010000',
      avgLatencyMs: 2000,
    });
    expect(report.byApp[0]).toMatchObject({
      appId: 'dndicas',
      name: 'Dndicas',
      enabled: 'yes',
      requests: 3,
      successRate: '66.67%',
      costUsd: '$0.010000',
    });
    expect(report.byModel[0]).toMatchObject({
      appId: 'dndicas',
      model: 'google/gemini-2.5-flash',
      requests: 3,
      totalTokens: 170,
      costUsd: '$0.010000',
    });
  });
});
