import test from "node:test";
import assert from "node:assert/strict";
import { SceneTriggerManager } from "./SceneTriggerManager.js";

function createManager(scenes, domainEvents, state = {}) {
  return new SceneTriggerManager({
    getScenes: () => scenes,
    getGameState: () => ({ domainEvents, sceneVisits: {}, ...state }),
  });
}

const at = (day, periodIndex) => ({ day, periodIndex });

test("matches a single automatic scene trigger against the current event", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "intro" }, time: at(1, 0) },
  ];
  const manager = createManager([{
    id: "after_intro",
    autoTriggers: [{ id: "intro_done", steps: [{ eventType: "quest.completed", match: { questId: "intro" } }] }],
  }], events);

  assert.deepEqual(manager.evaluate(events[0]), [{
    sceneId: "after_intro",
    triggerId: "intro_done",
    priority: 0,
    repeatable: false,
    matchedEventIds: ["domain_event_1"],
  }]);
});

test("matches ordered event sequences and rejects events in the wrong order", () => {
  const events = [
    { eventId: "domain_event_1", type: "scene.choice-selected", payload: { choiceId: "accept" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "location.visited", payload: { locationId: "station" }, time: at(1, 2) },
  ];
  const manager = createManager([{
    id: "sequence_scene",
    autoTriggers: [{
      id: "choice_then_location",
      steps: [
        { eventType: "scene.choice-selected", match: { choiceId: "accept" } },
        { eventType: "location.visited", match: { locationId: "station" } },
      ],
    }],
  }], events);

  assert.equal(manager.evaluate(events[1]).length, 1);
  assert.equal(manager.evaluate(events[0]).length, 0);
});

test("enforces sequence time windows, state conditions, priorities and repeatability", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "quest.completed", payload: { questId: "b" }, time: at(3, 0) },
  ];
  const manager = createManager([
    { id: "too_late", autoTriggers: [{ id: "window", withinPeriods: 4, steps: [{ eventType: "quest.completed", match: { questId: "a" } }, { eventType: "quest.completed", match: { questId: "b" } }] }] },
    { id: "priority", autoTriggers: [{ id: "ready", priority: 5, conditions: [{ path: "money", operator: "gte", value: 10 }], steps: [{ eventType: "quest.completed", match: { questId: "b" } }] }] },
    { id: "already_seen", autoTriggers: [{ id: "once", steps: [{ eventType: "quest.completed", match: { questId: "b" } }] }] },
  ], events, { money: 20, sceneVisits: { already_seen: 1 } });

  assert.deepEqual(manager.evaluate(events[1]).map((entry) => entry.sceneId), ["priority"]);
});

test("does not rediscover a sequence unless its last step is the current event", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "quest.completed", payload: { questId: "b" }, time: at(1, 1) },
    { eventId: "domain_event_3", type: "time.advanced", payload: {}, time: at(1, 2) },
  ];
  const manager = createManager([{
    id: "sequence",
    autoTriggers: [{ id: "both", steps: [{ eventType: "quest.completed", match: { questId: "a" } }, { eventType: "quest.completed", match: { questId: "b" } }] }],
  }], events);

  assert.equal(manager.evaluate(events[1]).length, 1);
  assert.equal(manager.evaluate(events[2]).length, 0);
});

test("uses the most recent matching sequence that fits the time window", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "quest.completed", payload: { questId: "a" }, time: at(2, 2) },
    { eventId: "domain_event_3", type: "quest.completed", payload: { questId: "b" }, time: at(2, 3) },
  ];
  const manager = createManager([{
    id: "recent_sequence",
    autoTriggers: [{
      id: "within_window",
      withinPeriods: 2,
      steps: [
        { eventType: "quest.completed", match: { questId: "a" } },
        { eventType: "quest.completed", match: { questId: "b" } },
      ],
    }],
  }], events);

  assert.deepEqual(manager.evaluate(events[2])[0]?.matchedEventIds, [
    "domain_event_2",
    "domain_event_3",
  ]);
});


