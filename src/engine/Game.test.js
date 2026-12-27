import test from "node:test";
import assert from "node:assert/strict";
import { Game, isValidPendingAutomaticSceneTrigger, areValidPendingAutomaticSceneTriggers } from "./Game.js";
import { GameState } from "./GameState.js";

function createTerminationGame() {
  const game = Object.create(Game.prototype);
  game.sceneTerminationErrors = [];
  game.passTimeInProgress = false;
  game.pendingContentReload = false;
  return game;
}

test("continues scene termination steps after a pending activity completion failure", () => {
  const game = createTerminationGame();
  const calls = [];
  game.completePendingSubActivity = () => {
    calls.push("activity");
    throw new Error("activity completion failed");
  };
  game.emitDomainEvent = (type) => calls.push(type);
  game.processPendingQuestTriggers = () => calls.push("quests");

  game.handleSceneTermination({ completed: true });

  assert.deepEqual(calls, ["activity", "scene.completed", "quests"]);
  assert.deepEqual(game.getSceneTerminationErrors(), [{
    step: "complete-pending-sub-activity",
    message: "activity completion failed",
  }]);
});

test("records domain event failures but still processes pending quest triggers", () => {
  const game = createTerminationGame();
  const calls = [];
  game.completePendingSubActivity = () => calls.push("activity");
  game.emitDomainEvent = () => {
    throw new Error("domain event failed");
  };
  game.processPendingQuestTriggers = () => calls.push("quests");

  game.handleSceneTermination({ completed: false });

  assert.deepEqual(calls, ["activity", "quests"]);
  assert.deepEqual(game.getSceneTerminationErrors(), [{
    step: "record-scene-domain-event",
    message: "domain event failed",
  }]);
});

test("does not process pending quest triggers during a time-pass scene termination", () => {
  const game = createTerminationGame();
  const calls = [];
  game.passTimeInProgress = true;
  game.completePendingSubActivity = () => calls.push("activity");
  game.emitDomainEvent = () => calls.push("domain-event");
  game.processPendingQuestTriggers = () => calls.push("quests");

  game.handleSceneTermination({ completed: true });

  assert.deepEqual(calls, ["activity", "domain-event"]);
});

test("releases cancelled sub-activities without applying completion effects", () => {
  const game = createTerminationGame();
  let received;
  game.completePendingSubActivity = (result) => {
    received = result;
    throw new Error("release failed");
  };
  const result = { cancelled: true, completed: false };

  game.handleSceneCancellation(result);

  assert.equal(received, result);
  assert.deepEqual(game.getSceneTerminationErrors(), [{
    step: "release-cancelled-sub-activity",
    message: "release failed",
  }]);
});


test("domain event listeners cannot mutate events seen by later listeners or callers", () => {
  const game = createGameForDomainEvents();
  let laterPayload;
  game.events.subscribe("game:domain-event", (event) => {
    event.payload.sceneId = "corrupted";
    event.time.day = 99;
  });
  game.events.subscribe("game:domain-event", (event) => {
    laterPayload = event;
  });

  const event = game.emitDomainEvent("scene.started", { sceneId: "intro" });

  assert.equal(event.payload.sceneId, "intro");
  assert.equal(event.time.day, 1);
  assert.equal(laterPayload.payload.sceneId, "intro");
  assert.equal(laterPayload.time.day, 1);
  assert.deepEqual(game.getDomainEvents(), [event]);
});


test("rejects domain events timestamped after the saved game clock", () => {
  const game = createGameForDomainEvents();
  const snapshot = game.getSnapshot();
  snapshot.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 2, periodIndex: 0 },
  }];
  snapshot.nextDomainEventSequence = 2;
  snapshot.time = { day: 1, periodIndex: 3, minutesConsumed: 0 };

  assert.throws(() => game.validateSnapshot(snapshot), /player game state/);
});

test("rejects malformed saved scene media visibility state", () => {
  const game = createGameForDomainEvents();
  const snapshot = game.getSnapshot();
  snapshot.scene.mediaHidden = "hidden";

  assert.throws(() => game.validateSnapshot(snapshot), /invalid scene state/);
});

