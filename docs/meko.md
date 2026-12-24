# Meko integration

## Datapacks in this project

| Datapack | Used by | Contents |
|---|---|---|
| `rulerecall-taskapi` | Agents and reviews in this repository | Style guide, conventions, 8 ADRs, checklist, FAQ, team memories |
| `rulerecall-ofetch-realworld` | ofetch benchmark | Seven conventions (F01–F07) and their ADRs |

## Features used

| Feature | Where | Purpose |
|---|---|---|
| `datapack_create` | `init` | Creates the workspace |
| Knowledge base | `upload` | Holds the standards |
| `context_search` | Agents, review agent | One call across documents, memories and conversations |
| `knowledgebase_search` | Agents, review agent | Finds the learnings a person approved, which `context_search` misses |
| `memory_add` | Agents, learnings CLI | Saves decisions and corrections |
| Promote or keep private | Learnings CLI | A person decides what is shared |
| `conversation_create` | Every session | Groups calls and makes sessions traceable |
| `track_token_usage` | Agents, review agent | Token cost per conversation |
| `artifact_put`, `artifact_get` | Review agent | Stores each review report whole; the next review of the same PR reads it back by its SHA-256 |
| `conversation_add_message` | Review agent | One decision-trace turn per review |
| `memory_get_all`, `memory_delete_by_id` | Benchmark | Removes what a run wrote |
| Self-learning | By hand | Finds weak searches and replays them after a fix |

Not used: **Postgres inside the context.** The Supabase database in `supabase/migrations` is RuleRecall's own store for the
dashboard, the benchmark and the review records (`reviews`, `learnings_log`). It is not a Meko feature and is never sent to Meko.

## Decision trace

Each pull request review writes one `conversation_add_message` turn to its conversation (`review PR #<n>`):

| Field | Content |
|---|---|
| `input` | The request and the files the diff touches |
| `output` | The verdict, the broken rules with their files, and the summary |
| `plan` | The three steps the reviewer took |
| `reasoning` | How many team sources it relied on and which ADRs the violations cite |
| `metadata` | Source ids (`memory:<id>`, `knowledge:<id>`), violations, tokens, model, the report's SHA-256 and the previous report's |

Sources are stored by id, never by text. The same conversation id and report hash go into `onecontext.reviews`, so a row in the
database leads to its trace and its report in Meko. It costs one conversation turn per review.

Real example, the second review of PR #58 (conversation `4f8b4b5447674264becb76e558eb9f8d`, agent `review_agent:onecontext`):

```json
{
  "input": "Review PR #58 against the team rules. Files: packages/review-agent/src/cli.ts, …",
  "output": "Verdict: approve. No violations. The R01-R08 checklist applies to changes in apps/taskapi, and this PR touches none of it…",
  "plan": ["Search the team memory for the rules this diff touches.", "Check every added line against the rules returned.", "Compare with the previous report read back from Meko."],
  "reasoning": "Relied on 2 team sources (1 memories). 0 violation(s) cited no rule.",
  "metadata": {
    "sources": ["knowledge:268204f9-f980-5a3d-bcaf-6c6a9383f9b1", "memory:1ab47cc1-1fef-4829-9960-91af64c683e2"],
    "artifact_sha256": "7969728dd93db9909b5bed2da387be8a3fbf7d7b94dcddbccc4f87ac76c11372",
    "previous_artifact_sha256": "ef9b8acddbd00e0f50efcfdedd55ecec59636b7209c40d5ee51496c4cfecb05b",
    "fixed_since_previous": []
  }
}
```

## Connection

- MCP: `https://mcp.mekodata.ai/mcp`, over Streamable HTTP
- REST: `https://api.mekodata.ai/api/v1`
- Both take `Authorization: Bearer <MEKO_API_KEY>`

`packages/meko-client` wraps both. `MekoClient` covers the MCP tools and `MekoRest` the learnings review.

## Agent ids

Meko files memories under the exact `agent_id`. The format here is `<client>:<project>`, for example `claude_code:my-api`.
Changing it hides earlier memories from lookups that filter by the new id, which is why this repository keeps `:onecontext`.

## Limits

The Free plan's quota is **for life, not per month**. `QuotaGuard` counts calls in `.meko-usage.json`, in the folder the command
runs from, and stops at 80%:

| Call | Free limit | Guard stops at |
|---|---|---|
| `context_search`, `memory_search`, `knowledgebase_search` | 1,000 each | 800 |
| `memory_add` | 10,000 | 8,000 |
| Conversation turns | 1,000 | 800 |

The guard only counts calls made through `meko-client` from that folder. Claude Code and Codex spend the same quota without being
counted, so check the Meko portal before a large run.

The rate limit is 60 requests per minute with a burst of 10. The client waits its turn and retries rate-limit errors with growing pauses.

## Behaviour worth knowing

Observed in December 2026:

- Datapack tools require a `conversation_id`. A freshly generated UUID is accepted.
- `conversation_create` answers HTTP 500 without a `title`, so the protocol asks for one.
- `context_search` does not return promoted memories. Meko gives them a distance of about 1.02 even when the query is their exact
  text, against 0.15 to 0.40 for related documents, and `context_search` drops distant results. `knowledgebase_search` also
  matches words and returns them, so the protocol and the review agent use both.
- Datapack names are unique across the platform.
- Uploading a changed file creates a new document and keeps the old one. `upload` deletes the old versions.
- Tool errors can arrive inside an HTTP 200 answer. Check the payload, not only the status.
- The REST list of learnings names the text `data`, while MCP names it `memory`. The client always returns `memory`.
- Deleting a memory through REST answers 401 with an API key. MCP works.

## Improving searches

1. Look at `selflearning_status`, then `selflearning_query_log`.
2. Work out why a search scored low. Often the question was too broad.
3. Change the guide and run `upload`.
4. Replay the search with `selflearning_verify`. It uses one search from the quota.

Compare a single search before and after. The portal's overall figure is an average over weeks and moves slowly. See
[Writing standards](writing-standards.md).
