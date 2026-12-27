import { ConditionEvaluator } from "./ConditionEvaluator.js";
import { TimeManager } from "../engine/TimeManager.js";

const QUEST_STATUSES = new Set([
  "active",
  "suspended",
  "completed",
  "failed",
  "abandoned",
]);
const TERMINAL_STATUSES = new Set(["completed", "failed", "abandoned"]);
const EMPTY_PROGRESS = {
  quests: {},
  unlockedQuestIds: [],
  lastProcessedEventSequence: 0,
  pendingTriggers: [],
};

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

function hasLocationCondition(conditions) {
  return (conditions ?? []).some(
    (condition) =>
      typeof condition?.path === "string" &&
      condition.path.split(".")[0] === "location",
  );
}

function objectiveDependsOnLocation(objective) {
  return (
    hasLocationCondition(objective.conditions) ||
    objective.condition?.path?.split(".")[0] === "location"
  );
}

function matchesFilters(value, filters) {
  return Object.entries(filters ?? {}).every(([path, expected]) => {
    const actual = getPath(value, path);
    if (isRecord(expected)) {
      return matchesFilters(actual, expected);
    }
    return actual === expected;
  });
}

function absolutePeriod(marker) {
  return (marker.day - 1) * TimeManager.PERIODS.length + marker.periodIndex;
}

function calendarOrdinal(date) {
  const seasonIndex = TimeManager.SEASONS.indexOf(date.season);

  if (
    !Number.isInteger(date.year) ||
    date.year < 1 ||
    seasonIndex === -1 ||
    !Number.isInteger(date.dayOfSeason) ||
    date.dayOfSeason < 1 ||
    date.dayOfSeason > TimeManager.DAYS_PER_SEASON
  ) {
    throw new Error("Quest deadline contains an invalid calendar date.");
  }

  return (
    (date.year - 1) *
    TimeManager.SEASONS.length *
    TimeManager.DAYS_PER_SEASON +
    seasonIndex * TimeManager.DAYS_PER_SEASON +
    date.dayOfSeason -
    1
  );
}

export class QuestManager {
  constructor({
    contentRegistry,
    getGameState,
    getTime,
    updateQuestProgress,
    applyEffects,
    events,
    emitDomainEvent,
    scheduleTrigger = () => { },
    conditionEvaluator = new ConditionEvaluator(),
  }) {
    if (
      !contentRegistry ||
      typeof getGameState !== "function" ||
      typeof getTime !== "function" ||
      typeof updateQuestProgress !== "function" ||
      typeof applyEffects !== "function" ||
      !events ||
      typeof emitDomainEvent !== "function" ||
      typeof scheduleTrigger !== "function"
    ) {
      throw new Error("QuestManager requires game state, content, effects, and event interfaces.");
    }

    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.getTime = getTime;
    this.updateQuestProgress = updateQuestProgress;
    this.applyEffects = applyEffects;
    this.events = events;
    this.emitDomainEvent = emitDomainEvent;
    this.scheduleTrigger = scheduleTrigger;
    this.conditionEvaluator = conditionEvaluator;
    // Outcome effects can emit domain events synchronously. Keep the quest from
    // being advanced again until its current settlement has committed.
    this.settlingQuestIds = new Set();
    this.events.subscribe("game:domain-event", (event) =>
      this.processEvent(event),
    );
    this.events.subscribe("game:state-restored", () => {
      this.resumePendingTriggers();
      this.assignEligibleQuests();
    },
    );
  }

  getDefinitions() {
    return this.contentRegistry.getCollection("quests");
  }

  getDefinition(questId) {
    return this.getDefinitions().find((quest) => quest.id === questId);
  }

  getProgress() {
    return this.getGameState().questProgress ?? structuredClone(EMPTY_PROGRESS);
  }

  commit(progress) {
    this.updateQuestProgress(progress);
  }

  getEvaluationState(progress = this.getProgress()) {
    return { ...this.getGameState(), questProgress: progress };
  }

  conditionsMet(conditions, progress = this.getProgress()) {
    return this.conditionEvaluator.evaluateAll(
      conditions ?? [],
      this.getEvaluationState(progress),
    );
  }

