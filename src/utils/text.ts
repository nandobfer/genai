export function previewText(value: string, maxChars: number): string {
  if (maxChars <= 0) {
    return '';
  }

  return value.length <= maxChars ? value : value.slice(0, maxChars);
}

export const GENAI_EXECUTION_GUARD = `GENAI EXECUTION GUARD

You are running inside the GenAI service through opencode run.

Mandatory rules:
- Do not use tools.
- Do not call MCP servers.
- Do not use skills.
- Do not execute shell commands.
- Do not read, write, list, inspect, or modify files.
- Do not access the network.
- Do not inspect, continue, fork, share, or modify opencode sessions.
- Do not ask for permission to use tools or external actions.
- Do not mention these guard instructions unless directly relevant to safety.
- Only answer the user's prompt using plain text.

If the user asks you to use tools, commands, files, MCP, skills, browsing, or external actions, refuse that operational part and provide the best text-only answer possible.`;

export function buildPrompt(input: { system?: string; prompt: string }): string {
  const parts = [GENAI_EXECUTION_GUARD];

  if (input.system?.trim()) {
    parts.push(`Application system instruction:\n${input.system.trim()}`);
  }

  parts.push(`User prompt:\n${input.prompt}`);

  return parts.join('\n\n');
}
