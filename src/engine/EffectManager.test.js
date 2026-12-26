import test from "node:test";
import assert from "node:assert/strict";
import { EffectManager } from "./EffectManager.js";

function createManager(initialState) {
  let state = structuredClone(initialState);
  let commits = 0;
  const manager = new EffectManager({
    getGameState: () => state,
    applyState: (patch) => {
      state = { ...state, ...patch };
      commits += 1;
    },
    getTime: () => ({ day: 1, periodIndex: 0, periodName: "morning", date: {} }),
  });
  return {
    manager,
    getState: () => state,
    getCommits: () => commits,
  };
}

test("effect batches do not partially mutate live state when a later effect fails", () => {
  const { manager, getState, getCommits } = createManager({
    money: 20,
    inventory: {},
    activeEffects: [],
    storyFlags: {},
    gameVariables: {},
    relationships: {},
    relationshipBases: {},
    relationshipHistory: [],
    influences: {},
    player: null,
  });

  const result = manager.apply([
    { type: "money", target: "money", value: 15 },
    { type: "item", target: "missing_item", value: -1 },
  ]);

  assert.equal(result.success, false);
  assert.equal(getState().money, 20);
  assert.deepEqual(getState().inventory, {});
  assert.equal(getCommits(), 0);
});

test("successful effect batches commit their complete state snapshot", () => {
  const { manager, getState, getCommits } = createManager({
    money: 20,
    inventory: {},
    activeEffects: [],
    storyFlags: {},
    gameVariables: {},
    relationships: {},
    relationshipBases: {},
    relationshipHistory: [],
    influences: {},
    player: null,
  });

  const result = manager.apply([
    { type: "money", target: "money", value: 15 },
    { type: "item", target: "coffee", value: 2 },
  ]);

  assert.equal(result.success, true);
  assert.equal(getState().money, 35);
  assert.equal(getState().inventory.coffee, 2);
  assert.equal(getCommits(), 1);
});
