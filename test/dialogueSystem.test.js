import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { convertSaveToLegacyAttributeScale } from "../test-utils/legacySaveHelpers.js";

class MemorySaveStorage {
  constructor() {
    this.values = new Map();
  }

  entries() {
    return [...this.values.entries()].map(([slotId, serialized]) => ({
      slotId,
      serialized,
    }));
  }

  read(slotId) {
    return this.values.get(slotId) ?? null;
  }

  write(slotId, serialized) {
    this.values.set(slotId, serialized);
  }

  delete(slotId) {
    return this.values.delete(slotId);
  }
}

async function createStartedGame({
  random = () => 0,
  storage = new MemorySaveStorage(),
} = {}) {
  const game = new Game({
    random,
    saveStorage: storage,
    autosaveEnabled: false,
  });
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

test("dialogue JSON is validated and compiled into reusable scene graphs", async () => {
  const game = await createStartedGame();
  const dialogues = game.content.getCollection("dialogues");
  assert.deepEqual(game.content.getCollection("dialogueContentErrors"), []);
  assert.equal(dialogues.length, 4);

  const professional = dialogues.find(
    (dialogue) => dialogue.id === "dialogue_maya_professional",
  );
  assert.ok(professional.nodes.some((node) => node.type === "check"));
  assert.ok(
    game.content
      .getCollection("scenes")
      .find(
        (scene) =>
          scene.id === game.content.getDialogueSceneId(professional.id),
      )
      .blocks.some((block) => block.type === "check"),
  );

  const invalid = structuredClone(professional);
  invalid.id = "dialogue_invalid";
  invalid.nodes.find((node) => node.id === "opening").next = "missing_node";
  const result = game.content.validateDialogueDefinitions(
    [invalid],
    game.content.getCollection("npcs"),
    game.content.getCollection("scenes"),
  );
  assert.equal(result.definitions.length, 0);
  assert.match(result.errors[0].message, /unknown node/);
});

test("conversation requires a present NPC and preserves the activity presence", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_go_to_gym");
  const before = game.getSnapshot().activityPresence;

  const rejected = game.startConversation(
    "npc_maya_chen",
    "dialogue_maya_professional",
  );
  assert.equal(rejected.success, false);
  assert.equal(game.getSnapshot().dialogue.active, false);

  const started = game.startConversation(
    "npc_emil_reyes",
    "dialogue_emil_friendly",
  );
  assert.equal(started.success, true);
  assert.equal(game.getDialogueView().npc.name, "Emil Reyes");
  assert.equal(game.getDialogueView().scene.block.type, "text");
  assert.deepEqual(game.getSnapshot().activityPresence, before);
});

test("dialogue choices branch, apply explicit relationship changes once, and can repeat", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_go_to_gym");
  const initial = game.getSnapshot().relationships.npc_emil_reyes;
  game.startConversation("npc_emil_reyes", "dialogue_emil_friendly");
  game.continueScene();
  assert.equal(game.getDialogueView().scene.block.type, "choice");

  game.chooseSceneOption("ask_about_market");
  let state = game.getSnapshot();
  assert.equal(
    state.relationships.npc_emil_reyes.affinity,
    initial.affinity + 2,
  );
  assert.equal(state.relationships.npc_emil_reyes.trust, initial.trust + 1);
  assert.equal(
    state.dialogue.flags.dialogue_emil_friendly.responses.ask_about_market,
    true,
  );
  assert.equal(
    game.getDialogueView().scene.block.id,
    "market_reply",
  );

  game.continueScene();
  game.continueScene();
  assert.equal(game.getDialogueView().scene.block.type, "end");
  game.continueScene();
  assert.equal(game.getSnapshot().dialogue.active, false);
  assert.equal(game.getSnapshot().dialogue.history.length, 1);

  game.startConversation("npc_emil_reyes", "dialogue_emil_friendly");
  assert.equal(game.getDialogueView().scene.block.id, "welcome_back");
  game.continueScene();
  assert.equal(
    game
      .getDialogueView()
      .scene.choices.find((choice) => choice.id === "ask_about_market")
      .available,
    false,
  );
  assert.equal(
    game.getSnapshot().relationships.npc_emil_reyes.affinity,
    initial.affinity + 2,
  );
});

