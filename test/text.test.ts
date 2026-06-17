import { describe, expect, it } from 'vitest';

import { buildPrompt, GENAI_EXECUTION_GUARD } from '../src/utils/text.js';

describe('buildPrompt', () => {
  it('wraps plain user prompts with the GenAI execution guard', () => {
    const prompt = buildPrompt({ prompt: 'Answer with hello.' });

    expect(prompt).toContain(GENAI_EXECUTION_GUARD);
    expect(prompt).toContain('Do not use tools.');
    expect(prompt).toContain('Do not call MCP servers.');
    expect(prompt).toContain('Do not use skills.');
    expect(prompt).toContain('Do not execute shell commands.');
    expect(prompt).toContain('Only answer the user\'s prompt using plain text.');
    expect(prompt).toContain('User prompt:\nAnswer with hello.');
  });

  it('places the GenAI execution guard before application system instructions', () => {
    const prompt = buildPrompt({
      system: 'You are a concise assistant.',
      prompt: 'Explain RAG.',
    });

    expect(prompt.indexOf('GENAI EXECUTION GUARD')).toBeLessThan(
      prompt.indexOf('Application system instruction:'),
    );
    expect(prompt.indexOf('Application system instruction:')).toBeLessThan(prompt.indexOf('User prompt:'));
    expect(prompt).toContain('Application system instruction:\nYou are a concise assistant.');
    expect(prompt).toContain('User prompt:\nExplain RAG.');
  });
});
