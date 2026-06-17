export type GenerateRequest = {
  prompt: string;
  model: string;
  system?: string;
  temperature?: number;
  maxOutputTokens?: number;
};

export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};

export type GenerateResult = {
  text: string;
  usage: Usage;
  costUsd: number | null;
  opencodeSessionId?: string;
};

export interface AiProvider {
  generate(input: GenerateRequest): Promise<GenerateResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
