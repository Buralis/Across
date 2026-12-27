import test from "node:test";
import assert from "node:assert/strict";
import { areSceneHistoryEntriesChronological, areSceneProgressReferencesValid, areActiveSceneProgressConsistent, areSceneBlockPathTransitionsValid, areSceneVisitsConsistent, createSceneSourceContext, isValidSceneHistoryEntry, isValidSceneSource } from "./SceneHistory.js";

const validEntry = {
  sceneId: "intro",
  visitedSceneIds: ["intro", "follow_up"],
  source: { type: "npc", npcId: "maya" },
  npcId: "maya",
  completed: true,
  choices: [{ sceneId: "intro", blockId: "question", choiceId: "yes" }],
  checks: [],
  variables: { met: true, count: 2 },
  startedAt: { day: 1, periodIndex: 0 },
  endedAt: { day: 1, periodIndex: 1 },
};

test("builds scene source context from the registry activity collections", () => {
  const context = createSceneSourceContext({
    scenes: [{ id: "intro" }],
    npcs: [{ id: "maya" }],
    activities: {
      mainActivities: [{ id: "work", subActivityIds: ["paperwork"] }],
      subActivities: [{ id: "paperwork" }],
    },
    quests: [{ id: "quest", stages: [{ id: "start" }] }],
  });

  assert.equal(context.scenesById.has("intro"), true);
  assert.equal(context.npcsById.has("maya"), true);
  assert.equal(context.mainActivitiesById.has("work"), true);
  assert.equal(context.subActivitiesById.has("paperwork"), true);
  assert.equal(context.questsById.has("quest"), true);
  assert.equal(isValidSceneSource({
    type: "activity",
    mainActivityId: "work",
    subActivityId: "paperwork",
  }, context), true);
});

test("accepts complete scene history entries", () => {
  assert.equal(isValidSceneHistoryEntry(validEntry), true);
});

test("keeps older scene history entries without newer optional fields valid", () => {
  assert.equal(isValidSceneHistoryEntry({ sceneId: "intro", completed: true, choices: [] }), true);
  assert.equal(isValidSceneHistoryEntry({}), true);
});

test("rejects malformed scene choices and duplicate visited scenes", () => {
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, choices: [{ sceneId: "intro", blockId: "", choiceId: "yes" }] }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, visitedSceneIds: ["intro", "intro"] }), false);
});

test("rejects invalid check, variable, and timestamp history data", () => {
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, checks: [null] }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, variables: { count: Number.NaN } }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, endedAt: { day: 0, periodIndex: 1 } }), false);
});

test("rejects malformed scene source and completion metadata", () => {
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: "npc" }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, completed: "yes" }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, npcId: 42 }), false);
});
test("rejects history entries that reference scenes removed from content", () => {
  const scenes = new Map([["intro", { id: "intro", blocks: [] }]]);
  assert.equal(isValidSceneHistoryEntry(validEntry, scenes), false);
});

test("validates saved choices and checks against their original scene blocks", () => {
  const scenes = new Map([
    ["intro", { id: "intro", blocks: [{ id: "question", type: "choice", choices: [{ id: "yes" }] }, { id: "skill", type: "check" }] }],
    ["follow_up", { id: "follow_up", blocks: [] }],
  ]);
  const entry = { ...validEntry, checks: [{ sceneId: "intro", blockId: "skill", result: { success: true, roll: 20, target: 60, outcome: "success" } }] };
  assert.equal(isValidSceneHistoryEntry(entry, scenes), true);
  assert.equal(isValidSceneHistoryEntry({ ...entry, choices: [{ sceneId: "intro", blockId: "skill", choiceId: "yes" }] }, scenes), false);
  assert.equal(isValidSceneHistoryEntry({ ...entry, checks: [{ sceneId: "intro", blockId: "question", result: { success: true, roll: 20, target: 60, outcome: "success" } }] }, scenes), false);
});
test("rejects out-of-range or reversed history timestamps", () => {
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, endedAt: { day: 1, periodIndex: 4 } }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, startedAt: { day: 3, periodIndex: 0 }, endedAt: { day: 2, periodIndex: 3 } }), false);
});

