import test from "node:test";
import assert from "node:assert/strict";

import scenes from "../src/data/scenes.json" with { type: "json" };
import { Game } from "../src/engine/Game.js";
import { ContentRegistry } from "../src/systems/ContentRegistry.js";
import { ScenePlayer, renderSceneFooter } from "../src/ui/components/ScenePlayer.js";

async function createStartedGame() {
  const game = new Game();
  await game.initialize();

  const draft = game.getCharacterCreationDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  for (const attributeId of ["endurance", "intelligence", "perception"]) {
    draft.attributes[attributeId] += 1;
  }
  game.createCharacter(draft);

  return game;
}

test("text-only scenes advance in order and notify completion", async () => {
  const game = await createStartedGame();
  let completion;
  game.events.subscribe("scene:completed", (result) => {
    completion = result;
  });

  const start = game.launchScene("scene_text_only");
  assert.equal(start.success, true);
  assert.equal(game.getSceneView().block.type, "text");
  assert.equal(game.getSceneView().block.id, "text_start");

  game.continueScene();
  assert.equal(game.getSceneView().block.id, "text_end");
  game.continueScene();

  assert.equal(game.getSceneView().active, false);
  assert.equal(completion.completed, true);
  assert.equal(completion.rootSceneId, "scene_text_only");
});

test("scene history records the exact block path through a cross-scene jump", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_jump_test");
  game.continueScene();
  const active = game.getSnapshot().scene;
  assert.ok(active.blockHistory.length >= 2);
  assert.equal(active.blockHistory.at(-1).sceneId, active.sceneId);
  assert.equal(active.blockHistory.at(-1).blockId, active.blockId);

  game.continueScene();
  const completed = game.getSnapshot().scene.history.at(-1);
  assert.ok(completed.blockHistory.length >= 3);
  assert.equal(completed.blockHistory[0].sceneId, "scene_jump_test");
});

test("loading an active scene preserves its current block and media", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_image_sequence");
  game.continueScene();

  const before = game.getSceneView();
  assert.equal(before.block.id, "image_02_text");
  assert.equal(before.media.src, "assets/scenes/test/scene_apartment.svg");

  const resumedEvents = [];
  game.events.subscribe("scene:resumed", (view) => resumedEvents.push(view));
  const snapshot = game.getSnapshot();
  game.restoreSnapshot(snapshot);

  const after = game.getSceneView();
  assert.equal(after.active, true);
  assert.equal(after.block.id, before.block.id);
  assert.equal(after.media.src, before.media.src);
  assert.equal(resumedEvents.length, 1);
});

test("media blocks persist, replace, and hide scene media", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_image_sequence");

  let view = game.getSceneView();

  assert.equal(view.block.id, "image_01_text");
  assert.equal(view.media.src, "assets/scenes/test/scene_frame.svg");

  game.continueScene();
  view = game.getSceneView();

  assert.equal(view.block.id, "image_02_text");
  assert.equal(view.media.src, "assets/scenes/test/scene_apartment.svg");

  game.continueScene();
  view = game.getSceneView();

  assert.equal(view.block.id, "image_03_text");
  assert.equal(view.media.src, "assets/scenes/test/scene_detail.svg");

  game.continueScene();

  assert.equal(game.getSceneView().active, false);
});

test("video and mixed media scenes use the unified media block", async () => {
  const game = await createStartedGame();

  game.launchScene("scene_video_only");

  let view = game.getSceneView();

  assert.equal(view.block.id, "breakfast_text");
  assert.equal(view.media.type, "video");
  assert.equal(view.media.controls, true);

  game.continueScene();
  assert.equal(game.getSceneView().active, false);

  game.launchScene("scene_mixed_media");

  view = game.getSceneView();

  assert.equal(view.block.id, "mixed_text");
  assert.equal(view.media.type, "image");

  game.continueScene();
  assert.equal(game.getSceneView().active, false);
});

test("scene journal view handles the split activity collection before any scene has run", async () => {
  const game = await createStartedGame();
  assert.deepEqual(game.getSceneHistoryView(), []);
});

test("scene journal view exposes readable scene titles, decisions, and visit routes", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_jump_test");
  game.continueScene();
  game.continueScene();

  const history = game.getSceneHistoryView();
  assert.equal(history.length, 1);
  assert.equal(history[0].title.length > 0, true);
  assert.equal(history[0].completed, true);
  assert.ok(history[0].visitedScenes.length >= 2);
  assert.equal(history[0].sourceLabel.length > 0, true);
});

