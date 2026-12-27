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
    if (isRecord(expected)) {
      return isRecord(actual) && matchesPayload(actual, expected);
    }
    return actual === expected;
  });
}

function eventSequence(eventId) {
  const match = typeof eventId === "string"
    ? /^domain_event_([1-9][0-9]*)$/.exec(eventId)
    : null;
  if (!match) return null;
  const sequence = Number(match[1]);
  return Number.isSafeInteger(sequence) ? sequence : null;
}

function getActivationRecord(state, sceneId, triggerId) {
  return state.autoSceneTriggerHistory?.[sceneId + ":" + triggerId] ?? null;
}

function usesFreshEvents(matchedEventIds, activation) {
  if (activation === null || activation === undefined) return true;
  const lastActivationSequence = activation.lastActivatedEventSequence;
  if (!Number.isSafeInteger(lastActivationSequence) || lastActivationSequence < 1) {
    return false;
  }
  return matchedEventIds.every((eventId) => {
    const sequence = eventSequence(eventId);
    return sequence !== null && sequence > lastActivationSequence;
  });
}

function matchesQueuedEventSequence(trigger, matchedEventIds, history) {
  if (!Array.isArray(matchedEventIds) ||
      matchedEventIds.length !== trigger.steps.length) {
    return false;
  }

  const eventIndexes = new Map();
  for (let index = 0; index < history.length; index += 1) {
    const eventId = history[index]?.eventId;
    if (typeof eventId !== "string" || eventIndexes.has(eventId)) {
      return false;
    }
    eventIndexes.set(eventId, index);
  }
  let previousIndex = -1;
  let finalEvent = null;

  for (let index = 0; index < trigger.steps.length; index += 1) {
    const eventId = matchedEventIds[index];
    const eventIndex = eventIndexes.get(eventId);
    if (!Number.isInteger(eventIndex) || eventIndex <= previousIndex) {
      return false;
    }

    const matchedEvent = history[eventIndex];
    const step = trigger.steps[index];
    if (
      matchedEvent.type !== step.eventType ||
      !matchesPayload(matchedEvent.payload, step.match)
    ) {
      return false;
    }
    const previousPeriod = absolutePeriod(finalEvent?.time);
    const matchedPeriod = absolutePeriod(matchedEvent.time);
    if (previousPeriod !== null && matchedPeriod !== null &&
        matchedPeriod < previousPeriod) {
      return false;
    }

    previousIndex = eventIndex;
    finalEvent = matchedEvent;
  }

  if (Number.isInteger(trigger.withinPeriods)) {
    const finalPeriod = absolutePeriod(finalEvent?.time);
    if (finalPeriod === null) return false;
    for (const eventId of matchedEventIds) {
      const matchedEvent = history[eventIndexes.get(eventId)];
      const matchedPeriod = absolutePeriod(matchedEvent.time);
      if (
        matchedPeriod === null ||
        matchedPeriod > finalPeriod ||
        matchedPeriod < finalPeriod - trigger.withinPeriods
      ) {
        return false;
      }
    }
  }

  return true;
}