test("validates source-specific metadata and NPC identity consistency", () => {
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "npc", npcId: "other" } }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "activity", mainActivityId: "work" } }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "quest", questId: "quest_a", stageId: "stage_a" }, npcId: "maya" }), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "quest", questId: "quest_a", stageId: "stage_a" }, npcId: null }), true);
});

test("validates history source references against loaded content", () => {
  const context = {
    scenesById: new Map(),
    npcsById: new Map([["maya", { id: "maya" }]]),
    mainActivitiesById: new Map([["work", { id: "work", subActivityIds: ["paperwork"] }]]),
    subActivitiesById: new Map([["paperwork", { id: "paperwork" }]]),
    questsById: new Map([["intro_quest", { id: "intro_quest", stages: [{ id: "first" }] }]]),
  };
  assert.equal(isValidSceneHistoryEntry(validEntry, context), true);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "npc", npcId: "missing" } }, context), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "activity", mainActivityId: "work", subActivityId: "missing" }, npcId: null }, context), false);
  assert.equal(isValidSceneHistoryEntry({ ...validEntry, source: { type: "quest", questId: "intro_quest", stageId: "missing" }, npcId: null }, context), false);
});
test("validates active scene decisions against their original blocks", () => {
  const scenes = new Map([
    ["intro", { id: "intro", blocks: [{ id: "question", type: "choice", choices: [{ id: "yes" }] }, { id: "skill", type: "check" }] }],
  ]);
  const choices = [{ sceneId: "intro", blockId: "question", choiceId: "yes" }];
  const checks = [{ sceneId: "intro", blockId: "skill", result: { success: true, roll: 20, target: 60, outcome: "success" } }];
  assert.equal(areSceneProgressReferencesValid(choices, checks, scenes), true);
  assert.equal(areSceneProgressReferencesValid([{ ...choices[0], choiceId: "missing" }], checks, scenes), false);
  assert.equal(areSceneProgressReferencesValid(choices, [{ ...checks[0], blockId: "question" }], scenes), false);
  assert.equal(areSceneProgressReferencesValid(choices, [{ ...checks[0], sceneId: "missing" }], scenes), false);
});
test("shares scene source validation between active sessions and history", () => {
  const context = {
    npcsById: new Map([["maya", { id: "maya" }]]),
    mainActivitiesById: new Map([["work", { id: "work", subActivityIds: ["paperwork"] }]]),
    subActivitiesById: new Map([["paperwork", { id: "paperwork" }]]),
    questsById: new Map([["intro_quest", { id: "intro_quest", stages: [{ id: "first" }] }]]),
  };
  assert.equal(isValidSceneSource(null, context), true);
  assert.equal(isValidSceneSource({ type: "npc", npcId: "maya" }, context), true);
  assert.equal(isValidSceneSource({ type: "npc", npcId: "missing" }, context), false);
  assert.equal(isValidSceneSource({ type: "activity", mainActivityId: "work", subActivityId: "paperwork" }, context), true);
  assert.equal(isValidSceneSource({ type: "activity", mainActivityId: "work", subActivityId: "missing" }, context), false);
  assert.equal(isValidSceneSource({ type: "quest", questId: "intro_quest", stageId: "first" }, context), true);
  assert.equal(isValidSceneSource({ type: "quest", questId: "intro_quest", stageId: "missing" }, context), false);
  assert.equal(isValidSceneSource({ type: "unsupported" }, context), false);
});

test("requires recorded decisions to belong to a scene that was actually visited", () => {
  const choices = [{ sceneId: "follow_up", blockId: "question", choiceId: "yes" }];
  const checks = [{ sceneId: "follow_up", blockId: "skill", result: { success: true, roll: 20, target: 60, outcome: "success" } }];
  assert.equal(areSceneVisitsConsistent({ sceneId: "intro", visitedSceneIds: ["intro", "follow_up"], choices, checks }), true);
  assert.equal(areSceneVisitsConsistent({ sceneId: "intro", visitedSceneIds: ["intro"], choices, checks }), false);
  assert.equal(areSceneVisitsConsistent({ sceneId: "intro", visitedSceneIds: ["follow_up"], choices: [], checks: [] }), false);
});

