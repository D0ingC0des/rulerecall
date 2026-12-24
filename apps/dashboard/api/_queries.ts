// Shared by the API route and the build-time snapshot. Files starting with "_" are not deployed as routes.
import type postgres from 'postgres';

type Sql = ReturnType<typeof postgres>;

/** Runs the summary queries one after another: pipelining them on one connection hangs behind Supabase's transaction pooler. */
export async function loadSummary(s: Sql): Promise<Record<'byMode' | 'byTask' | 'byRule' | 'runs' | 'learning', unknown[]>> {
  const byMode = await s`select mode, agent, runs::int, avg_tokens::int, avg_violations::float, pct_tests_passed::float from onecontext.v_bench_summary order by agent, mode`;
  const byTask = await s`select r.task_id, t.title, replace(t.repo, 'onecontext/', 'rulerecall/') as repo, r.mode, round(avg(r.total_tokens))::int as avg_tokens, count(*)::int as runs
    from onecontext.bench_runs r join onecontext.bench_tasks t on t.id = r.task_id
    where r.finished_at is not null group by r.task_id, t.title, t.repo, r.mode order by r.task_id, r.mode`;
  const byRule = await s`select v.rule_id, r.mode, count(*)::int as violations
    from onecontext.rule_violations v join onecontext.bench_runs r on r.id = v.run_id
    group by v.rule_id, r.mode order by v.rule_id, r.mode`;
  const runs = await s`select r.task_id, r.mode, r.agent, r.input_tokens, r.output_tokens, r.cost_usd::float as cost_usd, r.total_tokens, r.tests_passed, r.finished_at,
           r.isolated, r.meko_searches, r.patch_path, r.model, r.cache_read_tokens, r.rules_checked, r.rules_passed,
           (select count(*)::int from onecontext.rule_violations v where v.run_id = r.id) as violations
    from onecontext.bench_runs r where r.finished_at is not null order by r.finished_at desc limit 200`;
  const learning = await s`select reviews, reviews_with_history, pending, promoted, private from onecontext.v_learning_cycle`;
  return { byMode: [...byMode], byTask: [...byTask], byRule: [...byRule], runs: [...runs], learning: [...learning] };
}