test("professional dialogue resolves D100 checks and applies only the selected branch effects", async () => {
  const storage = new MemorySaveStorage();
  let randomCalls = 0;
  const random = () => {
    randomCalls += 1;
    return 0;
  };
  const game = await createStartedGame({ random, storage });
  game.passTime();
  game.selectMainActivity("activity_go_to_work");
  const initial = game.getSnapshot().relationships.npc_maya_chen;
  game.startConversation("npc_maya_chen", "dialogue_maya_professional");
  game.continueScene();
  game.chooseSceneOption("ask_about_work");
  assert.equal(game.getSnapshot().relationships.npc_maya_chen.respect, initial.respect + 1);

  game.continueScene();
  assert.equal(game.getDialogueView().scene.block.type, "check");
  assert.equal(game.createSave("check_ready_slot").success, true);
  const callsBeforeLoadingCheck = randomCalls;

  const restored = await createStartedGame({ random, storage });
  assert.equal(restored.loadSave("check_ready_slot").success, true);
  assert.equal(randomCalls, callsBeforeLoadingCheck);
  assert.equal(restored.getDialogueView().scene.block.type, "check");

  const result = restored.resolveDialogueCheck();
  assert.equal(randomCalls, callsBeforeLoadingCheck + 1);
  assert.equal(result.checkResult.success, true);
  assert.equal(restored.getDialogueView().scene.block.id, "check_success");
  assert.equal(
    restored.getSnapshot().relationships.npc_maya_chen.trust,
    initial.trust + 1,
  );
  assert.equal(restored.createSave("check_resolved_slot").success, true);
  const callsAtSave = randomCalls;

  const restoredAfterCheck = await createStartedGame({ random, storage });
  assert.equal(
    restoredAfterCheck.loadSave("check_resolved_slot").success,
    true,
  );
  assert.equal(randomCalls, callsAtSave);
  assert.equal(
    restoredAfterCheck.getDialogueView().scene.block.id,
    "check_success",
  );
  assert.equal(
    restoredAfterCheck.getSnapshot().scene.lastCheckResult.roll,
    result.checkResult.roll,
  );
  assert.equal(
    restoredAfterCheck.getSnapshot().relationships.npc_maya_chen.trust,
    initial.trust + 1,
  );
});

test("Pass Time closes an active dialogue without replaying choices or effects", async () => {
  let randomCalls = 0;
  const game = await createStartedGame({
    random: () => {
      randomCalls += 1;
      return 0;
    },
  });
  game.passTime();
  game.selectMainActivity("activity_go_to_work");
  const timeBeforeConversation = game.getSnapshot().time.minutesConsumed;
  game.startConversation("npc_maya_chen", "dialogue_maya_professional");
  assert.equal(
    game.getSnapshot().time.minutesConsumed,
    timeBeforeConversation,
  );
  game.continueScene();
  game.chooseSceneOption("ask_about_work");
  assert.equal(
    game.getSnapshot().time.minutesConsumed,
    timeBeforeConversation,
  );
  const respect = game.getSnapshot().relationships.npc_maya_chen.respect;
  const callsBeforePassingTime = randomCalls;

  const result = game.passTime();
  const state = game.getSnapshot();

  assert.equal(result.success, true);
  assert.equal(state.time.periodName, "Evening");
  assert.equal(state.activity.mainActivityId, null);
  assert.equal(state.dialogue.active, false);
  assert.equal(state.scene.active, false);
  assert.equal(state.dialogue.history.at(-1).completed, true);
  assert.equal(state.dialogue.history.at(-1).choices.length, 1);
  assert.equal(state.relationships.npc_maya_chen.respect, respect);
  assert.equal(randomCalls, callsBeforePassingTime);
});