test("requires the root and current scene to be present in active visit tracking", () => {
  assert.equal(areSceneVisitsConsistent({ sceneId: "follow_up", rootSceneId: "intro", active: true, visitedSceneIds: ["intro", "follow_up"] }), true);
  assert.equal(areSceneVisitsConsistent({ sceneId: "follow_up", rootSceneId: "intro", active: true, visitedSceneIds: ["follow_up"] }), false);
  assert.equal(areSceneVisitsConsistent({ sceneId: "follow_up", rootSceneId: "intro", active: true, visitedSceneIds: ["intro"] }), false);
});

test("keeps legacy scene progress without visit tracking compatible", () => {
  assert.equal(areSceneVisitsConsistent({ sceneId: "intro", choices: [{ sceneId: "older_scene", blockId: "choice", choiceId: "yes" }] }), true);
});

test("validates full calendar markers while keeping legacy compact markers compatible", () => {
  const dated = {
    ...validEntry,
    startedAt: {
      day: 112, periodIndex: 3, minutesConsumed: 20,
      date: { year: 1, season: "winter", dayOfSeason: 28 },
      weekdayIndex: 6,
    },
    endedAt: {
      day: 113, periodIndex: 0, minutesConsumed: 0,
      date: { year: 2, season: "spring", dayOfSeason: 1 },
      weekdayIndex: 0,
    },
  };
  assert.equal(isValidSceneHistoryEntry(dated), true);
  assert.equal(isValidSceneHistoryEntry(validEntry), true);
  assert.equal(isValidSceneHistoryEntry({
    ...dated,
    endedAt: { ...dated.endedAt, date: { year: 2, season: "summer", dayOfSeason: 1 } },
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...dated,
    endedAt: { ...dated.endedAt, minutesConsumed: -1 },
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...dated,
    endedAt: { ...dated.startedAt, minutesConsumed: 10 },
  }), false);
});


test("validates detailed time marker fields and their internal consistency", () => {
  const marker = {
    day: 1,
    periodIndex: 1,
    periodName: "Day",
    periodDurationMinutes: 180,
    minutesConsumed: 35,
    minutesRemaining: 145,
    weekdayIndex: 0,
    weekdayName: "Monday",
    date: { year: 1, season: "spring", dayOfSeason: 1 },
  };
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    startedAt: marker,
    endedAt: marker,
  }), true);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    startedAt: { ...marker, minutesConsumed: 181 },
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    startedAt: { ...marker, minutesRemaining: 146 },
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    startedAt: { ...marker, periodName: "Night" },
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    startedAt: { ...marker, weekdayIndex: 1 },
  }), false);
});


test("requires visited scene order to match the unique scene path in block history", () => {
  const blockHistory = [
    { sceneId: "intro", blockId: "start", blockType: "text" },
    { sceneId: "intro", blockId: "jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "entry", blockType: "text" },
    { sceneId: "intro", blockId: "return", blockType: "text" },
  ];
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    visitedSceneIds: ["intro", "follow_up"],
    blockHistory,
  }), true);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    visitedSceneIds: ["intro"],
    blockHistory,
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    visitedSceneIds: ["follow_up", "intro"],
    blockHistory,
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...validEntry,
    visitedSceneIds: ["intro", "follow_up", "missing"],
    blockHistory,
  }), false);
});


