import test from "node:test";
import assert from "node:assert/strict";
import { GameState } from "./GameState.js";

test("initial scene state defaults media visibility to visible", () => {
  const state = new GameState().getSnapshot();
  assert.equal(state.scene.media, null);
  assert.equal(state.scene.mediaHidden, false);
});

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

test("legacy saves can retain an event sequence without a persisted event history", () => {
  const state = new GameState();
  const snapshot = state.getSnapshot();
  snapshot.nextDomainEventSequence = 12;
  snapshot.domainEvents = [];
  const restored = new GameState();
  restored.restoreSnapshot(snapshot);
  assert.equal(restored.getSnapshot().nextDomainEventSequence, 12);
  assert.deepEqual(restored.getDomainEvents(), []);
});


test("queries domain events inside an inclusive in-game time window", () => {
  const state = new GameState();
  const markers = [
    { day: 1, periodIndex: 0, minutesConsumed: 20 },
    { day: 1, periodIndex: 1, minutesConsumed: 5 },
    { day: 1, periodIndex: 2, minutesConsumed: 10 },
    { day: 2, periodIndex: 0, minutesConsumed: 0 },
  ];
  for (const [index, time] of markers.entries()) {
    state.recordDomainEvent({
      eventId: state.nextDomainEventId(),
      type: index === 1 ? "scene.choice-selected" : "location.visited",
      payload: { index },
      time,
    });
  }

  const matching = state.getDomainEvents({
    fromTime: { day: 1, periodIndex: 1 },
    toTime: { day: 1, periodIndex: 2, minutesConsumed: 10 },
  });
  assert.deepEqual(matching.map((event) => event.payload.index), [1, 2]);
  assert.deepEqual(
    state.getDomainEvents({
      type: "location.visited",
      fromTime: { day: 1, periodIndex: 2 },
    }).map((event) => event.payload.index),
    [2, 3],
  );
});

test("rejects invalid or reversed domain event time windows", () => {
  const state = new GameState();
  assert.throws(() => state.getDomainEvents({ fromTime: { day: 0, periodIndex: 0 } }), /valid type, sequence, and time filters/i);
  assert.throws(() => state.getDomainEvents({
    fromTime: { day: 3, periodIndex: 0 },
    toTime: { day: 2, periodIndex: 3 },
  }), /valid type, sequence, and time filters/i);
});


test("records domain events only in chronological order", () => {
  const state = new GameState();
  state.recordDomainEvent({
    eventId: state.nextDomainEventId(),
    type: "scene.started",
    payload: {},
    time: { day: 2, periodIndex: 1, minutesConsumed: 15 },
  });
  const nextId = state.nextDomainEventId();
  assert.throws(() => state.recordDomainEvent({
    eventId: nextId,
    type: "time.advanced",
    payload: {},
    time: { day: 2, periodIndex: 1, minutesConsumed: 10 },
  }), /chronological order/i);
  assert.equal(state.getSnapshot().domainEvents.length, 1);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 2);

  const recoveredId = state.nextDomainEventId();
  assert.equal(recoveredId, "domain_event_2");
  state.recordDomainEvent({
    eventId: recoveredId,
    type: "time.advanced",
    payload: {},
    time: { day: 2, periodIndex: 1, minutesConsumed: 20 },
  });
  assert.deepEqual(
    state.getSnapshot().domainEvents.map((event) => event.eventId),
    ["domain_event_1", "domain_event_2"],
  );
});

test("allows multiple domain events at the same in-game timestamp", () => {
  const state = new GameState();
  const time = { day: 1, periodIndex: 0, minutesConsumed: 0 };
  for (const type of ["scene.started", "scene.choice-selected", "scene.completed"]) {
    state.recordDomainEvent({
      eventId: state.nextDomainEventId(),
      type,
      payload: {},
      time,
    });
  }
  assert.equal(state.getSnapshot().domainEvents.length, 3);
});


