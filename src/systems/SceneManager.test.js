import test from "node:test";
import assert from "node:assert/strict";
import { SceneManager } from "./SceneManager.js";

function createManager(scenes, collections = {}) {
  let state = {
    time: { day: 1, periodIndex: 0 },
    scene: { active: false, history: [], choices: [] },
    sceneVisits: {},
  };
  const emittedEvents = [];
  const events = { emit(type, payload) { emittedEvents.push({ type, payload }); } };
  const manager = new SceneManager({
    contentRegistry: { getCollection: (name) => name === "scenes" ? scenes : (collections[name] ?? []) },
    getGameState: () => state,
    updateSceneState: (scene) => { state = { ...state, scene }; },
    applyEffects: () => ({ success: true, notifications: [] }),
    resolveCheck: () => ({ success: true }),
    recordSceneVisits: (sceneIds) => {
      for (const id of new Set(sceneIds)) state.sceneVisits[id] = (state.sceneVisits[id] ?? 0) + 1;
    },
    events,
  });
  return {
    manager,
    getState: () => state,
    setSceneState: (scene) => { state = { ...state, scene }; },
    setGameState: (nextState) => { state = nextState; },
    emittedEvents,
  };
}

test("emits scene:started before an automatic entry block can complete the scene", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "instant_scene",
    blocks: [{ id: "finish", type: "end", message: "Finished immediately." }],
  }]);

  const result = manager.start("instant_scene");

  assert.equal(result.success, true);
  assert.equal(result.active, false);
  assert.equal(result.completed, true);
  assert.equal(getState().scene.history.length, 1);
  assert.deepEqual(
    emittedEvents.map((event) => event.type).filter((type) =>
      type === "scene:started" || type === "scene:completed"
    ),
    ["scene:started", "scene:completed"],
  );
});

test("records every visited block across scene jumps and completion", () => {
  const { manager, getState } = createManager([
    {
      id: "root",
      blocks: [
        { id: "start", type: "text", content: "Start" },
        { id: "jump", type: "jump", destination: { sceneId: "destination" } },
      ],
    },
    {
      id: "destination",
      blocks: [
        { id: "target", type: "text", content: "Target" },
        { id: "end", type: "end" },
      ],
    },
  ]);

  manager.start("root");
  manager.continue();

  assert.deepEqual(getState().scene.blockHistory, [
    { sceneId: "root", blockId: "start", blockType: "text" },
    { sceneId: "root", blockId: "jump", blockType: "jump" },
    { sceneId: "destination", blockId: "target", blockType: "text" },
  ]);

  manager.continue();
  assert.deepEqual(getState().scene.history.at(-1).blockHistory, [
    { sceneId: "root", blockId: "start", blockType: "text" },
    { sceneId: "root", blockId: "jump", blockType: "jump" },
    { sceneId: "destination", blockId: "target", blockType: "text" },
    { sceneId: "destination", blockId: "end", blockType: "end" },
  ]);
});

test("resumes an active scene by processing pending automatic blocks", () => {
  let applied = 0;
  const { manager, getState, setSceneState, emittedEvents } = createManager([{
    id: "recoverable",
    blocks: [
      { id: "entry", type: "text", content: "Start" },
      {
        id: "recover_effect",
        type: "effect",
        effects: [{ type: "money", target: "money", value: 5 }],
      },
      { id: "continue", type: "text", content: "Continue" },
    ],
  }]);
  manager.applyEffects = () => {
    applied += 1;
    return { success: true, notifications: [] };
  };

  assert.equal(manager.start("recoverable").success, true);
  const interrupted = getState().scene;
  setSceneState({ ...interrupted, blockId: "recover_effect" });

  const result = manager.resume();

  assert.equal(result.success, true);
  assert.equal(result.resumed, true);
  assert.equal(getState().scene.active, true);
  assert.equal(getState().scene.blockId, "continue");
  assert.equal(applied, 1);
  assert.equal(
    emittedEvents.filter((event) => event.type === "scene:resumed").length,
    1,
  );
  assert.equal(
    emittedEvents.filter((event) => event.type === "scene:started").length,
    1,
  );
});

test("does not resume when no scene is active", () => {
  const { manager } = createManager([]);
  const result = manager.resume();
  assert.equal(result.success, false);
  assert.match(result.message, /No active scene/);
});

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