test("validates active scene block paths against their current pointer and visited order", () => {
  const blockHistory = [
    { sceneId: "intro", blockId: "start", blockType: "text" },
    { sceneId: "intro", blockId: "jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "entry", blockType: "text" },
  ];
  const valid = {
    sceneId: "follow_up",
    rootSceneId: "intro",
    blockId: "entry",
    visitedSceneIds: ["intro", "follow_up"],
    blockHistory,
  };
  assert.equal(areActiveSceneProgressConsistent(valid), true);
  assert.equal(areActiveSceneProgressConsistent({ ...valid, blockId: "start" }), false);
  assert.equal(areActiveSceneProgressConsistent({ ...valid, rootSceneId: "follow_up" }), false);
  assert.equal(areActiveSceneProgressConsistent({ ...valid, visitedSceneIds: ["follow_up", "intro"] }), false);
  assert.equal(areActiveSceneProgressConsistent({ ...valid, blockHistory: [] }), false);
  assert.equal(areActiveSceneProgressConsistent({ sceneId: "intro", blockId: "start" }), true);
});


test("requires cross-scene block transitions to originate from jumps and enter at the target entry block", () => {
  const scenes = new Map([
    ["intro", {
      id: "intro",
      blocks: [
        { id: "start", type: "text" },
        { id: "jump", type: "jump" },
        { id: "other", type: "text" },
      ],
    }],
    ["follow_up", {
      id: "follow_up",
      startBlockId: "entry",
      blocks: [
        { id: "entry", type: "text" },
        { id: "later", type: "text" },
      ],
    }],
  ]);
  const valid = [
    { sceneId: "intro", blockId: "start", blockType: "text" },
    { sceneId: "intro", blockId: "jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "entry", blockType: "text" },
    { sceneId: "follow_up", blockId: "later", blockType: "text" },
  ];
  assert.equal(areSceneBlockPathTransitionsValid(valid, scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    valid[0],
    { sceneId: "intro", blockId: "other", blockType: "text" },
    valid[2],
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([
    valid[0],
    valid[1],
    { sceneId: "follow_up", blockId: "later", blockType: "text" },
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([
    valid[0],
    valid[1],
    { sceneId: "follow_up", blockId: "entry", blockType: "text" },
    { sceneId: "intro", blockId: "start", blockType: "text" },
  ], scenes), false);
});


test("reuses scene transition analysis when a history revisits the same scene", () => {
  const scenes = new Map([
    ["loop", {
      id: "loop",
      blocks: [
        { id: "start", type: "text", next: { blockId: "again" } },
        { id: "again", type: "text", next: { blockId: "finish" } },
        { id: "finish", type: "end" },
      ],
    }],
  ]);
  const visit = (blockId, blockType) => ({ sceneId: "loop", blockId, blockType });
  assert.equal(areSceneBlockPathTransitionsValid([
    visit("start", "text"),
    visit("again", "text"),
    visit("finish", "end"),
  ], scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    visit("start", "text"),
    visit("finish", "end"),
  ], scenes), false);
});

test("validates every same-scene transition against the previous block's possible destinations", () => {
  const scenes = new Map([
    ["branching", {
      id: "branching",
      blocks: [
        { id: "start", type: "text" },
        { id: "choice", type: "choice", choices: [
          { id: "left", destination: { blockId: "left_path" } },
          { id: "right", destination: { blockId: "right_path" } },
        ] },
        { id: "left_path", type: "text", next: { blockId: "finish" } },
        { id: "right_path", type: "text", next: { blockId: "finish" } },
        { id: "finish", type: "end" },
      ],
    }],
  ]);
  const visit = (blockId, blockType) => ({ sceneId: "branching", blockId, blockType });
  assert.equal(areSceneBlockPathTransitionsValid([
    visit("start", "text"),
    visit("choice", "choice"),
    visit("right_path", "text"),
    visit("finish", "end"),
  ], scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    visit("start", "text"),
    visit("choice", "choice"),
    visit("finish", "end"),
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([
    visit("left_path", "text"),
    visit("right_path", "text"),
  ], scenes), false);
});

test("validates that cross-scene history follows the jump's exact target", () => {
  const scenes = new Map([
    ["intro", {
      id: "intro",
      blocks: [
        { id: "start", type: "text" },
        { id: "jump", type: "jump", destination: { sceneId: "follow_up" } },
      ],
    }],
    ["follow_up", { id: "follow_up", blocks: [{ id: "entry", type: "text" }] }],
    ["other", { id: "other", blocks: [{ id: "entry", type: "text" }] }],
  ]);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "start", blockType: "text" },
    { sceneId: "intro", blockId: "jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "entry", blockType: "text" },
  ], scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "start", blockType: "text" },
    { sceneId: "intro", blockId: "jump", blockType: "jump" },
    { sceneId: "other", blockId: "entry", blockType: "text" },
  ], scenes), false);
});


