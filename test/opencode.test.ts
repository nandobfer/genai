import { describe, expect, it } from 'vitest';

import { buildOpencodeRunArgs, parseOpencodeMessageResponse, parseOpencodeOutput } from '../src/providers/opencode.js';

describe('buildOpencodeRunArgs', () => {
  it('uses opencode run directly when no server URL is configured', () => {
    expect(
      buildOpencodeRunArgs({
        prompt: 'prompt',
        model: 'google/gemini-2.5-flash',
        cwd: '/app/workdir',
      }),
    ).toEqual(['run', '--format', 'json', '--model', 'google/gemini-2.5-flash', 'prompt']);
  });

  it('uses opencode run attached to opencode serve when server URL is configured', () => {
    expect(
      buildOpencodeRunArgs({
        prompt: 'prompt',
        model: 'google/gemini-2.5-flash',
        cwd: '/app/workdir',
        serverUrl: 'http://127.0.0.1:4096',
      }),
    ).toEqual([
      'run',
      '--attach',
      'http://127.0.0.1:4096',
      '--dir',
      '/app/workdir',
      '--format',
      'json',
      '--model',
      'google/gemini-2.5-flash',
      'prompt',
    ]);
  });
});

describe('parseOpencodeOutput', () => {
  it('extracts text, usage and session id from json events', () => {
    const output = [
      JSON.stringify({ type: 'session', sessionId: 'ses_123' }),
      JSON.stringify({ type: 'message', content: 'partial' }),
      JSON.stringify({ type: 'result', text: 'final answer', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }),
    ].join('\n');

    expect(parseOpencodeOutput(output)).toEqual({
      text: 'final answer',
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      },
      costUsd: null,
      opencodeSessionId: 'ses_123',
    });
  });

  it('extracts tokens and cost from opencode step finish events', () => {
    const output = [
      JSON.stringify({ type: 'text', sessionID: 'ses_123', part: { text: 'GenAI funcionando' } }),
      JSON.stringify({
        type: 'step_finish',
        sessionID: 'ses_123',
        part: {
          tokens: { input: 685, output: 3, total: 9009 },
          cost: 0.0031345,
        },
      }),
    ].join('\n');

    expect(parseOpencodeOutput(output)).toEqual({
      text: 'GenAI funcionando',
      usage: {
        inputTokens: 685,
        outputTokens: 3,
        totalTokens: 9009,
      },
      costUsd: 0.0031345,
      opencodeSessionId: 'ses_123',
    });
  });

  it('falls back to plain output when no json events exist', () => {
    expect(parseOpencodeOutput('plain answer')).toEqual({
      text: 'plain answer',
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      },
      costUsd: null,
      opencodeSessionId: undefined,
    });
  });
});

describe('parseOpencodeMessageResponse', () => {
  it('extracts text, usage, cost and session id from opencode serve responses', () => {
    expect(
      parseOpencodeMessageResponse({
        info: {
          sessionID: 'ses_123',
          cost: 0.0030318,
          tokens: { total: 9270, input: 9156, output: 3, reasoning: 111, cache: { write: 0, read: 0 } },
        },
        parts: [
          { type: 'step-start' },
          { type: 'text', text: 'GenAI funcionando' },
          { type: 'step-finish', tokens: { total: 9270, input: 9156, output: 3 }, cost: 0.0030318 },
        ],
      }),
    ).toEqual({
      text: 'GenAI funcionando',
      usage: {
        inputTokens: 9156,
        outputTokens: 3,
        totalTokens: 9270,
      },
      costUsd: 0.0030318,
      opencodeSessionId: 'ses_123',
    });
  });
});