  getStatus(questId) {
    const definition = this.getDefinition(questId);
    if (!definition) {
      return "unknown";
    }

    const progress = this.getProgress();
    const record = progress.quests[questId];

    if (record) {
      return record.status;
    }

    return this.isAvailable(definition, progress)
      ? "available"
      : "locked";
  }

  isAvailable(definition, progress) {
    return (
      progress.unlockedQuestIds.includes(definition.id) ||
      this.conditionsMet(definition.startingConditions, progress)
    );
  }

  getJournalView() {
    const progress = structuredClone(this.getProgress());
    if (this.revealEligibleObjectives(progress)) this.commit(progress);
    const categories = new Map(
      this.contentRegistry
        .getCollection("questCategories")
        .map((category) => [category.id, category.label]),
    );

    return this.getDefinitions()
      .map((definition) => {
        const record = progress.quests[definition.id] ?? null;
        const status =
          record?.status ??
          (this.isAvailable(definition, progress)
            ? "available"
            : "locked");
        if (status === "locked") {
          return null;
        }

        const stage = record
          ? definition.stages.find((entry) => entry.id === record.stageId)
          : null;
        const objectives = stage
          ? stage.objectiveIds
            .map((objectiveId) =>
              definition.objectives.find(
                (objective) => objective.id === objectiveId,
              ),
            )
            .filter((objective) => {
              if (!objective) return false;
              const objectiveState = record.objectives[objective.id];
              return !objective.hidden || objectiveState?.revealed;
            })
            .map((objective) => {
              const objectiveState = record.objectives[objective.id];
              return {
                id: objective.id,
                title: objective.title,
                description: objective.description,
                optional: objective.optional ?? false,
                progress: objectiveState?.progress ?? 0,
                requiredCount: objective.requiredCount ?? 1,
                completed: objectiveState?.completed ?? false,
              };
            })
          : [];
        return {
          id: definition.id,
          title: definition.title,
          description: definition.description,
          category: categories.get(definition.category) ?? definition.category,
          priority: definition.priority,
          status,
          stage: stage?.title ?? null,
          objectives,
          deadline: record?.deadline ? structuredClone(record.deadline) : null,
          associatedNpcIds: [...(definition.associatedNpcIds ?? [])],
          associatedLocations: [...(definition.associatedLocations ?? [])],
          allowAbandon: definition.allowAbandon ?? false,
        };
      })
      .filter(Boolean)
      .sort((left, right) => left.priority - right.priority);
  }

  revealEligibleObjectives(progress) {
    let changed = false;
    for (const definition of this.getDefinitions()) {
      const record = progress.quests[definition.id];
      if (!record || TERMINAL_STATUSES.has(record.status)) continue;
      for (const objective of definition.objectives) {
        if (!objective.hidden || record.objectives[objective.id]?.revealed) {
          continue;
        }
        if (this.conditionsMet(objective.revealWhen, progress)) {
          record.objectives[objective.id].revealed = true;
          changed = true;
        }
      }
    }
    return changed;
  }

  startQuest(questId, { triggered = false, event = null } = {}) {
    const definition = this.getDefinition(questId);
    if (!definition) {
      return { success: false, message: `Unknown quest "${questId}".` };
    }
    const progress = structuredClone(this.getProgress());
    const existing = progress.quests[questId];
    if (existing) {
      return { success: false, message: "This quest has already been started." };
    }
    if (!this.isAvailable(definition, progress)) {
      return { success: false, message: "The conditions to start this quest are not met." };
    }

    const initialStageId = definition.startStageId ?? definition.stages[0].id;
    const time = this.getTime();
    const record = {
      status: "active",
      stageId: initialStageId,
      objectives: Object.fromEntries(
        definition.objectives.map((objective) => [
          objective.id,
          {
            progress: 0,
            completed: false,
            revealed: !objective.hidden,
          },
        ]),
      ),
      decisions: {},
      variables: {},
      enteredStages: [],
      deadline: this.createDeadline(definition.deadline, time),
      suspendedAt: null,
      outcomeEffectsApplied: false,
      outcome: null,
    };
    progress.quests[questId] = record;
    const previousProgress = structuredClone(this.getProgress());
    this.commit(progress);

    try {
      this.enterStage(questId, initialStageId);
    } catch (error) {
      // A quest whose opening stage cannot be entered must not remain active.
      // EffectManager applies batches atomically, so a rejected stage effect
      // leaves gameplay state untouched; restore the complete quest record too.
      this.commit(previousProgress);
      return {
        success: false,
        message: error.message || "The quest could not be started.",
      };
    }

    this.events.emit("quest:started", {
      questId,
      title: definition.title,
      triggered,
      eventId: event?.eventId ?? null,
    });
    this.emitDomainEvent("quest.started", {
      questId,
      triggered,
    });
    this.advanceQuest(questId, null);
    return { success: true, message: `Started "${definition.title}".` };
  }

