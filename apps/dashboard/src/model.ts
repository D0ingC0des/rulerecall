// Pure helpers that turn the API payload into what the page shows (unit-tested).
export type Mode = 'baseline' | 'meko';

export interface ModeRow { mode: Mode; agent: string; runs: number; avg_tokens: number; avg_violations: number; pct_tests_passed: number }
export interface TaskRow { task_id: string; title: string; repo?: string | null; mode: Mode; avg_tokens: number; runs: number }
export interface RuleRow { rule_id: string; mode: Mode; violations: number }
export interface RunRow { task_id: string; mode: Mode; agent: string; input_tokens?: number; output_tokens?: number; cost_usd?: number | string | null; total_tokens: number; tests_passed: boolean; finished_at: string; violations: number;
  /** Traceability, null on runs recorded before isolation (the T04 pilot). */
  isolated?: boolean | null; meko_searches?: number | null; patch_path?: string | null;
  /** Null on runs recorded before 2026-12-11. cache_read_tokens null means total_tokens still includes cache reads. */
  model?: string | null; cache_read_tokens?: number | null;
  /** Hidden team-rule checks on real-world tasks; null on taskapi tasks (scored by lint). */
  rules_checked?: number | null; rules_passed?: number | null }
/** Counts from onecontext.v_learning_cycle; absent in snapshots taken before 2026-12-24. */
export interface LearningCycle { reviews: number; reviews_with_history: number; pending: number; promoted: number; private: number }
export interface Summary { byMode: ModeRow[]; byTask: TaskRow[]; byRule: RuleRow[]; runs: RunRow[]; learning?: LearningCycle[] }

export interface Headline {
  runs: number;
  tokens: Record<Mode, number | null>;
  tokenReductionPct: number | null;
  violations: Record<Mode, number | null>;
  testsPassedPct: Record<Mode, number | null>;
}

/** Run-weighted averages across agents, per mode. */
export function headline(rows: ModeRow[]): Headline {
  const agg = (mode: Mode, pick: (r: ModeRow) => number): number | null => {
    const rs = rows.filter((r) => r.mode === mode);
    const n = rs.reduce((a, r) => a + r.runs, 0);
    return n ? rs.reduce((a, r) => a + pick(r) * r.runs, 0) / n : null;
  };
  const tokens = { baseline: agg('baseline', (r) => r.avg_tokens), meko: agg('meko', (r) => r.avg_tokens) };
  return {
    runs: rows.reduce((a, r) => a + r.runs, 0),
    tokens,
    tokenReductionPct: tokens.baseline && tokens.meko !== null ? (1 - tokens.meko / tokens.baseline) * 100 : null,
    violations: { baseline: agg('baseline', (r) => r.avg_violations), meko: agg('meko', (r) => r.avg_violations) },
    testsPassedPct: { baseline: agg('baseline', (r) => r.pct_tests_passed), meko: agg('meko', (r) => r.pct_tests_passed) },
  };
}

/** The model cost, tokens and quality are measured on: agents report those differently. Rules followed add up every agent. */
export const PRIMARY_MODEL = 'claude-sonnet-5-5';

/**
 * The runs behind cost, tokens and quality: isolated runs on the primary model as soon as there is at least one per mode;
 * before that, the pilot runs (flagged on the page as a first measurement).
 */
export function measuredRuns(runs: RunRow[]): { runs: RunRow[]; isolated: boolean } {
  const iso = runs.filter((r) => r.isolated && r.model === PRIMARY_MODEL);
  const both = iso.some((r) => r.mode === 'baseline') && iso.some((r) => r.mode === 'meko');
  return both ? { runs: iso, isolated: true } : { runs: runs.filter((r) => !r.isolated), isolated: false };
}

/** Headline averages straight from run rows (same shape as headline()). */
export function headlineFromRuns(runs: RunRow[]): Headline {
  const avg = (mode: Mode, pick: (r: RunRow) => number): number | null => {
    const rs = runs.filter((r) => r.mode === mode);
    return rs.length ? rs.reduce((a, r) => a + pick(r), 0) / rs.length : null;
  };
  const tokens = { baseline: avg('baseline', (r) => r.total_tokens), meko: avg('meko', (r) => r.total_tokens) };
  return {
    runs: runs.length,
    tokens,
    tokenReductionPct: tokens.baseline && tokens.meko !== null ? (1 - tokens.meko / tokens.baseline) * 100 : null,
    violations: { baseline: avg('baseline', (r) => r.violations), meko: avg('meko', (r) => r.violations) },
    testsPassedPct: { baseline: avg('baseline', (r) => (r.tests_passed ? 100 : 0)), meko: avg('meko', (r) => (r.tests_passed ? 100 : 0)) },
  };
}