test("continues through an implicit next block without precomputed destination validation", () => {
  const { manager, getState } = createManager([{
    id: "sequential",
    blocks: [
      { id: "first", type: "text", content: "First" },
      { id: "second", type: "text", content: "Second" },
      { id: "finish", type: "end" },
    ],
  }]);

  assert.equal(manager.start("sequential").success, true);
  const result = manager.continue();

  assert.equal(result.success, true);
  assert.equal(result.active, true);
  assert.equal(getState().scene.blockId, "second");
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


test("handles a stale active block when continuing instead of throwing", () => {
  const { manager, getState, setSceneState } = createManager([
    { id: "valid", blocks: [{ id: "start", type: "text", content: "Hello" }] },
  ]);
  manager.start("valid");
  const session = getState().scene;
  // Simulate an old save whose active block no longer exists in its content pack.
  setSceneState({ ...session, blockId: "deleted_block" });

  const result = manager.continue();
  assert.equal(result.completed, false);
  assert.match(result.message, /missing content/);
  assert.equal(getState().scene.active, false);
});

test("returns a controlled error when a runtime condition evaluator rejects a condition", () => {
  const { manager, getState } = createManager([{
    id: "condition_scene",
    blocks: [
      { id: "branch", type: "condition", condition: { path: "player.value", operator: "invalid" }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
      { id: "end", type: "end" },
    ],
  }]);
  const result = manager.start("condition_scene");
  assert.equal(result.success, false);
  assert.match(result.message, /invalid path or operator/);
  assert.equal(getState().scene.active, false);
});


test("rejects malformed scene variable effects before applying any game effects", () => {
  let appliedEffects = 0;
  const { manager } = createManager([
    { id: "scene", blocks: [{ id: "start", type: "text", content: "Hello" }] },
  ]);
  manager.applyEffects = () => {
    appliedEffects += 1;
    return { success: true, notifications: [] };
  };
  manager.start("scene");

  const result = manager.applySceneEffects([
    { type: "money", target: "money", value: 5 },
    { type: "sceneVariable", key: "", value: true },
  ]);

  assert.equal(result.success, false);
  assert.equal(appliedEffects, 0);
  assert.match(result.message, /non-empty key and a value/);
});

test("rejects malformed effect entries without throwing", () => {
  const { manager } = createManager([
    { id: "scene", blocks: [{ id: "start", type: "text", content: "Hello" }] },
  ]);
  manager.start("scene");

  const result = manager.applySceneEffects([null]);
  assert.equal(result.success, false);
  assert.match(result.message, /Scene effect 1 is malformed/);
});

test("rejects incomplete D100 results without advancing the scene", () => {
  const { manager, getState } = createManager([{
    id: "check_scene",
    blocks: [
      { id: "check", type: "check", check: {
        attributeId: "strength",
        difficulty: 10,
        successNext: { blockId: "success" },
        failureNext: { blockId: "failure" },
      } },
      { id: "success", type: "end" },
      { id: "failure", type: "end" },
    ],
  }]);
  manager.resolveCheck = () => ({ success: true });
  manager.start("check_scene");

  const result = manager.resolveCurrentCheck();

  assert.equal(result.success, false);
  assert.match(result.message, /invalid result/i);
  assert.equal(getState().scene.blockId, "check");
  assert.equal(getState().scene.lastCheckResult, null);
});

test("rejects D100 results whose success flag contradicts roll and target", () => {
  const { manager, getState } = createManager([{
    id: "check_scene",
    blocks: [
      { id: "check", type: "check", check: {
        attributeId: "strength",
        difficulty: 10,
        successNext: { blockId: "success" },
        failureNext: { blockId: "failure" },
      } },
      { id: "success", type: "end" },
      { id: "failure", type: "end" },
    ],
  }]);
  manager.resolveCheck = () => ({
    success: true,
    roll: 80,
    target: 60,
    outcome: "success",
  });
  manager.start("check_scene");

  const result = manager.resolveCurrentCheck();

  assert.equal(result.success, false);
  assert.match(result.message, /invalid result/i);
  assert.equal(getState().scene.blockId, "check");
  assert.equal(getState().scene.lastCheckResult, null);
});

test("rejects inconsistent D100 outcome and success values", () => {
  const { manager, getState } = createManager([{
    id: "check_scene",
    blocks: [
      { id: "check", type: "check", check: {
        attributeId: "strength",
        difficulty: 10,
        successNext: { blockId: "success" },
        failureNext: { blockId: "failure" },
      } },
      { id: "success", type: "end" },
      { id: "failure", type: "end" },
    ],
  }]);
  manager.resolveCheck = () => ({
    success: true,
    roll: 98,
    target: 60,
    outcome: "critical_failure",
  });
  manager.start("check_scene");

  const result = manager.resolveCurrentCheck();

  assert.equal(result.success, false);
  assert.equal(getState().scene.blockId, "check");
});

test("work shift paperwork branch skips the briefing and rejoins at the shift end", () => {
  const { manager, getState } = createManager([{
    id: "work_shift",
    startBlockId: "choice",
    blocks: [
      { id: "choice", type: "choice", choices: [
        { id: "paperwork", text: "Start with paperwork", destination: { blockId: "paperwork_effect" } },
        { id: "briefing", text: "Check briefing", destination: { blockId: "briefing_text" } },
      ] },
      { id: "paperwork_text", type: "text", content: "Paperwork", next: { blockId: "hide_media" } },
      { id: "hide_media", type: "media", action: "hide", next: { blockId: "shift_end" } },
      { id: "briefing_text", type: "text", content: "Briefing", next: { blockId: "shift_end" } },
      { id: "shift_end", type: "text", content: "The rest of the shift." },
      { id: "paperwork_effect", type: "effect", effects: [{ type: "sceneVariable", key: "approach", value: "paperwork" }], next: { blockId: "paperwork_jump" } },
      { id: "paperwork_jump", type: "jump", destination: { blockId: "paperwork_text" } },
    ],
  }]);
  manager.start("work_shift");
  manager.choose("paperwork");
  assert.equal(getState().scene.blockId, "paperwork_text");
  manager.continue();
  assert.equal(getState().scene.blockId, "shift_end");
  assert.equal(manager.getView().block.content, "The rest of the shift.");
  manager.continue();
  assert.equal(getState().scene.active, false);
  assert.equal(getState().scene.completed, true);
});


test("keeps scene media visible through choices, jumps and the rejoined ending text", () => {
  const { manager, getState } = createManager([{
    id: "work_shift",
    startBlockId: "arrival_media",
    blocks: [
      { id: "arrival_media", type: "media", mediaType: "image", src: "assets/scenes/work.png", alt: "Station", next: { blockId: "intro" } },
      { id: "intro", type: "text", content: "The shift begins.", next: { blockId: "choice" } },
      { id: "choice", type: "choice", choices: [
        { id: "paperwork", text: "Paperwork", destination: { blockId: "paperwork" } },
        { id: "briefing", text: "Briefing", destination: { blockId: "briefing" } },
      ] },
      { id: "paperwork", type: "text", content: "You review reports.", next: { blockId: "paperwork_jump" } },
      { id: "paperwork_jump", type: "jump", destination: { blockId: "shift_end" } },
      { id: "briefing", type: "text", content: "You read the briefing.", next: { blockId: "briefing_jump" } },
      { id: "briefing_jump", type: "jump", destination: { blockId: "shift_end" } },
      { id: "shift_end", type: "text", content: "The rest of the shift is waiting." },
    ],
  }]);

  manager.start("work_shift");
  assert.deepEqual(getState().scene.media, {
    type: "image",
    src: "assets/scenes/work.png",
    alt: "Station",
  });
  manager.continue();
  manager.continue();
  manager.choose("paperwork");

  assert.equal(getState().scene.blockId, "shift_end");
  assert.equal(manager.getView().block.content, "The rest of the shift is waiting.");
  assert.deepEqual(manager.getView().media, {
    type: "image",
    src: "assets/scenes/work.png",
    alt: "Station",
  });
});
test("a keep media block preserves the current media without requiring a new asset", () => {
  const { manager, getState } = createManager([{
    id: "keep_scene_media",
    startBlockId: "show",
    blocks: [
      { id: "show", type: "media", mediaType: "image", src: "assets/scenes/first.png", alt: "First image", next: { blockId: "text" } },
      { id: "text", type: "text", content: "The first image remains.", next: { blockId: "keep" } },
      { id: "keep", type: "media", action: "keep", next: { blockId: "after_keep" } },
      { id: "after_keep", type: "text", content: "Still the same image." },
    ],
  }]);

  const started = manager.start("keep_scene_media");
  assert.equal(started.success, true);
  assert.deepEqual(getState().scene.media, {
    type: "image",
    src: "assets/scenes/first.png",
    alt: "First image",
  });

  manager.continue();
  manager.continue();

  assert.equal(manager.getView().block.id, "after_keep");
  assert.deepEqual(manager.getView().media, {
    type: "image",
    src: "assets/scenes/first.png",
    alt: "First image",
  });
  assert.equal(getState().scene.mediaHidden, false);
});

test("a hide media block also hides media inherited from the scene source", () => {
  const { manager, getState } = createManager([{
    id: "hide_source_media",
    blocks: [
      { id: "hide", type: "media", action: "hide", next: { blockId: "text" } },
      { id: "text", type: "text", content: "No image should remain." },
    ],
  }]);
  const source = {
    type: "activity",
    mainActivityId: "work",
    subActivityId: "paperwork",
    media: { type: "image", src: "assets/scenes/inherited.png", alt: "Inherited" },
  };

  assert.equal(manager.start("hide_source_media", { source }).success, true);
  assert.equal(getState().scene.media, null);
  assert.equal(getState().scene.mediaHidden, true);
  assert.equal(manager.getView().media, null);
});

test("wait-for-continue media blocks pause automatic routing and continue normally", () => {
  const { manager, getState } = createManager([{
    id: "media_scene",
    blocks: [
      { id: "media", type: "media", mediaType: "image", src: "assets/scenes/room.png", waitForContinue: true, next: { blockId: "text" } },
      { id: "text", type: "text", content: "The scene continues." },
    ],
  }]);

  const started = manager.start("media_scene");
  assert.equal(started.success, true);
  assert.equal(getState().scene.blockId, "media");
  assert.equal(getState().scene.active, true);
  assert.equal(manager.getView().media.src, "assets/scenes/room.png");

  const continued = manager.continue();
  assert.equal(continued.success, true);
  assert.equal(getState().scene.blockId, "text");
  assert.equal(manager.getView().block.content, "The scene continues.");
});

test("text blocks with an explicit null destination finish instead of falling through", () => {
  const { manager, getState } = createManager([{
    id: "stopped_scene",
    blocks: [
      { id: "first", type: "text", content: "This is the end of this branch.", next: null },
      { id: "must_not_run", type: "text", content: "This must never appear." },
    ],
  }]);

  manager.start("stopped_scene");
  const result = manager.continue();
  assert.equal(result.completed, true);
  assert.equal(getState().scene.active, false);
  assert.equal(getState().scene.blockId, "first");
});
test("records every scene visited through cross-scene jumps for repeatability history", () => {
  const { manager, getState } = createManager([
    { id: "root", blocks: [{ id: "jump", type: "jump", destination: { sceneId: "follow_up" } }] },
    { id: "follow_up", blocks: [{ id: "finish", type: "text", content: "Follow-up scene." }] },
  ]);

  const started = manager.start("root");
  assert.equal(started.success, true);
  assert.deepEqual(getState().scene.visitedSceneIds, ["root", "follow_up"]);
  assert.equal(getState().scene.sceneId, "follow_up");

  const finished = manager.continue();
  assert.equal(finished.completed, true);
  assert.deepEqual(getState().scene.history.at(-1).visitedSceneIds, ["root", "follow_up"]);
  assert.equal(getState().scene.history.at(-1).sceneId, "root");
});

test("keeps legacy active sessions compatible when recording visited scenes", () => {
  const { manager, getState, setSceneState } = createManager([
    { id: "root", blocks: [{ id: "jump", type: "jump", destination: { sceneId: "follow_up" } }] },
    { id: "follow_up", blocks: [{ id: "finish", type: "end" }] },
  ]);
  manager.start("root");
  const session = getState().scene;
  delete session.visitedSceneIds;
  setSceneState(session);

  manager.moveTo({ sceneId: "follow_up" });
  assert.deepEqual(getState().scene.visitedSceneIds, ["root", "follow_up"]);
});
test("does not record a choice when its destination becomes invalid", () => {
  const scene = { id: "choice_scene", blocks: [
    { id: "choice", type: "choice", choices: [{ id: "go", text: "Go", destination: { blockId: "target" } }] },
    { id: "target", type: "end" },
  ] };
  const { manager, getState } = createManager([scene]);
  manager.start("choice_scene");
  scene.blocks[0].choices[0].destination = { blockId: "deleted" };

  const result = manager.choose("go");
  assert.equal(result.completed, false);
  assert.equal(getState().scene.choices.length, 0);
  assert.equal(getState().scene.history.at(-1).choices.length, 0);
});

test("does not persist a check result when its destination becomes invalid", () => {
  const scene = { id: "check_scene", blocks: [
    { id: "check", type: "check", check: {
      attributeId: "strength", difficulty: 10,
      successNext: { blockId: "success" }, failureNext: { blockId: "failure" },
    } },
    { id: "success", type: "end" },
    { id: "failure", type: "end" },
  ] };
  const { manager, getState } = createManager([scene]);
  manager.resolveCheck = () => ({ success: true, roll: 20, target: 60, outcome: "success" });
  manager.start("check_scene");
  scene.blocks[0].check.successNext = { blockId: "deleted" };

  const result = manager.resolveCurrentCheck();
  assert.equal(result.completed, false);
  assert.equal(getState().scene.lastCheckResult, null);
  assert.equal(getState().scene.history.at(-1).choices.length, 0);
});

test("preserves every resolved D100 check in the scene history", () => {
  const { manager, getState } = createManager([{
    id: "checked_scene",
    blocks: [
      { id: "first_check", type: "check", check: {
        attributeId: "strength", difficulty: 10,
        successNext: { blockId: "second_check" },
        failureNext: { blockId: "second_check" },
      } },
      { id: "second_check", type: "check", check: {
        attributeId: "agility", difficulty: 20,
        successNext: { blockId: "finish" },
        failureNext: { blockId: "finish" },
      } },
      { id: "finish", type: "end" },
    ],
  }]);
  const results = [
    { success: true, roll: 18, target: 60, outcome: "success" },
    { success: false, roll: 82, target: 45, outcome: "failure" },
  ];
  manager.resolveCheck = () => results.shift();

  manager.start("checked_scene");
  manager.resolveCurrentCheck();
  manager.resolveCurrentCheck();

  assert.equal(getState().scene.active, false);
  assert.deepEqual(getState().scene.history.at(-1).checks, [
    { sceneId: "checked_scene", blockId: "first_check", result: { success: true, roll: 18, target: 60, outcome: "success" }, at: { day: 1, periodIndex: 0 } },
    { sceneId: "checked_scene", blockId: "second_check", result: { success: false, roll: 82, target: 45, outcome: "failure" }, at: { day: 1, periodIndex: 0 } },
  ]);
});

test("does not add an invalid D100 destination to the scene check history", () => {
  const scene = { id: "checked_scene", blocks: [
    { id: "check", type: "check", check: {
      attributeId: "strength", difficulty: 10,
      successNext: { blockId: "success" }, failureNext: { blockId: "failure" },
    } },
    { id: "success", type: "end" },
    { id: "failure", type: "end" },
  ] };
  const { manager, getState } = createManager([scene]);
  manager.resolveCheck = () => ({ success: true, roll: 20, target: 60, outcome: "success" });
  manager.start("checked_scene");
  scene.blocks[0].check.successNext = { blockId: "deleted" };

  manager.resolveCurrentCheck();

  assert.equal(getState().scene.checks.length, 0);
  assert.deepEqual(getState().scene.history.at(-1).checks, []);
});

test("rejects invalid initial scene variables before starting a session", () => {
  const { manager, getState } = createManager([{
    id: "scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);

  const result = manager.start("scene", {
    initialVariables: { valid: true, invalid: Number.NaN },
  });

  assert.equal(result.success, false);
  assert.match(result.message, /initial variables/i);
  assert.equal(getState().scene.active, false);
});

test("rejects non-primitive scene variable effects before applying game effects", () => {
  let appliedEffects = 0;
  const { manager, getState } = createManager([{
    id: "scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);
  manager.applyEffects = () => {
    appliedEffects += 1;
    return { success: true, notifications: [] };
  };
  manager.start("scene");

  const result = manager.applySceneEffects([
    { type: "money", target: "money", value: 5 },
    { type: "sceneVariable", key: "invalid", value: { nested: true } },
  ]);

  assert.equal(result.success, false);
  assert.equal(appliedEffects, 0);
  assert.deepEqual(getState().scene.variables, {});
});

test("accepts finite primitive values in scene variables", () => {
  const { manager, getState } = createManager([{
    id: "scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);
  manager.start("scene", { initialVariables: { count: 2, ready: true, label: "ok" } });

  const result = manager.applySceneEffects([{
    type: "sceneVariable",
    key: "count",
    value: 3,
  }]);

  assert.equal(result.success, true);
  assert.deepEqual(getState().scene.variables, { count: 3, ready: true, label: "ok" });
});
test("rejects initial scene variables with empty keys", () => {
  const { manager, getState } = createManager([{
    id: "scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);

  const result = manager.start("scene", { initialVariables: { " ": true } });

  assert.equal(result.success, false);
  assert.equal(getState().scene.active, false);
});
test("records a scene only once when navigation reaches its cumulative step limit", () => {
  const { manager, getState, setSceneState, emittedEvents } = createManager([{
    id: "limited_scene",
    blocks: [
      { id: "first", type: "text", content: "First" },
      { id: "second", type: "text", content: "Second" },
    ],
  }]);

  manager.start("limited_scene");
  setSceneState({ ...getState().scene, stepCount: 1000 });

  const result = manager.continue();

  assert.equal(result.success, false);
  assert.equal(result.completed, false);
  assert.match(result.message, /safety limit/i);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(getState().scene.active, false);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:completed").length, 0);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:failed").length, 1);
});
test("uses the content registry activity collections when validating scene sources", () => {
  const { manager, getState } = createManager(
    [{ id: "scene", blocks: [{ id: "start", type: "text", content: "Hello" }] }],
    {
      activities: {
        mainActivities: [{ id: "work", subActivityIds: ["paperwork"] }],
        subActivities: [{ id: "paperwork" }],
      },
      npcs: [],
      quests: [],
    },
  );

  const result = manager.start("scene", {
    source: { type: "activity", mainActivityId: "work", subActivityId: "paperwork" },
  });

  assert.equal(result.success, true);
  assert.equal(getState().scene.active, true);
});

test("validates NPC, activity and quest sources before starting a scene", () => {
  const collections = {
    npcs: [{ id: "maya" }],
    activities: {
      mainActivities: [{ id: "work", subActivityIds: ["paperwork"] }],
      subActivities: [
        { id: "paperwork" },
        { id: "briefing" },
      ],
    },
    quests: [{ id: "intro_quest", stages: [{ id: "meet_contact" }] }],
  };
  const scene = [{ id: "scene", blocks: [{ id: "start", type: "text", content: "Hello" }] }];
  const { manager, getState } = createManager(scene, collections);
  assert.equal(manager.start("scene", { source: { type: "npc", npcId: "maya" } }).success, true);
  manager.end();
  assert.equal(manager.start("scene", { source: { type: "npc", npcId: "missing" } }).success, false);
  assert.equal(getState().scene.active, false);
  assert.equal(manager.start("scene", { source: { type: "activity", mainActivityId: "work", subActivityId: "paperwork" } }).success, true);
  manager.end();
  assert.equal(manager.start("scene", { source: { type: "activity", mainActivityId: "work", subActivityId: "briefing" } }).success, false);
  assert.equal(manager.start("scene", { source: { type: "quest", questId: "intro_quest", stageId: "meet_contact" } }).success, true);
  manager.end();
  assert.equal(manager.start("scene", { source: { type: "quest", questId: "intro_quest", stageId: "missing" } }).success, false);
});

test("rejects non-function scene completion callbacks before changing state", () => {
  const { manager, getState } = createManager([{ id: "scene", blocks: [{ id: "start", type: "text", content: "Hello" }] }]);
  const result = manager.start("scene", { onComplete: true });
  assert.equal(result.success, false);
  assert.match(result.message, /callback must be a function/i);
  assert.equal(getState().scene.active, false);
});
test("does not complete or record the same scene session more than once", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "single_completion",
    blocks: [{ id: "text", type: "text", content: "Hello" }],
  }]);
  let callbackCount = 0;
  manager.start("single_completion", { onComplete: () => { callbackCount += 1; } });

  const first = manager.end("Finished.");
  const second = manager.end("Finished again.");

  assert.equal(first.success, true);
  assert.equal(second.success, false);
  assert.match(second.message, /no scene is currently active/i);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(callbackCount, 1);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:completed").length, 1);
});

test("does not emit cancellation after a scene has already completed", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "complete_then_cancel",
    blocks: [{ id: "text", type: "text", content: "Hello" }],
  }]);
  manager.start("complete_then_cancel");
  manager.end();

  const cancelled = manager.cancel();

  assert.equal(cancelled.success, false);
  assert.match(cancelled.message, /no scene is currently active/i);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:cancelled").length, 0);
});
test("rejects scene variable batches outside an active scene before applying game effects", () => {
  let appliedEffects = 0;
  const { manager, getState } = createManager([{
    id: "scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);
  manager.applyEffects = () => {
    appliedEffects += 1;
    return { success: true, notifications: [] };
  };

  const result = manager.applySceneEffects([
    { type: "money", target: "money", value: 5 },
    { type: "sceneVariable", key: "outside", value: true },
  ]);

  assert.equal(result.success, false);
  assert.match(result.message, /active scene/i);
  assert.equal(appliedEffects, 0);
  assert.deepEqual(getState().scene.variables, undefined);
});

test("records each scene visited once per successfully completed session", () => {
  const { manager, getState } = createManager([
    { id: "root", blocks: [{ id: "jump", type: "jump", destination: { sceneId: "follow_up" } }] },
    { id: "follow_up", blocks: [{ id: "finish", type: "end" }] },
  ]);
  manager.start("root");
  manager.continue();
  assert.deepEqual(getState().sceneVisits, { root: 1, follow_up: 1 });
  assert.deepEqual(getState().scene.history.at(-1).visitedSceneIds, ["root", "follow_up"]);
});

test("does not count scenes from cancelled or failed sessions", () => {
  const { manager, getState } = createManager([
    { id: "cancelled", blocks: [{ id: "start", type: "text", content: "Stop" }] },
    { id: "broken", blocks: [{ id: "start", type: "jump", destination: { sceneId: "missing" } }] },
  ]);
  manager.start("cancelled");
  manager.cancel();
  manager.start("broken");
  assert.deepEqual(getState().sceneVisits, {});
});


test("stores complete calendar timestamps at scene completion", () => {
  const { manager, getState, setGameState } = createManager([{
    id: "dated_scene",
    blocks: [{ id: "start", type: "text", content: "Hello" }],
  }]);
  manager.start("dated_scene");
  const startedAt = getState().scene.startedAt;
  setGameState({
    ...getState(),
    time: {
      day: 113,
      periodIndex: 1,
      periodName: "Day",
      periodDurationMinutes: 180,
      minutesConsumed: 35,
      minutesRemaining: 145,
      date: { year: 2, season: "spring", dayOfSeason: 1 },
      weekdayIndex: 0,
      weekdayName: "Monday",
    },
  });
  manager.end();
  const entry = getState().scene.history.at(-1);
  assert.deepEqual(entry.startedAt, startedAt);
  assert.deepEqual(entry.endedAt.date, { year: 2, season: "spring", dayOfSeason: 1 });
  assert.equal(entry.endedAt.minutesConsumed, 35);
  assert.equal(entry.endedAt.weekdayName, "Monday");
});


test("emits timestamped scene choice events with their original source", () => {
  const { manager, emittedEvents } = createManager([{
    id: "choice_event_scene",
    blocks: [
      { id: "decision", type: "choice", choices: [
        { id: "accept", text: "Accept", destination: { blockId: "end" } },
      ] },
      { id: "end", type: "end" },
    ],
  }]);
  const source = { type: "npc", npcId: "npc_maya" };
  manager.start("choice_event_scene", { source });
  manager.choose("accept");

  const event = emittedEvents.find((entry) => entry.type === "scene:choice-selected");
  assert.deepEqual(event.payload, {
    sceneId: "choice_event_scene",
    blockId: "decision",
    choiceId: "accept",
    source,
    npcId: "npc_maya",
    at: { day: 1, periodIndex: 0 },
  });
});

test("emits timestamped scene check events before navigating away from the check", () => {
  const { manager, emittedEvents } = createManager([{
    id: "check_event_scene",
    blocks: [
      { id: "skill_check", type: "check", check: {
        attributeId: "strength",
        difficulty: 10,
        successNext: { blockId: "success" },
        failureNext: { blockId: "failure" },
      } },
      { id: "success", type: "text", content: "Success" },
      { id: "failure", type: "text", content: "Failure" },
    ],
  }]);
  const source = { type: "npc", npcId: "npc_maya" };
  manager.start("check_event_scene", { source });
  const result = manager.resolveCurrentCheck();

  assert.equal(result.success, true);
  const event = emittedEvents.find((entry) => entry.type === "scene:check-resolved");
  assert.deepEqual(event.payload, {
    sceneId: "check_event_scene",
    blockId: "skill_check",
    result: { success: true },
    source,
    npcId: "npc_maya",
    at: { day: 1, periodIndex: 0 },
  });
  assert.equal(manager.getView().block.id, "success");
});

test("keeps a completed scene successful when its completion callback throws", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "callback_failure",
    blocks: [{ id: "text", type: "text", content: "Hello" }],
  }]);
  manager.start("callback_failure", {
    onComplete: () => { throw new Error("downstream callback failed"); },
  });

  const result = manager.end("Finished.");

  assert.equal(result.success, true);
  assert.equal(result.completed, true);
  assert.equal(result.active, false);
  assert.equal(result.callbackError, "downstream callback failed");
  assert.equal(getState().scene.active, false);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:completed").length, 1);
  assert.equal(manager.end().success, false);
});
test("turns thrown game-effect errors into a failed scene without leaving it active", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "throwing_effect",
    blocks: [
      { id: "entry", type: "text", content: "Start" },
      { id: "effect", type: "effect", effects: [{ type: "money", target: "money", value: 5 }] },
      { id: "after", type: "text", content: "After" },
    ],
  }]);
  manager.applyEffects = () => { throw new Error("effect engine unavailable"); };
  manager.start("throwing_effect");
  const result = manager.continue();
  assert.equal(result.success, false);
  assert.equal(result.completed, false);
  assert.equal(result.active, false);
  assert.match(result.message, /effect engine unavailable/i);
  assert.equal(getState().scene.active, false);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:failed").length, 1);
});
test("keeps scene completion and callback intact when an event listener throws", () => {
  const { manager, getState, emittedEvents } = createManager([{
    id: "listener_failure",
    blocks: [{ id: "text", type: "text", content: "Hello" }],
  }]);
  let callbackCount = 0;
  manager.events.emitSafely = (type, payload) => {
    emittedEvents.push({ type, payload });
    return [new Error("completion listener failed")];
  };
  manager.start("listener_failure", { onComplete: () => { callbackCount += 1; } });
  const result = manager.end("Finished.");
  assert.equal(result.success, true);
  assert.equal(result.active, false);
  assert.deepEqual(result.eventErrors, ["completion listener failed"]);
  assert.equal(callbackCount, 1);
  assert.equal(getState().scene.history.length, 1);
  assert.equal(emittedEvents.filter((event) => event.type === "scene:completed").length, 1);
});
test("continues starting a scene when a started-event listener throws", () => {
  const { manager, getState } = createManager([{ id: "listener_failure_on_start", blocks: [{ id: "text", type: "text", content: "Hello" }] }]);
  manager.events.emitSafely = (type) => { if (type === "scene:started") throw new Error("started listener failed"); return []; };
  const result = manager.start("listener_failure_on_start");
  assert.equal(result.success, true);
  assert.equal(result.active, true);
  assert.equal(getState().scene.active, true);
});

