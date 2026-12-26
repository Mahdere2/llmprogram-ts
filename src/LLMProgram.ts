import fs from 'fs';
import path from 'path';
import { OpenAI } from 'openai';
import yaml from 'js-yaml';
import { compilePrompt, type TemplateEngine } from './templates';
import Ajv, { JSONSchemaType } from 'ajv';
import { createHash } from 'crypto';
import { RedisClientType, createClient } from 'redis';
import { Database } from 'better-sqlite3';
import duckdb from 'duckdb';
import express from 'express';

// Define types for our configuration
export interface ModelConfig {
  provider: string;
  name: string;
  temperature: number;
  max_tokens: number;
  response_format: string;
}

export interface ProgramConfig {
  name: string;
  description?: string;
  version?: string;
  model: ModelConfig;
  system_prompt: string;
  input_schema: any;
  output_schema: any;
  template: string;
  template_engine?: TemplateEngine;
  database?: {
    path?: string;
  };
}

export interface LLMProgramOptions {
  enable_cache?: boolean;
  redis_url?: string;
  cache_ttl?: number;
  max_workers?: number;
  tools?: Array<any>;
  api_key?: string;
  base_url?: string;
}

export interface LLMResponse {
  [key: string]: any;
  log_id?: string;
}

const DEFAULT_MAX_WORKERS = 4;

export interface Metrics {
  total_calls: number;
  cache_hits: number;
  total_tokens: number;
  total_cost: number;
  avg_response_time: number;
  tool_calls: number;
}

export class LLMProgramError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LLMProgramError';
  }
}

export class ValidationError extends LLMProgramError {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class SQLiteLogger {
  private db: any;
  private initialized: boolean = false;
  private queue: Array<any> = [];
  private processing: boolean = false;

  constructor(private program_path: string, private db_path?: string) {
    if (!db_path) {
      this.db_path = program_path.replace(/\.[^/.]+$/, '') + '.db';
    }
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;

    // In a real implementation, we would initialize the SQLite database here
    // For now, we'll just mark it as initialized
    this.initialized = true;
  }

  async logExecution(
    function_input: any,
    function_output: any,
    llm_input: string,
    llm_output: string,
    function_version: string,
    response_metadata: any,
    execution_time: number
  ): Promise<string> {
    await this.ensureInitialized();
    
    // In a real implementation, we would log to the database here
    // For now, we'll just return a mock log ID
    const log_id = Math.random().toString(36).substring(2, 15);
    return log_id;
  }
}

export class RedisCacheManager {
  private redis: RedisClientType | null = null;
  private initialized: boolean = false;

  constructor(
    private redis_url: string = "redis://localhost:6379",
    private ttl: number = 3600
  ) {}

  async ensureConnection(): Promise<void> {
    if (this.initialized) return;

    try {
      this.redis = createClient({ url: this.redis_url });
      await this.redis.connect();
      this.initialized = true;
    } catch (error: any) {
      throw new LLMProgramError(`Redis connection failed: ${error.message}`);
    }
  }

  generateCacheKey(prompt: string, params: any): string {
    const cacheData = {
      prompt,
      params
    };
    return `llm_cache:${createHash('md5')
      .update(JSON.stringify(cacheData))
      .digest('hex')}`;
  }

  async get(key: string): Promise<any | null> {
    await this.ensureConnection();
    if (!this.redis) return null;

    try {
      const cachedData = await this.redis.get(key);
      return cachedData ? JSON.parse(cachedData) : null;
    } catch (error: any) {
      console.error(`Failed to retrieve from Redis cache: ${error.message}`);
      return null;
    }
  }

