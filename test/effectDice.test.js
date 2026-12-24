import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { DiceManager } from "../src/engine/DiceManager.js";

async function createStartedGame(random = () => 0.5) {
  const game = new Game({ random });
  await game.initialize();

  const draft = game.getCharacterCreationDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  for (const attributeId of game.characterCreation.ATTRIBUTE_IDS.slice(0, 3)) {
    draft.attributes[attributeId] += 1;
  }
  game.createCharacter(draft);

  return game;
}

function temporaryAttributeEffect(value, stacking = "stack", days = 2) {
  return {
    type: "attribute_modifier",
    target: "strength",
    value,
    duration: { type: "temporary", days },
    stacking,
  };
}

test("instant stat and money effects apply through EffectManager", async () => {
  const game = await createStartedGame();
  const mood = game.applyEffects([
    {
      type: "stat",
      target: "mood",
      value: 15,
      duration: { type: "instant" },
    },
  ]);
  const money = game.applyEffects([
    {
      type: "money",
      target: "money",
      value: -20,
      duration: { type: "instant" },
    },
  ]);

  assert.equal(game.getSnapshot().player.mood, 65);
  assert.equal(game.getSnapshot().money, 230);
  assert.match(mood.notifications[0], /\+15 Mood/);
  assert.match(money.notifications[0], /-20 Money/);
});

test("permanent attribute effects update base and effective values", async () => {
  const game = await createStartedGame();
  game.applyEffects([
    {
      type: "attribute",
      target: "strength",
      value: 3,
      duration: { type: "permanent" },
    },
  ]);

  const player = game.getSnapshot().player;
  assert.equal(player.baseAttributes.strength, 9);
  assert.equal(player.attributes.strength, 9);
});

test("permanent modifiers remain active until explicitly removed", async () => {
  const game = await createStartedGame();
  const result = game.applyEffects([
    {
      type: "attribute_modifier",
      target: "strength",
      value: 3,
      duration: { type: "permanent" },
    },
  ]);
  const instanceId = result.applied[0].instanceId;
  assert.equal(game.getSnapshot().player.attributes.strength, 9);

  const removed = game.effectManager.remove(instanceId);
  assert.equal(removed.success, true);
  assert.equal(game.getSnapshot().player.attributes.strength, 6);
});

test("temporary attribute modifiers expire on the game calendar without undoing base changes", async () => {
  const game = await createStartedGame();
  let expirationNotification;
  game.events.subscribe("effect:expired", ({ notification }) => {
    expirationNotification = notification;
  });
  const temporary = game.applyEffects([temporaryAttributeEffect(5)]);
  const instanceId = temporary.applied[0].instanceId;
  assert.equal(game.getSnapshot().player.attributes.strength, 10);
  assert.deepEqual(game.getSnapshot().activeEffects[0].expiresAt, {
    day: 3,
    periodIndex: 0,
  });

  game.applyEffects([
    {
      type: "attribute",
      target: "strength",
      value: 2,
      duration: { type: "permanent" },
    },
  ]);
  game.passTime();
  game.passTime();
  assert.equal(game.getSnapshot().player.attributes.strength, 10);

  game.passTime();
  game.passTime();
  game.passTime();
  game.passTime();
  game.passTime();
  game.passTime();

  const snapshot = game.getSnapshot();
  assert.equal(snapshot.time.day, 3);
  assert.equal(snapshot.time.periodName, "Morning");
  assert.equal(snapshot.player.baseAttributes.strength, 8);
  assert.equal(snapshot.player.attributes.strength, 8);
  assert.equal(snapshot.activeEffects.some((effect) => effect.id === instanceId), false);
  assert.match(expirationNotification, /Strength modifier expired/);
});

