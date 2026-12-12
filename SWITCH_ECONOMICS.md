# Switch-economics evidence

## Matched successful tuning calls

The [original trace](evidence/harbor-smoke/successful-switch.jsonl) used policy 1.0.0. The [policy 2.6.0 replay](evidence/replay/tuning-switch-forecast-policy-2.6.0.jsonl) runs the current output forecaster and estimator on the recorded input totals. The original raw prompt and schemas are unavailable for this replay, so it cannot measure the new live input estimator.

### Call 4 billing components

The [decision](evidence/harbor-smoke/successful-switch.jsonl#L17) records a 1,737-token estimated prefix, 31 new input tokens, a 6 ms age signal, TTL 0 ms, cold cache, and 1,000 forecast output tokens. The [model change](evidence/harbor-smoke/successful-switch.jsonl#L18), [request](evidence/harbor-smoke/successful-switch.jsonl#L20), and [Groq usage](evidence/harbor-smoke/successful-switch.jsonl#L21) establish that the switch ran. Age is the logged router signal; it does not measure provider retention.

| Billing component | Historical Gemini stay | Current replay Gemini stay | Historical Groq switch | Current replay Groq switch | Actual Groq usage |
|---|---:|---:|---:|---:|---:|
| Uncached input | 31 / $0.00004650 | 1,768 / $0.00265200 | 31 / $0.00000527 | 1,768 / $0.00030056 | 1,204 / $0.00020468 |
| Cache read | 0 / $0 | 0 / $0 | 0 / $0 | 0 / $0 | 0 / $0 |
| Cache write | 1,737 / $0.00260550 | 0 / $0 | 1,737 / $0.00029529 | 0 / $0 | 0 / $0 |
| Output | 1,000 / $0.00900000 | 1,000 / $0.00900000 | 1,000 / $0.00036000 | 1,000 / $0.00036000 | 29 / $0.00001044 |
| **Total** | **$0.01165200** | **$0.01165200** | **$0.00066056** | **$0.00066056** | **$0.00021512** |

The historical estimator substituted each input tariff for the explicit zero write tariff and booked the cold prefix under writes. The current estimator preserves the zero tariff from the pinned Pi 1.8.0 registry and prices cold implicit-cache tokens as uncached input. This changes the buckets while preserving the totals for these inputs. The actual cost is registry-derived. The signed error is **−$0.00044544**. Earlier Gemini usage reports 330 reasoning tokens in total. Pi drops foreign thinking on a switch, so this is a plausible contributor to the 564-token input difference. The historical records do not measure how much of that difference came from reasoning removal. [Earlier usages](evidence/harbor-smoke/successful-switch.jsonl#L5) · [Registry-backed replay](tests/replay/tuning-forecast-replay.test.ts#L29) · [Component assertions](tests/unit/switch-economics.test.ts#L107)

### Forecast and actual reconciliation

| Call | Action | Original forecast | Reported uncached / read / write / output | Pi-reported and registry-repriced cost | Original signed / absolute error | Replay forecast | Replay signed / absolute error |
|---|---|---:|---|---:|---:|---:|---:|
| 4 | Gemini → Groq | $0.00066056 | 1,204 / 0 / 0 / 29 | $0.00021512 | −$0.00044544 / $0.00044544 | $0.00066056 | −$0.00044544 / $0.00044544 |
| 5 | Stay on Groq | $0.00057097 | 227 / 1,024 / 0 / 28 | $0.00014015 | −$0.00043082 / $0.00043082 | $0.00022141 | −$0.00008126 / $0.00008126 |
| 6 | Stay on Groq | $0.00057709 | 1,285 / 0 / 0 / 24 | $0.00022709 | −$0.00035000 / $0.00035000 | $0.00022753 | −$0.00000044 / $0.00000044 |

Signed error is actual minus forecast. Input volume counts uncached, read and write tokens at the uncached tariff before isolating the cache effect. A zero pricing residual means registry repricing agrees with Pi’s reported cost; no invoice is available.

| Call and forecast | Input-volume contribution | Output-volume contribution | Cache contribution | Pricing residual |
|---|---:|---:|---:|---:|
| 4, original and replay | −$0.00009588 | −$0.00034956 | $0 | $0 |
| 5, original | +$0.00000102 | −$0.00034992 | −$0.00008192 | $0 |
| 5, replay | +$0.00000102 | −$0.00000036 | −$0.00008192 | $0 |

Call 4’s first Groq forecast still assumes 1,000 output tokens. On that call the logged Gemini stay estimate was $0.011652, compared with the $0.00066056 Groq switch forecast. The observed $0.00021512 is the Groq call alone. Call 5 used a deliberate zero-TTL default and was a stay. Its cache contribution measures a forecast assumption at fixed token quantities. The forecasts overestimated cost in both cases.

## Decision sensitivity

The actual [estimator](src/economics/estimator.ts) is exercised by [numerical tests](tests/unit/switch-economics.test.ts). Use a 60,000-token reusable Gemini prefix, no new input, 100 output tokens on either model and pinned registry tariffs. A warm Gemini stay costs **$0.009900**, a cold Gemini stay **$0.090900**, and a cold Groq switch **$0.010236**. Changing cache age alone flips the economics: stay while warm, switch when cold. Routing still requires policy and provider readiness.

The warm-case condition is **P < 66.5n + 432o**, where P is reusable prefix tokens, n is new input and o is equal output on the two models. At 60,000 prefix tokens and no new input, the break-even is 138.89 output tokens, with the first cheaper switch at 139 whole tokens. A hypothetical 1.25× Groq cache-write premium raises that to 434.03, or 435 whole tokens. The premium is a sensitivity assumption. The pinned registry write rate is zero on both models. [Design derivation](DESIGN.md#switch-cost)

Runnable checks cover [explicit zero and missing write tariffs ($0.17/M fallback)](tests/unit/switch-economics.test.ts#L240), a [hypothetical $0.2125/M write tariff and the 435-token break-even](tests/unit/switch-economics.test.ts#L177), [warm versus cold sensitivity](tests/unit/switch-economics.test.ts#L199), and the [139-token break-even](tests/unit/switch-economics.test.ts#L183).

## Independent validation coverage

Inventory counts below require successful usage with a matching decision in the same trace. The 35 local Harbor router traces under the artifacts directory were checked as well. No additional byte-distinct local artifact added a matched successful request beyond the preserved sources.

| Record set | Successful usage / matched decision observations | Fitness for validating the current forecaster |
|---|---:|---|
| Frozen A and B | 37 / 0 | Pinned baselines do not forecast decisions. |
| Frozen Best | 0 / 0 | Five first-call failures. |
| Original-pool tuning switch session | 6 / 6 | Five stays and one switch. One tuning session cannot supply independent switch validation. |
| Original-pool Harbor smoke | 11 / 2 | The two matched observations are in Best. A/B are pinned. |
| Original-pool initial and cross-provider-smoke traces | 4 / 4 | Historical exploratory fixtures, with zero additional matched successful switches. |
| Recovery smoke and diagnostic traces | 66 / 12 | Different pool and zero tariffs. These traces cannot validate original-pool cost accuracy. |
| Controlled Pi traces | Synthetic | Lifecycle and arithmetic evidence. Excluded from empirical accuracy evaluation. |

The evidence cannot support a session-disjoint comparison of switch accuracy with independent switch observations. The output forecaster remains the model’s recent p75 with a fixed cold-start assumption. A future comparison would prespecify the fixed 1,000-token baseline, order observations chronologically within each independent session, and report signed bias and mean absolute error separately for stays and switches. No estimator was selected using frozen held-out outcomes.

Reproduce with `python3 -B scripts/switch-evidence.py` and `npm test -- tests/replay tests/unit/switch-economics.test.ts`. The frozen Best coordinator replay is a separate counterfactual. It prices the other model on the recorded inputs, while the original decisions and their lack of successful usage remain as recorded. [Frozen results](RESULTS.md)