  async set(key: string, value: any): Promise<void> {
    await this.ensureConnection();
    if (!this.redis) return;

    try {
      await this.redis.set(key, JSON.stringify(value), { EX: this.ttl });
    } catch (error: any) {
      console.error(`Failed to store in Redis cache: ${error.message}`);
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit();
      this.initialized = false;
    }
  }
}

export class LLMProgram {
  private config: ProgramConfig;
  private client: OpenAI;
  private cache_manager: RedisCacheManager | null;
  private metrics: Metrics;
  private logger: SQLiteLogger;
  private version: string;
  private tools: Array<any> = [];
  private local_cache: Map<string, { value: any; timestamp: number }> = new Map();
  private local_cache_ttl: number = 300; // 5 minutes
  private compiledTemplate: (context: object) => string;
  private readonly maxWorkers: number;

  constructor(
    private program_path: string,
    options: LLMProgramOptions = {}
  ) {
    // Load config
    this.config = this.loadConfig();
    this.compiledTemplate = compilePrompt(this.config.template, this.config.template_engine);
    const { max_workers = DEFAULT_MAX_WORKERS } = options;
    this.maxWorkers = Number.isInteger(max_workers) && max_workers > 0 ? max_workers : DEFAULT_MAX_WORKERS;
    
    // Initialize OpenAI client
    this.client = new OpenAI({
      apiKey: options.api_key || process.env.OPENAI_API_KEY,
      baseURL: options.base_url
    });
    
    // Initialize cache manager
    this.cache_manager = options.enable_cache !== false ? 
      new RedisCacheManager(options.redis_url, options.cache_ttl) : null;
    
    // Initialize metrics
    this.metrics = {
      total_calls: 0,
      cache_hits: 0,
      total_tokens: 0,
      total_cost: 0,
      avg_response_time: 0,
      tool_calls: 0
    };
    
    // Initialize logger
    const dbPath = this.config.database?.path;
    this.logger = new SQLiteLogger(program_path, dbPath);
    
    // Set version
    this.version = this.config.version || '1.0.0';
    
    // Set tools
    if (options.tools) {
      this.tools = options.tools;
    }
  }

  private loadConfig(): ProgramConfig {
    const fileContent = fs.readFileSync(this.program_path, 'utf8');
    return yaml.load(fileContent) as ProgramConfig;
  }

  private renderTemplate(context: any): string {
    return this.compiledTemplate(context);
  }

  private validateInput(inputData: any): void {
    const ajv = new Ajv();
    const validate = ajv.compile(this.config.input_schema);
    
    if (!validate(inputData)) {
      throw new ValidationError(`Input validation failed: ${JSON.stringify(validate.errors)}`);
    }
  }

  private validateOutput(outputData: any): void {
    const ajv = new Ajv();
    const validate = ajv.compile(this.config.output_schema);
    
    if (!validate(outputData)) {
      throw new ValidationError(`Output validation failed: ${JSON.stringify(validate.errors)}`);
    }
  }

  get name(): string {
    return this.config.name;
  }

  get description(): string | undefined {
    return this.config.description;
  }

  /** A copy keeps adapter callers from mutating the schema used for validation. */
  get inputSchema(): ProgramConfig['input_schema'] {
    return structuredClone(this.config.input_schema);
  }

  private cleanLocalCache(): void {
    const now = Date.now();
    for (const [key, entry] of this.local_cache.entries()) {
      if (now - entry.timestamp > this.local_cache_ttl * 1000) {
        this.local_cache.delete(key);
      }
    }
  }

  async batchProcess(inputs: Array<any>): Promise<Array<any>> {
    // Clean local cache before processing
    this.cleanLocalCache();

    const results = new Array<any>(inputs.length);
    let next = 0;
    let failed = false;
    const worker = async () => {
      while (!failed) {
        const index = next++;
        if (index >= inputs.length) return;
        try {
          results[index] = await this.call(inputs[index]);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(this.maxWorkers, inputs.length) }, worker));
    
    return results;
  }

