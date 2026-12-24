import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { QuotaGuard, type QuotaKind } from './quota.js';
import { RateLimiter, withRetry } from './rate-limiter.js';
import type { ContextSearchResult, KnowledgeHit, MemoryHit, TokenUsage, ToolCaller, ToolResult, TraceTurn } from './types.js';

export class MekoToolError extends Error {
  constructor(public readonly tool: string, public readonly payload: unknown) {
    super(`Meko tool ${tool} failed: ${JSON.stringify(payload).slice(0, 300)}`);
    this.name = 'MekoToolError';
  }
}

const isRateLimited = (e: unknown): boolean => JSON.stringify((e as MekoToolError)?.payload ?? String(e)).includes('RATE_LIMITED');

/** Extract the JSON payload from an MCP tool result (first text block). */
export function parseToolResult(tool: string, res: ToolResult): unknown {
  const blocks = Array.isArray(res.content) ? (res.content as { type: string; text?: string }[]) : [];
  const text = blocks.find((b) => b.type === 'text')?.text ?? '';
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text result */
  }
  if (res.isError || (data && typeof data === 'object' && 'error' in data)) throw new MekoToolError(tool, data);
  return data;
}

export interface MekoClientOptions {
  datapackId: string;
  agentId: string;
  caller: ToolCaller;
  quota?: QuotaGuard;
  limiter?: RateLimiter;
}

export class MekoClient {
  readonly datapackId: string;
  readonly agentId: string;
  private readonly caller: ToolCaller;
  private readonly quota: QuotaGuard;
  private readonly limiter: RateLimiter;

  constructor(opts: MekoClientOptions) {
    this.datapackId = opts.datapackId;
    this.agentId = opts.agentId;
    this.caller = opts.caller;
    this.quota = opts.quota ?? new QuotaGuard();
    this.limiter = opts.limiter ?? new RateLimiter();
  }

  /** Connect to Meko Cloud over Streamable HTTP with a bearer API key. */
  static async connect(opts: Omit<MekoClientOptions, 'caller'> & { apiKey: string; url?: string }): Promise<MekoClient & { close(): Promise<void> }> {
    const transport = new StreamableHTTPClientTransport(new URL(opts.url ?? 'https://mcp.mekodata.ai/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${opts.apiKey}`, 'User-Agent': 'rulerecall/0.1' } },
    });
    const client = new Client({ name: 'rulerecall', version: '0.1.0' });
    await client.connect(transport);
    const meko = new MekoClient({ ...opts, caller: client });
    return Object.assign(meko, { close: (): Promise<void> => client.close() });
  }

  private async call(tool: string, args: Record<string, unknown>, kind?: QuotaKind): Promise<unknown> {
    if (kind) this.quota.check(kind);
    const out = await withRetry(async () => {
      await this.limiter.take();
      return parseToolResult(tool, await this.caller.callTool({ name: tool, arguments: args }));
    }, isRateLimited);
    if (kind) this.quota.record(kind);
    return out;
  }

  /** Memories in the datapack (owner sees every member's), one page. Each row carries id, agent_id and created_at. */
  async memoriesList(conversationId: string, page = 1): Promise<{ memories: { id: string; agent_id: string; created_at: string; data: string }[]; total_pages: number }> {
    return (await this.call('memory_get_all', { conversation_id: conversationId, datapack_id: this.datapackId, agent_id: this.agentId, page, page_size: 100 })) as never;
  }

  /** Permanently deletes one memory; agentId must be the writer's. */
  async memoryDelete(conversationId: string, memoryId: string, agentId: string): Promise<void> {
    await this.call('memory_delete_by_id', { conversation_id: conversationId, datapack_id: this.datapackId, agent_id: agentId, memory_id: memoryId });
  }

  async conversationCreate(title?: string): Promise<string> {
    const r = (await this.call('conversation_create', { agent_id: this.agentId, datapack_id: this.datapackId, title })) as { id: string };
    return r.id;
  }

  /** One turn of the decision trace: what was asked, what was answered, and optionally the plan and the reason. */
  async conversationAddMessage(conversationId: string, turn: TraceTurn): Promise<void> {
    await this.call('conversation_add_message', {
      conversation_id: conversationId,
      agent_id: this.agentId,
      datapack_id: this.datapackId,
      input: turn.input,
      output: turn.output,
      plan: turn.plan,
      reasoning: turn.reasoning,
      metadata: turn.metadata ? JSON.stringify(turn.metadata) : undefined,
    }, 'conversation_turn');
  }