test("choices support availability, multiple decisions, and state effects", async () => {
  const game = await createStartedGame();
  const initialMoney = game.getSnapshot().money;
  game.launchScene("scene_choice_test");
  game.continueScene();

  const firstView = game.getSceneView();
  assert.equal(
    firstView.choices.find((choice) => choice.id === "choice_ask").available,
    true,
  );
  assert.equal(
    firstView.choices.find((choice) => choice.id === "choice_locked").available,
    false,
  );

  const rejected = game.chooseSceneOption("choice_locked");
  assert.equal(rejected.success, false);
  assert.equal(game.getSceneView().block.id, "choice_first");

  game.chooseSceneOption("choice_ask");
  let state = game.getSnapshot();
  assert.equal(state.money, initialMoney + 10);
  assert.equal(state.player.attributes.perception, 7);
  assert.equal(state.storyFlags.flag_scene_asked, true);
  assert.equal(state.scene.variables.approach, "question");

  game.continueScene();
  assert.equal(game.getSceneView().block.id, "choice_second");
  game.chooseSceneOption("choice_follow_up");
  assert.equal(game.getSceneView().block.id, "choice_follow_up_end");
  game.continueScene();
  state = game.getSnapshot();
  assert.equal(state.scene.active, false);
  assert.equal(state.scene.choices.length, 2);
});

test("selected scene choices persist and can gate later scenes", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_choice_test");
  game.continueScene();
  game.chooseSceneOption("choice_ask");

  let snapshot = game.getSnapshot();
  assert.equal(snapshot.sceneChoices.scene_choice_test.choice_first, "choice_ask");
  const evaluator = new (await import("../src/systems/ConditionEvaluator.js")).ConditionEvaluator();
  const condition = { path: "sceneChoices.scene_choice_test.choice_first", operator: "eq", value: "choice_ask" };
  assert.equal(evaluator.evaluate(condition, snapshot), true);

  game.restoreSnapshot(snapshot);
  snapshot = game.getSnapshot();
  assert.equal(evaluator.evaluate(condition, snapshot), true);

  const legacySnapshot = structuredClone(snapshot);
  delete legacySnapshot.sceneChoices;
  game.restoreSnapshot(legacySnapshot);
  assert.deepEqual(game.getSnapshot().sceneChoices, {});
});

test("condition blocks evaluate attributes and jumps can target another scene", async () => {
  const game = await createStartedGame();
  game.launchScene("scene_condition_test");
  assert.equal(game.getSceneView().block.id, "condition_success");
  game.continueScene();
  assert.equal(game.getSceneView().active, false);

  game.applyEffects([
    {
      type: "attribute",
      target: "perception",
      value: -5,
      duration: { type: "permanent" },
    },
  ]);
  game.launchScene("scene_condition_test");
  assert.equal(game.getSceneView().block.id, "condition_otherwise");
  game.continueScene();
  assert.equal(game.getSceneView().active, false);

  game.launchScene("scene_local_jump_test");
  game.continueScene();
  assert.equal(game.getSceneView().block.id, "local_jump_target");
  game.continueScene();

  game.launchScene("scene_jump_test");
  game.continueScene();
  const jumpedView = game.getSceneView();
  assert.equal(jumpedView.scene.id, "scene_mixed_media");
  assert.equal(jumpedView.block.id, "mixed_text");
  game.continueScene();

  const finalState = game.getSnapshot().scene;
  assert.equal(finalState.active, false);
  assert.equal(finalState.completed, true);
  assert.equal(finalState.rootSceneId, "scene_jump_test");
  assert.equal(finalState.sceneId, "scene_mixed_media");
});

test("scene navigation detects automatic loops without leaving a scene active", async () => {
  const game = await createStartedGame();
  game.content.getCollection("scenes").push({
    id: "scene_loop_test",
    blocks: [
      {
        id: "loop",
        type: "jump",
        destination: { blockId: "loop" },
      },
    ],
  });

  const result = game.launchScene("scene_loop_test");
  assert.equal(result.success, true);
  assert.equal(result.completed, false);
  assert.equal(game.getSnapshot().scene.active, false);
  assert.match(game.getSnapshot().scene.error, /automatic loop/);
});

test("invalid scene definitions are rejected during content validation", () => {
  const registry = new ContentRegistry();
  const invalidScenes = [
    { id: "scene_missing_asset", blocks: [{ id: "image", type: "image" }] },
    {
      id: "scene_duplicate_blocks",
      blocks: [
        { id: "same", type: "text", content: "One" },
        { id: "same", type: "text", content: "Two" },
      ],
    },
  ];

  for (const invalidScene of invalidScenes) {
    assert.throws(
      () => registry.validateScenes([invalidScene]),
      /scene|block|asset/i,
    );
  }

  assert.doesNotThrow(() => registry.validateScenes(scenes));
});