test("releases a reserved event ID when event validation fails", () => {
  const state = new GameState();
  const invalidId = state.nextDomainEventId();
  assert.throws(() => state.recordDomainEvent({
    eventId: invalidId,
    type: "",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);

  const validId = state.nextDomainEventId();
  assert.equal(validId, invalidId);
  state.recordDomainEvent({
    eventId: validId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  });
  assert.equal(state.getSnapshot().domainEvents.length, 1);
});


test("releases a reserved domain event ID when its payload cannot be cloned", () => {
  const state = new GameState();
  const invalidId = state.nextDomainEventId();

  assert.throws(() => state.recordDomainEvent({
    eventId: invalidId,
    type: "scene.started",
    payload: { callback: () => {} },
    time: { day: 1, periodIndex: 0 },
  }), /cloneable data/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
  assert.deepEqual(state.getDomainEvents(), []);

  const validId = state.nextDomainEventId();
  assert.equal(validId, invalidId);
  state.recordDomainEvent({
    eventId: validId,
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 1, periodIndex: 0 },
  });
  assert.equal(state.getDomainEvents().length, 1);
});


test("rejects domain events that cannot be persisted in JSON saves", () => {
  const state = new GameState();
  const invalidPayloads = [
    { amount: 1n },
    (() => {
      const payload = {};
      payload.self = payload;
      return payload;
    })(),
  ];

  for (const payload of invalidPayloads) {
    const reservedId = state.nextDomainEventId();
    assert.throws(() => state.recordDomainEvent({
      eventId: reservedId,
      type: "scene.started",
      payload,
      time: { day: 1, periodIndex: 0 },
    }), /JSON-serializable data/i);
    assert.equal(state.getSnapshot().nextDomainEventSequence, Number(reservedId.split("_").at(-1)));
    assert.equal(state.getDomainEvents().length, 0);
  }

  const validId = state.nextDomainEventId();
  state.recordDomainEvent({
    eventId: validId,
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 1, periodIndex: 0 },
  });
  assert.equal(state.getDomainEvents().length, 1);
});


test("rejects domain event payload values that JSON would silently alter", () => {
  const state = new GameState();
  const invalidPayloads = [
    { value: undefined },
    { value: NaN },
    { value: Infinity },
    { value: new Date("2026-01-01T00:00:00.000Z") },
    { value: new Map([["key", "value"]]) },
    { value: new Set(["value"]) },
    { value: [1, , 3] },
  ];

  for (const payload of invalidPayloads) {
    const eventId = state.nextDomainEventId();
    assert.throws(() => state.recordDomainEvent({
      eventId,
      type: "scene.started",
      payload,
      time: { day: 1, periodIndex: 0 },
    }), /JSON-serializable data/i);
    assert.equal(state.getSnapshot().nextDomainEventSequence, Number(eventId.split("_").at(-1)));
  }

  const validId = state.nextDomainEventId();
  state.recordDomainEvent({
    eventId: validId,
    type: "scene.started",
    payload: { nested: [null, true, 3, "value"] },
    time: { day: 1, periodIndex: 0 },
  });
  assert.equal(state.getDomainEvents().length, 1);
});

test("rejects gaps and invalid payloads in the stored domain event timeline", () => {
  const state = new GameState();
  state.state.domainEvents = [{
    eventId: "domain_event_2",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }];
  assert.throws(() => state.getDomainEvents(), /stored domain event timeline contains an invalid event/i);

  state.state.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: { value: undefined },
    time: { day: 1, periodIndex: 0 },
  }];
  assert.throws(() => state.getDomainEvents(), /stored domain event timeline contains an invalid event/i);
});

test("reports corrupted persisted domain event records clearly when queried", () => {
  const state = new GameState();
  state.state.domainEvents = [{
    eventId: "domain_event_invalid",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }];

  assert.throws(
    () => state.getDomainEvents(),
    /stored domain event timeline contains an invalid event/i,
  );
});


test("rejects corrupted event timelines during snapshot restoration without replacing current state", () => {
  const state = new GameState();
  state.updateSceneVisits(["preserved"]);
  const snapshot = state.getSnapshot();
  snapshot.domainEvents = [{
    eventId: "domain_event_2",
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 1, periodIndex: 0 },
  }];
  snapshot.nextDomainEventSequence = 3;

  assert.throws(() => state.restoreSnapshot(snapshot), /invalid event/i);
  assert.deepEqual(state.getSnapshot().sceneVisits, { preserved: 1 });
  assert.deepEqual(state.getSnapshot().domainEvents, []);
});

test("normalizes legacy snapshots without a domain event timeline", () => {
  const state = new GameState();
  const snapshot = state.getSnapshot();
  delete snapshot.domainEvents;
  delete snapshot.nextDomainEventSequence;

  state.restoreSnapshot(snapshot);
  assert.deepEqual(state.getSnapshot().domainEvents, []);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
});