test("backtracks when the newest later-step match has no valid predecessor", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "scene.choice-selected", payload: { choiceId: "middle" }, time: at(1, 1) },
    { eventId: "domain_event_3", type: "quest.completed", payload: { questId: "a" }, time: at(1, 2) },
    { eventId: "domain_event_4", type: "scene.choice-selected", payload: { choiceId: "middle" }, time: at(1, 3) },
    { eventId: "domain_event_5", type: "location.visited", payload: { locationId: "home" }, time: at(2, 0) },
  ];
  const manager = createManager([{
    id: "backtracking",
    autoTriggers: [{
      id: "three_steps",
      steps: [
        { eventType: "quest.completed", match: { questId: "a" } },
        { eventType: "scene.choice-selected", match: { choiceId: "middle" } },
        { eventType: "location.visited", match: { locationId: "home" } },
      ],
    }],
  }], events);

  assert.deepEqual(manager.evaluate(events[4])[0]?.matchedEventIds, [
    "domain_event_3",
    "domain_event_4",
    "domain_event_5",
  ]);
});
test("enforces automatic trigger cooldown using its previous activation time", () => {
  const events = [
    {
      eventId: "domain_event_1",
      type: "scene.started",
      payload: {
        sceneId: "repeat_scene",
        source: { type: "automatic", triggerId: "repeat_after_quest" },
      },
      time: at(2, 1),
    },
    {
      eventId: "domain_event_2",
      type: "quest.completed",
      payload: { questId: "chapter_two" },
      time: at(2, 3),
    },
    {
      eventId: "domain_event_3",
      type: "quest.completed",
      payload: { questId: "chapter_three" },
      time: at(3, 1),
    },
  ];
  const scenes = [{
    id: "repeat_scene",
    autoTriggers: [{
      id: "repeat_after_quest",
      repeatable: true,
      cooldownPeriods: 3,
      steps: [{ eventType: "quest.completed" }],
    }],
  }];
  const manager = createManager(scenes, events);
  assert.equal(manager.evaluate(events[1]).length, 0);
  assert.equal(manager.evaluate(events[2]).length, 1);
});


test("returns a delayed activation duration for automatic scene triggers", () => {
  const events = [
    {
      eventId: "domain_event_1",
      type: "quest.completed",
      payload: { questId: "chapter_one" },
      time: at(4, 2),
    },
  ];
  const manager = createManager([{
    id: "delayed_scene",
    autoTriggers: [{
      id: "three_days_later",
      delayDays: 3,
      steps: [{ eventType: "quest.completed", match: { questId: "chapter_one" } }],
    }],
  }], events);

  assert.equal(manager.evaluate(events[0])[0]?.delayDays, 3);
});

test("rechecks cooldown against the current game time when validating a queued trigger", () => {
  const events = [
    {
      eventId: "domain_event_1",
      type: "scene.started",
      payload: {
        sceneId: "delayed_scene",
        source: { type: "automatic", triggerId: "after_quest" },
      },
      time: at(4, 0),
    },
    {
      eventId: "domain_event_2",
      type: "quest.completed",
      payload: { questId: "chapter_two" },
      time: at(4, 1),
    },
  ];
  const manager = createManager([{
    id: "delayed_scene",
    autoTriggers: [{
      id: "after_quest",
      repeatable: true,
      cooldownPeriods: 5,
      steps: [{ eventType: "quest.completed", match: { questId: "chapter_two" } }],
    }],
  }], events);

  assert.equal(manager.evaluate(events[1]).length, 0);
  assert.equal(manager.evaluate(events[1], { evaluationTime: at(6, 0) }).length, 1);
});


test("does not let a scene retrigger itself from its own automatic lifecycle events", () => {
  const events = [
    {
      eventId: "domain_event_1",
      type: "scene.started",
      payload: {
        sceneId: "looping_scene",
        source: { type: "automatic", triggerId: "on_start" },
      },
      time: at(1, 0),
    },
  ];
  const manager = createManager([{
    id: "looping_scene",
    autoTriggers: [{
      id: "on_start",
      repeatable: true,
      steps: [{ eventType: "scene.started", match: { sceneId: "looping_scene" } }],
    }],
  }], events);

  assert.equal(manager.evaluate(events[0]).length, 0);
});


