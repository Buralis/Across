import test from "node:test";
import assert from "node:assert/strict";

import { CharacterCreation } from "../src/systems/CharacterCreation.js";
import { GameState } from "../src/engine/GameState.js";

test("character creation starts at 5/10 with three bonus points", () => {
  const creation = new CharacterCreation();
  const draft = creation.createDraft();

  assert.deepEqual(
    creation.ATTRIBUTE_IDS,
    ["strength", "endurance", "intelligence", "perception", "charisma", "self_control"],
  );
  assert.equal(creation.ATTRIBUTE_NAMES.strength, "Strength");

  for (const value of Object.values(draft.attributes)) {
    assert.equal(value, 5);
  }
  assert.equal(creation.getRemainingPoints(draft), 3);
});

test("attributes accept redistribution within the full 0–10 range", () => {
  const creation = new CharacterCreation();
  let draft = creation.createDraft();

  draft = creation.adjustAttribute(draft, "endurance", -5);
  draft = creation.adjustAttribute(draft, "strength", 5);
  draft = creation.adjustAttribute(draft, "perception", 3);
  assert.equal(draft.attributes.strength, 10);
  assert.equal(draft.attributes.endurance, 0);
  assert.equal(draft.attributes.perception, 8);
  assert.equal(creation.getRemainingPoints(draft), 0);

  draft = creation.adjustAttribute(draft, "strength", 1);
  assert.equal(draft.attributes.strength, 10);
  assert.equal(creation.getRemainingPoints(draft), 0);
});

test("character creation requires names and exactly three bonus points", () => {
  const creation = new CharacterCreation();
  let draft = creation.createDraft();

  let validation = creation.validate(draft);
  assert.equal(validation.isValid, false);
  assert.deepEqual(validation.errors, [
    "First name is required.",
    "Last name is required.",
    "Exactly 3 bonus points must be distributed.",
  ]);

  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  validation = creation.validate(draft);
  assert.equal(validation.isValid, false);

  const attributeIds = ["strength", "endurance", "intelligence", "perception", "charisma", "self_control"];
  for (let index = 0; index < 3; index += 1) {
    draft = creation.adjustAttribute(
      draft,
      attributeIds[index % attributeIds.length],
      1,
    );
  }

  validation = creation.validate(draft);
  assert.equal(validation.isValid, true);
  assert.equal(draft.attributes.strength, 6);
});

test("game state stores one authoritative player and initializes defaults", () => {
  const creation = new CharacterCreation();
  let draft = creation.createDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";

  const attributeIds = ["strength", "endurance", "intelligence", "perception", "charisma", "self_control"];
  for (let index = 0; index < 3; index += 1) {
    draft = creation.adjustAttribute(
      draft,
      attributeIds[index % attributeIds.length],
      1,
    );
  }

  const player = creation.createPlayer(draft);
  const state = new GameState();
  state.createPlayer(player);

  const snapshot = state.getSnapshot();
  assert.equal(snapshot.player.firstName, "Alex");
  assert.equal(snapshot.player.lastName, "Morgan");
  assert.equal(snapshot.player.attributes.strength, 6);
  assert.equal(snapshot.location, "location_apartment");
  assert.deepEqual(snapshot.inventory, {});
  assert.deepEqual(snapshot.relationships, {});
  assert.deepEqual(snapshot.questProgress, {
    quests: {},
    unlockedQuestIds: [],
    lastProcessedEventSequence: 0,
    pendingTriggers: [],
  });
  assert.equal(snapshot.nextDomainEventSequence, 1);
  assert.deepEqual(snapshot.storyFlags, {});
  assert.deepEqual(snapshot.activeEffects, []);
});

test("character creation rejects attributes outside the 0–10 scale", () => {
  const creation = new CharacterCreation();
  const draft = creation.createDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  draft.attributes.strength = 11;

  assert.equal(creation.validate(draft).isValid, false);
  assert.throws(() => creation.createPlayer(draft), /invalid/);
});
