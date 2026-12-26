# LLM Program (TypeScript)

[![CI](https://github.com/goodput-dev/llmprogram-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/goodput-dev/llmprogram-ts/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/llmprogram)](https://www.npmjs.com/package/llmprogram)
[![License](https://img.shields.io/github/license/goodput-dev/llmprogram-ts)](LICENSE)

`llmprogram` is a TypeScript package that provides a structured and powerful way to create and run programs that use Large Language Models (LLMs). It uses a YAML-based configuration to define the behavior of your LLM programs, making them easy to create, manage, and share.

This is the TypeScript equivalent of the [Python llmprogram library](https://github.com/goodput-dev/llmprogram).

## Features

*   **YAML-based Configuration:** Define your LLM programs using simple and intuitive YAML files.
*   **Input/Output Validation:** Use JSON schemas to validate the inputs and outputs of your programs, ensuring data integrity.
*   **Handlebars Templating:** Use the power of Handlebars templates to create dynamic prompts for your LLMs.
*   **Caching:** Built-in support for Redis caching to save time and reduce costs.
*   **Execution Logging:** Automatically log program executions to a SQLite database for analysis and debugging.
*   **Streaming:** Support for streaming responses from the LLM.
*   **Batch Processing:** Process multiple inputs in parallel for improved performance.
*   **CLI for Dataset Generation:** A command-line interface to generate instruction datasets for LLM fine-tuning from your logged data.
*   **Web Service:** Expose your programs as REST API endpoints with automatic OpenAPI documentation.
*   **Analytics:** Comprehensive analytics tracking with DuckDB for token usage, LLM calls, program usage, and timing metrics.

## Installation

```bash
npm install llmprogram
```

## Usage

### Program YAML File

Create a file named `sentiment_analysis.yaml`:

```yaml
name: sentiment_analysis
description: Analyzes the sentiment of a given text.
version: 1.0.0

model:
  provider: openai
  name: gpt-4.1-mini
  temperature: 0.5
  max_tokens: 100
  response_format: json_object

system_prompt: |
  You are a sentiment analysis expert. Analyze the sentiment of the given text and return a JSON response with the following format:
  - sentiment (string): "positive", "negative", or "neutral"
  - score (number): A score from -1 (most negative) to 1 (most positive)

input_schema:
  type: object
  required:
    - text
  properties:
    text:
      type: string
      description: The text to analyze.

output_schema:
  type: object
  required:
    - sentiment
    - score
  properties:
    sentiment:
      type: string
      enum: ["positive", "negative", "neutral"]
    score:
      type: number
      minimum: -1
      maximum: 1

template: |
  Analyze the following text:
  {{text}}
```

### Prompt templates

The `template` field defaults to [Nunjucks](https://mozilla.github.io/nunjucks/templating.html).
This lets the Python examples use Jinja-style conditions (`if`, `elif`, `else`),
`join`, and `tojson`. For example, this prompt includes a length only when supplied.

```yaml
template: |
  Summarize the text{% if max_length %} in {{ max_length }} words{% endif %}.
  {{ text }}
```

**Migrating an existing program?** Add `template_engine: handlebars` at the top
level to keep Handlebars blocks, helpers and trailing whitespace. Both engines
insert plain text without HTML escaping. The default drops one trailing newline
from the template, as Python’s Jinja does.

Use trusted program files. [Nunjucks](https://mozilla.github.io/nunjucks/api.html)
runs inline here without a file loader and does not sandbox templates.
One difference from Python matters for optional fields. Empty objects and arrays
are truthy in JavaScript. Use `{% if location and location | length %}` to
skip an empty location on both platforms.

The [conformance tests](test/conformance.test.ts) compare four programs with
the Python library without making model calls. See the [fixture generator](test/fixtures/conformance/generate.py)
to refresh the reference prompts.

### Using the Library

```typescript
import { LLMProgram } from 'llmprogram';

async function main() {
    const program = new LLMProgram('sentiment_analysis.yaml');
    const result = await program.call({ text: 'I love this new product! It is amazing.' });
    console.log(result);
}

main();
```

### Batch processing

`batchProcess(inputs)` runs up to four inputs at once by default and returns results in the same order as the inputs. Set a positive integer `max_workers` when constructing a program to choose another limit; invalid values use the default.

```typescript
const program = new LLMProgram('sentiment_analysis.yaml', { max_workers: 2 });
const results = await program.batchProcess(inputs);
```

### Use with the Vercel AI SDK

The adapter uses AI SDK 5. For the [OpenAI example](examples/ai-sdk-agent.ts), install the matching provider too.

```bash
npm install ai@5 @ai-sdk/openai@2
```

The adapter returns a plain AI SDK `Tool`. Its input schema and default
description come from the program YAML. To override the description, pass
`options.description`. The SDK takes the tool name from the key in `tools`,
so use `options.name ?? program.name` when registering the tool.

```typescript
import { openai } from '@ai-sdk/openai';
import { generateText, stepCountIs } from 'ai';
import { LLMProgram } from 'llmprogram';
import { toAISDKTool } from 'llmprogram/ai-sdk';

const program = new LLMProgram('examples/sentiment_analysis.yaml', { enable_cache: false });
try {
  const options = { name: 'sentiment_analysis', description: 'Classify a review sentiment.' };
  const sentiment = toAISDKTool(program, options);
  const result = await generateText({
    model: openai('gpt-4.1-mini'),
    prompt: 'Use the sentiment tool to classify "I love this product." and explain its score.',
    tools: { [options.name ?? program.name]: sentiment },
    stopWhen: stepCountIs(2),
  });
  console.log(result.text);
} finally {
  await program.close();
}
```

The example uses `OPENAI_API_KEY` and may make multiple paid requests. The first
step can invoke the tool and the second can use its result. Execution calls
`program.call(input)`, so invalid input rejects with `ValidationError` before
the program contacts its model. Importing `llmprogram` alone does not load `ai`.

Choose a provider-valid registration key. For OpenAI, tool names must be at most
64 characters and use only `[a-zA-Z0-9_-]`. Other providers can impose different
limits. The adapter leaves both names unchanged.

### Using the CLI

```bash
# Set your OpenAI API key
export OPENAI_API_KEY='your-api-key'

# Run with inputs from a JSON file
llmprogram run sentiment_analysis.yaml --inputs sentiment_inputs.json

# Run with inputs from command line
llmprogram run sentiment_analysis.yaml --input-json '{"text": "I love this product!"}'
```

## CLI Commands

### `run`

Run an LLM program with inputs from command line or files.

**Usage:**

```bash
# Run with inputs from a JSON file
llmprogram run program.yaml --inputs inputs.json

# Run with inputs from command line
llmprogram run program.yaml --input-json '{"text": "I love this product!"}'

# Save output to a file
llmprogram run program.yaml --inputs inputs.json --output result.json

# Run without Redis caching and override provider endpoint/key
llmprogram run program.yaml --no-cache --base-url https://api.openai.com/v1 --api-key "$OPENAI_API_KEY"
llmprogram run program.yaml --redis-url redis://localhost:6379
```

### `generate-dataset`

Generate an instruction dataset for LLM fine-tuning from a SQLite log file.

**Usage:**

```bash
llmprogram generate-dataset <database_path> <output_path>
```

### `analytics`

Show analytics data collected from LLM program executions.

**Usage:**

```bash
# Show all analytics data
llmprogram analytics

# Show analytics for a specific program
llmprogram analytics --program sentiment_analysis

# Show analytics for a specific model
llmprogram analytics --model gpt-4
```

## Web Service

The package includes a built-in web service that exposes your LLM programs as REST API endpoints.

### Running the Web Service

```bash
# Run the web service with default settings
llmprogram-web

# Run the web service with custom directory
llmprogram-web --directory /path/to/your/programs

# Run the web service on a different host/port
llmprogram-web --host 0.0.0.0 --port 8080
```

### API Endpoints

*   `GET /` - Root endpoint with API information
*   `GET /programs` - List all available programs
*   `GET /programs/{program_name}` - Get detailed information about a specific program
*   `POST /programs/{program_name}/run` - Run a specific program
*   `GET /analytics/llm-calls` - Get LLM call statistics
*   `GET /analytics/program-usage` - Get program usage statistics
*   `GET /analytics/token-usage` - Get token usage statistics

## Releasing

1. Move the `## [Unreleased]` entries in `CHANGELOG.md` into a new `## [X.Y.Z] - YYYY-MM-DD` section and bump `version` in `package.json`.
2. Merge to `main`, then tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The release workflow creates the GitHub Release with that changelog section as its notes (it fails if the section is missing). Publishing to npm is still done by hand.
