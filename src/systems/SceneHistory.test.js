import test from "node:test";
import assert from "node:assert/strict";
import { areSceneProgressReferencesValid, isValidSceneHistoryEntry, isValidSceneSource } from "./SceneHistory.js";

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
