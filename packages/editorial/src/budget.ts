export const DEFAULT_NETWORK_MONTHLY_CEILING_USD = 50;

export interface MonthlySpendInput {
  accountId: string;
  month: string;
  accountSpentUsd: number;
  networkSpentUsd: number;
  accountBudgetUsd: number;
  networkCeilingUsd?: number;
}

export type BudgetThresholdState = "ok" | "warn_50" | "warn_80" | "hard_stop";

export interface BudgetEvaluation {
  month: string;
  accountId: string;
  accountRatio: number;
  networkRatio: number;
  state: BudgetThresholdState;
  paidGenerationAllowed: boolean;
  deterministicFreePostsAllowed: boolean;
  warnings: string[];
  reasons: string[];
}

function ratio(spent: number, limit: number): number {
  if (!Number.isFinite(spent) || spent < 0) throw new Error("Spend must be a non-negative finite number");
  if (!Number.isFinite(limit) || limit <= 0) throw new Error("Budget limit must be positive");
  return spent / limit;
}

function thresholdFor(value: number): BudgetThresholdState {
  if (value >= 1) return "hard_stop";
  if (value >= 0.8) return "warn_80";
  if (value >= 0.5) return "warn_50";
  return "ok";
}

function worstState(states: readonly BudgetThresholdState[]): BudgetThresholdState {
  if (states.includes("hard_stop")) return "hard_stop";
  if (states.includes("warn_80")) return "warn_80";
  if (states.includes("warn_50")) return "warn_50";
  return "ok";
}

export function evaluateMonthlyBudget(input: MonthlySpendInput): BudgetEvaluation {
  const networkCeiling = input.networkCeilingUsd ?? DEFAULT_NETWORK_MONTHLY_CEILING_USD;
  const accountRatio = ratio(input.accountSpentUsd, input.accountBudgetUsd);
  const networkRatio = ratio(input.networkSpentUsd, networkCeiling);
  const accountState = thresholdFor(accountRatio);
  const networkState = thresholdFor(networkRatio);
  const state = worstState([accountState, networkState]);
  const warnings: string[] = [];
  const reasons: string[] = [];

  if (accountState === "warn_50") warnings.push("Account budget is at or above 50 percent");
  if (networkState === "warn_50") warnings.push("Network budget is at or above 50 percent");
  if (accountState === "warn_80") warnings.push("Account budget is at or above 80 percent");
  if (networkState === "warn_80") warnings.push("Network budget is at or above 80 percent");
  if (accountState === "hard_stop") reasons.push("Account monthly budget exhausted");
  if (networkState === "hard_stop") reasons.push("Network monthly ceiling exhausted");

  return {
    month: input.month,
    accountId: input.accountId,
    accountRatio,
    networkRatio,
    state,
    paidGenerationAllowed: state !== "hard_stop",
    deterministicFreePostsAllowed: true,
    warnings,
    reasons,
  };
}

export function assertPaidGenerationAllowed(evaluation: BudgetEvaluation): void {
  if (!evaluation.paidGenerationAllowed) {
    throw new Error(`Paid generation suspended for ${evaluation.accountId}: ${evaluation.reasons.join("; ")}`);
  }
}

export function deterministicContinuationPlan(evaluation: BudgetEvaluation): { paidGeneration: boolean; deterministicFreePosts: boolean; reason: string } {
  return {
    paidGeneration: evaluation.paidGenerationAllowed,
    deterministicFreePosts: evaluation.deterministicFreePostsAllowed,
    reason: evaluation.paidGenerationAllowed
      ? "Budget allows paid generation"
      : "Paid generation suspended; deterministic free posts may continue",
  };
}