test("refuses to reserve invalid or exhausted domain event sequences", () => {
  const state = new GameState();
  state.state.nextDomainEventSequence = Number.MAX_SAFE_INTEGER;
  assert.throws(() => state.nextDomainEventId(), /invalid or exhausted/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, Number.MAX_SAFE_INTEGER);

  state.state.nextDomainEventSequence = 0;
  assert.throws(() => state.nextDomainEventId(), /invalid or exhausted/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 0);
});

test("rejects non-JSON metadata outside the domain event payload", () => {
  const state = new GameState();
  const eventId = state.nextDomainEventId();
  assert.throws(() => state.recordDomainEvent({
    eventId,
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 1, periodIndex: 0 },
    metadata: new Date(),
  }), /JSON-serializable/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
  assert.deepEqual(state.getSnapshot().domainEvents, []);
});


test("continues a legacy event sequence when its earlier history was not persisted", () => {
  const state = new GameState();
  const snapshot = state.getSnapshot();
  snapshot.nextDomainEventSequence = 12;
  snapshot.domainEvents = [];
  state.restoreSnapshot(snapshot);

  const event = {
    eventId: state.nextDomainEventId(),
    type: "scene.started",
    payload: { sceneId: "intro" },
    time: { day: 1, periodIndex: 0 },
  };
  state.recordDomainEvent(event);
  assert.deepEqual(state.getDomainEvents(), [event]);
  assert.deepEqual(state.getDomainEvents({ afterSequence: 11 }).map((entry) => entry.eventId), ["domain_event_12"]);
});

test("requires persisted event IDs to remain contiguous after a legacy sequence offset", () => {
  const state = new GameState();
  const snapshot = state.getSnapshot();
  snapshot.nextDomainEventSequence = 14;
  snapshot.domainEvents = [
    { eventId: "domain_event_12", type: "scene.started", payload: {}, time: { day: 1, periodIndex: 0 } },
    { eventId: "domain_event_13", type: "scene.completed", payload: {}, time: { day: 1, periodIndex: 1 } },
  ];
  state.restoreSnapshot(snapshot);
  assert.deepEqual(state.getDomainEvents().map((entry) => entry.eventId), ["domain_event_12", "domain_event_13"]);
});


test("records multiple reserved event IDs in order", () => {
  const state = new GameState();
  const firstId = state.nextDomainEventId();
  const secondId = state.nextDomainEventId();

  state.recordDomainEvent({
    eventId: firstId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  });
  state.recordDomainEvent({
    eventId: secondId,
    type: "scene.completed",
    payload: {},
    time: { day: 1, periodIndex: 1 },
  });

  assert.deepEqual(state.getDomainEvents().map((event) => event.eventId), [
    "domain_event_1",
    "domain_event_2",
  ]);
});