test("matches long overlapping sequences without recursive backtracking", () => {
  const events = [];
  for (let index = 0; index < 1200; index += 1) {
    events.push({
      eventId: `domain_event_${index + 1}`,
      type: "step.event",
      payload: { stage: index % 5 },
      time: at(1 + Math.floor(index / 4), index % 4),
    });
  }
  const steps = Array.from({ length: 7 }, (_, index) => ({
    eventType: "step.event",
    match: { stage: index % 5 },
  }));
  const manager = createManager([{
    id: "long_sequence",
    autoTriggers: [{ id: "many_matches", steps }],
  }], events);

  const result = manager.evaluate(events.at(-1));
  assert.equal(result.length, 1);
  assert.equal(result[0].matchedEventIds.length, steps.length);
  assert.equal(result[0].matchedEventIds.at(-1), events.at(-1).eventId);
});


test("blocks a non-repeatable trigger after its own first activation", () => {
  const events = [
    { eventId: "domain_event_4", type: "quest.completed", payload: { questId: "intro" }, time: at(2, 0) },
  ];
  const manager = createManager([{
    id: "after_intro",
    autoTriggers: [{ id: "intro_done", steps: [{ eventType: "quest.completed", match: { questId: "intro" } }] }],
  }], events, {
    autoSceneTriggerHistory: {
      "after_intro:intro_done": {
        activationCount: 1,
        lastActivatedEventSequence: 3,
      },
    },
  });

  assert.deepEqual(manager.evaluate(events[0]), []);
});

test("repeatable triggers require a completely new event sequence after activation", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
    { eventId: "domain_event_2", type: "location.visited", payload: { locationId: "home" }, time: at(1, 1) },
    { eventId: "domain_event_3", type: "quest.completed", payload: { questId: "a" }, time: at(1, 2) },
    { eventId: "domain_event_4", type: "location.visited", payload: { locationId: "home" }, time: at(1, 3) },
    { eventId: "domain_event_5", type: "quest.completed", payload: { questId: "a" }, time: at(2, 0) },
    { eventId: "domain_event_6", type: "location.visited", payload: { locationId: "home" }, time: at(2, 1) },
  ];
  const manager = createManager([{
    id: "repeat_scene",
    autoTriggers: [{
      id: "quest_then_home",
      repeatable: true,
      steps: [
        { eventType: "quest.completed", match: { questId: "a" } },
        { eventType: "location.visited", match: { locationId: "home" } },
      ],
    }],
  }], events, {
    autoSceneTriggerHistory: {
      "repeat_scene:quest_then_home": {
        activationCount: 1,
        lastActivatedEventSequence: 3,
      },
    },
  });

  assert.deepEqual(manager.evaluate(events[3]), []);
  assert.deepEqual(manager.evaluate(events[5])[0]?.matchedEventIds, [
    "domain_event_5",
    "domain_event_6",
  ]);
});

test("revalidates queued repeatable triggers against the last activation sequence", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "a" }, time: at(1, 0) },
  ];
  const manager = createManager([{
    id: "repeat_scene",
    autoTriggers: [{
      id: "repeat",
      repeatable: true,
      steps: [{ eventType: "quest.completed", match: { questId: "a" } }],
    }],
  }], events, {
    autoSceneTriggerHistory: {
      "repeat_scene:repeat": {
        activationCount: 1,
        lastActivatedEventSequence: 1,
      },
    },
  });

  assert.equal(manager.isCandidateValid({
    sceneId: "repeat_scene",
    triggerId: "repeat",
    matchedEventIds: ["domain_event_1"],
  }, at(1, 1)), false);
});


