import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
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

async function createStartedGame({ storage = new MemorySaveStorage() } = {}) {
  const game = new Game({ saveStorage: storage, autosaveEnabled: false });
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

test("NPC JSON content is loaded, validated, and rejects duplicate or malformed definitions safely", async () => {
  const game = await createStartedGame();
  const definitions = game.content.getCollection("npcs");
  assert.equal(definitions.length, 3);
  assert.equal(
    definitions.find((npc) => npc.id === "npc_maya_chen").workplaceId,
    "location_police_station",
  );

  const invalidNpc = structuredClone(definitions[0]);
  invalidNpc.id = "npc_invalid_test";
  invalidNpc.personality.confidence = 101;
  const validation = game.content.validateNpcDefinitions([
    definitions[0],
    structuredClone(definitions[0]),
    invalidNpc,
  ]);
  assert.equal(validation.definitions.length, 1);
  assert.equal(validation.errors.length, 2);
  assert.match(validation.errors[0].message, /Duplicate NPC ID/);
  assert.match(validation.errors[1].message, /personality trait/);
});

test("NPC runtime state and initial relationship values are authoritative in GameState", async () => {
  const game = await createStartedGame();
  const state = game.getSnapshot();

  assert.deepEqual(Object.keys(state.npcStates).sort(), [
    "npc_emil_reyes",
    "npc_lena_brooks",
    "npc_maya_chen",
  ]);
  assert.equal(state.npcStates.npc_maya_chen.employmentStatus, "employed");
  assert.deepEqual(state.npcStates.npc_maya_chen.attributes, {
    strength: 48,
    endurance: 56,
    intelligence: 70,
    perception: 78,
    charisma: 52,
    self_control: 73,
  });
  assert.deepEqual(state.relationships.npc_maya_chen, {
    trust: 20,
    affinity: 18,
    respect: 45,
    attraction: 0,
  });
  assert.deepEqual(state.relationshipStatuses.npc_maya_chen, ["colleague"]);
  assert.equal(
    game.getInteractionContext("npc_maya_chen").personality.confidence,
    72,
  );
  assert.equal(game.getInteractionContext("npc_missing"), null);
});

test("relationship dimensions change independently, batch together, and clamp to the configured scale", async () => {
  const game = await createStartedGame();
  const source = { type: "conversation", id: "coffee-chat" };

  assert.equal(
    game.modifyRelationship(
      "npc_maya_chen",
      { trust: 7, affinity: -3 },
      source,
    ).success,
    true,
  );
  assert.deepEqual(game.getSnapshot().relationships.npc_maya_chen, {
    trust: 27,
    affinity: 15,
    respect: 45,
    attraction: 0,
  });

  game.modifyRelationship("npc_maya_chen", { trust: 1000 }, source);
  game.modifyRelationship("npc_maya_chen", { respect: -1000 }, source);
  assert.equal(game.getSnapshot().relationships.npc_maya_chen.trust, 100);
  assert.equal(game.getSnapshot().relationships.npc_maya_chen.respect, 0);

  const history = game.relationshipManager.getHistory("npc_maya_chen");
  assert.equal(history[0].source.id, "coffee-chat");
  assert.equal(history[0].delta, 7);
});

test("relationship statuses are explicit, independent, and source traceable", async () => {
  const game = await createStartedGame();

  assert.equal(
    game.addRelationshipStatus(
      "npc_maya_chen",
      "friend",
      { type: "professional_decision" },
    ).success,
    true,
  );
  assert.deepEqual(game.getSnapshot().relationshipStatuses.npc_maya_chen, [
    "colleague",
    "friend",
  ]);
  assert.equal(
    game.removeRelationshipStatus(
      "npc_maya_chen",
      "colleague",
      { type: "status_review" },
    ).success,
    true,
  );
  assert.deepEqual(game.getSnapshot().relationshipStatuses.npc_maya_chen, [
    "friend",
  ]);
  assert.equal(
    game.getSnapshot().relationshipHistory[0].source.type,
    "professional_decision",
  );
});

test("relationship effects support temporary modifiers and do not accept unknown NPC IDs", async () => {
  const game = await createStartedGame();
  const result = game.applyEffects(
    [
      {
        type: "relationship_modifier",
        target: { characterId: "npc_maya_chen", metric: "trust" },
        value: 15,
        duration: { type: "temporary", days: 1 },
      },
    ],
    { type: "scene_choice", id: "offer-help" },
  );
  assert.equal(result.success, true);
  assert.equal(game.getSnapshot().relationships.npc_maya_chen.trust, 35);

  assert.equal(
    game.modifyRelationship("npc_missing", { trust: 5 }).success,
    false,
  );
  assert.equal(game.relationshipManager.getValues("npc_missing"), null);
  const before = game.getSnapshot();
  assert.equal(
    game.updateNpcRuntimeState("npc_maya_chen", {
      currentLocationId: "location_not_loaded",
    }).success,
    false,
  );
  assert.deepEqual(game.getSnapshot(), before);
});

test("NPC runtime state and relationships save and restore without duplicating NPCs", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.updateNpcRuntimeState("npc_maya_chen", {
    currentLocationId: "location_police_station",
    currentAvailability: false,
    health: 73,
    flags: { shared_case_file: true },
    variables: { favors_owed: 2 },
  });
  game.modifyRelationship(
    "npc_maya_chen",
    { trust: 14, attraction: 9 },
    { type: "scene_choice", id: "honest-answer" },
  );
  game.addRelationshipStatus(
    "npc_maya_chen",
    "friend",
    { type: "scene_choice", id: "honest-answer" },
  );
  assert.equal(game.createSave("npc_state").success, true);

  const restored = await createStartedGame({ storage });
  assert.equal(restored.loadSave("npc_state").success, true);
  const state = restored.getSnapshot();
  assert.equal(state.npcStates.npc_maya_chen.health, 73);
  assert.equal(state.npcStates.npc_maya_chen.currentAvailability, false);
  assert.deepEqual(state.npcStates.npc_maya_chen.flags, {
    shared_case_file: true,
  });
  assert.deepEqual(state.npcStates.npc_maya_chen.variables, {
    favors_owed: 2,
  });
  assert.equal(state.relationships.npc_maya_chen.trust, 34);
  assert.equal(state.relationships.npc_maya_chen.attraction, 9);
  assert.deepEqual(state.relationshipStatuses.npc_maya_chen, [
    "colleague",
    "friend",
  ]);
  assert.equal(state.npcStates.npc_maya_chen.known, true);
  assert.equal(Object.keys(state.npcStates).length, 3);
});