test("accepts boolean and legacy-missing scene media visibility state", () => {
  const game = createGameForDomainEvents();
  const visibleSnapshot = game.getSnapshot();
  visibleSnapshot.scene.mediaHidden = false;
  assert.doesNotThrow(() => game.validateSnapshot(visibleSnapshot));

  const hiddenSnapshot = game.getSnapshot();
  hiddenSnapshot.scene.mediaHidden = true;
  assert.doesNotThrow(() => game.validateSnapshot(hiddenSnapshot));

  const legacySnapshot = game.getSnapshot();
  delete legacySnapshot.scene.mediaHidden;
  assert.doesNotThrow(() => game.validateSnapshot(legacySnapshot));
});

test("accepts domain events at the exact saved game timestamp", () => {
  const game = createGameForDomainEvents();
  const snapshot = game.getSnapshot();
  snapshot.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: structuredClone(snapshot.time),
  }];
  snapshot.nextDomainEventSequence = 2;

  assert.doesNotThrow(() => game.validateSnapshot(snapshot));
});


test("accepts a legacy event sequence offset when validating a restored game snapshot", () => {
  const game = createGameForDomainEvents();
  const snapshot = game.getSnapshot();
  snapshot.nextDomainEventSequence = 13;
  snapshot.domainEvents = [{
    eventId: "domain_event_12",
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: structuredClone(snapshot.time),
  }];

  assert.doesNotThrow(() => game.validateSnapshot(snapshot));
});

test("rejects gaps in event IDs after a legacy sequence offset", () => {
  const game = createGameForDomainEvents();
  const snapshot = game.getSnapshot();
  snapshot.nextDomainEventSequence = 15;
  snapshot.domainEvents = [
    {
      eventId: "domain_event_12",
      type: "scene.started",
      payload: { sceneId: "intro" },
      time: structuredClone(snapshot.time),
    },
    {
      eventId: "domain_event_14",
      type: "scene.completed",
      payload: { sceneId: "intro" },
      time: structuredClone(snapshot.time),
    },
  ];

  assert.throws(() => game.validateSnapshot(snapshot), /player game state/);
});

test("persists domain events before dispatch and isolates saved data from listener mutations", () => {
  const state = new GameState();
  const time = { day: 2, periodIndex: 1, minutesConsumed: 15 };
  let dispatchedEvent;
  const game = Object.create(Game.prototype);
  game.state = state;
  game.time = { getSnapshot: () => structuredClone(time) };
  game.domainEventDeliveryErrors = [];
  game.events = {
    emitSafely(eventName, event, options) {
      assert.equal(eventName, "game:domain-event");
      assert.deepEqual(options, { clonePayload: true });
      dispatchedEvent = event;
      event.payload.sceneId = "listener-mutated";
      event.time.day = 99;
      return [new Error("listener failed")];
    },
  };

  const emitted = game.emitDomainEvent("scene.started", { sceneId: "intro" });
  const [stored] = state.getDomainEvents();

  assert.equal(stored.eventId, "domain_event_1");
  assert.equal(stored.payload.sceneId, "intro");
  assert.equal(stored.time.day, 2);
  assert.equal(dispatchedEvent.payload.sceneId, "listener-mutated");
  assert.equal(emitted.eventId, "domain_event_1");
  assert.deepEqual(game.getDomainEventDeliveryErrors(), [{
    eventId: "domain_event_1",
    type: "scene.started",
    errors: ["listener failed"],
  }]);
});

test("rejects unclonable domain event payloads before reserving a sequence", () => {
  const state = new GameState();
  const game = Object.create(Game.prototype);
  game.state = state;
  game.time = { getSnapshot: () => ({ day: 1, periodIndex: 0 }) };
  game.domainEventDeliveryErrors = [];
  game.events = { emitSafely: () => [] };

  assert.throws(() => game.emitDomainEvent("scene.started", { callback: () => {} }));
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
  assert.deepEqual(state.getDomainEvents(), []);
});

