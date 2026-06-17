import type { Collection } from 'mongodb';
import { nanoid } from 'nanoid';
import { z } from 'zod';

import type { Env } from '../config/env.js';
import type { RunDocument, UsageDailyDocument } from '../db/mongo.js';
import type { AiProvider, Usage } from '../providers/types.js';
import { ProviderError } from '../providers/types.js';
import type { ConcurrencyQueue } from '../queue/concurrency.js';
import { sha256 } from '../utils/crypto.js';
import { buildPrompt, previewText } from '../utils/text.js';

export const generateBodySchema = z.object({
  prompt: z.string().min(1),
  model: z.string().min(1).optional(),
  system: z.string().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type GenerateBody = z.infer<typeof generateBodySchema>;

export type GenerateResponse = {
  id: string;
  model: string;
  text: string;
  usage: Usage;
  costUsd: number | null;
  latencyMs: number;
};

export class GenAiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'GenAiError';
  }
}

export class RunsService {
  constructor(
    private readonly options: {
      env: Env;
      provider: AiProvider;
      queue: ConcurrencyQueue;
      runs: Collection<RunDocument>;
      usageDaily: Collection<UsageDailyDocument>;
    },
  ) {}

  async generate(input: { body: GenerateBody; appId: string; allowedModels?: string[] }): Promise<GenerateResponse> {
    const model = input.body.model ?? this.options.env.OPENCODE_DEFAULT_MODEL;
    const requestId = `run_${nanoid()}`;
    const startedAt = new Date();
    const prompt = buildPrompt({ system: input.body.system, prompt: input.body.prompt });

    if (prompt.length > this.options.env.MAX_PROMPT_CHARS) {
      throw new GenAiError(413, 'PROMPT_TOO_LARGE', 'Prompt exceeds the configured size limit.', requestId);
    }

    if (input.allowedModels?.length && !input.allowedModels.includes(model)) {
      throw new GenAiError(403, 'MODEL_NOT_ALLOWED', 'This API key is not allowed to use the requested model.', requestId);
    }

    await this.options.runs.insertOne({
      requestId,
      appId: input.appId,
      model,
      provider: 'google',
      status: 'queued',
      startedAt,
      inputPreview: previewText(prompt, this.options.env.LOG_PREVIEW_CHARS),
      inputHash: sha256(prompt),
      usage: emptyUsage(),
      metadata: input.body.metadata,
    });

    return this.options.queue.add(async () => {
      await this.options.runs.updateOne({ requestId }, { $set: { status: 'running' } });

      try {
        const result = await this.options.provider.generate({
          prompt: input.body.prompt,
          system: input.body.system,
          model,
          temperature: input.body.temperature,
          maxOutputTokens: input.body.maxOutputTokens,
        });
        const finishedAt = new Date();
        const latencyMs = finishedAt.getTime() - startedAt.getTime();

        await this.options.runs.updateOne(
          { requestId },
          {
            $set: {
              status: 'completed',
              finishedAt,
              latencyMs,
              outputPreview: previewText(result.text, this.options.env.LOG_PREVIEW_CHARS),
              outputHash: sha256(result.text),
              usage: result.usage,
              costUsd: result.costUsd,
              opencodeSessionId: result.opencodeSessionId,
            },
          },
        );

        await this.recordUsage({
          appId: input.appId,
          model,
          success: true,
          latencyMs,
          usage: result.usage,
          costUsd: result.costUsd,
        });

        return {
          id: requestId,
          model,
          text: result.text,
          usage: result.usage,
          costUsd: result.costUsd,
          latencyMs,
        };
      } catch (error) {
        const finishedAt = new Date();
        const latencyMs = finishedAt.getTime() - startedAt.getTime();
        const normalized = normalizeProviderError(error, requestId);

        await this.options.runs.updateOne(
          { requestId },
          {
            $set: {
              status: 'failed',
              finishedAt,
              latencyMs,
              errorCode: normalized.code,
              errorMessage: normalized.message,
            },
          },
        );

        await this.recordUsage({
          appId: input.appId,
          model,
          success: false,
          latencyMs,
          usage: emptyUsage(),
          costUsd: 0,
        });

        throw normalized;
      }
    });
  }

  private async recordUsage(input: {
    appId: string;
    model: string;
    success: boolean;
    latencyMs: number;
    usage: Usage;
    costUsd: number | null;
  }): Promise<void> {
    const date = new Date().toISOString().slice(0, 10);

    await this.options.usageDaily.updateOne(
      { appId: input.appId, model: input.model, date },
      {
        $setOnInsert: { appId: input.appId, model: input.model, date },
        $inc: {
          requests: 1,
          successes: input.success ? 1 : 0,
          failures: input.success ? 0 : 1,
          totalLatencyMs: input.latencyMs,
          inputTokens: input.usage.inputTokens ?? 0,
          outputTokens: input.usage.outputTokens ?? 0,
          totalTokens: input.usage.totalTokens ?? 0,
          costUsd: input.costUsd ?? 0,
        },
      },
      { upsert: true },
    );
  }
}

function normalizeProviderError(error: unknown, requestId: string): GenAiError {
  if (error instanceof GenAiError) {
    return error;
  }

  if (error instanceof ProviderError) {
    const statusCode = error.code === 'OPENCODE_TIMEOUT' ? 504 : 502;
    return new GenAiError(statusCode, error.code, error.message, requestId);
  }

  return new GenAiError(500, 'INTERNAL_ERROR', 'Internal error while generating text.', requestId);
}

function emptyUsage(): Usage {
  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}
