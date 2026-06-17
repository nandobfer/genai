import { execa } from 'execa';

import { buildPrompt } from '../utils/text.js';
import { type AiProvider, type GenerateRequest, type GenerateResult, ProviderError } from './types.js';

type OpencodeEvent = Record<string, unknown>;

export class OpencodeProvider implements AiProvider {
  constructor(
    private readonly options: {
      cwd: string;
      timeoutMs: number;
      serverUrl?: string;
    },
  ) {}

  async generate(input: GenerateRequest): Promise<GenerateResult> {
    const prompt = buildPrompt(input);

    if (this.options.serverUrl) {
      return this.generateWithServer(input, prompt);
    }

    const args = buildOpencodeRunArgs({
      prompt,
      model: input.model,
      cwd: this.options.cwd,
      serverUrl: this.options.serverUrl,
    });

    try {
      const result = await execa('opencode', args, {
        cwd: this.options.cwd,
        timeout: this.options.timeoutMs,
        stdin: 'ignore',
        reject: false,
        all: true,
      });

      if (result.timedOut) {
        throw new ProviderError('The AI request timed out.', 'OPENCODE_TIMEOUT');
      }

      if (result.exitCode !== 0) {
        throw new ProviderError(
          sanitizeErrorMessage(result.all || result.stderr || 'opencode failed.'),
          'OPENCODE_FAILED',
        );
      }

      return parseOpencodeOutput(result.stdout || result.all || '');
    } catch (error) {
      if (error instanceof ProviderError) {
        throw error;
      }

      if (isTimeoutError(error)) {
        throw new ProviderError('The AI request timed out.', 'OPENCODE_TIMEOUT', error);
      }

      throw new ProviderError('opencode execution failed.', 'OPENCODE_FAILED', error);
    }
  }

  private async generateWithServer(input: GenerateRequest, prompt: string): Promise<GenerateResult> {
    const model = parseModel(input.model);
    const baseUrl = this.options.serverUrl?.replace(/\/$/, '');

    if (!baseUrl) {
      throw new ProviderError('opencode server URL is not configured.', 'OPENCODE_SERVER_UNAVAILABLE');
    }

    try {
      const directory = encodeURIComponent(this.options.cwd);
      const session = await postJson(`${baseUrl}/session?directory=${directory}`, {
        title: 'genai request',
        model: {
          providerID: model.providerID,
          id: model.modelID,
        },
      }, this.options.timeoutMs);
      const sessionID = readString((session as Record<string, unknown>).id);

      if (!sessionID) {
        throw new ProviderError('opencode server did not return a session id.', 'OPENCODE_FAILED');
      }

      const message = await postJson(`${baseUrl}/session/${sessionID}/message?directory=${directory}`, {
        model: {
          providerID: model.providerID,
          modelID: model.modelID,
        },
        parts: [{ type: 'text', text: prompt }],
      }, this.options.timeoutMs);

      return parseOpencodeMessageResponse(message, sessionID);
    } catch (error) {
      if (error instanceof ProviderError) {
        throw error;
      }

      if (error instanceof DOMException && error.name === 'TimeoutError') {
        throw new ProviderError('The AI request timed out.', 'OPENCODE_TIMEOUT', error);
      }

      throw new ProviderError('opencode server request failed.', 'OPENCODE_FAILED', error);
    }
  }
}

export function buildOpencodeRunArgs(input: {
  prompt: string;
  model: string;
  cwd: string;
  serverUrl?: string;
}): string[] {
  const args = ['run'];

  if (input.serverUrl) {
    args.push('--attach', input.serverUrl, '--dir', input.cwd);
  }

  args.push('--format', 'json', '--model', input.model, input.prompt);

  return args;
}

export function parseOpencodeOutput(output: string): GenerateResult {
  const events = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseJsonLine)
    .filter((event): event is OpencodeEvent => event !== null);

  const text = extractText(events) || output.trim();
  const usage = extractUsage(events);
  const costUsd = extractCost(events);
  const opencodeSessionId = extractSessionId(events);

  if (!text) {
    throw new ProviderError('opencode returned an empty response.', 'OPENCODE_FAILED');
  }

  return { text, usage, costUsd, opencodeSessionId };
}

