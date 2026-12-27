import test from "node:test";
import assert from "node:assert/strict";
import { SceneTriggerManager } from "./SceneTriggerManager.js";

function createManager(scenes, domainEvents = [], stateOverrides = {}) {
  const state = {
    domainEvents,
    autoSceneTriggerHistory: {},
    sceneVisits: {},
    time: { day: 1, periodIndex: 0, weekdayName: "Monday", periodName: "Morning" },
    ...stateOverrides,
  };
  const manager = new SceneTriggerManager({
    getScenes: () => scenes,
    getGameState: () => state,
    conditionEvaluator: {
      evaluateAll: (conditions) => conditions.every((condition) => condition.passes !== false),
    },
  });
  return { manager, state };
}

function event(eventId, type, payload = {}, day = 1, periodIndex = 0) {
  return {
    eventId,
    type,
    payload,
    time: { day, periodIndex },
  };
}

function trigger(overrides = {}) {
  return {
    id: "after_sequence",
    steps: [
      { eventType: "quest.completed", match: { questId: "intro" } },
      { eventType: "npc.talked", match: { npcId: "maya" } },
    ],
    ...overrides,
  };
}

test("rejects malformed event time markers when applying trigger windows", () => {
  const history = [
    event("domain_event_1", "quest.completed", { questId: "intro" }, 1, 0),
    event("domain_event_2", "npc.talked", { npcId: "maya" }, 1, 4),
  ];
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger({ withinPeriods: 2 })] }],
    history,
  );

  assert.deepEqual(manager.evaluate(history[1]), []);
});

test("rejects unsafe day values when applying trigger windows", () => {
  const history = [
    event("domain_event_1", "quest.completed", { questId: "intro" }, 1, 0),
    event("domain_event_2", "npc.talked", { npcId: "maya" }, Number.MAX_SAFE_INTEGER, 0),
  ];
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger({ withinPeriods: 2 })] }],
    history,
  );

  assert.deepEqual(manager.evaluate(history[1]), []);
});

test("rejects event sequences containing a future-dated earlier event", () => {
  const future = event("domain_event_1", "quest.completed", { questId: "intro" }, 2, 0);
  const current = event("domain_event_2", "npc.talked", { npcId: "maya" }, 1, 0);
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger({ withinPeriods: 8 })] }],
    [future, current],
  );

  assert.deepEqual(manager.evaluate(current), []);
});

test("rejects queued event sequences whose timestamps run backwards", () => {
  const future = event("domain_event_1", "quest.completed", { questId: "intro" }, 2, 0);
  const earlier = event("domain_event_2", "npc.talked", { npcId: "maya" }, 1, 0);
  const { manager } = createManager([{
    id: "follow_up",
    autoTriggers: [trigger({ withinPeriods: 8 })],
  }], [future, earlier]);
  const candidate = {
    sceneId: "follow_up",
    triggerId: "after_sequence",
    matchedEventIds: ["domain_event_1", "domain_event_2"],
  };

  assert.equal(manager.isCandidateValid(candidate), false);
});

test("rejects event sequences whose intermediate timestamps run backwards", () => {
  const first = event("domain_event_1", "quest.started", { questId: "intro" }, 2, 0);
  const second = event("domain_event_2", "quest.updated", { questId: "intro" }, 1, 0);
  const current = event("domain_event_3", "npc.talked", { npcId: "maya" }, 3, 0);
  const sequenceTrigger = trigger({
    steps: [
      { eventType: "quest.started", match: { questId: "intro" } },
      { eventType: "quest.updated", match: { questId: "intro" } },
      { eventType: "npc.talked", match: { npcId: "maya" } },
    ],
  });
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [sequenceTrigger] }],
    [first, second, current],
  );

  assert.deepEqual(manager.evaluate(current), []);
  assert.equal(manager.isCandidateValid({
    sceneId: "follow_up",
    triggerId: "after_sequence",
    matchedEventIds: [first.eventId, second.eventId, current.eventId],
  }), false);
});

