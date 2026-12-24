import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { convertSaveToLegacyAttributeScale } from "../test-utils/legacySaveHelpers.js";
import { SaveSerializer } from "../src/systems/SaveSerializer.js";
import { renderSaveLoadScreen } from "../src/ui/screens/SaveLoadScreen.js";
import { renderGameScreen } from "../src/ui/screens/GameScreen.js";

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

function createClock() {
  let timestamp = Date.UTC(2026, 0, 1);
  return () => {
    const date = new Date(timestamp);
    timestamp += 1000;
    return date;
  };
}

async function createStartedGame({
  storage = new MemorySaveStorage(),
  autosaveEnabled = false,
  idFactory = () => "manual_slot",
  now = createClock(),
} = {}) {
  const game = new Game({
    saveStorage: storage,
    autosaveEnabled,
    idFactory,
    now,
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

test("save slots can be created, overwritten, listed, loaded, and deleted", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  const first = game.createSave("slot_one");
  assert.equal(first.success, true);
  assert.equal(first.save.formatVersion, 6);

  const second = game.createSave("slot_two");
  assert.equal(second.success, true);
  assert.equal(game.createSave("slot_one").success, false);

  game.applyEffects([
    {
      type: "money",
      target: "money",
      value: 30,
      duration: { type: "instant" },
    },
  ]);
  const overwritten = game.overwriteSave("slot_one");
  assert.equal(overwritten.success, true);
  assert.equal(overwritten.save.createdAt, first.save.createdAt);
  assert.notEqual(overwritten.save.lastSavedAt, first.save.lastSavedAt);

  const listed = game.listSaves();
  assert.equal(listed.success, true);
  assert.deepEqual(
    listed.saves.map((save) => save.slotId).sort(),
    ["slot_one", "slot_two"],
  );

  game.applyEffects([
    {
      type: "money",
      target: "money",
      value: 20,
      duration: { type: "instant" },
    },
  ]);
  const loaded = game.loadSave("slot_one");
  assert.equal(loaded.success, true);
  assert.equal(game.getSnapshot().money, 280);

  assert.equal(game.deleteSave("slot_two").success, true);
  assert.equal(game.listSaves().saves.length, 1);
});

test("version 1 saves migrate without losing existing relationship values", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.modifyRelationship(
    "npc_maya_chen",
    { trust: 12 },
    { type: "legacy-save-test" },
  );
  game.createSave("legacy_slot");

  const legacyRecord = JSON.parse(storage.read("legacy_slot"));
  legacyRecord.formatVersion = 1;
  convertSaveToLegacyAttributeScale(legacyRecord);
  delete legacyRecord.gameState.npcStates;
  delete legacyRecord.gameState.relationshipStatuses;
  delete legacyRecord.gameState.relationshipHistory;
  storage.write("legacy_slot", JSON.stringify(legacyRecord));

  const restored = await createStartedGame({ storage });
  const result = restored.loadSave("legacy_slot");
  assert.equal(result.success, true);
  assert.equal(result.save.formatVersion, 6);
  assert.equal(restored.getSnapshot().relationships.npc_maya_chen.trust, 32);
  assert.deepEqual(
    restored.getSnapshot().relationshipStatuses.npc_maya_chen,
    ["colleague"],
  );
  assert.equal(restored.getSnapshot().npcStates.npc_maya_chen.known, true);
});

test("invalid current state cannot overwrite an existing valid save", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.createSave("protected_slot");
  const original = storage.read("protected_slot");
  game.state.state.time.minutesConsumed = 9999;

  const result = game.overwriteSave("protected_slot");
  assert.equal(result.success, false);
  assert.equal(storage.read("protected_slot"), original);
});