test("rejecting a reserved event invalidates later reservations without leaving a sequence gap", () => {
  const state = new GameState();
  const rejectedId = state.nextDomainEventId();
  const staleId = state.nextDomainEventId();

  assert.throws(() => state.recordDomainEvent({
    eventId: rejectedId,
    type: "",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
  assert.throws(() => state.recordDomainEvent({
    eventId: staleId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /valid, newly sequenced domain event/i);

  const replacementId = state.nextDomainEventId();
  assert.equal(replacementId, rejectedId);
  state.recordDomainEvent({
    eventId: replacementId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  });
  assert.deepEqual(state.getDomainEvents().map((event) => event.eventId), ["domain_event_1"]);
});







test("rejects event timelines whose IDs exceed the stored next sequence", () => {
  const state = new GameState();
  state.state.domainEvents = [{
    eventId: "domain_event_12",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }];
  state.state.nextDomainEventSequence = 12;

  assert.throws(() => state.getDomainEvents(), /invalid event/i);
});

test("rejects invalid stored event sequence counters when querying", () => {
  const state = new GameState();
  state.state.nextDomainEventSequence = Number.MAX_SAFE_INTEGER + 1;

  assert.throws(() => state.getDomainEvents(), /timeline or sequence is invalid/i);
});

test("rejects non--JSON metadata when querying persisted domain events", () => {
  const state = new GameState();
  state.state.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
    metadata: new Date("2026-01-01T00:00:00.000Z"),
  }];
  state.state.nextDomainEventSequence = 2;

  assert.throws(() => state.getDomainEvents(), /stored domain event timeline contains an invalid event/i);
});

test("rejects non-JSON event metadata during snapshot restoration without replacing current state", () => {
  const state = new GameState();
  state.updateSceneVisits(["preserved"]);
  const snapshot = state.getSnapshot();
  snapshot.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
    metadata: new Date("2026-01-01T00:00:00.000Z"),
  }];
  snapshot.nextDomainEventSequence = 2;

  assert.throws(() => state.restoreSnapshot(snapshot), /stored domain event timeline contains an invalid event/i);
  assert.deepEqual(state.getSnapshot().sceneVisits, { preserved: 1 });
  assert.deepEqual(state.getSnapshot().domainEvents, []);
});

test("rejects appending to a corrupted domain event timeline and releases the reservation", () => {
  const state = new GameState();
  state.state.domainEvents = [{
    eventId: "domain_event_1",
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }];
  state.state.nextDomainEventSequence = 2;
  const reservedId = state.nextDomainEventId();
  state.state.domainEvents[0].metadata = new Date("2026-01-01T00:00:00.000Z");

  assert.throws(() => state.recordDomainEvent({
    eventId: reservedId,
    type: "scene.completed",
    payload: {},
    time: { day: 1, periodIndex: 1 },
  }), /stored domain event timeline is invalid/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 2);

  delete state.state.domainEvents[0].metadata;
  const recoveredId = state.nextDomainEventId();
  assert.equal(recoveredId, reservedId);
  state.recordDomainEvent({
    eventId: recoveredId,
    type: "scene.completed",
    payload: {},
    time: { day: 1, periodIndex: 1 },
  });
  assert.deepEqual(state.getDomainEvents().map((event) => event.eventId), [
    "domain_event_1",
    "domain_event_2",
  ]);
});

test("rejects appending when the stored domain event collection is not an array", () => {
  const state = new GameState();
  state.state.domainEvents = {};
  const reservedId = state.nextDomainEventId();

  assert.throws(() => state.recordDomainEvent({
    eventId: reservedId,
    type: "scene.started",
    payload: {},
    time: { day: 1, periodIndex: 0 },
  }), /stored domain event timeline is invalid/i);
  assert.equal(state.getSnapshot().nextDomainEventSequence, 1);
});

test("rejects domain event timelines with non-JSON array structure", () => {
  const state = new GameState();
  state.state.domainEvents.extra = "not part of a JSON array";
  assert.throws(() => state.getDomainEvents(), /timeline or sequence is invalid/i);

  state.state.domainEvents = [];
  state.state.domainEvents.length = 1;
  assert.throws(() => state.getDomainEvents(), /timeline or sequence is invalid/i);
});


test("records automatic scene trigger activations and increments their count", () => {
  const state = new GameState();
  state.recordAutomaticSceneTriggerActivation({
    sceneId: "scene_after_quest",
    triggerId: "after_quest",
    eventId: "domain_event_2",
    matchedEventIds: ["domain_event_1", "domain_event_2"],
    time: { day: 2, periodIndex: 1 },
  });
  state.recordAutomaticSceneTriggerActivation({
    sceneId: "scene_after_quest",
    triggerId: "after_quest",
    eventId: "domain_event_4",
    matchedEventIds: ["domain_event_3", "domain_event_4"],
    time: { day: 2, periodIndex: 2 },
  });

  assert.deepEqual(state.getSnapshot().autoSceneTriggerHistory["scene_after_quest:after_quest"], {
    activationCount: 2,
    lastActivatedEventSequence: 4,
    lastMatchedEventIds: ["domain_event_3", "domain_event_4"],
    lastActivatedAt: { day: 2, periodIndex: 2 },
  });
});


test("rejects malformed automatic trigger activation event sequences", () => {
  const state = new GameState();
  const base = {
    sceneId: "follow_up",
    triggerId: "after_intro",
    eventId: "domain_event_3",
    matchedEventIds: ["domain_event_1", "domain_event_3"],
    time: { day: 1, periodIndex: 1 },
  };
  for (const invalid of [
    { ...base, eventId: "domain_event_9007199254740992" },
    { ...base, matchedEventIds: ["domain_event_2", "domain_event_1"] },
    { ...base, matchedEventIds: ["domain_event_1", "domain_event_3"] },
    { ...base, matchedEventIds: ["domain_event_1", "domain_event_2", "domain_event_2"] },
    { ...base, time: { day: Number.MAX_SAFE_INTEGER, periodIndex: 3 } },
  ]) {
    assert.throws(() => state.recordAutomaticSceneTriggerActivation(invalid));
  }
  assert.deepEqual(state.getSnapshot().autoSceneTriggerHistory, {});
});

test("rejects activation counter overflow instead of corrupting trigger history", () => {
  const state = new GameState();
  state.state.autoSceneTriggerHistory["follow_up:after_intro"] = {
    activationCount: Number.MAX_SAFE_INTEGER,
  };
  assert.throws(() => state.recordAutomaticSceneTriggerActivation({
    sceneId: "follow_up",
    triggerId: "after_intro",
    eventId: "domain_event_2",
    matchedEventIds: ["domain_event_1", "domain_event_2"],
    time: { day: 1, periodIndex: 1 },
  }), /activation history is invalid/i);
});

test("rejects malformed persisted automatic scene trigger history during restore", () => {
  const state = new GameState();
  state.updateSceneVisits(["preserved"]);
  const snapshot = state.getSnapshot();
  snapshot.domainEvents = [
    { eventId: "domain_event_1", type: "quest.completed", payload: {}, time: { day: 1, periodIndex: 0 } },
    {
      eventId: "domain_event_2",
      type: "scene.started",
      payload: {
        sceneId: "follow_up",
        source: { type: "automatic", triggerId: "after_intro", eventIds: ["domain_event_1"] },
      },
      time: { day: 1, periodIndex: 1 },
    },
  ];
  snapshot.nextDomainEventSequence = 3;
  snapshot.autoSceneTriggerHistory = {
    "follow_up:after_intro": {
      activationCount: 1,
      lastActivatedEventSequence: 2,
      lastMatchedEventIds: ["domain_event_2"],
      lastActivatedAt: { day: 1, periodIndex: 1 },
    },
  };

  assert.throws(() => state.restoreSnapshot(snapshot), /automatic scene trigger history is invalid/i);
  assert.deepEqual(state.getSnapshot().sceneVisits, { preserved: 1 });
  assert.deepEqual(state.getSnapshot().autoSceneTriggerHistory, {});
});

test("accepts valid persisted automatic scene trigger history during restore", () => {
  const state = new GameState();
  const snapshot = state.getSnapshot();
  snapshot.domainEvents = [
    { eventId: "domain_event_1", type: "quest.completed", payload: {}, time: { day: 1, periodIndex: 0 } },
    {
      eventId: "domain_event_2",
      type: "scene.started",
      payload: {
        sceneId: "follow_up",
        source: {
          type: "automatic",
          triggerId: "after_intro",
          eventIds: ["domain_event_1"],
        },
      },
      time: { day: 1, periodIndex: 1 },
    },
  ];
  snapshot.nextDomainEventSequence = 3;
  snapshot.autoSceneTriggerHistory = {
    "follow_up:after_intro": {
      activationCount: 1,
      lastActivatedEventSequence: 2,
      lastMatchedEventIds: ["domain_event_1"],
      lastActivatedAt: { day: 1, periodIndex: 1 },
    },
  };

  state.restoreSnapshot(snapshot);
  assert.deepEqual(state.getSnapshot().autoSceneTriggerHistory, snapshot.autoSceneTriggerHistory);
});

test("rebuilds stale automatic trigger activation counters from the event timeline", () => {
  const legacyState = new GameState();
  const events = [
    {
      type: "quest.completed",
      payload: { questId: "intro" },
      time: { day: 1, periodIndex: 0 },
    },
    {
      type: "scene.started",
      payload: {
        sceneId: "follow_up",
        source: { type: "automatic", triggerId: "after_intro", eventIds: ["domain_event_1"] },
      },
      time: { day: 1, periodIndex: 1 },
    },
    {
      type: "quest.completed",
      payload: { questId: "second" },
      time: { day: 1, periodIndex: 2 },
    },
    {
      type: "scene.started",
      payload: {
        sceneId: "follow_up",
        source: { type: "automatic", triggerId: "after_intro", eventIds: ["domain_event_3"] },
      },
      time: { day: 1, periodIndex: 3 },
    },
  ];
  for (const entry of events) {
    const eventId = legacyState.nextDomainEventId();
    legacyState.recordDomainEvent({ eventId, ...entry });
  }

  const snapshot = legacyState.getSnapshot();
  snapshot.autoSceneTriggerHistory = {
    "follow_up:after_intro": {
      activationCount: 1,
      lastActivatedEventSequence: 2,
      lastMatchedEventIds: ["domain_event_1"],
      lastActivatedAt: { day: 1, periodIndex: 1 },
    },
    "removed_scene:stale_trigger": {
      activationCount: 1,
      lastActivatedEventSequence: 2,
      lastMatchedEventIds: ["domain_event_1"],
      lastActivatedAt: { day: 1, periodIndex: 1 },
    },
  };

  const restored = new GameState();
  restored.restoreSnapshot(snapshot);

  assert.deepEqual(restored.getSnapshot().autoSceneTriggerHistory["follow_up:after_intro"], {
    activationCount: 2,
    lastActivatedEventSequence: 4,
    lastMatchedEventIds: ["domain_event_3"],
    lastActivatedAt: { day: 1, periodIndex: 3 },
  });
  assert.equal(
    Object.hasOwn(restored.getSnapshot().autoSceneTriggerHistory, "removed_scene:stale_trigger"),
    false,
  );
});

test("rejects malformed automatic scene activation metadata during migration", () => {
  const legacyState = new GameState();
  const firstId = legacyState.nextDomainEventId();
  legacyState.recordDomainEvent({
    eventId: firstId,
    type: "quest.completed",
    payload: { questId: "intro" },
    time: { day: 1, periodIndex: 0 },
  });
  const startId = legacyState.nextDomainEventId();
  legacyState.recordDomainEvent({
    eventId: startId,
    type: "scene.started",
    payload: {
      sceneId: "follow_up",
      source: {
        type: "automatic",
        triggerId: "after_intro",
        eventIds: [startId],
      },
    },
    time: { day: 1, periodIndex: 1 },
  });
  const snapshot = legacyState.getSnapshot();
  delete snapshot.autoSceneTriggerHistory;

  const restored = new GameState();
  assert.throws(
    () => restored.restoreSnapshot(snapshot),
    /invalid matched events or time data/,
  );
  assert.equal(restored.getSnapshot().domainEvents.length, 0);
});

test("rejects automatic scene activations that reference missing domain events", () => {
  const snapshot = new GameState().getSnapshot();
  snapshot.domainEvents = [
    {
      eventId: "domain_event_2",
      type: "quest.completed",
      payload: { questId: "intro" },
      time: { day: 1, periodIndex: 0 },
    },
    {
      eventId: "domain_event_3",
      type: "scene.started",
      payload: {
        sceneId: "follow_up",
        source: {
          type: "automatic",
          triggerId: "after_intro",
          eventIds: ["domain_event_1"],
        },
      },
      time: { day: 1, periodIndex: 1 },
    },
  ];
  snapshot.nextDomainEventSequence = 4;
  delete snapshot.autoSceneTriggerHistory;

  const restored = new GameState();
  assert.throws(
    () => restored.restoreSnapshot(snapshot),
    /invalid matched events or time data/,
  );
  assert.deepEqual(restored.getDomainEvents(), []);
});

test("rebuilds automatic trigger activation history when restoring an older save", () => {
  const legacyState = new GameState();
  const firstId = legacyState.nextDomainEventId();
  legacyState.recordDomainEvent({
    eventId: firstId,
    type: "quest.completed",
    payload: { questId: "intro" },
    time: { day: 1, periodIndex: 0 },
  });
  const startId = legacyState.nextDomainEventId();
  legacyState.recordDomainEvent({
    eventId: startId,
    type: "scene.started",
    payload: {
      sceneId: "follow_up",
      source: {
        type: "automatic",
        triggerId: "after_intro",
        eventIds: [firstId],
      },
    },
    time: { day: 1, periodIndex: 1 },
  });
  const snapshot = legacyState.getSnapshot();
  delete snapshot.autoSceneTriggerHistory;

  const restored = new GameState();
  restored.restoreSnapshot(snapshot);

  assert.deepEqual(restored.getSnapshot().autoSceneTriggerHistory["follow_up:after_intro"], {
    activationCount: 1,
    lastActivatedEventSequence: 2,
    lastMatchedEventIds: ["domain_event_1"],
    lastActivatedAt: { day: 1, periodIndex: 1 },
  });
});
