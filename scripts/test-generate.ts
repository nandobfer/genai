import 'dotenv/config';

const payloadArgument = process.argv.slice(2).join(' ').trim();

if (!payloadArgument) {
  console.error('Usage: pnpm test-generate -- <payload-json-or-prompt>');
  process.exit(1);
}

const apiKey = process.env.GENAI_TEST_API_KEY;
const baseUrl = process.env.GENAI_TEST_BASE_URL ?? 'https://genai.nandoburgos.dev';
const url = `${baseUrl.replace(/\/$/, '')}/generate`;

if (!apiKey) {
  console.error('Missing GENAI_TEST_API_KEY in .env.');
  process.exit(1);
}

const payload = parsePayload(payloadArgument);
const response = await fetch(url, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(payload),
});

const body = await readResponseBody(response);

console.log(`POST ${url}`);
console.log(`HTTP ${response.status}`);

if (!response.ok) {
  console.log(formatBody(body));
  process.exit(1);
}

if (!isGenerateResponse(body)) {
  console.log(formatBody(body));
  process.exit(1);
}

console.log(`id: ${body.id}`);
console.log(`model: ${body.model}`);
console.log(`latencyMs: ${body.latencyMs}`);
console.log(`usage: ${JSON.stringify(body.usage)}`);
console.log(`costUsd: ${body.costUsd ?? 'unknown'}`);
console.log('text:');
console.log(body.text);

function parsePayload(value: string): Record<string, unknown> {
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Payload JSON must be an object.');
      }

      return parsed as Record<string, unknown>;
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Invalid JSON payload.');
      process.exit(1);
    }
  }

  return {
    prompt: value,
    metadata: {
      app: 'script-test',
      feature: 'generate-smoke-test',
    },
  };
}

async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function isGenerateResponse(value: unknown): value is {
  id: string;
  model: string;
  text: string;
  latencyMs: number;
  usage: unknown;
  costUsd?: number | null;
} {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.model === 'string' &&
    typeof record.text === 'string' &&
    typeof record.latencyMs === 'number'
  );
}

function formatBody(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const maxLength = 2_000;

  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, maxLength)}\n... truncated ${text.length - maxLength} chars`;
}
