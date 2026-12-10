const REVIEW_ACTIONS: Record<string, string> = {
  "通過": "approve",
  "擋下": "block",
  "修改後通過": "edit_and_approve",
  "退回重寫": "revise",
};

export function normalizeThreadsReviewAction(value: unknown): string {
  const action = String(value || "").trim();
  return REVIEW_ACTIONS[action] || action;
}
