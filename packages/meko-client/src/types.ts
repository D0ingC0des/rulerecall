export interface MemoryHit {
  id: string;
  memory: string;
  agent_id?: string;
  score?: number;
}

export interface KnowledgeHit {
  id: string;
  chunk_text: string;
  document_id?: string;
  rerank_score?: number;
  /** Approved memories live in the knowledge base with source "memory" and the original memory id. */
  metadata_filters?: { source?: string; memory_id?: string; agent_id?: string };
}

export interface ContextSearchResult {
  memory: MemoryHit[];
  knowledge_base: KnowledgeHit[];
  conversation: unknown[];
  match_quality?: string;
  agent_hint?: string;
  /** Meko's own estimate of tokens sent vs saved for this retrieval. */
  token_savings?: { total_tokens?: number; tokens_saved?: number };
}

export interface TokenUsage {
  name: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens?: number;
  model?: string;
}

export interface Learning {
  id: string;
  memory: string;
  [k: string]: unknown;
}

export interface ToolResult {
  content?: unknown;
  isError?: unknown;
  [k: string]: unknown;
}

/** The subset of an MCP client this package needs; lets tests inject a fake. */
export interface ToolCaller {
  callTool(params: { name: string; arguments: Record<string, unknown> }): Promise<ToolResult>;
}

/** One conversation_add_message turn. Meko stores it as a span in the conversation's trace. */
export interface TraceTurn {
  input: string;
  output: string;
  /** 2–4 imperative sentences. */
  plan?: string[];
  reasoning?: string;
  metadata?: Record<string, unknown>;
}
