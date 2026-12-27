import test from "node:test";
import assert from "node:assert/strict";
import { Game } from "./Game.js";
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