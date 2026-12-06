import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { PortraitManager } from "../src/systems/PortraitManager.js";
import { migrateSaveRecord } from "../src/systems/SaveMigrations.js";

const ATTRIBUTE_IDS = [
  "strength",
  "endurance",
  "intelligence",
  "perception",
  "charisma",
  "self_control",
];

async function createStartedGame() {
  const game = new Game({ random: () => 0.5, autosaveEnabled: false });
  await game.initialize();
  const draft = game.getCharacterCreationDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  for (const id of ATTRIBUTE_IDS.slice(0, 3)) {
    draft.attributes[id] += 1;
  }
  game.createCharacter(draft);
  return game;
}

test("portrait selection matches appearance, resolves priority, and falls back", () => {
  const definitions = [
    {
      id: "profile_match",
      image: "assets/portraits/profile.webp",
      appearanceProfile: "athletic",
      characteristics: { build: "athletic" },
      priority: 2,
      fallback: false,
    },
    {
      id: "treatment_match",
      image: "assets/portraits/treatment.webp",
      appearanceProfile: "athletic",
      characteristics: { build: "athletic" },
      flags: { treatment: true },
      priority: 8,
      fallback: false,
    },
    {
      id: "missing_image",
      image: null,
      appearanceProfile: "athletic",
      priority: 99,
      fallback: false,
    },
    {
      id: "default",
      image: null,
      priority: 0,
      fallback: true,
    },
  ];
  const manager = new PortraitManager({
    contentRegistry: {
      getCollection: () => definitions,
    },
  });
  const baseAppearance = {
    profileId: "athletic",
    characteristics: { build: "athletic" },
    flags: {},
  };

  assert.equal(manager.select(baseAppearance).id, "profile_match");
  assert.equal(
    manager.select({
      ...baseAppearance,
      flags: { treatment: true },
    }).id,
    "treatment_match",
  );
  assert.equal(
    manager.select({
      profileId: "unmatched",
      characteristics: {},
      flags: {},
    }).id,
    "default",
  );
});

test("appearance changes update authoritative state and select a matching portrait", async () => {
  const game = await createStartedGame();
  game.content.registerCollection("portraits", [
    {
      id: "default",
      image: null,
      priority: 0,
      fallback: true,
    },
    {
      id: "athletic_profile",
      image: "assets/portraits/athletic.webp",
      appearanceProfile: "athletic",
      priority: 1,
      fallback: false,
    },
  ]);
  let eventPortrait;
  game.events.subscribe("player:appearance-changed", (portrait) => {
    eventPortrait = portrait;
  });

  const appearance = {
    profileId: "athletic",
    characteristics: { build: "athletic" },
    flags: {},
  };
  game.updatePlayerAppearance(appearance);

  assert.deepEqual(game.getSnapshot().player.appearance, appearance);
  assert.equal(game.getPortraitView().id, "athletic_profile");
  assert.equal(eventPortrait.id, "athletic_profile");
});

test("fatigue affects configured physical checks only, with attributes converted to D100", async () => {
  const game = await createStartedGame();
  game.applyEffects([
    { type: "influence", target: "fatigue", value: 40 },
  ]);

  const physical = game.performCheck({
    attributeId: "strength",
    context: "physical",
  });
  const unrelated = game.performCheck({
    attributeId: "strength",
    context: "social",
  });

  assert.equal(physical.target, 54);
  assert.equal(physical.modifiers.attribute.effective, 60);
  assert.equal(physical.modifiers.contextual[0].value, -6);
  assert.equal(unrelated.target, 60);
  assert.deepEqual(unrelated.modifiers.contextual, []);
  assert.equal(game.getInfluenceView()[0].name, "Fatigue");
  assert.equal(game.getInfluenceView()[0].severity, "Moderate");
});

test("relationship feedback is qualitative and suppressed below the configured threshold", async () => {
  const game = await createStartedGame();
  const initialTrust = game.getSnapshot().relationships.npc_maya_chen.trust;
  const feedback = [];
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "relationship.changed") {
      feedback.push(
        game.getRelationshipFeedback(
          event.payload.characterId,
          event.payload.change,
        ),
      );
    }
  });

  game.modifyRelationship("npc_maya_chen", { trust: 1 });
  game.modifyRelationship("npc_maya_chen", { trust: 3 });
  game.modifyRelationship("npc_maya_chen", { trust: -4 });

  assert.deepEqual(feedback.slice(0, 2), [null, "Maya Chen seems to appreciate your response."]);
  assert.equal(feedback[2], "Maya Chen seems unsettled by your response.");
  assert.doesNotMatch(feedback[1], /\d/);
  assert.equal(
    game.getSnapshot().relationships.npc_maya_chen.trust,
    initialTrust,
  );
});