  createDeadline(configuration, time) {
    if (!configuration) return null;
    if (Number.isInteger(configuration.durationPeriods)) {
      const target = absolutePeriod({
        day: time.day,
        periodIndex: time.periodIndex,
      }) + configuration.durationPeriods;
      return {
        day: Math.floor(target / TimeManager.PERIODS.length) + 1,
        periodIndex: target % TimeManager.PERIODS.length,
        pauseWhileSuspended: configuration.pauseWhileSuspended ?? false,
      };
    }

    const targetDate = configuration.date;
    const daysFromToday =
      calendarOrdinal(targetDate) - calendarOrdinal(time.date);
    const deadlineDay = time.day + daysFromToday;
    return {
      day: deadlineDay,
      periodIndex: configuration.periodIndex,
      pauseWhileSuspended: configuration.pauseWhileSuspended ?? false,
    };
  }

  enterStage(questId, stageId) {
    const definition = this.getDefinition(questId);
    const stage = definition.stages.find((entry) => entry.id === stageId);
    const progress = structuredClone(this.getProgress());
    const record = progress.quests[questId];
    if (!record || record.enteredStages.includes(stageId)) return;
    record.enteredStages.push(stageId);
    this.commit(progress);

    if (stage.effects?.length) {
      const result = this.applyEffects(stage.effects, {
        type: "quest_stage",
        questId,
        stageId,
      });
      if (!result.success) {
        const updated = structuredClone(this.getProgress());
        updated.quests[questId].enteredStages =
          updated.quests[questId].enteredStages.filter((id) => id !== stageId);
        this.commit(updated);
        throw new Error(result.message);
      }
    }
    for (const [triggerIndex, trigger] of (stage.triggers ?? []).entries()) {
      this.queueTrigger(questId, stageId, trigger, triggerIndex);
    }
  }

  queueTrigger(questId, stageId, trigger, triggerIndex) {
    const progress = structuredClone(this.getProgress());
    const pending = {
      ...structuredClone(trigger),
      id: `${questId}:${stageId}:trigger_${triggerIndex}`,
      questId,
      stageId,
      triggerIndex,
    };
    if (progress.pendingTriggers.some((entry) => entry.id === pending.id)) {
      return;
    }
    progress.pendingTriggers.push(pending);
    this.commit(progress);
    this.events.emit("quest:trigger-requested", structuredClone(pending));
    this.scheduleTrigger(structuredClone(pending));
  }

  resumePendingTriggers() {
    for (const trigger of this.getProgress().pendingTriggers) {
      this.scheduleTrigger(structuredClone(trigger));
    }
  }

  finishTrigger(triggerId) {
    const progress = structuredClone(this.getProgress());
    progress.pendingTriggers = progress.pendingTriggers.filter(
      (trigger) => trigger.id !== triggerId,
    );
    this.commit(progress);
  }

  restoreTrigger(trigger) {
    const progress = structuredClone(this.getProgress());
    if (!progress.pendingTriggers.some((entry) => entry.id === trigger.id)) {
      progress.pendingTriggers.push(structuredClone(trigger));
      this.commit(progress);
    }
  }

  startTriggeredQuests(event) {
    return this.assignEligibleQuests(event);
  }

