import { jsonSchema, tool, type Tool } from 'ai';
import type { LLMProgram, LLMResponse } from '../LLMProgram';

export interface AISDKToolOptions {
  name?: string;
  description?: string;
}

/**
 * Creates a plain AI SDK Tool. Register it under `options.name ?? program.name`.
 * The key is intentionally not added to the Tool because AI SDK tools have no name.
 */
export function toAISDKTool(
  program: LLMProgram,
  options: AISDKToolOptions = {}
): Tool<unknown, LLMResponse> {
  return tool({
    description: options.description ?? program.description,
    inputSchema: jsonSchema(program.inputSchema),
    execute: (input) => program.call(input),
  });
}