test("rejects future-dated earlier events even without a configured time window", () => {
  const future = event("domain_event_1", "quest.completed", { questId: "intro" }, 2, 0);
  const current = event("domain_event_2", "npc.talked", { npcId: "maya" }, 1, 0);
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger()] }],
    [future, current],
  );

  assert.deepEqual(manager.evaluate(current), []);
});

test("rejects queued future-dated event sequences without a configured time window", () => {
  const future = event("domain_event_1", "quest.completed", { questId: "intro" }, 2, 0);
  const current = event("domain_event_2", "npc.talked", { npcId: "maya" }, 1, 0);
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger()] }],
    [future, current],
  );

  assert.equal(manager.isCandidateValid({
    sceneId: "follow_up",
    triggerId: "after_sequence",
    matchedEventIds: ["domain_event_1", "domain_event_2"],
  }), false);
});

test("requires nested payload filter objects to exist in the event payload", () => {
  const missingNestedObject = event("domain_event_1", "quest.completed", {});
  const presentNestedObject = event("domain_event_2", "quest.completed", {
    metadata: {},
  });
  const { manager } = createManager([{
    id: "follow_up",
    autoTriggers: [{
      id: "nested_filter",
      steps: [{
        eventType: "quest.completed",
        match: { metadata: {} },
      }],
    }],
  }], [missingNestedObject, presentNestedObject]);

  assert.deepEqual(manager.evaluate(missingNestedObject), []);
  assert.equal(manager.evaluate(presentNestedObject).length, 1);
});

test("matches automatic trigger steps in chronological order", () => {
  const history = [
    event("domain_event_1", "quest.completed", { questId: "intro" }),
    event("domain_event_2", "npc.talked", { npcId: "maya" }),
  ];
  const { manager } = createManager([{ id: "follow_up", autoTriggers: [trigger()] }], history);

  const candidates = manager.evaluate(history[1]);

  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].matchedEventIds, ["domain_event_1", "domain_event_2"]);
});

test("does not match an event sequence in the wrong order", () => {
  const history = [
    event("domain_event_1", "npc.talked", { npcId: "maya" }),
    event("domain_event_2", "quest.completed", { questId: "intro" }),
  ];
  const { manager } = createManager([{ id: "follow_up", autoTriggers: [trigger()] }], history);

  assert.deepEqual(manager.evaluate(history[1]), []);
});

test("only evaluates a sequence when its final step matches the current event", () => {
  const history = [
    event("domain_event_1", "quest.completed", { questId: "intro" }),
    event("domain_event_2", "npc.talked", { npcId: "maya" }),
    event("domain_event_3", "location.entered", { locationId: "home" }),
  ];
  const { manager } = createManager([{ id: "follow_up", autoTriggers: [trigger()] }], history);

  assert.deepEqual(manager.evaluate(history[2]), []);
});

test("enforces the configured event-sequence time window", () => {
  const history = [
    event("domain_event_1", "quest.completed", { questId: "intro" }, 1, 0),
    event("domain_event_2", "npc.talked", { npcId: "maya" }, 3, 0),
  ];
  const { manager } = createManager([{ id: "follow_up", autoTriggers: [trigger({ withinPeriods: 4 })] }], history);

  assert.deepEqual(manager.evaluate(history[1]), []);
});

test("returns candidates in descending priority order", () => {
  const current = event("domain_event_1", "quest.completed", { questId: "intro" });
  const { manager } = createManager([
    { id: "low", autoTriggers: [{ id: "low_priority", priority: 1, steps: [{ eventType: current.type, match: {} }] }] },
    { id: "high", autoTriggers: [{ id: "high_priority", priority: 10, steps: [{ eventType: current.type, match: {} }] }] },
  ], [current]);

  assert.deepEqual(manager.evaluate(current).map((candidate) => candidate.sceneId), ["high", "low"]);
});

test("blocks a non-repeatable trigger after its scene has already been visited", () => {
  const current = event("domain_event_1", "quest.completed", { questId: "intro" });
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger({ steps: [{ eventType: current.type, match: {} }] })] }],
    [current],
    { sceneVisits: { follow_up: 1 } },
  );

  assert.deepEqual(manager.evaluate(current), []);
});

