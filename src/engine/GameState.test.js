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
