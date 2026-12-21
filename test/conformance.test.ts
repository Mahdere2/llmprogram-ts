import fs from 'fs';
import path from 'path';
import { OpenAI } from 'openai';
import { LLMProgram } from '../src/LLMProgram';
import { compilePrompt } from '../src/templates';

jest.mock('openai', () => ({ OpenAI: jest.fn() }));

const fixtures = path.join(__dirname, 'fixtures', 'conformance');
const create = jest.fn();
const options = { api_key: 'test', enable_cache: false };

beforeEach(() => {
  create.mockReset();
  (OpenAI as unknown as jest.Mock).mockImplementation(() => ({ chat: { completions: { create } } }));
});

// Minimal valid model replies keep the comparison on the public call() path.
const replies = {
  question_answerer: { answer: '', confidence: 0, citations: [], answerable: false },
  data_extractor: { extracted_data: {}, summary: { total_entities: 0, processing_notes: '' } },
  text_summarizer: { summary: '', key_points: ['a', 'b', 'c'], word_count: 0, original_length: 0 },
  validate_query: { valid: true, reason: '', suggestion: '', suggested_questions: [] },
};

describe.each(Object.entries(replies))('Python conformance: %s', (name, reply) => {
  const base = path.join(fixtures, name);
  const { valid, invalid } = JSON.parse(fs.readFileSync(base + '.inputs.json', 'utf8'));

  it('sends the exact prompt rendered by Python for valid input', async () => {
    const expected = fs.readFileSync(base + '.prompt.txt', 'utf8').replace(/\r\n/g, '\n');
    create.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify(reply) } }] });
    const program = new LLMProgram(base + '.yaml', options);
    await program.call(valid);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].messages[1]).toEqual({ role: 'user', content: expected });
  });

  it('rejects the same invalid input before calling the model', async () => {
    const program = new LLMProgram(base + '.yaml', options);
    await expect(program.call(invalid)).rejects.toThrow(/Input validation failed/);
    expect(create).not.toHaveBeenCalled();
  });
});

it('keeps Handlebars blocks, unescaped text and the final newline when opted in', () => {
  const render = compilePrompt('{{#if text}}{{text}}{{else}}empty{{/if}}\n', 'handlebars');
  expect(render({ text: '<this> & that' })).toBe('<this> & that\n');
  expect(render({})).toBe('empty\n');
});

it('allows an optional list to be omitted and strips only the last template newline', () => {
  const render = compilePrompt("{{ items | join(', ') }}:{{ text }}\n\n");
  expect(render({ text: 'example\n' })).toBe(':example\n\n');
});

it('matches Jinja tojson spacing, nested key order and string escaping', () => {
  const render = compilePrompt('{{ value | tojson }}');
  const value = [{ z: 'a,b:c', a: '<é>&' }, true, null];
  expect(render({ value })).toBe('[{"a": "\\u003c\\u00e9\\u003e\\u0026", "z": "a,b:c"}, true, null]');
});