  assignEligibleQuests(event = null) {
    if (!this.getGameState().player) return [];
    const started = [];
    for (const definition of this.getDefinitions()) {
      const progress = this.getProgress();
      if (progress.quests[definition.id]) continue;
      const unlocked = progress.unlockedQuestIds.includes(definition.id);
      const triggerMatched =
        event &&
        (definition.startTriggers ?? []).some(
          (trigger) =>
            trigger.eventType === event.type &&
            matchesFilters(event.payload, trigger.match),
        );
      if (
        (definition.startTriggers?.length && !triggerMatched && !unlocked) ||
        (!unlocked &&
          !this.conditionsMet(definition.startingConditions, progress))
      ) {
        continue;
      }
      const result = this.startQuest(definition.id, {
        triggered: Boolean(triggerMatched),
        event: triggerMatched ? event : null,
      });
      if (result.success) started.push(definition.id);
    }
    return started;
  }

  processEvent(event) {
    if (
      !isRecord(event) ||
      typeof event.eventId !== "string" ||
      typeof event.type !== "string" ||
      !isRecord(event.payload)
    ) {
      throw new Error("Quest progression requires a domain event with an ID, type, and payload.");
    }

    const progress = structuredClone(this.getProgress());
    const sequence = /^domain_event_(\d+)$/.exec(event.eventId);
    if (!sequence) {
      throw new Error("Quest domain event IDs must use the game event sequence.");
    }
    const eventSequence = Number(sequence[1]);
    if (eventSequence >= this.getGameState().nextDomainEventSequence) {
      throw new Error("Quest domain event ID is not part of the current game state.");
    }
    if (eventSequence <= progress.lastProcessedEventSequence) return;
    progress.lastProcessedEventSequence = eventSequence;
    this.commit(progress);

    if (event.type === "time.advanced") {
      this.processDeadlines();
    }
    this.assignEligibleQuests(event);

    for (const definition of this.getDefinitions()) {
      const record = this.getProgress().quests[definition.id];
      if (!record || record.status !== "active") continue;
      this.advanceQuest(definition.id, event);
    }
    this.retryPendingOutcomes();
    const updated = structuredClone(this.getProgress());
    if (this.revealEligibleObjectives(updated)) this.commit(updated);
  }

  advanceQuest(questId, event) {
    if (this.settlingQuestIds.has(questId)) return;
    const definition = this.getDefinition(questId);
    let progress = structuredClone(this.getProgress());
    let record = progress.quests[questId];
    if (!record || record.status !== "active") return;

    if (
      definition.failureConditions.length > 0 &&
      this.conditionsMet(definition.failureConditions, progress)
    ) {
      this.settleQuest(questId, "failed");
      return;
    }

    const stage = definition.stages.find((entry) => entry.id === record.stageId);
    const stageObjectives = stage.objectiveIds
      .map((objectiveId) =>
        definition.objectives.find((objective) => objective.id === objectiveId),
      )
      .filter(Boolean);
    const sequential = stage.objectiveMode === "sequential";
    const availableObjectives = sequential
      ? [
        ...stageObjectives.filter((objective) => objective.optional),
        ...stageObjectives
          .filter(
            (objective) =>
              !objective.optional &&
              !record.objectives[objective.id].completed,
          )
          .slice(0, 1),
      ]
      : stageObjectives;

    const completedObjectives = [];
    for (const objective of availableObjectives) {
      const objectiveState = record.objectives[objective.id];
      if (objectiveState.completed) continue;

      // Location-dependent objectives are evaluated only when the player
      // actually enters an activity location, never while browsing activities.
      if (
        objectiveDependsOnLocation(objective) &&
        event?.type !== "location.visited"
      ) {
        continue;
      }

      const wasCompleted = objectiveState.completed;
      if (
        objective.hidden &&
        !objectiveState.revealed &&
        this.conditionsMet(objective.revealWhen, progress)
      ) {
        objectiveState.revealed = true;
      }
      if (objective.hidden && !objectiveState.revealed) continue;
      if (!this.conditionsMet(objective.conditions, progress)) continue;

      const type = objective.type ?? (objective.eventType ? "event" : "condition");
      if (type === "event") {
        if (
          !event ||
          event.type !== objective.eventType ||
          !matchesFilters(event.payload, objective.match)
        ) {
          continue;
        }
        objectiveState.progress = Math.min(
          objective.requiredCount ?? 1,
          objectiveState.progress + (objective.progressPerEvent ?? 1),
        );
        if (objective.recordDecision) {
          const value = getPath(event.payload, objective.recordDecision.from);
          if (value !== undefined) {
            record.decisions[objective.recordDecision.key] = value;
          }
        }
        if (objective.setVariable) {
          const value =
            objective.setVariable.from !== undefined
              ? getPath(event.payload, objective.setVariable.from)
              : objective.setVariable.value;
          if (value !== undefined) {
            record.variables[objective.setVariable.key] = value;
          }
        }
      } else if (
        this.conditionEvaluator.evaluate(
          objective.condition,
          this.getEvaluationState(progress),
        )
      ) {
        objectiveState.progress = objective.requiredCount ?? 1;
      }
      objectiveState.completed =
        objectiveState.progress >= (objective.requiredCount ?? 1);

      if (!wasCompleted && objectiveState.completed) {
        completedObjectives.push({
          id: objective.id,
          title: objective.title,
        });
      }
    }

    this.commit(progress);
    for (const objective of completedObjectives) {
      this.events.emit("quest:objective-completed", {
        questId,
        questTitle: definition.title,
        objectiveId: objective.id,
        objectiveTitle: objective.title,
      });
    }
    this.events.emit("quest:progressed", {
      questId,
      stageId: record.stageId,
      eventId: event?.eventId ?? null,
    });
    this.advanceStages(questId);
  }