test("continues scene navigation when a block-changed listener throws", () => {
  const { manager, getState } = createManager([{ id: "listener_failure_on_navigation", blocks: [{ id: "first", type: "text", content: "First" }, { id: "second", type: "text", content: "Second" }] }]);
  manager.events.emitSafely = (type) => { if (type === "scene:block-changed") throw new Error("block listener failed"); return []; };
  manager.start("listener_failure_on_navigation");
  const result = manager.continue();
  assert.equal(result.success, true);
  assert.equal(manager.getView().block.id, "second");
  assert.equal(getState().scene.active, true);
});
test("starts the work shift scene on its first text block after automatic media", () => {
  const { manager, getState } = createManager([{
    id: "scene_work_shift",
    title: "A Day at the Station",
    startBlockId: "work_arrival_media",
    blocks: [
      { id: "work_arrival_media", type: "media", mediaType: "image", src: "assets/scenes/test/scene_frame.svg", alt: "The city waking up in the early morning", waitForContinue: false },
      { id: "work_arrival_intro", type: "text", content: "Another shift begins.", speaker: "Narration" },
      { id: "work_station_intro", type: "text", content: "Inside, the station is already busy.", speaker: "Narration" },
      { id: "work_shift_choice", type: "choice", choices: [
        { id: "work_start_paperwork", text: "Start with the paperwork.", destination: { blockId: "work_paperwork" } },
        { id: "work_check_briefing", text: "Check the latest briefing first.", destination: { blockId: "work_briefing" } },
      ] },
      { id: "work_paperwork", type: "text", content: "You settle behind your desk.", speaker: "Narration" },
      { id: "jump_11", type: "jump", destination: { blockId: "work_shift_end" } },
      { id: "work_briefing", type: "text", content: "You head over to the briefing board.", speaker: "Narration" },
      { id: "work_check_briefing_effect", type: "effect", effects: [{ type: "attribute", target: "perception", value: 1 }], effectSource: {} },
      { id: "jump_11_copy", type: "jump", destination: { blockId: "work_shift_end" } },
      { id: "work_shift_end", type: "text", content: "You settle into your duties.", speaker: "Narration" },
      { id: "end_13", type: "end" },
    ],
  }]);

  const started = manager.start("scene_work_shift");
  assert.equal(started.success, true);
  assert.equal(started.active, true);
  assert.equal(started.view.block.id, "work_arrival_intro");
  assert.equal(getState().scene.media.src, "assets/scenes/test/scene_frame.svg");

  manager.continue();
  manager.continue();
  assert.equal(manager.getView().block.id, "work_shift_choice");
  const selected = manager.choose("work_start_paperwork");
  assert.equal(selected.success, true);
  assert.equal(manager.getView().block.id, "work_paperwork");
  manager.continue();
  assert.equal(manager.getView().block.id, "work_shift_end");
});