test("validates the first and only block-history visit against the resolved scene entry", () => {
  const scenes = new Map([
    ["intro", {
      id: "intro",
      startBlockId: "configured_entry",
      blocks: [
        { id: "first_in_array", type: "text" },
        { id: "configured_entry", type: "text" },
        { id: "later", type: "text" },
      ],
    }],
  ]);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "configured_entry", blockType: "text" },
  ], scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "first_in_array", blockType: "text" },
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "later", blockType: "text" },
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "missing", blockType: "text" },
  ], scenes), false);
  assert.equal(areSceneBlockPathTransitionsValid([null], scenes), false);
});

test("uses the scene flow's resolved entry block for cross-scene jumps", () => {
  const scenes = new Map([
    ["intro", {
      id: "intro",
      blocks: [
        { id: "unreachable", type: "text", next: { blockId: "unreachable" } },
        { id: "entry_jump", type: "jump", destination: { sceneId: "follow_up" } },
      ],
    }],
    ["follow_up", {
      id: "follow_up",
      blocks: [
        { id: "not_entry", type: "text", next: { blockId: "not_entry" } },
        { id: "actual_entry", type: "text", next: { blockId: "end" } },
        { id: "end", type: "end" },
      ],
    }],
  ]);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "entry_jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "actual_entry", blockType: "text" },
  ], scenes), true);
  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "entry_jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "not_entry", blockType: "text" },
  ], scenes), false);
});

test("rejects explicitly empty block history in completed scene entries", () => {
  assert.equal(isValidSceneHistoryEntry({
    sceneId: "intro",
    completed: true,
    blockHistory: [],
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    sceneId: "intro",
    completed: true,
  }), true);
});


test("requires timestamped scene history entries to remain chronological", () => {
  const first = {
    sceneId: "intro",
    completed: true,
    startedAt: { day: 1, periodIndex: 0, minutesConsumed: 10 },
    endedAt: { day: 1, periodIndex: 0, minutesConsumed: 40 },
  };
  const second = {
    sceneId: "follow_up",
    completed: true,
    startedAt: { day: 1, periodIndex: 0, minutesConsumed: 40 },
    endedAt: { day: 1, periodIndex: 1, minutesConsumed: 15 },
  };
  assert.equal(areSceneHistoryEntriesChronological([first, second]), true);
  assert.equal(areSceneHistoryEntriesChronological([
    first,
    { ...second, startedAt: { ...second.startedAt, minutesConsumed: 39 } },
  ]), false);
  assert.equal(areSceneHistoryEntriesChronological([
    { sceneId: "legacy", completed: true },
    second,
  ]), true);
  assert.equal(areSceneHistoryEntriesChronological([first, null]), false);
});


test("validates optional timestamps on historical scene choices and checks", () => {
  const validTime = { day: 3, periodIndex: 2, minutesConsumed: 25 };
  const scenes = new Map([
    ["intro", { id: "intro", blocks: [
      { id: "question", type: "choice", choices: [{ id: "yes" }] },
      { id: "test", type: "check" },
    ] }],
  ]);
  const choice = { sceneId: "intro", blockId: "question", choiceId: "yes", at: validTime };
  const check = {
    sceneId: "intro",
    blockId: "test",
    result: { success: true, roll: 20, target: 60, outcome: "success" },
    at: validTime,
  };
  assert.equal(areSceneProgressReferencesValid([choice], [check], scenes), true);
  assert.equal(areSceneProgressReferencesValid([
    { ...choice, at: { day: 0, periodIndex: 2 } },
  ], [check], scenes), false);
  assert.equal(areSceneProgressReferencesValid([choice], [
    { ...check, at: { day: 3, periodIndex: 4 } },
  ], scenes), false);
  assert.equal(areSceneProgressReferencesValid([
    { sceneId: "intro", blockId: "question", choiceId: "yes" },
  ], [{
    sceneId: "intro",
    blockId: "test",
    result: { success: true, roll: 20, target: 60, outcome: "success" },
  }], scenes), true);
});