  async contextSearch(conversationId: string, query: string, limit = 8): Promise<ContextSearchResult> {
    type Raw = Partial<ContextSearchResult> & { results?: { memory?: ContextSearchResult['memory']; knowledge_base?: ContextSearchResult['knowledge_base']; conversation?: { hits?: unknown[] } | unknown[] } };
    const r = (await this.call('context_search', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, query, limit }, 'context_search')) as Raw;
    const b = r.results ?? r; // Meko nests the buckets under "results"
    const conv = b.conversation;
    return {
      memory: b.memory ?? [],
      knowledge_base: b.knowledge_base ?? [],
      conversation: Array.isArray(conv) ? conv : (conv?.hits ?? []),
      match_quality: r.match_quality,
      agent_hint: r.agent_hint,
      token_savings: r.token_savings,
    };
  }

  async knowledgebaseSearch(conversationId: string, query: string, limit = 8): Promise<KnowledgeHit[]> {
    const r = (await this.call('knowledgebase_search', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, query, limit }, 'knowledgebase_search')) as { results?: KnowledgeHit[] };
    return r.results ?? [];
  }

  /**
   * context_search plus the approved memories it leaves out. Meko scores a promoted memory at distance ~1.02 even for its own
   * text, and context_search drops distant results; knowledgebase_search ranks by text as well and returns it.
   */
  async teamSearch(conversationId: string, query: string, limit = 8): Promise<ContextSearchResult> {
    const [ctx, hits] = await Promise.all([this.contextSearch(conversationId, query, limit), this.knowledgebaseSearch(conversationId, query, limit)]);
    const seen = new Set(ctx.memory.map((m) => m.id));
    const inKnowledge = new Set(ctx.knowledge_base.map((k) => k.id));
    const approved = hits
      .filter((h) => h.metadata_filters?.source === 'memory' && !inKnowledge.has(h.id))
      .map((h) => ({ id: h.metadata_filters?.memory_id ?? h.id, memory: h.chunk_text, agent_id: h.metadata_filters?.agent_id }))
      .filter((m) => !seen.has(m.id));
    return { ...ctx, memory: [...ctx.memory, ...approved] };
  }

  async memoryAdd(conversationId: string, text: string, metadata?: Record<string, unknown>): Promise<string | null> {
    const r = (await this.call('memory_add', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, text, metadata: metadata ? JSON.stringify(metadata) : undefined }, 'memory_add')) as { results?: { id: string }[] };
    return r.results?.[0]?.id ?? null;
  }

  async memorySearch(conversationId: string, query: string, limit = 5): Promise<MemoryHit[]> {
    const r = (await this.call('memory_search', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, query, limit }, 'memory_search')) as { results?: MemoryHit[] };
    return r.results ?? [];
  }

  async trackTokenUsage(conversationId: string, u: TokenUsage): Promise<void> {
    await this.call('track_token_usage', { conversation_id: conversationId, datapack_id: this.datapackId, ...u, total_tokens: u.total_tokens ?? u.input_tokens + u.output_tokens });
  }

  /** Stores a file whole and returns its SHA-256, the key artifact_get reads it back by. Same bytes, same artifact. */
  async artifactPut(conversationId: string, filename: string, content: string, contentType = 'text/markdown'): Promise<string> {
    await this.call('artifact_put', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, filename, content_type: contentType, content_base64: Buffer.from(content, 'utf8').toString('base64') });
    return createHash('sha256').update(content, 'utf8').digest('hex');
  }

  /** Reads back a small (< 1 MB) text artifact by its SHA-256. */
  async artifactGet(conversationId: string, contentHash: string): Promise<string> {
    const r = (await this.call('artifact_get', { conversation_id: conversationId, agent_id: this.agentId, datapack_id: this.datapackId, content_hash: contentHash })) as { content_base64?: string };
    if (!r.content_base64) throw new MekoToolError('artifact_get', r);
    return Buffer.from(r.content_base64, 'base64').toString('utf8');
  }

  quotaSnapshot(): ReturnType<QuotaGuard['snapshot']> {
    return this.quota.snapshot();
  }
}
