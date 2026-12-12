// Plain-language explanation for `/route` and the pinned-A counterfactual estimate.
// Pure functions: the router supplies recorded decisions and usage; nothing here calls a model.

export const PINNED_A_LABEL = "ESTIMATE — counterfactual, not measured spend or verified savings";

export const PINNED_A_METHOD =
  "Each assistant call's reported token components (uncached input, cache read, cache write, output) " +
  "repriced at configuration A's Pi registry rates.";

export const PINNED_A_ASSUMPTIONS = [
  "Token counts are those reported for the models that actually ran; A's tokenizer, output length, retries and call count could differ.",
  "Component-preserving assumption: cache reads reported by another provider are priced as cache reads on A, although A's cache may not have been warm.",
  "The uncached scenario prices every input token at A's uncached input rate. It is a scenario under the same token counts, not a guaranteed upper bound on what pinning to A would have cost.",
] as const;

export interface UsageComponents {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface RegistryRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
}

/** Reported components repriced at A's rates. A missing write rate falls back to A's input rate. */
export function repriceAtA(usage: UsageComponents, rates: RegistryRates): { componentRepricedUsd: number; uncachedScenarioUsd: number } {
  const write = rates.cacheWrite ?? rates.input;
  return {
    componentRepricedUsd: (usage.input * rates.input + usage.cacheRead * rates.cacheRead +
      usage.cacheWrite * write + usage.output * rates.output) / 1_000_000,
    uncachedScenarioUsd: ((usage.input + usage.cacheRead + usage.cacheWrite) * rates.input +
      usage.output * rates.output) / 1_000_000,
  };
}

export interface PinnedAEstimate {
  label: typeof PINNED_A_LABEL;
  model: string;
  method: string;
  assumptions: readonly string[];
  componentRepricedUsd: number | null;
  uncachedScenarioUsd: number | null;
  reportedUsageCostUsd: number;
  estimatedDifferenceUsd: number | null;
  callsRepriced: number;
}

export function pinnedAEstimate(model: string, componentRepricedUsd: number, uncachedScenarioUsd: number,
  reportedUsageCostUsd: number, callsRepriced: number, ratesAvailable: boolean): PinnedAEstimate {
  return {
    label: PINNED_A_LABEL, model, method: PINNED_A_METHOD, assumptions: PINNED_A_ASSUMPTIONS,
    componentRepricedUsd: ratesAvailable ? componentRepricedUsd : null,
    uncachedScenarioUsd: ratesAvailable ? uncachedScenarioUsd : null,
    reportedUsageCostUsd,
    estimatedDifferenceUsd: ratesAvailable && callsRepriced > 0 ? componentRepricedUsd - reportedUsageCostUsd : null,
    callsRepriced,
  };
}

/** One routing decision, as kept for `/route`. Costs are estimates unless named "reported". */
export interface DecisionSummary {
  callId: number;
  action: "stay" | "switch" | "block";
  fromModel: string;
  selectedModel: string;
  effort: string | null;
  engine: string;
  engineProposal: string;
  reason: string;
  appliedRules: string[];
  stayUsd: number | null;
  alternativeModel: string | null;
  alternativeUsd: number | null;
  alternativeUnavailableReason: string | null;
  switchPermitted: boolean | null;
  alternativeRules: string[];
  reportedCostUsd: number | null;
}

const RULES: Record<string, string> = {
  P01: "P01 allowlist (unknown model replaced by the frontier model)",
  P02: "P02 protected-path floor (payments/auth work needs the frontier tier)",
  P03: "P03 downgrade needs 3 successful steps and no current failures",
  P04: "P04 budget (USD 2 per task)",
  P05: "P05 deadline (15 s per step, 5 s response window)",
};

const money = (value: number | null) => value === null ? "unknown" : `$${Number(value.toPrecision(6))}`;
const rules = (applied: string[]) => applied.length ? applied.map(rule => RULES[rule] ?? rule).join("; ") : "none";