test("automatic triggers can be restricted to weekdays and periods", () => {
  const events = [
    { eventId: "domain_event_1", type: "quest.completed", payload: { questId: "intro" }, time: { ...at(1, 0), weekdayName: "Monday", periodName: "Morning" } },
  ];
  const manager = createManager([{
    id: "evening_scene",
    autoTriggers: [{
      id: "evening_only",
      availability: { days: ["Monday", "Wednesday"], periods: ["Evening"] },
      steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
    }],
  }], events);

  const candidate = manager.evaluate(events[0])[0];
  assert.ok(candidate, "the matching event should be queued even outside its launch window");
  assert.equal(manager.isCandidateAvailableNow(candidate, {
    weekdayName: "Monday",
    periodName: "Morning",
  }), false);
  assert.equal(manager.isCandidateAvailableNow(candidate, {
    weekdayName: "Monday",
    periodName: "Evening",
  }), true);
  assert.equal(manager.isCandidateAvailableNow(candidate, {
    weekdayName: "Tuesday",
    periodName: "Evening",
  }), false);
});

test("wildcard trigger availability dimensions accept every matching calendar value", () => {
  const manager = createManager([{
    id: "scheduled_scene",
    autoTriggers: [{
      id: "weekend_any_period",
      availability: { days: ["Saturday", "Sunday"], periods: ["*"] },
      steps: [{ eventType: "quest.completed" }],
    }],
  }], []);

  assert.equal(manager.isCandidateAvailableNow({
    sceneId: "scheduled_scene",
    triggerId: "weekend_any_period",
  }, { weekdayName: "Sunday", periodName: "Night" }), true);
  assert.equal(manager.isCandidateAvailableNow({
    sceneId: "scheduled_scene",
    triggerId: "weekend_any_period",
  }, { weekdayName: "Monday", periodName: "Night" }), false);
});

test("queued trigger availability is rechecked when the scene is about to start", () => {
  const manager = createManager([{
    id: "scheduled_scene",
    autoTriggers: [{
      id: "evening_only",
      availability: { periods: ["Evening"] },
      steps: [{ eventType: "quest.completed" }],
    }],
  }], []);

  const candidate = { sceneId: "scheduled_scene", triggerId: "evening_only" };
  assert.equal(manager.isCandidateValid(candidate, {
    weekdayName: "Friday",
    periodName: "Day",
  }), false);
  assert.equal(manager.isCandidateValid(candidate, {
    weekdayName: "Friday",
    periodName: "Evening",
  }), true);
});


test("returns the configured validity window with a delayed automatic trigger", () => {
  const events = [
    {
      eventId: "domain_event_1",
      type: "quest.completed",
      payload: { questId: "chapter_one" },
      time: at(4, 2),
    },
  ];
  const manager = createManager([{
    id: "time_limited_scene",
    autoTriggers: [{
      id: "delayed_window",
      delayDays: 2,
      validForPeriods: 4,
      steps: [{ eventType: "quest.completed", match: { questId: "chapter_one" } }],
    }],
  }], events);

  assert.deepEqual(manager.evaluate(events[0])[0], {
    sceneId: "time_limited_scene",
    triggerId: "delayed_window",
    priority: 0,
    repeatable: false,
    delayDays: 2,
    validForPeriods: 4,
    matchedEventIds: ["domain_event_1"],
  });
});

test("keeps a queued automatic trigger valid through its expiry period", () => {
  const manager = createManager([{
    id: "limited_scene",
    autoTriggers: [{
      id: "limited",
      steps: [{ eventType: "quest.completed" }],
    }],
  }], []);

  const candidate = {
    sceneId: "limited_scene",
    triggerId: "limited",
    expiresAtPeriod: 11,
  };

  assert.equal(manager.isCandidateValid(candidate, at(3, 3)), true);
  assert.equal(manager.isCandidateValid(candidate, at(4, 0)), true);
  assert.equal(manager.isCandidateValid(candidate, at(4, 1)), false);
});

test("rejects an expiring automatic trigger when the current time is unavailable", () => {
  const manager = createManager([{
    id: "limited_scene",
    autoTriggers: [{
      id: "limited",
      steps: [{ eventType: "quest.completed" }],
    }],
  }], []);

  assert.equal(manager.isCandidateValid({
    sceneId: "limited_scene",
    triggerId: "limited",
    expiresAtPeriod: 11,
  }, null), false);
});