  stageObjectivesComplete(definition, stage, record) {
    return stage.objectiveIds.every((objectiveId) => {
      const objective = definition.objectives.find(
        (entry) => entry.id === objectiveId,
      );
      return (
        objective?.optional ||
        record.objectives[objectiveId]?.completed === true
      );
    });
  }

  advanceStages(questId) {
    const definition = this.getDefinition(questId);
    for (let count = 0; count <= definition.stages.length; count += 1) {
      const progress = structuredClone(this.getProgress());
      const record = progress.quests[questId];
      if (!record || record.status !== "active") return;
      const stage = definition.stages.find(
        (entry) => entry.id === record.stageId,
      );
      if (!this.stageObjectivesComplete(definition, stage, record)) return;

      const branch = (stage.branches ?? []).find((entry) =>
        this.conditionsMet(entry.conditions, progress),
      );
      const nextStageId = branch?.nextStageId ?? stage.nextStageId;
      const newlyUnlocked = (stage.unlockQuestIds ?? []).filter(
        (id) => !progress.unlockedQuestIds.includes(id),
      );
      progress.unlockedQuestIds.push(...newlyUnlocked);
      if (branch) record.decisions[`${stage.id}_branch`] = branch.id;
      if (nextStageId) {
        const previousProgress = structuredClone(this.getProgress());
        record.stageId = nextStageId;
        this.commit(progress);
        try {
          this.enterStage(questId, nextStageId);
        } catch (error) {
          // A failed destination stage must not strand the quest between stages.
          // Keep the completed objectives on the previous stage so the player
          // can retry after the invalid stage content has been corrected.
          this.commit(previousProgress);
          this.events.emit("quest:stage-entry-failed", {
            questId,
            fromStageId: stage.id,
            toStageId: nextStageId,
            message: error.message || "The next quest stage could not be entered.",
          });
          return;
        }
        this.emitUnlockedQuests(questId, stage.id, newlyUnlocked);
        this.advanceQuest(questId, null);
        continue;
      }
      if ((stage.branches?.length ?? 0) > 0 && !branch) {
        if (newlyUnlocked.length > 0) {
          this.commit(progress);
          this.emitUnlockedQuests(questId, stage.id, newlyUnlocked);
        }
        return;
      }

      this.commit(progress);
      this.emitUnlockedQuests(questId, stage.id, newlyUnlocked);
      if (
        this.conditionsMet(definition.completionConditions, progress) &&
        definition.completionConditions.length > 0
      ) {
        this.settleQuest(questId, "completed");
      } else if (definition.completionConditions.length === 0) {
        this.settleQuest(questId, "completed");
      }
      return;
    }
    throw new Error(`Quest "${questId}" has a stage cycle without a stopping point.`);
  }

  emitUnlockedQuests(sourceQuestId, stageId, questIds) {
    for (const questId of questIds) {
      this.emitDomainEvent("quest.unlocked", {
        questId,
        sourceQuestId,
        stageId,
      });
    }
  }

