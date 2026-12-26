export function isValidSceneVariableValue(value) {
  return (
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

export function isValidSceneVariables(variables) {
  return (
    variables !== null &&
    typeof variables === "object" &&
    !Array.isArray(variables) &&
    Object.entries(variables).every(([key, value]) => isValidSceneVariableEntry(key, value))
  );
}

export function isValidSceneVariableEntry(key, value) {
  return typeof key === "string" &&
    key.trim().length > 0 &&
    isValidSceneVariableValue(value);
}