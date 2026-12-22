import * as fs from 'fs';
import * as path from 'path';
import { asSchema } from 'ai';
import yaml from 'js-yaml';
import { OpenAI } from 'openai';
import { LLMProgram, ValidationError, type ProgramConfig } from '../src';
import { toAISDKTool } from '../src/integrations/ai-sdk';

jest.mock('openai', () => ({ OpenAI: jest.fn() }));

const file = path.resolve(__dirname, '../examples/sentiment_analysis.yaml');
const config = yaml.load(fs.readFileSync(file, 'utf8')) as ProgramConfig;
const call = { toolCallId: 'sentiment', messages: [] };

describe('toAISDKTool', () => {
  const create = jest.fn();
  let program: LLMProgram;

  beforeEach(() => {
    create.mockReset();
    (OpenAI as unknown as jest.Mock).mockImplementation(() => ({
      chat: { completions: { create } },
    }));
    program = new LLMProgram(file, { api_key: 'test', enable_cache: false });
  });

  afterEach(() => program.close());

  it('exposes read-only YAML metadata without sharing nested schemas', () => {
    const tool = toAISDKTool(program);
    expect(program.name).toBe(config.name);
    expect(program.description).toBe(config.description);
    expect(tool.description).toBe(config.description);
    expect(tool).not.toHaveProperty('name');
    const schema = asSchema(tool.inputSchema).jsonSchema;
    expect(schema).toEqual(config.input_schema);
    const inputSchema = program.inputSchema;
    inputSchema.properties.text.type = 'boolean';
    expect(program.inputSchema).toEqual(config.input_schema);
    expect(schema.properties.text.type).toBe('string');
  });

  it('uses the description override while callers register the name', async () => {
    const options = { name: 'classify', description: 'Classify a review.' };
    const tool = toAISDKTool(program, options);
    expect(tool.description).toBe('Classify a review.');
    const tools = { [options.name ?? program.name]: tool };
    expect(tools.classify).toBe(tool);
    expect(tool).not.toHaveProperty('name');
    const output = { sentiment: 'positive', score: 0.95 };
    create.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify(output) } }] });
    await expect(tool.execute!({ text: 'Great product.' }, call)).resolves.toMatchObject(output);
    expect(create.mock.calls[0][0].messages[1].content).toContain('Great product.');
  });

  it('rejects invalid input before calling the model', async () => {
    const tool = toAISDKTool(program);
    await expect(tool.execute!({}, call)).rejects.toBeInstanceOf(ValidationError);
    expect(create).not.toHaveBeenCalled();
  });

  it('distinguishes schema failures from provider errors', async () => {
    const tool = toAISDKTool(program);
    create.mockResolvedValueOnce({ choices: [{ message: { content: '{}' } }] });
    await expect(tool.execute!({ text: 'Hi' }, call)).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('Output validation failed'),
    });
    create.mockRejectedValueOnce(new Error('offline'));
    await expect(tool.execute!({ text: 'Hi' }, call)).rejects.toMatchObject({
      name: 'LLMProgramError',
      message: 'LLM program execution failed: offline',
    });
  });
});