  setStatus(questId, status) {
    const definition = this.getDefinition(questId);
    const progress = structuredClone(this.getProgress());
    const record = progress.quests[questId];
    if (!definition || !record) {
      return { success: false, message: "This quest has not been started." };
    }
    if (status === "abandoned" && !definition.allowAbandon) {
      return { success: false, message: "This quest cannot be abandoned." };
    }
    if (TERMINAL_STATUSES.has(record.status)) {
      return { success: false, message: "This quest has already ended." };
    }
    if (status === "abandoned") {
      return this.settleQuest(questId, "abandoned");
    }
    record.status = status;
    if (TERMINAL_STATUSES.has(status)) record.outcome = status;
    if (status === "suspended") {
      const time = this.getTime();

      record.suspendedAt = {
        day: time.day,
        periodIndex: time.periodIndex,
      };
    } else {
      record.suspendedAt = null;
    }
    this.commit(progress);
    if (status === "active") this.advanceStages(questId);
    if (status === "abandoned") this.applyOutcome(questId, "abandoned");
    this.events.emit(`quest:${status}`, { questId });
    this.emitDomainEvent(`quest.${status}`, { questId });
    return {
      success: true,
      message: `Quest ${status}.`,
    };
  }

  suspendQuest(questId) {
    const record = this.getProgress().quests[questId];
    if (!record || record.status !== "active") {
      return { success: false, message: "Only an active quest can be suspended." };
    }
    return this.setStatus(questId, "suspended");
  }

  resumeQuest(questId) {
    const record = this.getProgress().quests[questId];
    if (!record || record.status !== "suspended") {
      return { success: false, message: "This quest is not suspended." };
    }
    const progress = structuredClone(this.getProgress());
    const updated = progress.quests[questId];
    if (updated.deadline?.pauseWhileSuspended && updated.suspendedAt) {
      const time = this.getTime();
      const elapsed =
        absolutePeriod({
          day: time.day,
          periodIndex: time.periodIndex,
        }) - absolutePeriod(updated.suspendedAt);
      const due = absolutePeriod(updated.deadline) + Math.max(0, elapsed);
      updated.deadline.day = Math.floor(due / TimeManager.PERIODS.length) + 1;
      updated.deadline.periodIndex = due % TimeManager.PERIODS.length;
    }
    updated.status = "active";
    updated.suspendedAt = null;
    this.commit(progress);
    this.advanceQuest(questId, null);
    this.events.emit("quest:resumed", { questId });
    this.emitDomainEvent("quest.resumed", { questId });
    return { success: true, message: "Quest resumed." };
  }

  abandonQuest(questId) {
    return this.setStatus(questId, "abandoned");
  }

  completeQuest(questId) {
    const record = this.getProgress().quests[questId];
    if (!record || record.status !== "active") {
      return { success: false, message: "Only an active quest can be completed." };
    }
    return this.settleQuest(questId, "completed");
  }

  failQuest(questId) {
    const record = this.getProgress().quests[questId];
    if (!record || !["active", "suspended"].includes(record.status)) {
      return { success: false, message: "Only an active quest can fail." };
    }
    return this.settleQuest(questId, "failed");
  }

  settleQuest(questId, status) {
    if (this.settlingQuestIds.has(questId)) {
      return { success: false, message: "This quest outcome is already being applied." };
    }
    this.settlingQuestIds.add(questId);
    try {
      const progress = structuredClone(this.getProgress());
      const record = progress.quests[questId];
      if (!record || TERMINAL_STATUSES.has(record.status)) {
        return { success: false, message: "This quest has already ended." };
      }
      record.status = status;
      record.outcome = status;
      record.suspendedAt = null;
      const definition = this.getDefinition(questId);
      const effects =
        status === "completed"
          ? definition.rewards
          : status === "failed"
            ? definition.consequences
            : definition.abandonConsequences ?? [];
      if (effects.length > 0) {
        const result = this.applyEffects(effects, {
          type: "quest_outcome",
          questId,
          outcome: status,
        });
        if (!result.success) {
          this.events.emit("quest:outcome-failed", {
            questId,
            outcome: status,
            message: result.message,
          });
          return {
            success: false,
            message: result.message || "Quest outcome effects could not be applied.",
          };
        }
      }
      record.outcomeEffectsApplied = true;
      this.commit(progress);
      if (effects.length > 0) {
        this.events.emit("quest:outcome-applied", { questId, outcome: status });
      }
      this.events.emit(`quest:${status}`, { questId });
      this.emitDomainEvent(`quest.${status}`, { questId });
      return { success: true, message: `Quest ${status}.` };
    } finally {
      this.settlingQuestIds.delete(questId);
    }
  }