test("all configured modifier stacking modes behave as declared", async () => {
  const stackGame = await createStartedGame();
  const stacked = stackGame.applyEffects([
    temporaryAttributeEffect(2, "stack"),
    temporaryAttributeEffect(3, "stack"),
  ]);
  assert.equal(stackGame.getSnapshot().player.attributes.strength, 10);
  stackGame.effectManager.remove(stacked.applied[0].instanceId);
  assert.equal(stackGame.getSnapshot().player.attributes.strength, 9);
  assert.equal(stackGame.getSnapshot().activeEffects.length, 1);

  const refreshGame = await createStartedGame();
  const firstRefresh = refreshGame.applyEffects([
    temporaryAttributeEffect(5, "refresh", 3),
  ]);
  refreshGame.passTime();
  const refreshed = refreshGame.applyEffects([
    temporaryAttributeEffect(2, "refresh", 1),
  ]);
  assert.equal(refreshed.applied[0].instanceId, firstRefresh.applied[0].instanceId);
  assert.equal(refreshGame.getSnapshot().activeEffects.length, 1);
  assert.equal(refreshGame.getSnapshot().player.attributes.strength, 8);
  assert.deepEqual(refreshGame.getSnapshot().activeEffects[0].expiresAt, {
    day: 2,
    periodIndex: 1,
  });

  const replaceGame = await createStartedGame();
  replaceGame.applyEffects([temporaryAttributeEffect(5, "replace")]);
  replaceGame.applyEffects([temporaryAttributeEffect(3, "replace")]);
  assert.equal(replaceGame.getSnapshot().activeEffects.length, 1);
  assert.equal(replaceGame.getSnapshot().player.attributes.strength, 9);

  const ignoreGame = await createStartedGame();
  ignoreGame.applyEffects([temporaryAttributeEffect(5, "ignore")]);
  const ignored = ignoreGame.applyEffects([
    temporaryAttributeEffect(3, "ignore"),
  ]);
  assert.equal(ignoreGame.getSnapshot().activeEffects.length, 1);
  assert.equal(ignoreGame.getSnapshot().player.attributes.strength, 10);
  assert.equal(ignored.ignored.length, 1);

  const relationshipGame = await createStartedGame();
  const relationshipEffect = {
    type: "relationship_modifier",
    target: { characterId: "character_test", metric: "trust" },
    value: 1,
    duration: { type: "temporary", days: 1 },
    stacking: "ignore",
  };
  relationshipGame.applyEffects([relationshipEffect]);
  const ignoredRelationship = relationshipGame.applyEffects([
    relationshipEffect,
  ]);
  assert.equal(ignoredRelationship.ignored.length, 1);
});

test("effect removal is safe and does not reverse unrelated attribute changes", async () => {
  const game = await createStartedGame();
  const applied = game.applyEffects([temporaryAttributeEffect(4, "stack")]);
  game.applyEffects([
    {
      type: "attribute",
      target: "strength",
      value: 2,
      duration: { type: "permanent" },
    },
  ]);
  const removed = game.effectManager.remove(applied.applied[0].instanceId);

  assert.equal(removed.success, true);
  assert.equal(game.getSnapshot().player.baseAttributes.strength, 8);
  assert.equal(game.getSnapshot().player.attributes.strength, 8);
  assert.equal(game.effectManager.remove(applied.applied[0].instanceId).success, false);
});

test("skill, story flag, numeric variable, and relationship effects share one API", async () => {
  const game = await createStartedGame();
  game.applyEffects([
    {
      type: "story_flag",
      target: "flag_old_note",
      value: true,
      duration: { type: "permanent" },
    },
    {
      type: "remove_story_flag",
      target: "flag_old_note",
      duration: { type: "instant" },
    },
    {
      type: "skill",
      target: "observation",
      value: 2,
      duration: { type: "permanent" },
    },
    {
      type: "game_variable",
      target: "clue_count",
      value: 1,
      operation: "add",
      duration: { type: "instant" },
    },
    {
      type: "relationship",
      target: { characterId: "character_test", metric: "trust" },
      value: 5,
      duration: { type: "permanent" },
    },
    {
      type: "relationship_modifier",
      target: { characterId: "character_test", metric: "trust" },
      value: 2,
      duration: { type: "temporary", days: 1 },
    },
  ]);

  const state = game.getSnapshot();
  assert.equal(state.storyFlags.flag_old_note, undefined);
  assert.equal(state.player.skills.observation, 2);
  assert.equal(state.gameVariables.clue_count, 1);
  assert.equal(state.relationships.character_test.trust, 7);
  for (let period = 0; period < 4; period += 1) {
    game.passTime();
  }
  assert.equal(game.getSnapshot().relationships.character_test.trust, 5);
});

test("effects are validated and applied atomically", async () => {
  const game = await createStartedGame();
  const initialMoney = game.getSnapshot().money;

  const invalidBalance = game.applyEffects([
    {
      type: "money",
      target: "money",
      value: 10,
    },
    {
      type: "money",
      target: "money",
      value: -1000,
    },
  ]);
  assert.equal(invalidBalance.success, false);
  assert.match(invalidBalance.message, /below zero/);
  assert.equal(game.getSnapshot().money, initialMoney);
  assert.throws(
    () => game.applyEffects([{ type: "custom_javascript", target: "x", value: 1 }]),
    /Unsupported effect type/,
  );
});

