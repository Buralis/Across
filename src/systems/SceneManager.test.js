import test from "node:test";
import assert from "node:assert/strict";
import { SceneManager } from "./SceneManager.js";

function createManager(scenes) {
  let state = {
    time: { day: 1, periodIndex: 0 },
    scene: { active: false, history: [], choices: [] },
  };
  const events = { emit() {} };
  const manager = new SceneManager({
    contentRegistry: { getCollection: () => scenes },
    getGameState: () => state,
    updateSceneState: (scene) => { state = { ...state, scene }; },
    applyEffects: () => ({ success: true, notifications: [] }),
    resolveCheck: () => ({ success: true }),
    events,
  });
  return { manager, getState: () => state };
}

test("refuses to start a scene without blocks", () => {
  const { manager, getState } = createManager([{ id: "empty", blocks: [] }]);
  const result = manager.start("empty");
  assert.equal(result.success, false);
  assert.match(result.message, /has no blocks/);
  assert.equal(getState().scene.active, false);
});

test("refuses to start a scene with an invalid configured entry block", () => {
  const { manager, getState } = createManager([{
    id: "broken",
    startBlockId: "missing",
    blocks: [{ id: "first", type: "text", content: "Hello" }],
  }]);
  const result = manager.start("broken");
  assert.equal(result.success, false);
  assert.match(result.message, /invalid configured start block/);
  assert.equal(getState().scene.active, false);
});

test("refuses to start a scene with duplicate block IDs", () => {
  const { manager } = createManager([{
    id: "duplicate",
    blocks: [
      { id: "same", type: "text", content: "One" },
      { id: "same", type: "end" },
    ],
  }]);
  const result = manager.start("duplicate");
  assert.equal(result.success, false);
  assert.match(result.message, /duplicate block ID/);
});

test("starts a valid scene from its configured entry block", () => {
  const { manager, getState } = createManager([{
    id: "valid",
    startBlockId: "entry",
    blocks: [
      { id: "first", type: "text", content: "Not the entry" },
      { id: "entry", type: "text", content: "Hello" },
    ],
  }]);
  const result = manager.start("valid");
  assert.equal(result.success, true);
  assert.equal(getState().scene.blockId, "entry");
});

test("rejects cross-scene jumps that try to select a block directly", () => {
  const { manager } = createManager([
    { id: "current", blocks: [{ id: "here", type: "text", content: "Here" }] },
    { id: "other", blocks: [{ id: "there", type: "text", content: "There" }] },
  ]);
  manager.start("current");
  const result = manager.moveTo({ sceneId: "other", blockId: "there" });
  assert.equal(result.success, false);
  assert.match(result.message, /configured entry point/);
});

test("validates the target scene before navigating into it", () => {
  const { manager } = createManager([
    { id: "current", blocks: [{ id: "here", type: "text", content: "Here" }] },
    { id: "broken", startBlockId: "missing", blocks: [{ id: "there", type: "text", content: "There" }] },
  ]);
  manager.start("current");
  const result = manager.moveTo({ sceneId: "broken" });
  assert.equal(result.success, false);
  assert.match(result.message, /invalid configured start block/);
});


test("refuses to start scenes with invalid block content or destinations", () => {
  const { manager, getState } = createManager([{
    id: "broken",
    blocks: [
      { id: "start", type: "text", content: "Hello" },
      { id: "choice", type: "choice", choices: [{ id: "go", text: "Go", destination: { blockId: "missing" } }] },
    ],
  }]);

  const result = manager.start("broken");
  assert.equal(result.success, false);
  assert.match(result.message, /cannot be played/);
  assert.match(result.message, /Unknown block/);
  assert.equal(getState().scene.active, false);
});

test("refuses to start scenes containing automatic navigation cycles", () => {
  const { manager, getState } = createManager([{
    id: "looping",
    blocks: [
      { id: "loop", type: "jump", destination: { blockId: "loop" } },
    ],
  }]);

  const result = manager.start("looping");
  assert.equal(result.success, false);
  assert.match(result.message, /automatic navigation cycle/i);
  assert.equal(getState().scene.active, false);
});

test("allows valid scenes with unreachable but well-formed blocks", () => {
  const { manager, getState } = createManager([{
    id: "valid",
    startBlockId: "entry",
    blocks: [
      { id: "entry", type: "text", content: "Hello" },
      { id: "end", type: "end" },
      { id: "unused", type: "text", content: "Unused but valid" },
    ],
  }]);

  const result = manager.start("valid");
  assert.equal(result.success, true);
  assert.equal(getState().scene.blockId, "entry");
});
