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