test("activity scenes defer and apply activity effects once after completion", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_stay_home");
  const initial = game.getSnapshot();

  const start = game.performSubActivity("sub_activity_take_shower");
  assert.equal(start.sceneStarted, true);
  assert.equal(game.getSnapshot().activity.pendingSubActivityId, "sub_activity_take_shower");
  assert.equal(game.getSnapshot().time.minutesConsumed, initial.time.minutesConsumed);
  assert.equal(game.getSnapshot().player.hygiene, initial.player.hygiene);

  const concurrentAction = game.performSubActivity(
    "sub_activity_prepare_breakfast",
  );
  assert.equal(concurrentAction.success, false);
  assert.equal(game.getSnapshot().time.minutesConsumed, 0);

  game.continueScene();
  game.chooseSceneOption("shower_hurry");
  game.continueScene();
  game.continueScene();

  const completed = game.getSnapshot();
  assert.equal(completed.scene.active, false);
  assert.equal(completed.activity.pendingSubActivityId, null);
  assert.equal(completed.time.minutesConsumed, 30);
  assert.equal(completed.player.hygiene, 95);
  assert.equal(completed.player.energy, undefined);
  assert.equal(completed.player.mood, initial.player.mood);
});

test("cancelling an activity scene releases its pending sub-activity without applying it", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_stay_home");
  const initial = game.getSnapshot();
  const start = game.performSubActivity("sub_activity_take_shower");

  assert.equal(start.sceneStarted, true);
  assert.equal(game.getSnapshot().activity.pendingSubActivityId, "sub_activity_take_shower");

  const cancelled = game.sceneManager.cancel("Player left the scene.");
  const state = game.getSnapshot();

  assert.equal(cancelled.cancelled, true);
  assert.equal(state.scene.active, false);
  assert.equal(state.activity.pendingSubActivityId, null);
  assert.equal(state.time.minutesConsumed, initial.time.minutesConsumed);
  assert.equal(state.player.hygiene, initial.player.hygiene);
});

test("scene footer keeps Pass Time available alongside every active block action", () => {
  for (const block of [
    { type: "text" },
    { type: "choice" },
    { type: "check" },
    { type: "media", waitForContinue: true },
    { type: "end" },
  ]) {
    const footer = renderSceneFooter(block, true);
    assert.match(footer, /data-scene-action="pass-time"/);
  }

  assert.doesNotMatch(
    renderSceneFooter({ type: "text" }, false),
    /data-scene-action="pass-time"/,
  );
  assert.match(renderSceneFooter({ type: "text" }, true), /data-scene-action="continue"/);
  assert.match(renderSceneFooter({ type: "choice" }, true), /Choose how to respond/);
  assert.match(renderSceneFooter({ type: "check" }, true), /data-scene-action="check"/);
});


test("failed scenes emit failure events without publishing successful completion", async () => {
  const game = await createStartedGame();
  game.content.registerCollection("scenes", [
    ...game.content.getCollection("scenes"),
    {
      id: "scene_failure_event_test",
      title: "A Scene That Cannot Finish",
      blocks: [
        {
          id: "unaffordable_effect",
          type: "effect",
          effects: [{ type: "money", target: "money", value: -999999 }],
        },
        { id: "end", type: "end" },
      ],
    },
  ]);

  const completedEvents = [];
  const failedEvents = [];
  const domainEvents = [];
  game.events.subscribe("scene:completed", (result) => completedEvents.push(result));
  game.events.subscribe("scene:failed", (result) => failedEvents.push(result));
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type.startsWith("scene.")) domainEvents.push(event.type);
  });

  const result = game.launchScene("scene_failure_event_test");

  assert.equal(result.success, false);
  assert.equal(result.completed, false);
  assert.equal(game.getSnapshot().scene.active, false);
  assert.equal(game.getSnapshot().scene.history.at(-1).completed, false);
  assert.equal(completedEvents.length, 0);
  assert.equal(failedEvents.length, 1);
  assert.deepEqual(domainEvents, ["scene.started", "scene.failed"]);
  assert.deepEqual(game.getSnapshot().sceneVisits, {});
});


test("media keep blocks are valid without a new media asset", () => {
  const registry = new ContentRegistry();
  const scene = {
    id: "scene_keep_media_validation",
    title: "Keep existing media",
    blocks: [
      { id: "keep", type: "media", action: "keep" },
      { id: "end", type: "end" },
    ],
  };

  assert.doesNotThrow(() => registry.validateScenes([scene]));
  assert.throws(() => registry.validateScenes([{
    ...scene,
    id: "scene_keep_media_invalid",
    blocks: [
      { id: "keep", type: "media", action: "keep", src: "assets/scenes/test/scene_frame.svg", mediaType: "image" },
      { id: "end", type: "end" },
    ],
  }]), /keep block.*cannot define media properties/i);
});
