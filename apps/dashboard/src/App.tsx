import { APP_VERSION } from './consts/app-version';
import { useEffect, useState, type ReactElement } from 'react';
import { agentLabel, costSummary, fmtInt, fmtK, fmtUsd, headlineFromRuns, LIST_PRICE, measuredRuns, modelLabel, pairByRule, PRIMARY_MODEL, rulesAcrossAgents, sortTimeline, taskDetails, type MemoryEvent, type Mode, type Summary } from './model.js';
import memorySnapshot from './memory.json';

const MODE_LABEL: Record<Mode, string> = { baseline: 'Without Meko', meko: 'With Meko' };

function Legend(): ReactElement {
  return (
    <div className="legend" aria-hidden="true">
      {(['baseline', 'meko'] as Mode[]).map((m) => (
        <span key={m} className="legend-item"><span className={`swatch swatch-${m}`} />{MODE_LABEL[m]}</span>
      ))}
    </div>
  );
}

interface Pair { key: string; label: string; baseline: number | null; meko: number | null }

/** Horizontal paired bars on one shared scale; each bar has a hover tooltip and a direct value label. */
function PairedBars({ rows, format, unit }: { rows: Pair[]; format: (n: number | null) => string; unit: string }): ReactElement {
  const max = Math.max(1, ...rows.flatMap((r) => [r.baseline ?? 0, r.meko ?? 0]));
  return (
    <div className="bars" role="list">
      {rows.map((r) => (
        <div key={r.key} className="bar-group" role="listitem">
          <div className="bar-label">{r.label}</div>
          <div className="bar-pair">
            {(['baseline', 'meko'] as Mode[]).map((m) => {
              const v = r[m];
              return (
                <div key={m} className="bar-row" tabIndex={0} aria-label={`${r.label}, ${MODE_LABEL[m]}: ${v === null ? 'no runs' : `${format(v)} ${unit}`}`}>
                  <div className={`bar bar-${m}`} style={{ width: v ? `${(v / max) * 100}%` : '0' }} />
                  <span className="bar-value">{v === null ? 'no runs yet' : format(v)}</span>
                  <span className="tooltip" role="tooltip">{MODE_LABEL[m]}: {v === null ? 'no runs yet' : `${format(v)} ${unit}`}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

const RULE_NAMES: Record<string, string> = {
  R01: 'Errors as { code, message }', R02: 'Input validated with zod', R03: 'Soft delete only', R04: 'Timestamps in UTC',
  R05: 'Cursor pagination, max 50', R06: 'Plural kebab-case routes', R07: 'No any', R08: 'Tests for every change',
};
const fmtDec = (n: number | null): string => (n === null ? '–' : n.toFixed(1));

function Tile({ label, value, note, accent }: { label: string; value: string; note?: string; accent?: boolean }): ReactElement {
  return (
    <div className={accent ? 'tile tile-accent' : 'tile'}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-note">{note}</div>}
    </div>
  );
}

/** Light/dark switch. The choice is stored; without one the page follows the system setting (script in index.html). */
function ThemeToggle(): ReactElement {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    const t = document.documentElement.dataset.theme;
    setDark(t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  }, []);
  const toggle = (): void => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try { localStorage.setItem('theme', next ? 'dark' : 'light'); } catch { /* private mode */ }
  };
  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title="Toggle dark mode">
      <span aria-hidden="true">{dark ? '☀' : '☾'}</span>
    </button>
  );
}

const REPO = 'https://github.com/D0ingC0des/rulerecall';
const VIDEO = 'https://youtu.be/kCBIDmeSOQI';

export function App({ initial }: { initial: Summary }): ReactElement {
  const [data, setData] = useState<Summary>(initial);

  // The page ships prerendered with a build-time snapshot; this only refreshes it with newer runs.
  useEffect(() => {
    fetch('/api/summary')
      .then(async (r) => (r.ok ? ((await r.json()) as Summary) : null))
      .then((d) => { if (d && d.runs.length) setData(d); })
      .catch(() => undefined);
  }, []);

  const measured = measuredRuns(data.runs);
  const h = headlineFromRuns(measured.runs);
  const meta = Object.fromEntries(data.byTask.map((t) => [t.task_id, { title: t.title, repo: t.repo }]));
  const tasks = taskDetails(measured.runs, meta);
  // Rules add up across every agent; cost, tokens and quality stay on the primary model.
  const { total: rf, byAgent } = rulesAcrossAgents(data.runs);
  const primary = modelLabel(PRIMARY_MODEL);
  // Per task: every isolated agent/model (primary first); before isolation, the pilot runs.
  const listRuns = measured.isolated ? data.runs.filter((r) => r.isolated) : measured.runs;
  const who = (r: { model?: string | null; agent: string }) => r.model ?? r.agent;
  const perTask = [...new Set(listRuns.map((r) => r.task_id))].sort().map((id) => {
    const rs = listRuns.filter((r) => r.task_id === id);
    const labels = [...new Set(rs.map(who))].sort((a, b) => (a === PRIMARY_MODEL ? -1 : b === PRIMARY_MODEL ? 1 : a.localeCompare(b)));
    return { id, title: meta[id]?.title ?? id, repo: meta[id]?.repo ?? '', agents: labels.map((l) => ({ l, d: taskDetails(rs.filter((r) => who(r) === l), meta)[0]! })) };
  });
  const pct = (x: { passed: number; checked: number }) => (x.checked ? Math.round((100 * x.passed) / x.checked) : null);
  const ruleRows = pairByRule(data.byRule);
  const rules = ruleRows.map((r) => ({ key: r.rule_id, label: `${r.rule_id} · ${RULE_NAMES[r.rule_id]}`, baseline: r.baseline, meko: r.meko }));
  const rulesAllZero = ruleRows.every((r) => r.baseline === 0 && r.meko === 0);
  const agents = [...new Set(data.runs.map((r) => r.agent))].join(', ') || '–';
  const v = h.violations; const t = h.testsPassedPct;
  const qualityValue = v.meko === 0 && v.baseline === 0 && t.meko === 100 && t.baseline === 100 ? 'All clear' : `${fmtDec(v.meko)} vs ${fmtDec(v.baseline)}`;
  const pilot = !measured.isolated;
  const cost = costSummary(measured.runs);
  const onPrimary = pilot ? '' : ` · ${primary.replace('Claude ', '')}`;
  const saves = cost.savedPct !== null && cost.savedPct > 0;
  const timeline = sortTimeline(memorySnapshot as MemoryEvent[]);

  return (
    <main className="page">
      <header className="hero">
        <ThemeToggle />
        <p className="eyebrow"><img src="/favicon.svg" width="20" height="20" alt="" /> RuleRecall · ContextCon 2027, theme 1</p>
        <h1>One shared memory for Claude Code and Codex</h1>
        <p className="lede">
          Your team's rules and decisions live in one <strong>Meko</strong> datapack that every coding agent and the PR reviewer read and write.
        </p>
        <div className="hero-stat" aria-label="Headline result">
          <span className="hero-num">{pct(rf.meko) === null ? '–' : `${pct(rf.meko)}%`}<span className="hero-num-label">of team rules followed</span></span>
          <span>with Meko on a real open-source repository, against {pct(rf.baseline) ?? '–'}% without it ({rf.meko.passed}/{rf.meko.checked} vs {rf.baseline.passed}/{rf.baseline.checked} hidden checks{byAgent.length > 1 ? `, ${byAgent.length} models added up` : ''}).
            {byAgent.length > 0 && <> {byAgent.map((a) => `${a.label}: ${a.rules.meko.passed}/${a.rules.meko.checked} vs ${a.rules.baseline.passed}/${a.rules.baseline.checked}`).join(' · ')}.</>}
            {' '}Cost per task{measured.isolated ? ` on ${primary}` : ''}: {fmtUsd(cost.perRun.meko)} with Meko, {fmtUsd(cost.perRun.baseline)} without.
            <span className="muted"> {pilot ? `Pilot: ${h.runs} run${h.runs === 1 ? '' : 's'}.` : 'One run per task, mode and model. Rule checks are separate from the project\'s own tests, listed per run below.'}</span>
          </span>
        </div>
        {pilot && (
          <p className="remeasure-note">First measurement, being re-run in an isolated environment. <a href={`${REPO}/blob/main/bench/realworld/ofetch/RESULTS.md`}>Why</a></p>
        )}
        <div className="ctas">
          <a className="btn btn-primary" href={REPO}>View the code on GitHub</a>
          <a className="btn" href={VIDEO}>Watch the 3-minute demo</a>
          <a className="btn" href="#how-it-works">How it works</a>
          <a className="btn" href="#results">See the results</a>
        </div>
      </header>

      <section id="how-it-works" className="card anchor">
        <h2>How it works</h2>
        <ol className="steps">
          <li><strong>One memory.</strong> The team's style guide, API conventions and eight architecture decisions live in a Meko knowledge base. Decisions and corrections made in any session are saved as shared memories.</li>
          <li><strong>Every agent reads it.</strong> Claude Code and Codex call Meko's context search before writing code, so a rule taught to one agent is known by the other in the next session.</li>
          <li><strong>Reviews cite it.</strong> A review agent checks each pull request against that memory and quotes the rule it found, then learns from the fixes that get merged.</li>
        </ol>
        <div className="method">
          <strong>Benchmark method.</strong> Each run starts from a fresh git worktree. <strong>Without Meko</strong>, each tool only has its own
          partial notes file. <strong>With Meko</strong>, both read the same datapack. Runs are scored by the project's lint rules, its tests and
          the agent's own token report. <a href={`${REPO}/tree/main/packages/bench`}>Read the full method</a>
        </div>
      </section>

      <h2 id="results" className="section-title anchor">Results</h2>
      {pilot && <p className="banner">Pilot data: {h.runs} run(s) so far. The full benchmark (10 tasks × 2 modes × 2 agents) runs in January.</p>}

      <section className="tiles" aria-label="Headline results">
        <Tile accent label="Team rules followed" value={pct(rf.meko) === null ? '–' : `${pct(rf.meko)}% vs ${pct(rf.baseline) ?? '–'}%`} note={`hidden rule checks passed with vs without Meko${byAgent.length ? `, ${byAgent.map((a) => a.label).join(' + ')}` : ''}: ${rf.meko.passed}/${rf.meko.checked} vs ${rf.baseline.passed}/${rf.baseline.checked}`} />
        <Tile label={`Fresh tokens per task${onPrimary}`} value={`${fmtK(h.tokens.meko)} vs ${fmtK(h.tokens.baseline)}`} note={`with vs without Meko${h.tokenReductionPct === null ? '' : ` (${h.tokenReductionPct >= 0 ? '−' : '+'}${Math.round(Math.abs(h.tokenReductionPct))}%)`} · ${tasks.length} task(s), ${h.runs} run(s)`} />
        <Tile label={`Quality${onPrimary}`} value={qualityValue} note={`violations per run ${fmtDec(h.violations.meko)} vs ${fmtDec(h.violations.baseline)}; tests passing ${fmtInt(h.testsPassedPct.meko)}% vs ${fmtInt(h.testsPassedPct.baseline)}% (with vs without Meko)`} />
        <Tile label={`Cost per task${onPrimary}`} value={cost.savedPerRunUsd === null ? '–' : cost.savedPerRunUsd >= 0 ? `${fmtUsd(cost.savedPerRunUsd)} saved` : `${fmtUsd(-cost.savedPerRunUsd)} more`} note={`${fmtUsd(cost.perRun.meko)} vs ${fmtUsd(cost.perRun.baseline)} per run (with vs without Meko)${cost.estimated ? ' · estimated at list price, see below' : ''}`} />
      </section>

      <section className="card" id="tasks">
        <h2>Per task</h2>
        <p className="muted">Each task, without and with Meko. Rules: hidden checks of the team's own conventions, run after the agent finishes. Tokens: fresh input plus output (prompt-cache reads are billed at about a tenth and left out). Cost: as billed.</p>
        <ul className="task-list">
          {perTask.map((t) => (
            <li key={t.id} className="task-item">
              <div className="task-head"><span className="rule-id">{t.id}</span> <strong>{t.title}</strong>{t.repo ? <span className="muted"> · {t.repo}</span> : null}</div>
              {t.agents.map(({ l, d }) => (
                <div key={l} className="task-agent">
                  <div className="task-agent-name">{l}</div>
                  <dl className="task-sides">
                    {(['baseline', 'meko'] as const).map((m) => (
                      <div key={m} className={`task-side task-side-${m}`}>
                        <dt>{MODE_LABEL[m]} <span className="muted">({d[m].runs} run{d[m].runs === 1 ? '' : 's'})</span></dt>
                        <dd>{d[m].runs === 0 ? '–' : <>{d[m].rules ? <><strong>{d[m].rules!.passed}/{d[m].rules!.checked}</strong> rules followed</> : <><strong>{d[m].violations}</strong> lint violations</>}{d[m].cost !== null ? <> · {fmtUsd(d[m].cost)}</> : null} · {fmtK(d[m].tokens)} tokens</>}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </li>
          ))}
        </ul>
        {perTask.length < 4 && <p className="empty-note">More tasks arrive with the full benchmark in January.</p>}
      </section>

      <section className="card">
        <div className="card-head"><h2>Rule violations</h2>{rulesAllZero ? null : <Legend />}</div>
        <p className="muted">Violations found by the project lint rules and the missing-test check, across all runs.</p>
        {rulesAllZero ? (
          <>
            <p className="all-clear"><span aria-hidden="true">✓</span> 0 violations across all 8 rules, in both modes.</p>
            <ul className="rule-list">
              {ruleRows.map((r) => <li key={r.rule_id}><span className="rule-id">{r.rule_id}</span> {RULE_NAMES[r.rule_id]}</li>)}
            </ul>
          </>
        ) : (
          <PairedBars rows={rules} format={(n) => fmtInt(n)} unit="violations" />
        )}
      </section>

      <section className="card">
        <h2>What it costs</h2>
        <p><strong>Memory costs more per task. What it buys is rules no agent can guess.</strong></p>
        <p className="muted">
          With Meko a run{pilot ? '' : ` on ${primary}`} cost <strong>{fmtUsd(cost.perRun.meko)}</strong> against <strong>{fmtUsd(cost.perRun.baseline)}</strong> without it
          {cost.savedPct === null ? '.' : <>, <strong>{Math.round(Math.abs(cost.savedPct))}% {saves ? 'less' : 'more'}</strong>.</>}
          {saves && cost.savedPerRunUsd !== null && <> As an illustration only: if a small team ran 10 similar tasks a day for 22 working days, the pilot's difference would add up to about {fmtUsd(cost.savedPerRunUsd * 10 * 22)} a month. Real savings depend on the tasks, the model and the cache.</>}
        </p>
        <p className="muted small">
          {cost.estimated
            ? `Pilot runs were recorded before per-run cost was stored, so they are priced at the bench model's list price (Claude Sonnet 5.5: $${LIST_PRICE.input} per million input tokens, $${LIST_PRICE.output} per million output) with no cache discount. That is an upper bound. Benchmark runs use the cost Claude Code reports.`
            : 'Cost as reported by Claude Code for each run, cache pricing included.'}
        </p>
      </section>

      <section className="card" id="memory">
        <h2>Shared memory timeline</h2>
        <p className="muted">What each agent taught the team's Meko datapack, and when. A learning stays private until a person promotes it; then every agent reads it.</p>
        {timeline.length === 0 ? <p className="empty-note">No memories yet.</p> : (
          <ol className="timeline">
            {timeline.map((e, i) => (
              <li key={i} className={`tl-item tl-${e.state}`}>
                <div className="tl-meta">
                  <span className="tl-agent">{agentLabel(e.agent)}</span>
                  <span className={`tl-badge tl-badge-${e.state}`}>{e.state === 'shared' ? 'shared with every agent' : 'learning, waiting for review'}</span>
                  <time dateTime={e.created_at} className="muted">{e.created_at.slice(0, 16).replace('T', ' ')} UTC</time>
                </div>
                <p className="tl-text">{e.text}</p>
              </li>
            ))}
          </ol>
        )}
        {timeline.length < 5 && <p className="empty-note">The timeline fills up as Claude Code, Codex and the review agent learn during the January benchmark.</p>}
      </section>

      {data.learning?.[0] && (
        <section className="card" id="learning-cycle">
          <h2>Learning cycle</h2>
          <p className="muted">Every pull request review is recorded with its sources and a decision trace in Meko. A 👍 on a review turns its problems into learnings; a person promotes them to every agent or keeps them private.</p>
          <div className="tiles">
            <Tile label="Reviews recorded" value={fmtInt(data.learning[0].reviews)} note={`${fmtInt(data.learning[0].reviews_with_history)} compared with the previous report, read back from Meko`} />
            <Tile label="Learnings waiting" value={fmtInt(data.learning[0].pending)} note="saved from reviews or corrections, not shared yet" />
            <Tile label="Shared with every agent" value={fmtInt(data.learning[0].promoted)} note={`promoted by a person · ${fmtInt(data.learning[0].private)} kept private`} />
          </div>
        </section>
      )}

      <section className="card">
        <h2>Runs</h2>
        <p className="muted">Every run is a real agent session in a fresh worktree. Isolated runs link to the exact change the agent made. Each agent reports tokens its own way (Codex counts cached input, Claude Code's fresh tokens here leave it out), so compare modes within an agent, not agents with each other.</p>
        <div className="table-wrap" tabIndex={0} aria-label="Runs table, scrolls sideways">
          <table>
            <thead><tr><th>Task</th><th>Agent</th><th className="hide-sm">Model</th><th>Mode</th><th className="num">Tokens</th><th className="num"><span className="hide-sm">Violations</span><abbr className="show-sm" title="Violations">Viol.</abbr></th><th>Tests</th><th>Isolated</th><th className="num hide-sm">Meko searches</th><th className="hide-sm">Finished (UTC)</th></tr></thead>
            <tbody>
              {data.runs.map((r, i) => (
                <tr key={i}>
                  <td>{r.patch_path && r.isolated ? <a href={`${REPO}/blob/main/${r.patch_path}`} title="The change the agent made">{r.task_id}</a> : r.task_id}</td><td>{r.agent}</td><td className="hide-sm">{r.model ?? '–'}</td><td>{MODE_LABEL[r.mode]}</td>
                  <td className="num">{fmtInt(r.total_tokens)}</td><td className="num">{r.violations}</td>
                  <td>{r.tests_passed ? 'pass' : 'fail'}</td>
                  <td>{r.isolated ? <span className="badge badge-ok" title="Ran with --bare: no personal config reached the agent">yes</span> : <span className="badge" title="Recorded before isolation; being re-measured">pilot</span>}</td>
                  <td className="num hide-sm">{r.mode === 'meko' && r.meko_searches != null ? r.meko_searches : '–'}</td><td className="hide-sm">{r.finished_at.slice(0, 16).replace('T', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card cta-end">
        <h2>Try it on your own repo</h2>
        <p>Point Claude Code and Codex at one Meko datapack, upload your conventions, and let every agent start from what the team already decided.</p>
        <a className="btn btn-primary" href={`${REPO}#readme`}>Read the setup guide</a>
      </section>

      <footer className="footer">
        <div className="author">
          <img src="/inovatech-wolf.png" width="40" height="40" alt="InovaTech Web IA wolf mascot" loading="lazy" />
          <div>
            <div>Built by <a href="https://inovatechwebia.com.br" rel="author">InovaTech Web IA</a> (William Rodrigo Vaz Nunes)</div>
            <div className="author-links muted">
              <a href="https://inovatechwebia.com.br">Website</a>
              <a href="https://www.linkedin.com/company/inovatech-web-ia">LinkedIn</a>
              <a href="https://www.instagram.com/inovatechwebia">Instagram</a>
              <a href={REPO}>GitHub</a>
            </div>
          </div>
        </div>
        <p className="muted">
          Source and benchmark method: <a href={REPO}>github.com/D0ingC0des/rulerecall</a> (packages/bench). Built for ContextCon 2027 with Meko by YugabyteDB. · v{APP_VERSION}
        </p>
      </footer>
    </main>
  );
}
