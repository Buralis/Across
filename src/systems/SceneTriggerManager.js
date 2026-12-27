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

  evaluate(event, { evaluationTime = event?.time } = {}) {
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
          Number.isInteger(trigger.cooldownPeriods) &&
          this.hasRecentActivation(
            scene.id,
            trigger.id,
            history,
            { time: evaluationTime },
            trigger.cooldownPeriods,
          )
        ) {
          continue;
        }
        // A scene must never be able to trigger itself from its own automatic
        // lifecycle events. Without this guard, a repeatable trigger listening
        // to scene.started/completed can enqueue the same scene indefinitely.
        const isOwnAutomaticLifecycleEvent =
          event.payload?.sceneId === scene.id &&
          event.payload?.source?.type === "automatic" &&
          event.payload?.source?.triggerId === trigger.id &&
          ["scene.started", "scene.completed", "scene.failed"].includes(event.type);
        if (isOwnAutomaticLifecycleEvent) continue;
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
          ...(Number.isInteger(trigger.delayDays) && trigger.delayDays > 0
            ? { delayDays: trigger.delayDays }
            : {}),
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

  hasRecentActivation(sceneId, triggerId, history, currentEvent, cooldownPeriods) {
    const currentPeriod = absolutePeriod(currentEvent.time);
    if (currentPeriod === null) return true;
    const previousActivation = [...history].reverse().find((entry) =>
      entry.type === "scene.started" &&
      entry.payload?.sceneId === sceneId &&
      entry.payload?.source?.type === "automatic" &&
      entry.payload?.source?.triggerId === triggerId
    );
    if (!previousActivation) return false;
    const previousPeriod = absolutePeriod(previousActivation.time);
    return previousPeriod === null ||
      currentPeriod - previousPeriod < cooldownPeriods;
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

    const currentIndex = history.findIndex(
      (entry) => entry.eventId === currentEvent.eventId,
    );
    if (currentIndex < 0) return null;

    const currentPeriod = absolutePeriod(currentEvent.time);
    const minimumPeriod = Number.isInteger(trigger.withinPeriods)
      ? currentPeriod === null
        ? null
        : currentPeriod - trigger.withinPeriods
      : null;
    if (Number.isInteger(trigger.withinPeriods) && minimumPeriod === null) {
      return null;
    }

    // Search backwards with backtracking: the nearest match for a later step
    // may not have a valid predecessor, while an earlier match does.
    const findPrevious = (stepIndex, beforeIndex, matched) => {
      if (stepIndex < 0) return matched;
      const step = steps[stepIndex];

      for (let index = beforeIndex; index >= 0; index -= 1) {
        const candidate = history[index];
        if (
          candidate.type !== step.eventType ||
          !matchesPayload(candidate.payload, step.match)
        ) {
          continue;
        }
        if (minimumPeriod !== null) {
          const candidatePeriod = absolutePeriod(candidate.time);
          if (candidatePeriod === null || candidatePeriod < minimumPeriod) {
            continue;
          }
        }
        const result = findPrevious(
          stepIndex - 1,
          index - 1,
          [candidate, ...matched],
        );
        if (result) return result;
      }
      return null;
    };

    const matched = findPrevious(
      steps.length - 2,
      currentIndex - 1,
      [currentEvent],
    );
    return matched ? matched.map((entry) => entry.eventId) : null;
  }
}
