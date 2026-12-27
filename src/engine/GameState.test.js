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
