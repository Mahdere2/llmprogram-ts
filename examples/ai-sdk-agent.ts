import { openai } from '@ai-sdk/openai';
import { generateText, stepCountIs } from 'ai';
import { LLMProgram } from 'llmprogram';
import { toAISDKTool } from 'llmprogram/ai-sdk';

async function main(): Promise<void> {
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
}

void main();