test("allows a repeatable trigger only with events newer than its previous activation", () => {
  const previous = event("domain_event_4", "scene.started", {
    sceneId: "follow_up",
    source: { type: "automatic", triggerId: "after_sequence" },
  });
  const old = event("domain_event_2", "quest.completed", { questId: "intro" });
  const current = event("domain_event_5", "npc.talked", { npcId: "maya" });
  const { manager } = createManager(
    [{ id: "follow_up", autoTriggers: [trigger({ repeatable: true })] }],
    [old, previous, current],
    {
      autoSceneTriggerHistory: {
        "follow_up:after_sequence": { activationCount: 1, lastActivatedEventSequence: 4 },
      },
    },
  );

  assert.deepEqual(manager.evaluate(current), []);
});

test("checks allowed days and periods", () => {
  const { manager } = createManager([]);
  assert.equal(manager.isAvailableBySchedule({ days: ["Monday"], periods: ["Evening"] }, {
    weekdayName: "Monday",
    periodName: "Evening",
  }), true);
  assert.equal(manager.isAvailableBySchedule({ days: ["Tuesday"] }, {
    weekdayName: "Monday",
    periodName: "Morning",
  }), false);
  assert.equal(manager.isAvailableBySchedule({ days: ["*"], periods: ["*"] }, {
    weekdayName: "Monday",
    periodName: "Morning",
  }), true);
  assert.equal(manager.isAvailableBySchedule({ periods: ["evening"] }, {
    weekdayName: "Monday",
    periodName: "Evening",
  }), false);
});

test("resolves queued scene candidates with a single scene collection lookup", () => {
  const scenes = [{
    id: "existing_scene",
    autoTriggers: [{ id: "existing_trigger", steps: [{ eventType: "quest.completed", match: {} }] }],
  }];
  let sceneLookups = 0;
  const state = {
    domainEvents: [event("domain_event_1", "quest.completed")],
    autoSceneTriggerHistory: {},
    sceneVisits: {},
    time: { day: 1, periodIndex: 0, weekdayName: "Monday", periodName: "Morning" },
  };
  const manager = new SceneTriggerManager({
    getScenes: () => {
      sceneLookups += 1;
      return scenes;
    },
    getGameState: () => state,
  });
  const candidate = {
    sceneId: "existing_scene",
    triggerId: "existing_trigger",
    matchedEventIds: ["domain_event_1"],
  };

  assert.equal(manager.isCandidateAvailableNow(candidate), true);
  assert.equal(sceneLookups, 1);

  sceneLookups = 0;
  assert.equal(manager.isCandidateValid(candidate), true);
  assert.equal(sceneLookups, 1);

  sceneLookups = 0;
  assert.equal(manager.hasCandidate(candidate), true);
  assert.equal(sceneLookups, 1);
});

test("validates queued candidates against current scene and trigger content", () => {
  const { manager } = createManager([{
    id: "existing_scene",
    autoTriggers: [{ id: "existing_trigger", steps: [{ eventType: "quest.completed", match: {} }] }],
  }]);

  assert.equal(manager.hasCandidate({ sceneId: "existing_scene", triggerId: "existing_trigger" }), true);
  assert.equal(manager.hasCandidate({ sceneId: "missing_scene", triggerId: "existing_trigger" }), false);
  assert.equal(manager.hasCandidate({ sceneId: "existing_scene", triggerId: "removed_trigger" }), false);
});