test("loading restores player, activity, location, and remaining in-game time", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.passTime();
  game.selectMainActivity("activity_go_to_gym");
  game.performSubActivity("sub_activity_treadmill");
  game.applyEffects([
    {
      type: "attribute",
      target: "intelligence",
      value: 4,
      duration: { type: "permanent" },
    },
    {
      type: "stat",
      target: "mood",
      value: 7,
      duration: { type: "instant" },
    },
  ]);
  game.createSave("resume_here");

  const restored = await createStartedGame({ storage });
  const result = restored.loadSave("resume_here");
  assert.equal(result.success, true);

  const state = restored.getSnapshot();
  assert.equal(state.player.firstName, "Alex");
  assert.equal(state.player.attributes.intelligence, 10);
  assert.equal(state.player.mood, 57);
  assert.equal(state.player.energy, undefined);
  assert.equal(state.location, "location_gym");
  assert.equal(state.time.day, 1);
  assert.equal(state.time.periodName, "Day");
  assert.equal(state.time.minutesConsumed, 30);
  assert.equal(state.time.minutesRemaining, 210);
  assert.equal(state.activity.mainActivityId, "activity_go_to_gym");
  assert.equal(state.activity.isFinished, false);
  assert.equal(
    restored.getActivityView().selectedActivity.id,
    "activity_go_to_gym",
  );
  assert.match(
    renderGameScreen(state, "activities", restored.getActivityView()),
    /data-action="pass-time"/,
  );
  assert.equal(
    restored.selectMainActivity("activity_stay_home").success,
    false,
  );

  const summary = restored.listSaves().saves[0].summary;
  assert.equal(summary.date, "2024-01-01");
  assert.equal(summary.periodName, "Day");
  assert.equal(summary.locationName, "Local Gym");
  assert.equal(summary.health, undefined);
  assert.equal(summary.energy, undefined);
  assert.equal(summary.money, 250);
});

test("temporary and permanent modifiers restore without duplication or real-time expiry", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.applyEffects([
    {
      type: "attribute_modifier",
      target: "strength",
      value: 3,
      duration: { type: "permanent" },
    },
    {
      type: "attribute_modifier",
      target: "perception",
      value: 4,
      duration: { type: "temporary", days: 2 },
    },
  ]);
  game.passTime();
  game.createSave("effect_resume");
  const storedExpiry =
    game.getSnapshot().activeEffects.find((effect) => effect.target === "perception")
      .expiresAt;

  const restored = await createStartedGame({ storage });
  restored.loadSave("effect_resume");
  let state = restored.getSnapshot();
  assert.equal(state.player.attributes.strength, 9);
  assert.equal(state.player.attributes.perception, 9);
  assert.equal(state.activeEffects.length, 2);
  assert.deepEqual(
    state.activeEffects.find((effect) => effect.target === "perception").expiresAt,
    storedExpiry,
  );

  for (let period = 0; period < 6; period += 1) {
    restored.passTime();
  }
  assert.equal(restored.getSnapshot().activeEffects.length, 2);
  restored.passTime();
  state = restored.getSnapshot();
  assert.equal(state.time.day, 3);
  assert.equal(state.time.periodName, "Morning");
  assert.equal(state.activeEffects.length, 1);
  assert.equal(state.player.attributes.strength, 9);
  assert.equal(state.player.attributes.perception, 5);
});

test("active scene progress and applied choice effects restore without replay", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  const initialMoney = game.getSnapshot().money;
  game.launchScene("scene_choice_test");
  game.continueScene();
  game.chooseSceneOption("choice_ask");
  assert.equal(game.getSnapshot().money, initialMoney + 10);
  assert.equal(game.getSnapshot().scene.choices.length, 1);
  assert.equal(game.getSnapshot().scene.blockId, "choice_answer");
  game.createSave("active_scene");

  const restored = await createStartedGame({ storage });
  restored.loadSave("active_scene");
  let state = restored.getSnapshot();
  assert.equal(state.scene.active, true);
  assert.equal(state.scene.sceneId, "scene_choice_test");
  assert.equal(state.scene.blockId, "choice_answer");
  assert.equal(state.scene.choices.length, 1);
  assert.equal(state.money, initialMoney + 10);
  assert.equal(state.player.attributes.perception, 6);
  assert.equal(state.storyFlags.flag_scene_asked, true);

  restored.continueScene();
  assert.equal(restored.getSnapshot().scene.blockId, "choice_second");
  assert.equal(restored.getSnapshot().money, initialMoney + 10);
  assert.equal(restored.getSnapshot().player.attributes.perception, 6);
});

