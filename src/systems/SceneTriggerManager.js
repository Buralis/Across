import { ConditionEvaluator } from "./ConditionEvaluator.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getPath(value, path) {
  return path.split(".").reduce(
    (current, key) =>
      isRecord(current) && Object.hasOwn(current, key)
        ? current[key]
        : undefined,
    value,
  );
}

function matchesPayload(payload, filters) {
  return Object.entries(filters ?? {}).every(([path, expected]) => {
    const actual = getPath(payload, path);
    if (isRecord(expected)) return matchesPayload(actual, expected);
    return actual === expected;
  });
}

function absolutePeriod(time) {
  if (
    !isRecord(time) ||
    !Number.isInteger(time.day) ||
    time.day < 1 ||
    !Number.isInteger(time.periodIndex) ||
    time.periodIndex < 0
  ) {
    return null;
  }
  return (time.day - 1) * 4 + time.periodIndex;
}

/**
 * Finds automatic scene triggers satisfied by the current event history.
 *
 * A trigger is a chronological sequence of domain events. The final step must
 * match the event that caused this evaluation, preventing old completed
 * sequences from being rediscovered on every later event.
 */
export class SceneTriggerManager {
  constructor({
    getScenes,
    getGameState,
    conditionEvaluator = new ConditionEvaluator(),
  }) {
    if (
      typeof getScenes !== "function" ||
      typeof getGameState !== "function"
    ) {
      throw new Error("SceneTriggerManager requires scene and game-state accessors.");
    }
    this.getScenes = getScenes;
    this.getGameState = getGameState;
    this.conditionEvaluator = conditionEvaluator;
  }

  evaluate(event) {
    if (
      !isRecord(event) ||
      typeof event.eventId !== "string" ||
      typeof event.type !== "string"
    ) {
      return [];
    }

    const state = this.getGameState();
    const history = Array.isArray(state.domainEvents)
      ? state.domainEvents
      : [];
    const currentIndex = history.findIndex(
      (entry) => entry.eventId === event.eventId,
    );
    if (currentIndex < 0) return [];

    const candidates = [];
    for (const scene of this.getScenes()) {
      for (const trigger of scene.autoTriggers ?? []) {
        if (
          !trigger.repeatable &&
          (state.sceneVisits?.[scene.id] ?? 0) > 0
        ) {
          continue;
        }
        if (
          trigger.conditions?.length &&
          !this.conditionEvaluator.evaluateAll(trigger.conditions, state)
        ) {
          continue;
        }
        const matched = this.matchSequence(
          trigger,
          history.slice(0, currentIndex + 1),
          event,
        );
        if (!matched) continue;
        candidates.push({
          sceneId: scene.id,
          triggerId: trigger.id,
          priority: trigger.priority ?? 0,
          repeatable: trigger.repeatable === true,
          matchedEventIds: matched,
        });
      }
    }

    return candidates.sort(
      (left, right) =>
        right.priority - left.priority ||
        left.sceneId.localeCompare(right.sceneId) ||
        left.triggerId.localeCompare(right.triggerId),
    );
  }

  matchSequence(trigger, history, currentEvent) {
    const steps = trigger.steps;
    const finalStep = steps.at(-1);
    if (
      finalStep.eventType !== currentEvent.type ||
      !matchesPayload(currentEvent.payload, finalStep.match)
    ) {
      return null;
    }

    const matchedIds = [];
    let cursor = 0;
    for (const step of steps) {
      let found = null;
      for (; cursor < history.length; cursor += 1) {
        const candidate = history[cursor];
        if (
          candidate.type === step.eventType &&
          matchesPayload(candidate.payload, step.match)
        ) {
          found = candidate;
          cursor += 1;
          break;
        }
      }
      if (!found) return null;
      matchedIds.push(found.eventId);
    }

    if (matchedIds.at(-1) !== currentEvent.eventId) return null;
    if (Number.isInteger(trigger.withinPeriods)) {
      const first = history.find(
        (entry) => entry.eventId === matchedIds[0],
      );
      const start = absolutePeriod(first?.time);
      const end = absolutePeriod(currentEvent.time);
      if (start === null || end === null || end - start > trigger.withinPeriods) {
        return null;
      }
    }
    return matchedIds;
  }
}
