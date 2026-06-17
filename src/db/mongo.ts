import { MongoClient, type Collection, type Db } from 'mongodb';

export type ApiKeyDocument = {
  appId: string;
  name: string;
  keyHash: string;
  enabled: boolean;
  allowedModels?: string[];
  createdAt: Date;
  lastUsedAt?: Date;
};

export type RunDocument = {
  requestId: string;
  appId: string;
  model: string;
  provider: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  startedAt: Date;
  finishedAt?: Date;
  latencyMs?: number;
  inputPreview: string;
  outputPreview?: string;
  inputHash: string;
  outputHash?: string;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
  };
  costUsd?: number | null;
  errorCode?: string;
  errorMessage?: string;
  opencodeSessionId?: string;
  metadata?: Record<string, unknown>;
};

export type UsageDailyDocument = {
  appId: string;
  model: string;
  date: string;
  requests: number;
  successes: number;
  failures: number;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
};

export class MongoStore {
  readonly client: MongoClient;
  readonly db: Db;
  readonly apiKeys: Collection<ApiKeyDocument>;
  readonly runs: Collection<RunDocument>;
  readonly usageDaily: Collection<UsageDailyDocument>;

  constructor(uri: string) {
    this.client = new MongoClient(uri);
    this.db = this.client.db();
    this.apiKeys = this.db.collection<ApiKeyDocument>('api_keys');
    this.runs = this.db.collection<RunDocument>('runs');
    this.usageDaily = this.db.collection<UsageDailyDocument>('usage_daily');
  }

  async connect(): Promise<void> {
    await this.client.connect();
    await this.ensureIndexes();
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.apiKeys.createIndex({ keyHash: 1 }, { unique: true }),
      this.apiKeys.createIndex({ appId: 1 }),
      this.runs.createIndex({ requestId: 1 }, { unique: true }),
      this.runs.createIndex({ appId: 1, startedAt: -1 }),
      this.runs.createIndex({ status: 1, startedAt: -1 }),
      this.usageDaily.createIndex({ appId: 1, model: 1, date: 1 }, { unique: true }),
    ]);
  }
}
