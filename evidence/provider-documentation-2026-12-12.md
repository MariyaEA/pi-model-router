# Provider cache and price documentation, checked 2026-12-12

This file records what the providers' own documentation said on **2026-12-12** (accessed about 17:00–17:30 UTC), next to what this project measured and what the router assumes. The quotes were read from the live pages. They are documentation, not run evidence. Pages can change after that date.

## Groq: `openai/gpt-oss-20b`

| Question | Documentation (verbatim) | Source |
|---|---|---|
| Price per million tokens | "Input / $0.17", "Cached Input / $0.09", "Output / $0.36" | https://console.groq.com/docs/model/openai/gpt-oss-20b |
| Cache lifetime | "All cached data automatically expires after 2 hours without use." | https://console.groq.com/docs/prompt-caching |
| Guarantee | "Groq tries to maximize cache hits, but this is not guaranteed. Pricing discount will only apply on successful cache hits." | same |
| Write premium | "Prompt caching is provided at no additional cost. There is a 50% discount for cached input tokens." No write premium is mentioned. | same |
| Model applicability | The supported-model table lists `openai/gpt-oss-20b`. | same |

Comparison: the pinned Pi 1.8.0 registry rates used in every frozen calculation (input 0.17, cache read 0.09, output 0.36, cache write 0) **match** the published prices. `https://groq.com/pricing` had no per-model table on that date.

## Google: `gemini-3.5-flash`

| Question | Documentation (verbatim) | Source |
|---|---|---|
| Implicit caching | "Implicit caching is enabled by default on all Gemini 2.5 and newer models." | https://aistudio.google.com/docs/caching (redirected from https://ai.google.dev/gemini-api/docs/caching) |
| Cache lifetime | "Implicit cache entries remain isolated to your project, with a best-effort time to live (TTL) of up to 24 hours in memory (RAM)." | same |
| Guarantee | "Implicit caching is opportunistic and offers no guaranteed retention window or cost savings." | same |
| Write premium | "Cache writes have no surcharge today." | same |
| Model applicability | **Gemini 3.5 Flash is not listed** on the caching page or on the pricing page (https://aistudio.google.com/docs/pricing, redirected from https://ai.google.dev/gemini-api/docs/pricing). The listed Flash models are 3.6 and 3.8, each with a 4,096-token caching minimum and a 90% cached-input discount. | both pages |

Comparison: the pinned registry rates for `gemini-3.5-flash` (input 1.50, cache read 0.15, output 9.00, cache write 0) **cannot be checked** against the current Google pages, because the model is not listed there. The 3.6 and 3.8 Flash figures are **not** applied to 3.5: neither their prices nor their 4,096-token minimum are claimed for the model this project ran.

## Four different things, kept apart

| | Groq | Gemini 3.5 Flash |
|---|---|---|
| **Documented retention** | Expires after 2 hours without use | Best-effort, up to 24 hours (for "Gemini 2.5 and newer") |
| **Guaranteed retention** | None ("not guaranteed") | None ("no guaranteed retention window") |
| **Model-specific applicability** | `gpt-oss-20b` is listed | 3.5 Flash not listed; minimum prefix size for it is not documented |
| **Measured in this project** | Tuning call 5 read 1,024 cached tokens 6 ms after the previous call ended ([successful-switch.jsonl](harbor-smoke/successful-switch.jsonl)) | Frozen arm A copier: all 13 calls with a cache read had prompts of 10,414 tokens or more, and all 9 calls without one had 8,907 or fewer ([traces/A/](../traces/A/)). This is consistent with a size threshold between those values but does not prove one. |

## What the router does with this

The default cache TTL stays **0**, so every stay is priced cold. Neither provider guarantees retention, and the router has no measurement of either provider's lifetime. A documented "up to" figure is not a reason to price a stay as warm. An operator can set `ROUTER_GROQ_CACHE_TTL_MS` or `ROUTER_GEMINI_CACHE_TTL_MS` as an explicit assumption. Even then the router models reuse only after a successful call has reported a cache read on the same session, model and prefix.

Both providers document no cache-write surcharge, which matches the registry's zero write rate. The router prices a cold prefix as uncached input, not as a cache write.
