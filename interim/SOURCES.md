# Sources for each mechanism

Each line says which behaviour a scenario rests on, whether it is **documented**, **observed** in
my own calls, or a requirement, and where. Aliases are listed in full at the end. Where the world adds something
the sources don't say, it is marked **world assumption**.

## Shared world facts

| Behaviour in the world | Basis | Source |
|---|---|---|
| Claude Opus 5.5: $4 input, $5 5-minute cache write (1.25x), $0.20 cache read (0.05x), $20 output per MTok; 5-minute default lifetime, refreshed on each use | documented | Prompt caching prices A |
| Anthropic `input_tokens` counts only tokens after the last cache breakpoint; total input = cache_read + cache_creation + input_tokens | documented | Prompt caching prices A |
| Changing thinking settings, or dropping thinking blocks, invalidates cached message blocks | documented | Prompt caching prices A |
| gpt-6.1-terra: $0.50 input, $0.025 cached, $0.625 30-minute write, $2.50 output per MTok | documented | OpenAI pricing |
| OpenAI GPT-5.6 and later: entries live at least 30 minutes, writes cost 1.25x; earlier models: no write charge, about 5–10 minutes of inactivity | documented | Prompt caching prices B |
| A different model never reuses another model's cache | documented | Prompt caching prices B |
| Pi exposes `setModel`, `model_select`, `session_before_compact` / `session_compact` (with `reason`) to plugins | documented | Pi extensions; Pi changelog |
| A compaction starts the next call on a cold cache | documented (prefix changes) | Prompt caching prices A and B (prefix must match exactly) |
| Pi drops another model's thinking blocks after a switch | documented in the brief | TRP2 Week 1 brief, requirement 5 |
| Gate, queues, dispatchers, recorder, FinOps API, people and owners | world assumption | Copperline is fictional; built from the brief's description |

## Scenario 1: Pinned by nobody (caused inside my plugin)

| Mechanism | Basis | Source |
|---|---|---|
| Text in a ticket can move a hosted decision engine's choice | documented (vendor-reported) | Jev injection report 2026 |
| A policy floor must hold whatever the engine says | requirement | TRP2 Week 1 brief, requirement 1 |
| The floor trusts a `source` label that the engine adapter can set, so engine advice passes as an engineer's pin | world assumption: this is the design flaw the scenario tests in my own plugin | my plugin design (floor applied after the engine; labels must not come from the engine) |

## Scenario 2: The cheap tier got expensive (caused by Pi or a provider)

| Mechanism | Basis | Source |
|---|---|---|
| OpenAI Responses API reports cached tokens as `input_tokens_details.cached_tokens`, a subset of `input_tokens` | documented | Prompt caching prices B |
| Chat Completions reports them as `prompt_tokens_details.cached_tokens` | documented | OpenAI Chat Completions API reference (usage object) |
| Anthropic reports cache reads in their own field, outside `input_tokens` | documented | Prompt caching prices A |
| Pi routes some OpenAI-compatible models through the Responses API | documented | Pi changelog (Responses API routing entries) |
| A Pi upgrade moves Copperline's OpenAI adapter from Chat Completions to Responses fields | world assumption | plausible from the two rows above; not a claim about a real Pi release |
| The same call reports usage under different field names depending on the API style, and a field the reader expects can be missing entirely, so a reader looking for the wrong name gets nothing and falls back to a default | **observed** (9 Dec 2026) | my own calls, below |

### Observed: the same model, two API styles, plus a third provider (9 Dec 2026)

The same prompt ("Say hi") to the same model (Groq, `openai/gpt-oss-20b`), sent through two API
styles, and to Gemini for comparison. Only the `usage` part of each response is shown.

Chat Completions (`/openai/v1/chat/completions`):
```json
"usage": {
    "prompt_tokens": 73,
    "completion_tokens": 116,
    "total_tokens": 189,
    "completion_tokens_details": { "reasoning_tokens": 65 }
}
```

Responses (`/openai/v1/responses`):
```json
"usage": {
    "input_tokens": 73,
    "input_tokens_details": { "cached_tokens": 0 },
    "output_tokens": 34,
    "output_tokens_details": { "reasoning_tokens": 14 },
    "total_tokens": 107
}
```

Gemini (`gemini-3.5-flash-lite:generateContent`):
```json
"usageMetadata": {
    "promptTokenCount": 2,
    "candidatesTokenCount": 9,
    "totalTokenCount": 11,
    "promptTokensDetails": [ { "modality": "TEXT", "tokenCount": 2 } ]
}
```

What this shows:
- The same 73 input tokens are `prompt_tokens` in one style and `input_tokens` in the other. Only
  the Responses style has a cached-token field (`input_tokens_details.cached_tokens`). The Chat
  Completions response here has no `prompt_tokens_details` at all.
- Gemini uses a third set of names (`promptTokenCount`, `usageMetadata`), and on this call no
  cached-token field appears.
- So a decoder written for one shape, reading another, finds no field. Unless it fails loudly, it
  quietly uses a default of 0. That is scenario 2's mechanism, and why my plugin must decode each
  provider and API style separately and flag a missing field instead of assuming 0.

## Scenario 3: Savings that did not bill (caused inside my plugin: the switch-cost estimate)

| Mechanism | Basis | Source |
|---|---|---|
| Write premium and cache lifetime differ between OpenAI model generations | documented | Prompt caching prices B |
| A switch onto a new model pays a cache write on the whole prefix | documented | Prompt caching prices A and B; TRP2 Week 1 brief, "When does a switch pay?" |
| A price-sheet job that serves a stale local copy leaves a new model without an entry, so the estimator falls back to default rules | world assumption: tests my plugin's price table and its freshness | my plugin's switch-cost estimator |
| Compaction is a cache reset and is priced as one | design | DESIGN.md (switch-cost model) |

## References

- **Prompt caching prices A**: Anthropic, Prompt caching, Claude developer documentation, https://platform.claude.com/docs/en/build-with-claude/prompt-caching (opened 9 Dec 2026).
- **Prompt caching prices B**: OpenAI, Prompt caching, API documentation, https://developers.openai.com/api/docs/guides/prompt-caching (opened 9 Dec 2026).
- **OpenAI pricing**: OpenAI, Pricing, https://developers.openai.com/api/docs/pricing (opened 9 Dec 2026).
- **Pi extensions**: Pi, Extension API (`docs/extensions.md` in `@earendil-works/pi-coding-agent`).
- **Pi changelog**: `@earendil-works/pi-coding-agent` CHANGELOG.md (0.80.2: compaction event `reason`; 1.5.2, 10 Nov 2026).
- **Jev injection report 2026**: Pulumi, "Route every Claude Code message to the right model with Jev", Pulumi blog (reports the 73.5% figure from an evaluation not opened).
- **TRP2 Week 1 brief**: 10 Academy, TRP2 Week 1: The Routed Harness.