test("rejects queued candidates whose matched events no longer satisfy the trigger", () => {
  const matchedEvent = event("domain_event_1", "quest.completed", { questId: "intro" });
  const { manager } = createManager([{
    id: "existing_scene",
    autoTriggers: [{
      id: "existing_trigger",
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  }], [matchedEvent]);
  const candidate = {
    sceneId: "existing_scene",
    triggerId: "existing_trigger",
    matchedEventIds: ["domain_event_1"],
  };

  assert.equal(manager.isCandidateValid(candidate), true);
  assert.equal(manager.isCandidateValid({
    ...candidate,
    matchedEventIds: ["domain_event_404"],
  }), false);
  matchedEvent.payload.questId = "different_quest";
  assert.equal(manager.isCandidateValid(candidate), false);
});

test("rejects queued candidates whose matched events fall outside the trigger time window", () => {
  const first = event("domain_event_1", "quest.completed", { questId: "intro" }, 1, 0);
  const last = event("domain_event_2", "npc.talked", { npcId: "maya" }, 3, 0);
  const { manager } = createManager([{
    id: "existing_scene",
    autoTriggers: [trigger({ withinPeriods: 4 })],
  }], [first, last]);
  const candidate = {
    sceneId: "existing_scene",
    triggerId: "after_sequence",
    matchedEventIds: ["domain_event_1", "domain_event_2"],
  };

  assert.equal(manager.isCandidateValid(candidate), false);
});

test("rejects queued candidates after their validity period expires", () => {
  const matchedEvent = event("domain_event_1", "quest.completed", { questId: "intro" });
  const { manager } = createManager([{
    id: "existing_scene",
    autoTriggers: [{ id: "existing_trigger", steps: [{ eventType: "quest.completed", match: {} }] }],
  }], [matchedEvent]);
  const candidate = {
    sceneId: "existing_scene",
    triggerId: "existing_trigger",
    matchedEventIds: ["domain_event_1"],
    expiresAtPeriod: 3,
  };

  assert.equal(manager.isCandidateValid(candidate, { day: 2, periodIndex: 0, weekdayName: "Tuesday", periodName: "Morning" }), false);
  assert.equal(manager.isCandidateValid(candidate, { day: 1, periodIndex: 2, weekdayName: "Monday", periodName: "Evening" }), true);
});


test("rejects unsafe event sequence numbers when checking freshness", () => {
  const unsafeEvent = event("domain_event_9007199254740992", "quest.completed", { questId: "intro" });
  const activation = { activationCount: 1, lastActivatedEventSequence: 4 };
  const { manager } = createManager([{
    id: "follow_up",
    autoTriggers: [{
      id: "after_sequence",
      repeatable: true,
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  }], [unsafeEvent], {
    autoSceneTriggerHistory: { "follow_up:after_sequence": activation },
  });

  assert.deepEqual(manager.evaluate(unsafeEvent), []);
});

test("rejects queued sequences when persisted event history contains duplicate IDs", () => {
  const first = event("domain_event_1", "quest.completed", { questId: "intro" });
  const duplicate = event("domain_event_1", "quest.completed", { questId: "intro" });
  const { manager } = createManager([{
    id: "follow_up",
    autoTriggers: [{
      id: "after_sequence",
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  }], [first, duplicate]);
  const candidate = {
    sceneId: "follow_up",
    triggerId: "after_sequence",
    matchedEventIds: ["domain_event_1"],
  };

  assert.equal(manager.isCandidateValid(candidate, {
    day: 1, periodIndex: 0, weekdayName: "Monday", periodName: "Morning",
  }), false);
});


test("does not treat malformed activation history as permission to reuse events", () => {
  const current = event("domain_event_5", "quest.completed", { questId: "intro" });
  const scene = {
    id: "follow_up",
    autoTriggers: [{
      id: "after_sequence",
      repeatable: true,
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  };

  for (const activation of [
    { activationCount: 1 },
    { activationCount: 1, lastActivatedEventSequence: 0 },
    { activationCount: 1, lastActivatedEventSequence: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const { manager } = createManager([scene], [current], {
      autoSceneTriggerHistory: { "follow_up:after_sequence": activation },
    });
    assert.deepEqual(manager.evaluate(current), []);
  }
});

test("allows a repeatable trigger with no previous activation record", () => {
  const current = event("domain_event_5", "quest.completed", { questId: "intro" });
  const { manager } = createManager([{
    id: "follow_up",
    autoTriggers: [{
      id: "after_sequence",
      repeatable: true,
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  }], [current]);

  assert.equal(manager.evaluate(current).length, 1);
});