function absolutePeriod(time) {
  if (
    !isRecord(time) ||
    !Number.isSafeInteger(time.day) ||
    time.day < 1 ||
    !Number.isInteger(time.periodIndex) ||
    time.periodIndex < 0 ||
    time.periodIndex >= 4
  ) {
    return null;
  }
  const period = (time.day - 1) * 4 + time.periodIndex;
  return Number.isSafeInteger(period) ? period : null;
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
    const lastIndex = history.length - 1;
    const currentIndex = history[lastIndex]?.eventId === event.eventId
      ? lastIndex
      : history.findIndex((entry) => entry.eventId === event.eventId);
    if (currentIndex < 0) return [];

    // Build event and activation lookups once rather than rescanning history
    // independently for every configured trigger.
    const eventsById = new Map(history.map((entry) => [entry.eventId, entry]));
    const latestActivations = new Map();
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const entry = history[index];
      if (
        entry.type !== "scene.started" ||
        entry.payload?.source?.type !== "automatic" ||
        typeof entry.payload?.sceneId !== "string" ||
        typeof entry.payload?.source?.triggerId !== "string"
      ) {
        continue;
      }
      const key = entry.payload.sceneId + ":" + entry.payload.source.triggerId;
      if (!latestActivations.has(key)) latestActivations.set(key, entry);
    }
    const candidates = [];
    for (const scene of this.getScenes()) {
      for (const trigger of scene.autoTriggers ?? []) {
        const activation = getActivationRecord(state, scene.id, trigger.id);
        if (
          !trigger.repeatable &&
          ((activation?.activationCount ?? 0) > 0 ||
            (state.sceneVisits?.[scene.id] ?? 0) > 0)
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
            latestActivations.get(scene.id + ":" + trigger.id) ?? null,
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
          history,
          event,
          currentIndex,
          eventsById,
        );
        if (!matched || !usesFreshEvents(matched, activation)) continue;
        candidates.push({
          sceneId: scene.id,
          triggerId: trigger.id,
          priority: trigger.priority ?? 0,
          repeatable: trigger.repeatable === true,
          ...(Number.isInteger(trigger.delayDays) && trigger.delayDays > 0
            ? { delayDays: trigger.delayDays }
            : {}),
          ...(Number.isInteger(trigger.validForPeriods) && trigger.validForPeriods > 0
            ? { validForPeriods: trigger.validForPeriods }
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

  isAvailableBySchedule(availability, time) {
    if (!availability) return true;
    if (!isRecord(time)) return false;

    const matches = (allowedValues, currentValue) =>
      !allowedValues ||
      allowedValues.includes("*") ||
      allowedValues.includes(currentValue);

    return (
      matches(availability.days, time.weekdayName) &&
      matches(availability.periods, time.periodName)
    );
  }

  hasCandidate(candidate) {
    if (!isRecord(candidate) || typeof candidate.sceneId !== "string" ||
        typeof candidate.triggerId !== "string") return false;
    const scene = this.getScenes().find((entry) => entry.id === candidate.sceneId);
    return Boolean(scene?.autoTriggers?.some((entry) => entry.id === candidate.triggerId));
  }

  isCandidateAvailableNow(candidate, evaluationTime = this.getGameState()?.time) {
    if (!this.hasCandidate(candidate)) return false;
    const scene = this.getScenes().find((entry) => entry.id === candidate.sceneId);
    const trigger = scene.autoTriggers.find((entry) => entry.id === candidate.triggerId);
    return this.isAvailableBySchedule(trigger.availability, evaluationTime);
  }

  isCandidateValid(candidate, evaluationTime = this.getGameState()?.time) {
    if (!isRecord(candidate) || typeof candidate.sceneId !== "string" ||
        typeof candidate.triggerId !== "string") return false;

    const scene = this.getScenes().find((entry) => entry.id === candidate.sceneId);
    const trigger = scene?.autoTriggers?.find((entry) => entry.id === candidate.triggerId);
    if (!trigger) return false;

    const state = this.getGameState();
    const activation = getActivationRecord(state, scene.id, trigger.id);
    if (
      !trigger.repeatable &&
      ((activation?.activationCount ?? 0) > 0 ||
        (state.sceneVisits?.[scene.id] ?? 0) > 0)
    ) {
      return false;
    }
    const history = Array.isArray(state.domainEvents) ? state.domainEvents : [];
    if (
      !matchesQueuedEventSequence(trigger, candidate.matchedEventIds, history) ||
      !usesFreshEvents(candidate.matchedEventIds, activation)
    ) {
      return false;
    }
    const currentPeriod = absolutePeriod(evaluationTime);
    if (
      Number.isInteger(candidate.expiresAtPeriod) &&
      (currentPeriod === null || currentPeriod > candidate.expiresAtPeriod)
    ) {
      return false;
    }
    if (!this.isAvailableBySchedule(trigger.availability, evaluationTime)) {
      return false;
    }
    if (Number.isInteger(trigger.cooldownPeriods) &&
        this.hasRecentActivation(scene.id, trigger.id, history,
          { time: evaluationTime }, trigger.cooldownPeriods)) {
      return false;
    }
    return !trigger.conditions?.length ||
      this.conditionEvaluator.evaluateAll(trigger.conditions, state);
  }

  hasRecentActivation(
    sceneId,
    triggerId,
    history,
    currentEvent,
    cooldownPeriods,
    cachedActivation = undefined,
  ) {
    const currentPeriod = absolutePeriod(currentEvent.time);
    if (currentPeriod === null) return true;
    let previousActivation = cachedActivation;
    if (previousActivation === undefined) {
      for (let index = history.length - 1; index >= 0; index -= 1) {
        const entry = history[index];
        if (
          entry.type === "scene.started" &&
          entry.payload?.sceneId === sceneId &&
          entry.payload?.source?.type === "automatic" &&
          entry.payload?.source?.triggerId === triggerId
        ) {
          previousActivation = entry;
          break;
        }
      }
    }
    if (!previousActivation) return false;
    const previousPeriod = absolutePeriod(previousActivation.time);
    return previousPeriod === null ||
      currentPeriod - previousPeriod < cooldownPeriods;
  }

  matchSequence(
    trigger,
    history,
    currentEvent,
    currentIndex = history.findIndex(
      (entry) => entry.eventId === currentEvent.eventId,
    ),
    eventsById = new Map(history.map((entry) => [entry.eventId, entry])),
  ) {
    const steps = trigger.steps;
    const finalStep = steps.at(-1);
    if (
      finalStep.eventType !== currentEvent.type ||
      !matchesPayload(currentEvent.payload, finalStep.match)
    ) {
      return null;
    }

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

    // Dynamic programming keeps the newest valid chain for each step.
    // The previous recursive backtracking could explore an exponential number
    // of combinations when the event history contained many repeated matches.
    const precedingSteps = steps.length - 1;
    if (precedingSteps === 0) return [currentEvent.eventId];

    const bestChains = Array(precedingSteps).fill(null);
    for (let index = 0; index < currentIndex; index += 1) {
      const candidate = history[index];
      const candidatePeriod = absolutePeriod(candidate.time);
      if (
        (currentPeriod !== null && candidatePeriod !== null &&
          candidatePeriod > currentPeriod) ||
        (minimumPeriod !== null &&
          (candidatePeriod === null || candidatePeriod < minimumPeriod))
      ) {
        continue;
      }

      // Descending order ensures one event cannot satisfy multiple steps.
      for (let stepIndex = precedingSteps - 1; stepIndex >= 0; stepIndex -= 1) {
        const step = steps[stepIndex];
        if (
          candidate.type !== step.eventType ||
          !matchesPayload(candidate.payload, step.match)
        ) {
          continue;
        }

        if (stepIndex === 0) {
          bestChains[0] = [candidate.eventId];
        } else if (bestChains[stepIndex - 1]) {
          const previousEvent = eventsById.get(bestChains[stepIndex - 1].at(-1));
          const previousPeriod = absolutePeriod(previousEvent?.time);
          if (previousPeriod !== null && candidatePeriod !== null &&
              candidatePeriod < previousPeriod) {
            continue;
          }
          bestChains[stepIndex] = [
            ...bestChains[stepIndex - 1],
            candidate.eventId,
          ];
        }
      }
    }

    const matchedPrefix = bestChains[precedingSteps - 1];
    return matchedPrefix
      ? [...matchedPrefix, currentEvent.eventId]
      : null;
  }
}
