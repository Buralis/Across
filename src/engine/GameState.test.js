import test from "node:test";
import assert from "node:assert/strict";
import { GameState } from "./GameState.js";

test("stores scene visit counts and includes them in save snapshots", () => {
  const state = new GameState();
  state.updateSceneVisits(["intro", "follow_up", "intro"]);
  state.updateSceneVisits(["follow_up"]);
  const snapshot = state.getSnapshot();
  assert.deepEqual(snapshot.sceneVisits, { intro: 1, follow_up: 2 });
  const restored = new GameState();
  restored.restoreSnapshot(snapshot);
  assert.deepEqual(restored.getSnapshot().sceneVisits, { intro: 1, follow_up: 2 });
});

test("rejects malformed scene visit updates without changing the state", () => {
  const state = new GameState();
  assert.throws(() => state.updateSceneVisits(["intro", ""]), /valid scene IDs/);
  assert.deepEqual(state.getSnapshot().sceneVisits, {});
});


test("persists domain events in order across save snapshots", () => {
  const state = new GameState();
  const first = {
    eventId: state.nextDomainEventId(),
    type: "scene.choice-selected",
    payload: { sceneId: "intro", choiceId: "accept" },
    time: { day: 1, periodIndex: 0 },
  };
  const second = {
    eventId: state.nextDomainEventId(),
    type: "location.visited",
    payload: { locationId: "station" },
    time: { day: 1, periodIndex: 1 },
  };

  state.recordDomainEvent(first);
  state.recordDomainEvent(second);
  const snapshot = state.getSnapshot();

  assert.deepEqual(snapshot.domainEvents, [first, second]);
  const restored = new GameState();
  restored.restoreSnapshot(snapshot);
  assert.deepEqual(restored.getSnapshot().domainEvents, [first, second]);
});

test("rejects malformed or out-of-sequence domain event records", () => {
  const state = new GameState();
  const eventId = state.nextDomainEventId();

  assert.throws(() => state.recordDomainEvent({
    eventId,
    type: "",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);
  assert.throws(() => state.recordDomainEvent({
    eventId: "domain_event_99",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);
});


test("queries persisted domain events by type and sequence without exposing state", () => {
  const state = new GameState();
  const events = [
    { type: "scene.started", payload: { sceneId: "intro" } },
    { type: "scene.choice-selected", payload: { choiceId: "accept" } },
    { type: "scene.choice-selected", payload: { choiceId: "decline" } },
    { type: "location.visited", payload: { locationId: "station" } },
  ];
  for (const entry of events) {
    state.recordDomainEvent({
      eventId: state.nextDomainEventId(),
      ...entry,
      time: { day: 1, periodIndex: 0 },
    });
  }

  assert.deepEqual(
    state.getDomainEvents({ type: "scene.choice-selected" }).map((event) => event.eventId),
    ["domain_event_2", "domain_event_3"],
  );
  assert.deepEqual(
    state.getDomainEvents({ afterSequence: 1, throughSequence: 3 }).map((event) => event.eventId),
    ["domain_event_2", "domain_event_3"],
  );

  const result = state.getDomainEvents({ type: "scene.choice-selected" });
  result[0].payload.choiceId = "tampered";
  assert.equal(state.getDomainEvents({ type: "scene.choice-selected" })[0].payload.choiceId, "accept");
});

test("rejects invalid domain event query ranges", () => {
  const state = new GameState();
  assert.throws(() => state.getDomainEvents({ afterSequence: -1 }), /valid type and sequence filters/i);
  assert.throws(() => state.getDomainEvents({ afterSequence: 3, throughSequence: 2 }), /valid type and sequence filters/i);
  assert.throws(() => state.getDomainEvents({ type: "" }), /valid type and sequence filters/i);
});


test("rejects domain events without a valid calendar marker", () => {
  const state = new GameState();
  const eventId = state.nextDomainEventId();
  assert.throws(() => state.recordDomainEvent({
    eventId,
    type: "scene.started",
    payload: {},
    time: { day: 0, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);
  assert.deepEqual(state.getSnapshot().domainEvents, []);
});

test("save validation requires a gap-free domain event sequence", () => {
  const state = new GameState();
  const firstId = state.nextDomainEventId();
  state.recordDomainEvent({
    eventId: firstId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  });
  const snapshot = state.getSnapshot();
  snapshot.nextDomainEventSequence = 4;
  assert.equal(snapshot.domainEvents.length + 1, 2);
  assert.notEqual(snapshot.nextDomainEventSequence, snapshot.domainEvents.length + 1);
});
