// Writes reviews and the learning cycle to Supabase (schema onecontext, role onecontext_app).
// Every write is best effort: a missing DATABASE_URL or a database error prints a warning and never fails the review.
import postgres from 'postgres';

export interface ReviewRow {
  pr_number: number;
  verdict: 'approve' | 'request_changes';
  violations: number;
  /** Ids and kinds only, never the memory text. */
  memories_used: { kind: 'memory' | 'knowledge'; id: string }[];
  tokens: number;
  model: string;
  meko_conversation_id: string;
  artifact_hash: string;
  previous_artifact_hash: string | null;
}

export interface LearningRow {
  meko_memory_id: string;
  text: string;
  origin: 'review' | 'human' | 'agent';
  pr_number: number | null;
}

type Sql = ReturnType<typeof postgres>;

export class ReviewStore {
  private constructor(private readonly sql: Sql | null) {}

  static open(databaseUrl: string | undefined): ReviewStore {
    if (!databaseUrl) console.warn('DATABASE_URL is not set: reviews and learnings are not recorded in the database.');
    return new ReviewStore(databaseUrl ? postgres(databaseUrl, { prepare: false, max: 1, connect_timeout: 10 }) : null);
  }

  get enabled(): boolean {
    return this.sql !== null;
  }

  private async safe<T>(what: string, fn: (sql: Sql) => Promise<T>, fallback: T): Promise<T> {
    if (!this.sql) return fallback;
    try {
      return await fn(this.sql);
    } catch (e) {
      console.warn(`could not ${what}: ${(e as Error).message}`);
      return fallback;
    }
  }

  /** Hash of the last stored report for this PR, so the next review can read it back from Meko. */
  lastArtifactHash(pr: number): Promise<string | null> {
    return this.safe('read the previous review', async (sql) => {
      const [row] = await sql<{ artifact_hash: string | null }[]>`select artifact_hash from onecontext.reviews
        where pr_number = ${pr} and artifact_hash is not null order by created_at desc limit 1`;
      return row?.artifact_hash ?? null;
    }, null);
  }

  saveReview(r: ReviewRow): Promise<boolean> {
    return this.safe('record the review', async (sql) => {
      await sql`insert into onecontext.reviews (pr_number, verdict, violations, memories_used, tokens, model, meko_conversation_id, artifact_hash, previous_artifact_hash)
        values (${r.pr_number}, ${r.verdict}, ${r.violations}, ${sql.json(r.memories_used)}, ${r.tokens}, ${r.model}, ${r.meko_conversation_id}, ${r.artifact_hash}, ${r.previous_artifact_hash})`;
      return true;
    }, false);
  }

  logLearnings(rows: LearningRow[]): Promise<number> {
    return this.safe('record the learnings', async (sql) => {
      let n = 0;
      for (const l of rows) {
        const res = await sql`insert into onecontext.learnings_log (meko_memory_id, text, origin, pr_number)
          values (${l.meko_memory_id}, ${l.text.slice(0, 1000)}, ${l.origin}, ${l.pr_number}) on conflict (meko_memory_id) do nothing`;
        n += res.count;
      }
      return n;
    }, 0);
  }

  decide(ids: string[], status: 'promoted' | 'private', decidedBy: string): Promise<number> {
    return this.safe('record the decision', async (sql) => {
      const res = await sql`update onecontext.learnings_log set status = ${status}, decided_by = ${decidedBy}, decided_at = now()
        where meko_memory_id in ${sql(ids)}`;
      return res.count;
    }, 0);
  }

  async close(): Promise<void> {
    await this.sql?.end({ timeout: 2 });
  }
}