function createAutomaticQueueGame({ pending, time, scheduleAvailable = true, candidateExists = true }) {
  const snapshot = {
    scene: { active: false },
    pendingAutoSceneTriggers: structuredClone(pending),
  };
  const game = Object.create(Game.prototype);
  game.processingAutomaticSceneQueue = false;
  game.time = { getSnapshot: () => structuredClone(time) };
  game.getSnapshot = () => structuredClone(snapshot);
  game.state = {
    updatePendingAutoSceneTriggers(entries) {
      snapshot.pendingAutoSceneTriggers = structuredClone(entries);
    },
  };
  game.stateChangeEvents = [];
  game.events = {
    emit: (name, snapshot) => {
      if (name === "game:state-changed") game.stateChangeEvents.push(snapshot);
    },
  };
  game.sceneTriggerManager = {
    hasCandidate: () => candidateExists,
    isCandidateAvailableNow: () => scheduleAvailable,
    isCandidateValid: () => false,
  };
  game.launchScene = () => {
    throw new Error("No scene should launch in this test.");
  };
  game.getRemainingQueue = () => structuredClone(snapshot.pendingAutoSceneTriggers);
  return game;
}

test("validates timing data in queued automatic scene triggers", () => {
  const validEntry = {
    key: "scene:trigger",
    sceneId: "scene",
    triggerId: "trigger",
    priority: 0,
    matchedEventIds: ["domain_event_1"],
    queuedAt: "domain_event_1",
    dueAtPeriod: 8,
    expiresAtPeriod: 12,
  };

  assert.equal(isValidPendingAutomaticSceneTrigger(validEntry), true);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    dueAtPeriod: "8",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    dueAtPeriod: -1,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    expiresAtPeriod: 7,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    expiresAtPeriod: Number.MAX_SAFE_INTEGER + 1,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    priority: Number.MAX_SAFE_INTEGER + 1,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    delayDays: Number.MAX_SAFE_INTEGER + 1,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    validForPeriods: 0,
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    key: "another:trigger",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    repeatable: "yes",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    queuedAt: "domain_event_2",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    matchedEventIds: ["domain_event_2", "domain_event_1"],
    queuedAt: "domain_event_1",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    matchedEventIds: ["domain_event_9007199254740992"],
    queuedAt: "domain_event_9007199254740992",
  }), false);
  assert.equal(isValidPendingAutomaticSceneTrigger({
    ...validEntry,
    matchedEventIds: ["not-an-event"],
    queuedAt: "not-an-event",
  }), false);
});

test("validates pending automatic trigger uniqueness and event references", () => {
  const entry = {
    key: "scene:trigger",
    sceneId: "scene",
    triggerId: "trigger",
    priority: 0,
    matchedEventIds: ["domain_event_1", "domain_event_2"],
    queuedAt: "domain_event_2",
  };
  const events = [
    { eventId: "domain_event_1" },
    { eventId: "domain_event_2" },
  ];

  assert.equal(areValidPendingAutomaticSceneTriggers([entry], events), true);
  assert.equal(areValidPendingAutomaticSceneTriggers([entry, { ...entry }], events), false);
  assert.equal(areValidPendingAutomaticSceneTriggers([{
    ...entry,
    matchedEventIds: ["domain_event_1", "domain_event_3"],
    queuedAt: "domain_event_3",
  }], events), false);
  assert.equal(areValidPendingAutomaticSceneTriggers([entry], []), false);
});

test("emits a state change when duplicate queued triggers are discarded during a queue drain", () => {
  const entry = {
    key: "scene:trigger",
    sceneId: "scene",
    triggerId: "trigger",
    priority: 1,
    matchedEventIds: ["domain_event_1"],
    dueAtPeriod: 0,
  };
  const game = createAutomaticQueueGame({
    time: { day: 1, periodIndex: 0 },
    pending: [entry, { ...entry }],
  });

  game.processPendingAutomaticScenes();

  assert.deepEqual(game.getRemainingQueue(), []);
  assert.equal(game.stateChangeEvents.length, 2);
  assert.deepEqual(game.stateChangeEvents.at(-1).pendingAutoSceneTriggers, []);
});

test("removes expired automatic scene triggers without disturbing unexpired entries", () => {
  const game = createAutomaticQueueGame({
    time: { day: 3, periodIndex: 0 },
    pending: [
      { key: "expired", sceneId: "old_scene", triggerId: "old", expiresAtPeriod: 7 },
      { key: "still_valid", sceneId: "later_scene", triggerId: "later", expiresAtPeriod: 9, dueAtPeriod: 10 },
    ],
  });

  game.processPendingAutomaticScenes();

  assert.deepEqual(game.getRemainingQueue(), [{
    key: "still_valid",
    sceneId: "later_scene",
    triggerId: "later",
    expiresAtPeriod: 9,
    dueAtPeriod: 10,
  }]);
  assert.equal(game.processingAutomaticSceneQueue, false);
});