export function parseOpencodeMessageResponse(value: unknown, fallbackSessionID?: string): GenerateResult {
  if (!value || typeof value !== 'object') {
    throw new ProviderError('opencode server returned an invalid response.', 'OPENCODE_FAILED');
  }

  const record = value as Record<string, unknown>;
  const info = record.info && typeof record.info === 'object' ? (record.info as Record<string, unknown>) : {};
  const parts = Array.isArray(record.parts) ? record.parts : [];
  const text = parts
    .map((part) => (part && typeof part === 'object' ? readString((part as Record<string, unknown>).text) : undefined))
    .filter((partText): partText is string => Boolean(partText?.trim()))
    .at(-1)
    ?.trim();

  if (!text) {
    throw new ProviderError('opencode server returned an empty response.', 'OPENCODE_FAILED');
  }

  const usage = findUsage(info) ?? findUsage({ parts }) ?? {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
  const costUsd = findCost(info) ?? findCost({ parts });
  const opencodeSessionId = readString(info.sessionID) ?? fallbackSessionID;

  return { text, usage, costUsd, opencodeSessionId };
}

function parseModel(model: string): { providerID: string; modelID: string } {
  const separator = model.indexOf('/');

  if (separator === -1) {
    throw new ProviderError('Model must be in provider/model format.', 'OPENCODE_FAILED');
  }

  return {
    providerID: model.slice(0, separator),
    modelID: model.slice(separator + 1),
  };
}

async function postJson(url: string, body: unknown, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  const parsed = text ? parseJson(text) : null;

  if (!response.ok) {
    throw new ProviderError(sanitizeErrorMessage(text || response.statusText), 'OPENCODE_FAILED');
  }

  return parsed;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function parseJsonLine(line: string): OpencodeEvent | null {
  try {
    const parsed = JSON.parse(line) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as OpencodeEvent) : null;
  } catch {
    return null;
  }
}

function extractText(events: OpencodeEvent[]): string {
  const candidates: string[] = [];

  for (const event of events) {
    collectText(event, candidates);
  }

  return candidates.at(-1)?.trim() ?? '';
}

function collectText(value: unknown, candidates: string[]): void {
  if (!value || typeof value !== 'object') {
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of ['text', 'content', 'message']) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      candidates.push(candidate);
    }
  }

  for (const nested of Object.values(record)) {
    if (nested && typeof nested === 'object') {
      collectText(nested, candidates);
    }
  }
}

function extractUsage(events: OpencodeEvent[]): GenerateResult['usage'] {
  for (const event of events.toReversed()) {
    const usage = findUsage(event);
    if (usage) {
      return usage;
    }
  }

  return {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}

function extractCost(events: OpencodeEvent[]): number | null {
  for (const event of events.toReversed()) {
    const cost = findCost(event);
    if (cost !== null) {
      return cost;
    }
  }

  return null;
}

function findCost(value: unknown): number | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const cost = readNumber(record.cost, record.costUsd, record.cost_usd);
  if (cost !== null) {
    return cost;
  }

  for (const nested of Object.values(record)) {
    const nestedCost = findCost(nested);
    if (nestedCost !== null) {
      return nestedCost;
    }
  }

  return null;
}

function findUsage(value: unknown): GenerateResult['usage'] | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const usage = record.usage;
  if (usage && typeof usage === 'object') {
    const usageRecord = usage as Record<string, unknown>;
    return {
      inputTokens: readNumber(usageRecord.inputTokens, usageRecord.input_tokens, usageRecord.promptTokens),
      outputTokens: readNumber(usageRecord.outputTokens, usageRecord.output_tokens, usageRecord.completionTokens),
      totalTokens: readNumber(usageRecord.totalTokens, usageRecord.total_tokens),
    };
  }

  const tokens = record.tokens;
  if (tokens && typeof tokens === 'object') {
    const tokenRecord = tokens as Record<string, unknown>;
    return {
      inputTokens: readNumber(tokenRecord.input),
      outputTokens: readNumber(tokenRecord.output),
      totalTokens: readNumber(tokenRecord.total),
    };
  }

  for (const nested of Object.values(record)) {
    const nestedUsage = findUsage(nested);
    if (nestedUsage) {
      return nestedUsage;
    }
  }

  return null;
}

function readNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
  }

  return null;
}

function extractSessionId(events: OpencodeEvent[]): string | undefined {
  for (const event of events.toReversed()) {
    const id = findStringKey(event, ['sessionId', 'sessionID', 'session_id']);
    if (id) {
      return id;
    }
  }

  return undefined;
}

function findStringKey(value: unknown, keys: string[]): string | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate) {
      return candidate;
    }
  }

  for (const nested of Object.values(record)) {
    const candidate = findStringKey(nested, keys);
    if (candidate) {
      return candidate;
    }
  }

  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'timedOut' in error && error.timedOut);
}

function sanitizeErrorMessage(message: string): string {
  const lines = message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith('Bun v'));
  const sanitized = lines.join(' ').slice(0, 1_000);

  return sanitized || 'opencode failed.';
}