  applyOutcome(questId, status) {
    const progress = structuredClone(this.getProgress());
    const record = progress.quests[questId];
    if (!record || record.outcomeEffectsApplied) return;
    const definition = this.getDefinition(questId);
    const effects =
      status === "completed"
        ? definition.rewards
        : status === "failed"
          ? definition.consequences
          : definition.abandonConsequences ?? [];
    if (effects.length === 0) {
      record.outcomeEffectsApplied = true;
      this.commit(progress);
      return;
    }
    record.outcomeEffectsApplied = true;
    this.commit(progress);
    const result = this.applyEffects(effects, {
      type: "quest_outcome",
      questId,
      outcome: status,
    });
    if (!result.success) {
      const updated = structuredClone(this.getProgress());
      updated.quests[questId].outcomeEffectsApplied = false;
      this.commit(updated);
      this.events.emit("quest:outcome-failed", {
        questId,
        outcome: status,
        message: result.message,
      });
      return;
    }
    this.events.emit("quest:outcome-applied", { questId, outcome: status });
  }

  retryPendingOutcomes() {
    for (const [questId, record] of Object.entries(this.getProgress().quests)) {
      if (
        TERMINAL_STATUSES.has(record.status) &&
        !record.outcomeEffectsApplied
      ) {
        this.applyOutcome(questId, record.status);
      }
    }
  }

  processDeadlines() {
    const time = this.getTime();
    const current = {
      day: time.day,
      periodIndex: time.periodIndex,
    };
    for (const [questId, record] of Object.entries(this.getProgress().quests)) {
      if (
        !["active", "suspended"].includes(record.status) ||
        !record.deadline ||
        (record.status === "suspended" &&
          record.deadline.pauseWhileSuspended)
      ) {
        continue;
      }
      if (absolutePeriod(current) >= absolutePeriod(record.deadline)) {
        this.settleQuest(questId, "failed");
      }
    }
  }

