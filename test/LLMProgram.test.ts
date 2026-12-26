import * as fs from 'fs';
import * as path from 'path';
import { OpenAI } from 'openai';
import { createClient } from 'redis';
import { LLMProgram, LLMProgramError, ValidationError } from '../src/LLMProgram';

jest.mock('openai', () => ({
  OpenAI: jest.fn(),
}));

jest.mock('redis', () => ({
  createClient: jest.fn(),
}));

const SENTIMENT_YAML = path.resolve(__dirname, '../examples/sentiment_analysis.yaml');
const SENTIMENT_INPUTS = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../examples/sentiment_inputs.json'), 'utf8')
);

describe('LLMProgram', () => {
  const mockCreate = jest.fn();

  beforeEach(() => {
    mockCreate.mockReset();
    (OpenAI as unknown as jest.Mock).mockImplementation(() => ({
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    }));
  });

  it('throws ENOENT when YAML file does not exist', () => {
    expect(
      () => new LLMProgram(path.resolve(__dirname, '../examples/does-not-exist.yaml'), { api_key: 'test', enable_cache: false })
    ).toThrow(/ENOENT/);
  });

  it('loads sentiment_analysis.yaml and runs call() with a mocked OpenAI client', async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: JSON.stringify({ sentiment: 'positive', score: 0.95 }) } }],
    });

    const program = new LLMProgram(SENTIMENT_YAML, {
      api_key: 'test-key',
      enable_cache: false,
    });

    const result = await program.call(SENTIMENT_INPUTS);
    expect(result).toMatchObject({ sentiment: 'positive', score: 0.95 });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const callArgs = mockCreate.mock.calls[0][0];
    expect(callArgs.model).toBe('gpt-4.1-mini');
    expect(callArgs.messages[1].content).toContain('I love this product!');
  });

  it('rejects with LLMProgramError when input fails input_schema', async () => {
    const program = new LLMProgram(SENTIMENT_YAML, {
      api_key: 'test-key',
      enable_cache: false,
    });

    await expect(program.call({} as any)).rejects.toThrow(/Input validation failed/);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('rejects with LLMProgramError when mocked OpenAI response fails output_schema', async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: JSON.stringify({ sentiment: 'invalid_label', score: 2 }) } }],
    });

    const program = new LLMProgram(SENTIMENT_YAML, {
      api_key: 'test-key',
      enable_cache: false,
    });

    await expect(program.call(SENTIMENT_INPUTS)).rejects.toThrow(/Output validation failed/);
  });

  it('does not HTML-escape special characters when rendering the template', () => {
    const program = new LLMProgram(SENTIMENT_YAML, {
      api_key: 'test-key',
      enable_cache: false,
    });

    const rendered = (program as any).renderTemplate({
      text: 'I don\'t like <this> & "that"',
    });
    expect(rendered).toContain('I don\'t like <this> & "that"');
  });

  it('does not create a Redis client when enable_cache is false and logs progress to stderr', async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: JSON.stringify({ sentiment: 'positive', score: 0.95 }) } }],
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const program = new LLMProgram(SENTIMENT_YAML, {
        api_key: 'test-key',
        enable_cache: false,
      });
      const result = await program.call(SENTIMENT_INPUTS);
      expect(result).toMatchObject({ sentiment: 'positive', score: 0.95 });
      expect(createClient).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('limits concurrent requests and returns results in input order', async () => {
    const program = new LLMProgram(SENTIMENT_YAML, { api_key: 'test-key', enable_cache: false, max_workers: 2 });
    const inputs = Array.from({ length: 6 }, (_, index) => ({ text: `item-${index}` }));
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const finished: number[] = [];
    let active = 0;
    let peak = 0;
    mockCreate.mockImplementation(async ({ messages }) => {
      const index = Number(messages[1].content.match(/item-(\d+)/)[1]);
      peak = Math.max(peak, ++active);
      // Hold the first response until the second one has finished.
      if (index === 0) await first;
      else await Promise.resolve();
      finished.push(index);
      active--;
      if (index === 1) releaseFirst();
      const content = JSON.stringify({ sentiment: 'positive', score: index / 10 });
      return { choices: [{ message: { content } }] };
    });

    const results = await program.batchProcess(inputs);
    expect(peak).toBe(2);
    expect(finished[0]).toBe(1);
    expect(results.map(result => result.score)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  });

  it.each([undefined, 0])('uses four workers for max_workers=%s and handles empty batches', async (max_workers) => {
    const program = new LLMProgram(SENTIMENT_YAML, { api_key: 'test-key', enable_cache: false, max_workers });
    const call = jest.spyOn(program, 'call').mockResolvedValue({});
    await expect(program.batchProcess([])).resolves.toEqual([]);
    expect(call).not.toHaveBeenCalled();
    const batch = program.batchProcess(Array.from({ length: 6 }, () => SENTIMENT_INPUTS));
    expect(call).toHaveBeenCalledTimes(4);
    await expect(batch).resolves.toHaveLength(6);
  });

  it('stops scheduling work after a failed call', async () => {
    const program = new LLMProgram(SENTIMENT_YAML, { api_key: 'test-key', enable_cache: false, max_workers: 2 });
    const call = jest.spyOn(program, 'call').mockRejectedValueOnce(new Error('failed input')).mockResolvedValue({});
    await expect(program.batchProcess([1, 2, 3])).rejects.toThrow('failed input');
    expect(call).toHaveBeenCalledTimes(2);
  });
});