/** Per-task averages from run rows, both modes side by side. */
export function tasksFromRuns(runs: RunRow[], titles: Record<string, string>): { task_id: string; title: string; baseline: number | null; meko: number | null }[] {
  const ids = [...new Set(runs.map((r) => r.task_id))].sort();
  const avg = (id: string, mode: Mode): number | null => {
    const rs = runs.filter((r) => r.task_id === id && r.mode === mode);
    return rs.length ? rs.reduce((a, r) => a + r.total_tokens, 0) / rs.length : null;
  };
  return ids.map((id) => ({ task_id: id, title: titles[id] ?? id, baseline: avg(id, 'baseline'), meko: avg(id, 'meko') }));
}

/** Team-rule checks passed, per mode, over the runs that carry them. */
export function rulesFollowed(runs: RunRow[]): Record<Mode, { passed: number; checked: number }> {
  const sum = (mode: Mode) => runs.filter((r) => r.mode === mode && r.rules_checked).reduce((a, r) => ({ passed: a.passed + (r.rules_passed ?? 0), checked: a.checked + (r.rules_checked ?? 0) }), { passed: 0, checked: 0 });
  return { baseline: sum('baseline'), meko: sum('meko') };
}

export interface AgentRules { label: string; rules: Record<Mode, { passed: number; checked: number }> }

/** Rule checks over every isolated run, all agents added up, plus one entry per agent/model (primary model first). */
export function rulesAcrossAgents(runs: RunRow[]): { total: Record<Mode, { passed: number; checked: number }>; byAgent: AgentRules[] } {
  const counted = runs.filter((r) => r.isolated && r.rules_checked);
  const keys = [...new Set(counted.map((r) => r.model ?? r.agent))]
    .sort((a, b) => (a === PRIMARY_MODEL ? -1 : b === PRIMARY_MODEL ? 1 : a.localeCompare(b)));
  return {
    total: rulesFollowed(counted),
    byAgent: keys.map((k) => ({ label: modelLabel(k), rules: rulesFollowed(counted.filter((r) => (r.model ?? r.agent) === k)) })),
  };
}

/** "claude-sonnet-5-5" -> "Claude Sonnet 5.5"; "codex (default model)" -> "Codex". */
export function modelLabel(model: string): string {
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(model);
  if (claude) return `Claude ${claude[1]!.charAt(0).toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}.${claude[3]}`;
  return model.startsWith('codex') ? 'Codex' : model;
}

export interface TaskSide { runs: number; cost: number | null; tokens: number | null; rules: { passed: number; checked: number } | null; violations: number }
export interface TaskDetail { task_id: string; title: string; repo: string; baseline: TaskSide; meko: TaskSide }

/** One entry per task, both modes side by side: what the list on the page shows. */
export function taskDetails(runs: RunRow[], meta: Record<string, { title: string; repo?: string | null }>): TaskDetail[] {
  const side = (rs: RunRow[]): TaskSide => {
    const costs = rs.map(runCost).filter((c): c is RunCost => c !== null);
    const checked = rs.reduce((a, r) => a + (r.rules_checked ?? 0), 0);
    return {
      runs: rs.length,
      cost: costs.length ? costs.reduce((a, c) => a + c.usd, 0) / costs.length : null,
      tokens: rs.length ? rs.reduce((a, r) => a + r.total_tokens, 0) / rs.length : null,
      rules: checked ? { passed: rs.reduce((a, r) => a + (r.rules_passed ?? 0), 0), checked } : null,
      violations: rs.reduce((a, r) => a + r.violations, 0),
    };
  };
  return [...new Set(runs.map((r) => r.task_id))].sort().map((id) => ({
    task_id: id, title: meta[id]?.title ?? id, repo: meta[id]?.repo ?? '',
    baseline: side(runs.filter((r) => r.task_id === id && r.mode === 'baseline')),
    meko: side(runs.filter((r) => r.task_id === id && r.mode === 'meko')),
  }));
}

