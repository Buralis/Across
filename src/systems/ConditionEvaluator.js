const ALLOWED_ROOTS = new Set([
  "player",
  "money",
  "gameVariables",
  "inventory",
  "relationships",
  "questProgress",
  "storyFlags",
  "activeEffects",
  "location",
  "time",
  "scene",
  "sceneChoices",
  "sceneVisits",
]);

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const OPERATORS = new Set([
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "hasFlag",
  "notHasFlag",
]);

export class ConditionEvaluator {
  validate(condition) {
    if (
      !condition ||
      typeof condition.path !== "string" ||
      !OPERATORS.has(condition.operator)
    ) {
      throw new Error("Scene condition has an invalid path or operator.");
    }

    const segments = condition.path.split(".");
    if (
      !ALLOWED_ROOTS.has(segments[0]) ||
      segments.some(
        (segment) =>
          segment.length === 0 || FORBIDDEN_SEGMENTS.has(segment),
      )
    ) {
      throw new Error(`Scene condition path is not allowed: ${condition.path}`);
    }

    if (segments[0] === "sceneVisits") {
      if (segments.length !== 2 || !["eq", "ne", "gt", "gte", "lt", "lte"].includes(condition.operator)) {
        throw new Error("Scene-visit conditions must compare the visit count of one specific scene.");
      }
      if (!Number.isInteger(condition.value) || condition.value < 0) {
        throw new Error("Scene-visit conditions need a non-negative whole-number value.");
      }
    }

    if (segments[0] === "sceneChoices") {
      if (segments.length !== 3 || !["eq", "ne"].includes(condition.operator)) {
        throw new Error("Past-choice conditions must compare one specific scene choice using equals or does not equal.");
      }
      if (typeof condition.value !== "string" || !condition.value.trim()) {
        throw new Error("Past-choice conditions need a valid choice ID.");
      }
    }

    if (
      condition.operator === "hasFlag" ||
      condition.operator === "notHasFlag"
    ) {
      if (segments[0] !== "storyFlags" || segments.length !== 2) {
        throw new Error(
          "Flag conditions must reference a single story flag path.",
        );
      }
      return segments;
    }

    if (!Object.hasOwn(condition, "value")) {
      throw new Error(
        `Condition "${condition.operator}" requires a comparison value.`,
      );
    }

    if (
      ["gt", "gte", "lt", "lte"].includes(condition.operator) &&
      !Number.isFinite(condition.value)
    ) {
      throw new Error(
        `Condition "${condition.operator}" requires a numeric value.`,
      );
    }
    return segments;
  }

  evaluate(condition, state) {
    const segments = this.validate(condition);
    const actualValue = this.readPath(state, segments);

    switch (condition.operator) {
      case "eq":
        return actualValue === condition.value;
      case "ne":
        return actualValue !== condition.value;
      case "gt":
        return Number.isFinite(actualValue) && actualValue > condition.value;
      case "gte":
        return Number.isFinite(actualValue) && actualValue >= condition.value;
      case "lt":
        return Number.isFinite(actualValue) && actualValue < condition.value;
      case "lte":
        return Number.isFinite(actualValue) && actualValue <= condition.value;
      case "hasFlag":
        return actualValue === true;
      case "notHasFlag":
        return actualValue !== true;
      default:
        throw new Error(`Unsupported scene condition: ${condition.operator}`);
    }
  }

  evaluateAll(conditions, state) {
    return conditions.every((condition) => this.evaluate(condition, state));
  }

  readPath(state, path) {
    if (path[0] === "sceneVisits" && path.length === 2) {
      return state?.sceneVisits?.[path[1]] ?? 0;
    }
    return path.reduce((value, segment) => {
      if (
        value === null ||
        typeof value !== "object" ||
        !Object.hasOwn(value, segment)
      ) {
        return undefined;
      }

      return value[segment];
    }, state);
  }
}
