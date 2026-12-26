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
    Object.values(variables).every(isValidSceneVariableValue)
  );
}

export function isValidSceneVariableEntry(key, value) {
  return typeof key === "string" &&
    key.trim().length > 0 &&
    isValidSceneVariableValue(value);
}