test("v5 migration scales attributes and preserves progress without retaining Health or Energy", () => {
  const oldAttributes = Object.fromEntries(
    ATTRIBUTE_IDS.map((id) => [id, 60]),
  );
  const expiration = { day: 4, periodIndex: 2 };
  const record = {
    formatVersion: 5,
    slotId: "legacy",
    summary: { health: 80, energy: 30, money: 125 },
    gameState: {
      player: {
        firstName: "Alex",
        lastName: "Morgan",
        attributes: { ...oldAttributes },
        baseAttributes: { ...oldAttributes },
        health: 80,
        maxHealth: 100,
        energy: 30,
        maxEnergy: 100,
        baseStats: { health: 80, energy: 30, mood: 45, hygiene: 60 },
      },
      activeEffects: [
        {
          id: "effect_1",
          type: "attribute_modifier",
          target: "strength",
          value: 20,
          expiresAt: expiration,
        },
        { id: "effect_2", type: "stat", target: "energy", value: -10 },
        {
          id: "effect_3",
          type: "influence",
          target: "fatigue",
          value: 35,
          expiresAt: expiration,
        },
      ],
      influences: {
        fatigue: { id: "influence_1", intensity: 35, expiresAt: expiration },
      },
      relationships: {
        npc_maya_chen: {
          trust: 42,
          affinity: 53,
          respect: 61,
          attraction: 15,
        },
      },
      questProgress: {
        quests: {
          quest_example: { status: "available", stageId: "start" },
          quest_active: { status: "active", stageId: "middle" },
        },
        unlockedQuestIds: [],
        lastProcessedEventSequence: 4,
        pendingTriggers: [],
      },
      inventory: { item_notebook: 2 },
      money: 125,
      location: "location_apartment",
      time: { day: 3, periodIndex: 2 },
    },
  };

  const migrated = migrateSaveRecord(record);

  assert.equal(migrated.formatVersion, 6);
  assert.equal(migrated.gameState.player.attributes.strength, 6);
  assert.equal(migrated.gameState.player.baseAttributes.strength, 6);
  assert.equal("health" in migrated.gameState.player, false);
  assert.equal("energy" in migrated.gameState.player, false);
  assert.equal(migrated.gameState.player.appearance.profileId, "default");
  assert.deepEqual(migrated.gameState.influences, record.gameState.influences);
  assert.deepEqual(
    migrated.gameState.activeEffects[0].expiresAt,
    expiration,
  );
  assert.equal(migrated.gameState.activeEffects[0].value, 2);
  assert.equal(
    migrated.gameState.activeEffects.some((effect) => effect.target === "energy"),
    false,
  );
  assert.deepEqual(
    migrated.gameState.relationships,
    record.gameState.relationships,
  );
  assert.equal(
    migrated.gameState.questProgress.quests.quest_example.status,
    "active",
  );
  assert.equal(
    migrated.gameState.questProgress.quests.quest_active.stageId,
    "middle",
  );
  assert.deepEqual(migrated.gameState.inventory, { item_notebook: 2 });
  assert.equal(migrated.gameState.money, 125);
  assert.equal(migrated.gameState.location, "location_apartment");
  assert.equal(migrated.gameState.time.day, 3);
  assert.equal(migrated.summary.health, undefined);
  assert.equal(migrated.summary.energy, undefined);
  assert.equal(record.gameState.player.attributes.strength, 60);
});

test("v5 migration rejects out-of-range attributes without mutating its input", () => {
  const attributes = Object.fromEntries(ATTRIBUTE_IDS.map((id) => [id, 50]));
  attributes.strength = 101;
  const record = {
    formatVersion: 5,
    gameState: {
      player: {
        attributes,
        baseAttributes: { ...attributes },
      },
    },
  };

  assert.throws(() => migrateSaveRecord(record), /invalid player attributes/);
  assert.equal(record.gameState.player.attributes.strength, 101);
});