test("removes queued automatic triggers whose scene or trigger was deleted", () => {
  const game = createAutomaticQueueGame({
    time: { day: 2, periodIndex: 1 },
    candidateExists: false,
    pending: [{ key: "orphaned", sceneId: "removed_scene", triggerId: "removed_trigger" }],
  });

  game.processPendingAutomaticScenes();

  assert.deepEqual(game.getRemainingQueue(), []);
  assert.equal(game.processingAutomaticSceneQueue, false);
});

test("keeps a due automatic trigger queued when its schedule does not match", () => {
  const pending = [{
    key: "scheduled",
    sceneId: "evening_scene",
    triggerId: "evening_only",
    dueAtPeriod: 8,
    expiresAtPeriod: 12,
  }];
  const game = createAutomaticQueueGame({
    time: { day: 3, periodIndex: 0 },
    pending,
    scheduleAvailable: false,
  });

  game.processPendingAutomaticScenes();

  assert.deepEqual(game.getRemainingQueue(), pending);
  assert.equal(game.processingAutomaticSceneQueue, false);
});


test("ignores expired automatic scene triggers when checking whether a trigger is due", () => {
  const game = Object.create(Game.prototype);
  game.time = { getSnapshot: () => ({ day: 3, periodIndex: 1 }) };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { dueAtPeriod: 7, expiresAtPeriod: 8 },
      { dueAtPeriod: 8, expiresAtPeriod: 9 },
    ],
  });

  assert.equal(game.hasDueAutomaticSceneTrigger(), true);
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { dueAtPeriod: 7, expiresAtPeriod: 8 },
    ],
  });
  assert.equal(game.hasDueAutomaticSceneTrigger(), false);
});

test("does not block automatic time passage while a queued trigger is outside its schedule", () => {
  const game = Object.create(Game.prototype);
  game.time = { getSnapshot: () => ({ day: 3, periodIndex: 0 }) };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { sceneId: "evening_scene", triggerId: "evening_only", dueAtPeriod: 8, expiresAtPeriod: 12 },
    ],
  });
  game.sceneTriggerManager = {
    hasCandidate: () => true,
    isCandidateAvailableNow: () => false,
  };

  assert.equal(game.hasDueAutomaticSceneTrigger(), false);
});

test("does not let deleted queued triggers block automatic time passage", () => {
  const game = Object.create(Game.prototype);
  game.time = { getSnapshot: () => ({ day: 3, periodIndex: 0 }) };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { sceneId: "removed_scene", triggerId: "removed_trigger", dueAtPeriod: 8 },
    ],
  });
  game.sceneTriggerManager = {
    hasCandidate: () => false,
    isCandidateAvailableNow: () => true,
  };

  assert.equal(game.hasDueAutomaticSceneTrigger(), false);
});

test("does not block automatic time passage when a queued trigger's live conditions fail", () => {
  const game = Object.create(Game.prototype);
  game.time = { getSnapshot: () => ({ day: 3, periodIndex: 0 }) };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { sceneId: "conditional_scene", triggerId: "no_longer_eligible", dueAtPeriod: 8 },
    ],
  });
  game.sceneTriggerManager = {
    hasCandidate: () => true,
    isCandidateValid: () => false,
    isCandidateAvailableNow: () => true,
  };

  assert.equal(game.hasDueAutomaticSceneTrigger(), false);
});

test("does not treat automatic scene triggers as due when the current period is unsafe", () => {
  const game = Object.create(Game.prototype);
  game.time = {
    getSnapshot: () => ({ day: Number.MAX_SAFE_INTEGER, periodIndex: 3 }),
  };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { sceneId: "scene", triggerId: "trigger" },
    ],
  });

  assert.equal(game.hasDueAutomaticSceneTrigger(), false);
});

test("keeps an automatic scene trigger due through its final valid period", () => {
  const game = Object.create(Game.prototype);
  game.time = { getSnapshot: () => ({ day: 3, periodIndex: 0 }) };
  game.getSnapshot = () => ({
    pendingAutoSceneTriggers: [
      { dueAtPeriod: 8, expiresAtPeriod: 8 },
    ],
  });

  assert.equal(game.hasDueAutomaticSceneTrigger(), true);
});