  validateProgress(progress, nextDomainEventSequence) {
    if (
      !isRecord(progress) ||
      !isRecord(progress.quests) ||
      !Array.isArray(progress.unlockedQuestIds) ||
      progress.unlockedQuestIds.some(
        (questId) => typeof questId !== "string",
      ) ||
      new Set(progress.unlockedQuestIds).size !==
      progress.unlockedQuestIds.length ||
      !Number.isInteger(progress.lastProcessedEventSequence) ||
      progress.lastProcessedEventSequence < 0 ||
      !Array.isArray(progress.pendingTriggers) ||
      !Number.isInteger(nextDomainEventSequence) ||
      nextDomainEventSequence < 1
    ) {
      throw new Error("Save data has invalid quest progression metadata.");
    }
    if (nextDomainEventSequence <= progress.lastProcessedEventSequence) {
      throw new Error("Save data has an invalid next domain event sequence.");
    }
    const definitions = new Map(
      this.getDefinitions().map((definition) => [definition.id, definition]),
    );
    if (progress.unlockedQuestIds.some((questId) => !definitions.has(questId))) {
      throw new Error("Save data references an unknown unlocked quest.");
    }
    for (const [questId, record] of Object.entries(progress.quests)) {
      const definition = definitions.get(questId);
      if (
        !definition ||
        !isRecord(record) ||
        !QUEST_STATUSES.has(record.status) ||
        !definition.stages.some((stage) => stage.id === record.stageId) ||
        !isRecord(record.objectives) ||
        !isRecord(record.decisions) ||
        !isRecord(record.variables) ||
        Object.values(record.decisions).some(
          (value) =>
            !["string", "number", "boolean"].includes(typeof value) ||
            (typeof value === "number" && !Number.isFinite(value)),
        ) ||
        Object.values(record.variables).some(
          (value) =>
            !["string", "number", "boolean"].includes(typeof value) ||
            (typeof value === "number" && !Number.isFinite(value)),
        ) ||
        !Array.isArray(record.enteredStages) ||
        typeof record.outcomeEffectsApplied !== "boolean" ||
        !(
          record.outcome === null ||
          ["completed", "failed", "abandoned"].includes(record.outcome)
        ) ||
        (TERMINAL_STATUSES.has(record.status) &&
          record.outcome !== record.status) ||
        (!TERMINAL_STATUSES.has(record.status) && record.outcome !== null) ||
        (record.suspendedAt !== null &&
          (!isRecord(record.suspendedAt) ||
            !Number.isInteger(record.suspendedAt.day) ||
            record.suspendedAt.day < 1 ||
            !Number.isInteger(record.suspendedAt.periodIndex) ||
            record.suspendedAt.periodIndex < 0 ||
            record.suspendedAt.periodIndex >= TimeManager.PERIODS.length)) ||
        (record.status === "suspended") !== (record.suspendedAt !== null) ||
        (record.deadline !== null &&
          (!isRecord(record.deadline) ||
            !Number.isInteger(record.deadline.day) ||
            record.deadline.day < 1 ||
            !Number.isInteger(record.deadline.periodIndex) ||
            record.deadline.periodIndex < 0 ||
            record.deadline.periodIndex >= TimeManager.PERIODS.length ||
            typeof record.deadline.pauseWhileSuspended !== "boolean"))
      ) {
        throw new Error(`Save data has invalid progression for quest "${questId}".`);
      }
      if (
        Object.keys(record.objectives).length !== definition.objectives.length ||
        definition.objectives.some(
          (objective) => !Object.hasOwn(record.objectives, objective.id),
        ) ||
        record.enteredStages.some(
          (stageId) => !definition.stages.some((stage) => stage.id === stageId),
        ) ||
        new Set(record.enteredStages).size !== record.enteredStages.length ||
        !record.enteredStages.includes(record.stageId)
      ) {
        throw new Error(`Save data has incomplete quest records for "${questId}".`);
      }
      for (const [objectiveId, objectiveState] of Object.entries(
        record.objectives,
      )) {
        const objective = definition.objectives.find(
          (entry) => entry.id === objectiveId,
        );
        if (
          !objective ||
          !isRecord(objectiveState) ||
          !Number.isInteger(objectiveState.progress) ||
          objectiveState.progress < 0 ||
          objectiveState.progress > (objective.requiredCount ?? 1) ||
          typeof objectiveState.completed !== "boolean" ||
          typeof objectiveState.revealed !== "boolean" ||
          objectiveState.completed !==
          (objectiveState.progress >= (objective.requiredCount ?? 1))
        ) {
          throw new Error(
            `Save data has invalid objective "${objectiveId}" in quest "${questId}".`,
          );
        }
      }
    }
    const pendingTriggerIds = new Set();
    for (const trigger of progress.pendingTriggers) {
      const definition = definitions.get(trigger?.questId);
      const record = progress.quests[trigger?.questId];
      const stage = definition?.stages.find(
        (entry) => entry.id === trigger?.stageId,
      );
      const configured = Number.isInteger(trigger?.triggerIndex)
        ? trigger.triggerIndex >= 0 &&
          stage?.triggers?.[trigger.triggerIndex]?.type === trigger.type &&
          trigger.type === "scene" &&
          stage.triggers[trigger.triggerIndex].sceneId === trigger.sceneId &&
          trigger.id === `${trigger.questId}:${trigger.stageId}:trigger_${trigger.triggerIndex}`
        : stage?.triggers?.some(
          (entry) =>
            entry.type === trigger.type &&
            entry.type === "scene" &&
            entry.sceneId === trigger.sceneId,
        );
      if (
        !isRecord(trigger) ||
        typeof trigger.id !== "string" ||
        pendingTriggerIds.has(trigger.id) ||
        !definition ||
        !stage ||
        !record?.enteredStages.includes(trigger.stageId) ||
        !configured
      ) {
        throw new Error("Save data contains an invalid pending quest trigger.");
      }
      pendingTriggerIds.add(trigger.id);
    }
  }
}