  async call(input: any): Promise<LLMResponse> {
    const startTime = Date.now();
    
    try {
      // Validate input
      this.validateInput(input);
      
      // Render template
      const userPrompt = this.renderTemplate(input);
      
      // Check local cache first
      const cacheKey = this.cache_manager?.generateCacheKey(userPrompt, input);
      if (cacheKey) {
        const cachedEntry = this.local_cache.get(cacheKey);
        if (cachedEntry && Date.now() - cachedEntry.timestamp <= this.local_cache_ttl * 1000) {
          this.metrics.cache_hits++;
          console.error(`Local cache hit for program ${this.program_path}`);
          
          // Log the cached execution
          const executionTime = (Date.now() - startTime) / 1000;
          const logId = await this.logger.logExecution(
            input,
            cachedEntry.value,
            userPrompt,
            JSON.stringify(cachedEntry.value),
            this.version,
            { cache_hit: true, cache_source: 'local' },
            executionTime
          );
          
          return { ...cachedEntry.value, log_id: logId };
        }
      }
      
      // Check Redis cache if enabled
      if (this.cache_manager && cacheKey) {
        const cachedResponse = await this.cache_manager.get(cacheKey);
        if (cachedResponse) {
          this.metrics.cache_hits++;
          console.error(`Redis cache hit for program ${this.program_path}`);
          
          // Update local cache
          this.local_cache.set(cacheKey, {
            value: cachedResponse,
            timestamp: Date.now()
          });
          
          // Log the cached execution
          const executionTime = (Date.now() - startTime) / 1000;
          const logId = await this.logger.logExecution(
            input,
            cachedResponse,
            userPrompt,
            JSON.stringify(cachedResponse),
            this.version,
            { cache_hit: true, cache_source: 'redis' },
            executionTime
          );
          
          return { ...cachedResponse, log_id: logId };
        }
      }
      
      // Prepare messages
      const messages: any = [
        { role: "system", content: this.config.system_prompt },
        { role: "user", content: userPrompt }
      ];
      
      // Make API call
      const response = await this.client.chat.completions.create({
        model: this.config.model.name,
        messages: messages as any,
        temperature: this.config.model.temperature,
        max_tokens: this.config.model.max_tokens,
        response_format: { type: this.config.model.response_format as any }
      });
      
      // Parse and validate response
      const result = JSON.parse(response.choices[0].message.content || '{}');
      this.validateOutput(result);
      
      // Update metrics
      const executionTime = (Date.now() - startTime) / 1000;
      this.metrics.total_calls++;
      this.metrics.avg_response_time = this.metrics.total_calls > 1 ? 
        ((this.metrics.avg_response_time * (this.metrics.total_calls - 1) + executionTime) /
        this.metrics.total_calls) : executionTime;
      
      if (response.usage) {
        this.metrics.total_tokens += response.usage.total_tokens;
        // Approximate cost calculation
        const costPer1kTokens = 0.002; // Example rate
        this.metrics.total_cost += (response.usage.total_tokens / 1000) * costPer1kTokens;
      }
      
      // Cache the result if caching is enabled
      if (this.cache_manager && cacheKey) {
        await this.cache_manager.set(cacheKey, result);
        // Update local cache
        this.local_cache.set(cacheKey, {
          value: result,
          timestamp: Date.now()
        });
      }
      
      // Log the execution
      const logId = await this.logger.logExecution(
        input,
        result,
        userPrompt,
        JSON.stringify(result),
        this.version,
        {},
        executionTime
      );
      
      // Add log ID to the result
      result.log_id = logId;
      
      console.error(`Program ${this.program_path} executed successfully in ${executionTime.toFixed(2)}s`);
      return result;
      
    } catch (error: any) {
      if (error instanceof Error) {
        const Failure = error instanceof ValidationError ? ValidationError : LLMProgramError;
        throw new Failure(`LLM program execution failed: ${error.message}`);
      } else {
        throw new LLMProgramError(`LLM program execution failed: ${String(error)}`);
      }
    }
  }

  getMetrics(): Metrics {
    return { ...this.metrics };
  }

  async close(): Promise<void> {
    if (this.cache_manager) {
      await this.cache_manager.close();
    }
  }
}

export default LLMProgram;