test("keeps timestamped scene decisions inside their session and in order", () => {
  const choices = [
    { sceneId: "intro", blockId: "question", choiceId: "yes", at: { day: 1, periodIndex: 0, minutesConsumed: 15 } },
    { sceneId: "intro", blockId: "question", choiceId: "yes", at: { day: 1, periodIndex: 0, minutesConsumed: 25 } },
  ];
  const checks = [{
    sceneId: "intro",
    blockId: "test",
    result: { success: true, roll: 20, target: 60, outcome: "success" },
    at: { day: 1, periodIndex: 0, minutesConsumed: 30 },
  }];
  const session = {
    ...validEntry,
    startedAt: { day: 1, periodIndex: 0, minutesConsumed: 10 },
    endedAt: { day: 1, periodIndex: 0, minutesConsumed: 40 },
    choices,
    checks,
  };
  assert.equal(isValidSceneHistoryEntry(session), true);
  assert.equal(isValidSceneHistoryEntry({
    ...session,
    choices: [{ ...choices[0], at: { day: 1, periodIndex: 0, minutesConsumed: 9 } }],
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...session,
    checks: [{ ...checks[0], at: { day: 1, periodIndex: 1, minutesConsumed: 0 } }],
  }), false);
  assert.equal(isValidSceneHistoryEntry({
    ...session,
    choices: [choices[1], choices[0]],
  }), false);
});
test("reuses scene block lookups when validating repeated decisions", () => {
  const scenes = new Map([
    ["repeated", {
      id: "repeated",
      blocks: [
        { id: "question", type: "choice", choices: [{ id: "yes" }] },
        { id: "skill", type: "check" },
      ],
    }],
  ]);
  const choices = Array.from({ length: 20 }, () => ({
    sceneId: "repeated", blockId: "question", choiceId: "yes",
  }));
  const checks = Array.from({ length: 20 }, () => ({
    sceneId: "repeated",
    blockId: "skill",
    result: { success: true, roll: 20, target: 60, outcome: "success" },
  }));
  assert.equal(areSceneProgressReferencesValid(choices, checks, scenes), true);
  assert.equal(areSceneProgressReferencesValid(
    [...choices, { ...choices[0], choiceId: "missing" }],
    checks,
    scenes,
  ), false);
});


test("validates saved choices against cached choice identifiers", () => {
  const scenes = new Map([
    ["choices", {
      id: "choices",
      blocks: [{
        id: "question",
        type: "choice",
        choices: [{ id: "first" }, { id: "second" }],
      }],
    }],
  ]);
  assert.equal(areSceneProgressReferencesValid([
    { sceneId: "choices", blockId: "question", choiceId: "first" },
    { sceneId: "choices", blockId: "question", choiceId: "second" },
  ], [], scenes), true);
  assert.equal(areSceneProgressReferencesValid([
    { sceneId: "choices", blockId: "question", choiceId: "missing" },
  ], [], scenes), false);
});


test("rejects empty scene block histories without throwing", () => {
  assert.equal(areSceneBlockPathTransitionsValid([], new Map()), false);
  assert.equal(areSceneBlockPathTransitionsValid([]), false);
  assert.equal(areSceneBlockPathTransitionsValid(null, new Map()), false);
});


test("rejects cross-scene history entering a scene with an automatic cycle", () => {
  const scenes = new Map([
    ["intro", {
      id: "intro",
      blocks: [
        { id: "entry_jump", type: "jump", destination: { sceneId: "follow_up" } },
      ],
    }],
    ["follow_up", {
      id: "follow_up",
      blocks: [
        { id: "entry", type: "jump", destination: { blockId: "loop" } },
        { id: "loop", type: "jump", destination: { blockId: "loop" } },
      ],
    }],
  ]);

  assert.equal(areSceneBlockPathTransitionsValid([
    { sceneId: "intro", blockId: "entry_jump", blockType: "jump" },
    { sceneId: "follow_up", blockId: "entry", blockType: "jump" },
  ], scenes), false);
});
