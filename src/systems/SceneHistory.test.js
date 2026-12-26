import test from "node:test";
import assert from "node:assert/strict";
import { isValidSceneHistoryEntry } from "./SceneHistory.js";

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