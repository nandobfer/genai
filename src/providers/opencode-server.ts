import { setTimeout as delay } from 'node:timers/promises';

import { execa, type ResultPromise } from 'execa';

export type OpencodeServerOptions = {
  hostname: string;
  port: number;
  url: string;
  startTimeoutMs: number;
};

export class OpencodeServerProcess {
  private subprocess: ResultPromise | null = null;
  private stopped = false;

  constructor(private readonly options: OpencodeServerOptions) {}

  get url(): string {
    return this.options.url;
  }

  async start(): Promise<void> {
    if (this.subprocess) {
      return;
    }

    this.stopped = false;
    this.subprocess = execa(
      'opencode',
      ['serve', '--hostname', this.options.hostname, '--port', String(this.options.port)],
      {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        reject: false,
      },
    );

    this.subprocess.stdout?.on('data', (chunk) => {
      process.stdout.write(`[opencode serve] ${chunk.toString()}`);
    });
    this.subprocess.stderr?.on('data', (chunk) => {
      process.stderr.write(`[opencode serve] ${chunk.toString()}`);
    });
    this.subprocess.then(
      (result) => {
        if (!this.stopped) {
          process.stderr.write(`[opencode serve] exited with code ${result.exitCode ?? 'unknown'}\n`);
        }
        this.subprocess = null;
      },
      (error: unknown) => {
        if (!this.stopped) {
          process.stderr.write(`[opencode serve] exited unexpectedly: ${String(error)}\n`);
        }
        this.subprocess = null;
      },
    );

    await this.waitUntilHealthy();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const subprocess = this.subprocess;

    if (!subprocess) {
      return;
    }

    subprocess.kill('SIGTERM');
    await subprocess.catch(() => undefined);
    this.subprocess = null;
  }

  async isHealthy(): Promise<boolean> {
    if (!this.subprocess) {
      return false;
    }

    return checkHealth(this.options.url);
  }

  private async waitUntilHealthy(): Promise<void> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < this.options.startTimeoutMs) {
      if (!this.subprocess) {
        throw new Error('opencode serve exited before becoming healthy.');
      }

      if (await this.isHealthy()) {
        return;
      }

      await delay(250);
    }

    throw new Error(`opencode serve did not become healthy within ${this.options.startTimeoutMs}ms.`);
  }
}

async function checkHealth(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/global/health`);
    if (!response.ok) {
      return false;
    }

    const body = (await response.json()) as unknown;
    return Boolean(body && typeof body === 'object' && 'healthy' in body && body.healthy);
  } catch {
    return false;
  }
}