test("anonymous present NPCs can be approached without revealing their identity", async () => {
  const game = await createStartedGame();
  game.updateNpcRuntimeState("npc_emil_reyes", { known: false });
  game.selectMainActivity("activity_go_to_gym");
  const activityView = game.getActivityView();
  assert.equal(game.getSnapshot().activity.mainActivityId, "activity_go_to_gym");
  assert.equal(activityView.npcPresence.knownNpcs.some((npc) => npc.id === "npc_emil_reyes"), false);
  assert.ok(activityView.npcPresence.unknownPresenceSlots.length > 0);

  const started = game.startConversationAtUnknownSlot(
    activityView.npcPresence.unknownPresenceSlots[0].slot,
  );
  assert.equal(started.success, true);
  assert.equal(game.getDialogueView().npc.name, "Someone unfamiliar");
  assert.equal(game.getDialogueView().npc.portrait, null);
});

test("active conversations save and restore without rerolling or replaying effects", async () => {
  const storage = new MemorySaveStorage();
  let randomCalls = 0;
  const random = () => {
    randomCalls += 1;
    return 0;
  };
  const game = await createStartedGame({ random, storage });
  game.selectMainActivity("activity_go_to_gym");
  game.startConversation("npc_emil_reyes", "dialogue_emil_friendly");
  game.continueScene();
  game.chooseSceneOption("ask_about_market");
  const affinityAfterChoice =
    game.getSnapshot().relationships.npc_emil_reyes.affinity;
  const saved = game.createSave("dialogue_slot");
  assert.equal(saved.success, true);
  const callsAtSave = randomCalls;

  const restored = await createStartedGame({ random, storage });
  assert.equal(restored.loadSave("dialogue_slot").success, true);
  assert.equal(randomCalls, callsAtSave);
  assert.equal(restored.getSnapshot().dialogue.active, true);
  assert.equal(restored.getDialogueView().scene.block.id, "market_reply");
  assert.equal(
    restored.getSnapshot().relationships.npc_emil_reyes.affinity,
    affinityAfterChoice,
  );
  assert.equal(
    restored.getSnapshot().dialogue.previousChoices.length,
    1,
  );

  restored.continueScene();
  restored.continueScene();
  restored.continueScene();
  assert.equal(restored.getSnapshot().dialogue.active, false);
  assert.equal(
    restored.getSnapshot().relationships.npc_emil_reyes.affinity,
    affinityAfterChoice,
  );
});

test("version 3 saves gain dialogue defaults and normalize ordinary busy encounter states", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.selectMainActivity("activity_go_to_gym");
  assert.equal(game.createSave("legacy_v3").success, true);

  const legacyRecord = JSON.parse(storage.read("legacy_v3"));
  legacyRecord.formatVersion = 3;
  convertSaveToLegacyAttributeScale(legacyRecord);
  delete legacyRecord.gameState.dialogue;
  delete legacyRecord.gameState.scene.lastCheckResult;
  legacyRecord.gameState.activityPresence.npcs[0].interactionAvailability =
    "busy";
  legacyRecord.gameState.npcStates.npc_emil_reyes.interactionAvailabilityOverride =
    { status: "busy", expiresAt: null };
  storage.write("legacy_v3", JSON.stringify(legacyRecord));

  const restored = await createStartedGame({ storage });
  const result = restored.loadSave("legacy_v3");
  assert.equal(result.success, true);
  assert.equal(result.save.formatVersion, 6);
  assert.equal(restored.getSnapshot().dialogue.active, false);
  assert.equal(restored.getSnapshot().scene.lastCheckResult, null);
  assert.equal(
    restored.getSnapshot().activityPresence.npcs[0].interactionAvailability,
    "available",
  );
  assert.equal(
    restored.getSnapshot().npcStates.npc_emil_reyes
      .interactionAvailabilityOverride,
    null,
  );
});