test("temporary relationship modifiers restore and expire only with game time", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame({ storage });
  game.applyEffects(
    [
      {
        type: "relationship_modifier",
        target: { characterId: "npc_maya_chen", metric: "trust" },
        value: 15,
        duration: { type: "temporary", days: 1 },
      },
    ],
    { type: "scene_choice", id: "temporary-bond" },
  );
  game.createSave("temporary_relationship");

  const restored = await createStartedGame({ storage });
  assert.equal(restored.loadSave("temporary_relationship").success, true);
  assert.equal(restored.getSnapshot().relationships.npc_maya_chen.trust, 35);
  assert.equal(
    restored.getSnapshot().activeEffects.filter(
      (effect) => effect.type === "relationship_modifier",
    ).length,
    1,
  );

  for (let period = 0; period < 4; period += 1) {
    restored.passTime();
  }
  assert.equal(restored.getSnapshot().relationships.npc_maya_chen.trust, 20);
  assert.equal(
    restored
      .getSnapshot()
      .relationshipHistory.some((entry) => entry.action === "expired"),
    true,
  );
});

test("loading safely initializes NPCs added by newer content", async () => {
  const storage = new MemorySaveStorage();
  const original = await createStartedGame({ storage });
  original.createSave("before_content_update");

  const updated = await createStartedGame({ storage });
  const addedNpc = structuredClone(updated.content.getCollection("npcs")[0]);
  addedNpc.id = "npc_new_neighbor";
  addedNpc.firstName = "Sam";
  addedNpc.lastName = "Rivera";
  delete addedNpc.workplaceId;
  addedNpc.initialRelationships = {
    trust: 9,
    affinity: 12,
    respect: 16,
    attraction: 0,
  };
  addedNpc.initialStatuses = ["stranger"];
  updated.content.getCollection("npcs").push(addedNpc);

  assert.equal(updated.loadSave("before_content_update").success, true);
  assert.equal(updated.getSnapshot().npcStates.npc_new_neighbor.known, true);
  assert.deepEqual(updated.getSnapshot().relationships.npc_new_neighbor, {
    trust: 9,
    affinity: 12,
    respect: 16,
    attraction: 0,
  });
  assert.equal(Object.keys(updated.getSnapshot().npcStates).length, 4);

  const lateNpc = structuredClone(addedNpc);
  lateNpc.id = "npc_late_arrival";
  lateNpc.firstName = "Taylor";
  updated.content.getCollection("npcs").push(lateNpc);
  assert.deepEqual(updated.relationshipManager.getValues("npc_late_arrival"), {
    trust: 9,
    affinity: 12,
    respect: 16,
    attraction: 0,
  });
  assert.equal(updated.getSnapshot().npcStates.npc_late_arrival.known, true);
});

test("relationship values stay internal and are absent from game interface", async () => {
  const game = await createStartedGame();
  game.updateNpcRuntimeState("npc_emil_reyes", { known: false });
  const markup = renderGameScreen(
    game.getSnapshot(),
    "activities",
    game.getActivityView(),
  );

  assert.equal(game.getSnapshot().relationships.npc_maya_chen.trust, 20);
  assert.doesNotMatch(markup, /Relationships/);
  assert.doesNotMatch(markup, /Trust|Affinity|Respect|Attraction/);
  assert.doesNotMatch(markup, /Emil Reyes/);
});