test("D100 resolves success, failure, criticals, and clamped targets", async () => {
  const successGame = await createStartedGame(() => 0.54);
  successGame.applyEffects([
    {
      type: "skill",
      target: "observation",
      value: 5,
      duration: { type: "permanent" },
    },
    {
      type: "attribute_modifier",
      target: "perception",
      value: 2,
      duration: { type: "temporary", days: 1 },
    },
    {
      type: "skill_modifier",
      target: "observation",
      value: 2,
      duration: { type: "temporary", days: 1 },
    },
  ]);
  const success = successGame.performCheck({
    attributeId: "perception",
    skillId: "observation",
    difficulty: 14,
    modifiers: [{ id: "steady_light", value: 5 }],
  });
  assert.equal(success.roll, 55);
  assert.equal(success.target, 68);
  assert.equal(success.outcome, "success");
  assert.equal(success.success, true);
  assert.equal(success.modifiers.skill.effective, 7);
  assert.equal(success.modifiers.skill.effects.length, 1);
  assert.equal(success.modifiers.attribute.base, 50);
  assert.equal(success.modifiers.attribute.effective, 70);
  assert.equal(success.modifiers.attribute.effects.length, 1);

  const failureGame = await createStartedGame(() => 0.55);
  const failure = failureGame.performCheck({
    attributeId: "perception",
    difficulty: 5,
  });
  assert.equal(failure.roll, 56);
  assert.equal(failure.target, 45);
  assert.equal(failure.outcome, "failure");
  assert.equal(failure.success, false);

  const criticalSuccessGame = await createStartedGame(() => 0.02);
  const criticalSuccess = criticalSuccessGame.performCheck({
    attributeId: "perception",
    difficulty: 0,
  });
  assert.equal(criticalSuccess.roll, 3);
  assert.equal(criticalSuccess.outcome, "critical_success");
  assert.equal(criticalSuccess.success, true);

  const criticalFailureGame = await createStartedGame(() => 0.95);
  const criticalFailure = criticalFailureGame.performCheck({
    attributeId: "perception",
    difficulty: 0,
  });
  assert.equal(criticalFailure.roll, 96);
  assert.equal(criticalFailure.outcome, "critical_failure");
  assert.equal(criticalFailure.success, false);

  const lowTarget = failureGame.performCheck({
    attributeId: "perception",
    difficulty: 1000,
  });
  const highTarget = failureGame.performCheck({
    attributeId: "perception",
    skillBonus: 1000,
  });
  assert.equal(lowTarget.target, 5);
  assert.equal(highTarget.target, 95);
});

test("critical thresholds do not override the underlying success condition", async () => {
  const game = await createStartedGame();
  const state = () => game.getSnapshot();
  const failureAtCriticalBand = new DiceManager({
    getGameState: state,
    random: () => 0.06,
    rules: {
      minimumTarget: 5,
      maximumTarget: 95,
      criticalSuccessMaximum: 10,
      criticalFailureMinimum: 90,
    },
  }).resolve({
    attributeId: "perception",
    difficulty: 1000,
  });
  const successAtCriticalFailureBand = new DiceManager({
    getGameState: state,
    random: () => 0.91,
    rules: {
      minimumTarget: 5,
      maximumTarget: 95,
      criticalSuccessMaximum: 10,
      criticalFailureMinimum: 90,
    },
  }).resolve({
    attributeId: "perception",
    skillBonus: 1000,
  });

  assert.equal(failureAtCriticalBand.roll, 7);
  assert.equal(failureAtCriticalBand.outcome, "failure");
  assert.equal(successAtCriticalFailureBand.roll, 92);
  assert.equal(successAtCriticalFailureBand.outcome, "success");
});

test("scene choices can trigger reusable D100 checks and branch on the result", async () => {
  const successGame = await createStartedGame(() => 0.02);
  successGame.launchScene("scene_d100_check_demo");
  successGame.continueScene();
  const success = successGame.chooseSceneOption("check_inspect_mark");
  assert.equal(success.checkResult.outcome, "critical_success");
  assert.equal(successGame.getSceneView().block.id, "check_success");

  const failureGame = await createStartedGame(() => 0.99);
  failureGame.launchScene("scene_d100_check_demo");
  failureGame.continueScene();
  const failure = failureGame.chooseSceneOption("check_inspect_mark");
  assert.equal(failure.checkResult.outcome, "critical_failure");
  assert.equal(failureGame.getSceneView().block.id, "check_failure");
});

test("the test activity demonstrates a scene check and returns to the activity", async () => {
  const game = await createStartedGame(() => 0.02);
  game.selectMainActivity("activity_stay_home");
  const initialTime = game.getSnapshot().time.minutesConsumed;

  const started = game.performSubActivity("sub_activity_practice_observation");
  assert.equal(started.sceneStarted, true);
  game.continueScene();
  const result = game.chooseSceneOption("check_inspect_mark");
  assert.equal(result.checkResult.outcome, "critical_success");
  assert.equal(game.getSceneView().block.id, "check_success");

  game.continueScene();
  const state = game.getSnapshot();
  assert.equal(state.scene.active, false);
  assert.equal(state.activity.pendingSubActivityId, null);
  assert.equal(state.time.minutesConsumed, initialTime + 15);
});