/** One row per task with both modes side by side, in task order. */
export function pairByTask(rows: TaskRow[]): { task_id: string; title: string; baseline: number | null; meko: number | null }[] {
  const map = new Map<string, { task_id: string; title: string; baseline: number | null; meko: number | null }>();
  for (const r of rows) {
    const e = map.get(r.task_id) ?? { task_id: r.task_id, title: r.title, baseline: null, meko: null };
    e[r.mode] = r.avg_tokens;
    map.set(r.task_id, e);
  }
  return [...map.values()].sort((a, b) => a.task_id.localeCompare(b.task_id));
}

export const RULES = ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08'] as const;

export function pairByRule(rows: RuleRow[]): { rule_id: string; baseline: number; meko: number }[] {
  return RULES.map((id) => ({
    rule_id: id,
    baseline: rows.find((r) => r.rule_id === id && r.mode === 'baseline')?.violations ?? 0,
    meko: rows.find((r) => r.rule_id === id && r.mode === 'meko')?.violations ?? 0,
  }));
}

export const fmtInt = (n: number | null): string => (n === null ? '–' : Math.round(n).toLocaleString('en-US'));
export const fmtK = (n: number | null): string => (n === null ? '–' : n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(Math.round(n)));

/**
 * Claude Sonnet 5.5 list price, USD per million tokens (the bench model, BENCH_CLAUDE_MODEL).
 * Used only for runs recorded before cost_usd existed: every input token is priced as fresh input,
 * with no cache discount, so the estimate is an upper bound.
 */
export const LIST_PRICE = { input: 2, output: 10 } as const;

export interface RunCost { usd: number; estimated: boolean }

/** Real cost reported by the agent when present; otherwise a list-price upper bound for Claude runs; null if neither. */
export function runCost(r: RunRow): RunCost | null {
  if (r.cost_usd !== null && r.cost_usd !== undefined && r.cost_usd !== '') return { usd: Number(r.cost_usd), estimated: false };
  if (r.agent !== 'claude' || r.input_tokens === undefined || r.output_tokens === undefined) return null;
  return { usd: (r.input_tokens * LIST_PRICE.input + r.output_tokens * LIST_PRICE.output) / 1_000_000, estimated: true };
}

export interface CostSummary { perRun: Record<Mode, number | null>; savedPerRunUsd: number | null; savedPct: number | null; estimated: boolean }

/** Average cost per run in each mode, over the runs that have a cost. */
export function costSummary(runs: RunRow[]): CostSummary {
  let estimated = false;
  const avg = (mode: Mode): number | null => {
    const cs = runs.filter((r) => r.mode === mode).map(runCost).filter((c): c is RunCost => c !== null);
    if (cs.some((c) => c.estimated)) estimated = true;
    return cs.length ? cs.reduce((a, c) => a + c.usd, 0) / cs.length : null;
  };
  const perRun = { baseline: avg('baseline'), meko: avg('meko') };
  const saved = perRun.baseline !== null && perRun.meko !== null ? perRun.baseline - perRun.meko : null;
  return { perRun, savedPerRunUsd: saved, savedPct: saved !== null && perRun.baseline ? (saved / perRun.baseline) * 100 : null, estimated };
}

export const fmtUsd = (n: number | null): string => (n === null ? '–' : `$${n.toFixed(2)}`);

/** One shared-memory event for the timeline (no personal data: agent, text, time, state). */
export interface MemoryEvent { agent: string; text: string; created_at: string; state: 'learning' | 'shared' }

/** Oldest first, so the timeline reads as a story. */
export const sortTimeline = (events: MemoryEvent[]): MemoryEvent[] => [...events].sort((a, b) => a.created_at.localeCompare(b.created_at));

/** "claude_code:onecontext" -> "Claude Code". */
export function agentLabel(agentId: string): string {
  const id = agentId.split(':')[0] ?? agentId;
  const known: Record<string, string> = { claude_code: 'Claude Code', codex: 'Codex', review_agent: 'Review agent', meko_agent: 'Meko' };
  return known[id] ?? id.replace(/_/g, ' ');
}
