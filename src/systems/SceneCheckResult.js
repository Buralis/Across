export function isValidSceneCheckResult(result) {
  if (
    result === null ||
    typeof result !== "object" ||
    Array.isArray(result)
  ) return false;

  const validOutcomes = new Set([
    "success",
    "failure",
    "critical_success",
    "critical_failure",
  ]);
  return (
    typeof result.success === "boolean" &&
    Number.isInteger(result.roll) &&
    result.roll >= 1 &&
    result.roll <= 100 &&
    Number.isFinite(result.target) &&
    result.target >= 1 &&
    result.target <= 100 &&
    validOutcomes.has(result.outcome) &&
    result.success === (result.roll <= result.target) &&
    result.success === ["success", "critical_success"].includes(result.outcome)
  );
}

export function isValidSceneCheck(check) {
  return (
    check !== null &&
    typeof check === "object" &&
    !Array.isArray(check) &&
    typeof check.sceneId === "string" &&
    check.sceneId.length > 0 &&
    typeof check.blockId === "string" &&
    check.blockId.length > 0 &&
    isValidSceneCheckResult(check.result)
  );
}