test("loading an activity scene does not apply its effects until completion", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.selectMainActivity("activity_stay_home");
  game.performSubActivity("sub_activity_take_shower");
  game.createSave("activity_scene");

  const restored = await createStartedGame({ storage });
  restored.loadSave("activity_scene");
  assert.equal(restored.getSnapshot().player.hygiene, 70);
  assert.equal(restored.getSnapshot().player.energy, undefined);
  assert.equal(restored.getSnapshot().time.minutesConsumed, 0);

  restored.continueScene();
  restored.chooseSceneOption("shower_hurry");
  restored.continueScene();
  restored.continueScene();
  const state = restored.getSnapshot();
  assert.equal(state.player.hygiene, 95);
  assert.equal(state.player.energy, undefined);
  assert.equal(state.time.minutesConsumed, 30);
  assert.equal(state.activity.pendingSubActivityId, null);
});

test("corrupted and unsupported saves are reported without changing game state", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.createSave("corrupted_slot");
  storage.values.set("corrupted_slot", "{");
  const corrupted = game.listSaves().saves.find(
    (save) => save.slotId === "corrupted_slot",
  );
  assert.equal(corrupted.corrupted, true);
  const before = game.getSnapshot();
  assert.equal(game.loadSave("corrupted_slot").success, false);
  assert.deepEqual(game.getSnapshot(), before);

  const future = {
    formatVersion: 999,
    slotId: "future_slot",
  };
  storage.values.set("future_slot", JSON.stringify(future));
  const unsupported = game.listSaves().saves.find(
    (save) => save.slotId === "future_slot",
  );
  assert.equal(unsupported.corrupted, true);
  assert.match(unsupported.error, /not supported/);
});

test("unavailable storage is reported and does not interrupt autosave transitions", async () => {
  const unavailableStorage = {
    entries() {
      throw new Error("blocked");
    },
    read() {
      throw new Error("blocked");
    },
    write() {
      throw new Error("blocked");
    },
    delete() {
      throw new Error("blocked");
    },
  };
  const unavailableGame = await createStartedGame({
    storage: unavailableStorage,
  });
  assert.equal(unavailableGame.createSave("manual").success, false);
  assert.equal(unavailableGame.listSaves().success, false);

  let autosaveFailure;
  const failingWriteStorage = new MemorySaveStorage();
  failingWriteStorage.write = () => {
    throw new Error("quota exceeded");
  };
  const game = await createStartedGame({
    storage: failingWriteStorage,
    autosaveEnabled: true,
  });
  game.events.subscribe("save:autosave-failed", (event) => {
    autosaveFailure = event.message;
  });
  const advanced = game.passTime();
  assert.equal(advanced.success, true);
  assert.equal(game.getSnapshot().time.periodName, "Day");
  assert.match(autosaveFailure, /quota exceeded/);
});

test("autosave occurs at period transitions and is listed separately", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({
    storage,
    autosaveEnabled: true,
  });
  assert.equal(storage.read("autosave"), null);

  game.passTime();
  const autosave = new SaveSerializer().deserialize(
    storage.read("autosave"),
    "autosave",
  );
  assert.equal(autosave.gameState.time.periodName, "Day");
  assert.equal(game.listSaves().saves[0].slotId, "autosave");
});

test("save screen presents slot details and handles an empty list", async () => {
  const empty = renderSaveLoadScreen({
    saves: [],
    canSave: false,
  });
  assert.match(empty, /No saved games yet/);
  assert.doesNotMatch(empty, /Create Save/);

  const game = await createStartedGame();
  const save = game.createSave("ui_slot").save;
  const markup = renderSaveLoadScreen({
    saves: [{ ...save, corrupted: false }],
    canSave: true,
  });
  assert.match(markup, /Alex Morgan/);
  assert.match(markup, /2024-01-01/);
  assert.match(markup, /Player&#039;s Apartment/);
  assert.match(markup, /Overwrite/);
  assert.match(markup, /Delete/);
});
