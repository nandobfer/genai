import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function hashApiKey(apiKey: string, pepper: string): string {
  return sha256(`${pepper}:${apiKey}`);
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  if (left.length !== right.length) {
    return false;
  }

  return timingSafeEqual(left, right);
}

export function createApiKey(): string {
  return `genai_${randomBytes(32).toString('base64url')}`;
}