export function describeDecision(item: DecisionSummary): string {
  const what = item.action === "switch"
    ? `switched from ${item.fromModel} to ${item.selectedModel}`
    : item.action === "block" ? `blocked the call on ${item.selectedModel}` : `stayed on ${item.selectedModel}`;
  const alternative = item.alternativeModel && item.alternativeUsd !== null
    ? `switch to ${item.alternativeModel} ${money(item.alternativeUsd)}`
    : `no alternative priced (${item.alternativeUnavailableReason ?? "unavailable"})`;
  const permitted = item.switchPermitted === null ? "not assessed"
    : item.switchPermitted ? "yes" : `no${item.alternativeRules.length ? ` (${rules(item.alternativeRules)})` : " (no provider headroom)"}`;
  return [
    `Call ${item.callId}: ${what}${item.effort ? ` at ${item.effort} effort` : ""}.`,
    `  Why: ${item.reason}. Engine (${item.engine}) proposed ${item.engineProposal}.`,
    `  Policy rules applied: ${rules(item.appliedRules)}.`,
    `  Estimated next-call cost (estimate): stay ${money(item.stayUsd)}; ${alternative}. Switching permitted by policy: ${permitted}.`,
    `  Reported usage cost of this call: ${item.reportedCostUsd === null ? "not yet reported" : money(item.reportedCostUsd)}.`,
  ].join("\n");
}

export interface StatusInput {
  mode: string;
  policyVersion: string;
  engine: string;
  model: string | null;
  effort: string | null;
  decisions: readonly DecisionSummary[];
  calls: number;
  switches: number;
  modelMix: Record<string, number>;
  reportedCostUsd: number;
  cacheHitRate: number | null;
  budgetRemainingUsd: number | null;
  pinnedA: PinnedAEstimate;
  manualSelection: string | null;
}

export function describeTaskReceipt(reportedCostUsd: number, pinnedA: PinnedAEstimate, incomplete: boolean): string {
  return [
    `Run complete. Session reported usage cost: ${money(reportedCostUsd)}${incomplete ? " (observed subtotal; usage incomplete)" : ""}.`,
    `${pinnedA.label}: pinning to ${pinnedA.model} would cost about ${money(pinnedA.callsRepriced ? pinnedA.componentRepricedUsd : null)} at registry rates on the same reported token counts.`,
  ].join("\n");
}

export function describeStatus(input: StatusInput): string {
  const recent = input.decisions.slice(-5);
  const mix = Object.entries(input.modelMix).map(([model, count]) => `${model} ×${count}`).join(", ") || "none";
  const a = input.pinnedA;
  return [
    `Routing is ${input.mode} (policy ${input.policyVersion}, ${input.engine} engine). Current model: ${input.model ?? "unknown"}, effort ${input.effort ?? "unknown"}.`,
    recent.length ? `Latest ${recent.length} decision${recent.length === 1 ? "" : "s"}, oldest first:` : "No routing decisions yet.",
    ...recent.map(describeDecision),
    `Receipt: ${input.calls} call${input.calls === 1 ? "" : "s"}, ${input.switches} switch${input.switches === 1 ? "" : "es"}; model mix ${mix}.`,
    `  Reported usage cost: ${money(input.reportedCostUsd)} (Pi registry prices applied to provider-reported tokens; not an invoice).`,
    `  Cache hit rate: ${input.cacheHitRate === null ? "undefined (no input recorded)" : `${(input.cacheHitRate * 100).toFixed(1)}%`}.`,
    `  Budget remaining (estimate): ${input.budgetRemainingUsd === null ? "not enforced in this mode" : money(input.budgetRemainingUsd)}.`,
    `  ${a.label}: pinned to ${a.model}, about ${money(a.componentRepricedUsd)}; uncached scenario ${money(a.uncachedScenarioUsd)}.`,
    `  Method: ${a.method} Assumes the same token counts and that reported cache reads would also have been cache reads on A.`,
    `  Estimated difference from reported usage (estimate): ${money(a.estimatedDifferenceUsd)}. This is not a measured saving.`,
    input.mode === "manual"
      ? "Routing is off. /route on turns it back on."
      : `Turn routing off with /route off${input.manualSelection ? `; Pi returns to ${input.manualSelection}` : ""}.`,
  ].join("\n");
}
