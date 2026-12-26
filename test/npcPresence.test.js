import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { renderGameScreen } from "../src/ui/screens/GameScreen.js";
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
  random = () => 0.99,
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

test("NPC presence definitions load with validated location-specific data", async () => {
  const game = await createStartedGame();
  const definitions = game.content.getCollection("npcs");
  assert.equal(definitions.length, 3);
  assert.equal(
    game.content.getCollection("presenceRules").maximumContextualAdjustment,
    25,
  );
  assert.deepEqual(
    Object.keys(
      definitions.find((npc) => npc.id === "npc_maya_chen").presence.locations,
    ),
    ["location_police_station"],
  );
  assert.equal(
    definitions.find((npc) => npc.id === "npc_lena_brooks")
      .presence.locations.location_gym.baseChance,
    2,
  );

  const invalidNpc = structuredClone(definitions[0]);
  invalidNpc.id = "npc_invalid_presence";
  invalidNpc.presence.locations.location_police_station.baseChance = 101;
  const invalid = game.content.validateNpcDefinitions([invalidNpc]);
  assert.equal(invalid.definitions.length, 0);
  assert.match(invalid.errors[0].message, /invalid presence/);

  const unknownLocation = structuredClone(definitions[0]);
  unknownLocation.id = "npc_unknown_location";
  unknownLocation.presence.locations.location_unknown = { baseChance: 50 };
  const invalidLocation = game.content.validateNpcDefinitions([unknownLocation]);
  assert.equal(invalidLocation.definitions.length, 0);
  assert.match(invalidLocation.errors[0].message, /invalid presence/);
});


test("NPC portrait images embedded by the editor remain valid and resolve as image sources", async () => {
  const game = await createStartedGame();
  const npc = structuredClone(game.content.getCollection("npcs")[0]);
  const portrait = "data:image/png;base64,iVBORw0KGgo=";
  npc.portraits = { card: portrait };

  const validation = game.content.validateNpcDefinitions([npc]);
  assert.equal(validation.definitions.length, 1);
  assert.equal(validation.definitions[0].portraits.card, portrait);
  const html = renderGameScreen(game.getSnapshot(), "activities", {
    selectedActivity: { name: "At home" },
    subActivities: [],
    npcPresence: {
      knownNpcs: [{
        id: npc.id,
        firstName: npc.firstName,
        lastName: npc.lastName,
        occupation: npc.occupation,
        interactionAvailability: "unavailable",
        scenes: [],
        portrait,
      }],
      unknownPresenceSlots: [],
    },
    locations: [],
  });
  assert.ok(html.includes('src="' + portrait + '"'));

  const { resolveAssetSource } = await import("../src/ui/components/resolveAssetSource.js");
  assert.equal(resolveAssetSource(portrait), portrait);
  assert.equal(resolveAssetSource("assets/characters/example/portrait.png"), "/assets/characters/example/portrait.png");
  assert.equal(resolveAssetSource(""), "");
});

test("presence probability composes base, time, weekday, personality, relationship, and conditions", async () => {
  const game = await createStartedGame();
  const definition = game.npcManager.getDefinition("npc_emil_reyes");
  const state = game.getSnapshot();
  state.storyFlags.festival = true;
  const config = {
    baseChance: 40,
    periodModifiers: { Evening: 8 },
    weekdayModifiers: { Saturday: 6 },
    personalityModifiers: {
      sociability: { factor: 0.1, reference: 50 },
    },
    relationshipModifiers: {
      trust: { factor: 0.2, reference: 20 },
    },
    conditions: [
      {
        type: "storyFlag",
        flagId: "festival",
        equals: true,
        chanceAdjustment: 5,
      },
    ],
  };
  const values = game.relationshipManager.getValues(definition.id);
  const expected =
    40 +
    8 +
    6 +
    (definition.personality.sociability - 50) * 0.1 +
    (values.trust - 20) * 0.2 +
    5;
  const result = game.npcPresenceManager.calculatePresence(
    definition.id,
    config,
    state,
    { periodName: "Evening", weekdayName: "Saturday" },
  );
  assert.equal(result.chance, expected);

  const capped = game.npcPresenceManager.calculatePresence(
    definition.id,
    { baseChance: 98, periodModifiers: { Evening: 100 } },
    state,
    { periodName: "Evening", weekdayName: "Monday" },
  );
  assert.equal(capped.chance, 100);

  const baseOnly = game.npcPresenceManager.calculatePresence(
    definition.id,
    { baseChance: 37 },
    state,
    { periodName: "Morning", weekdayName: "Monday" },
  );
  assert.equal(baseOnly.chance, 37);

  const floored = game.npcPresenceManager.calculatePresence(
    definition.id,
    { baseChance: 0, periodModifiers: { Morning: -100 } },
    state,
    { periodName: "Morning", weekdayName: "Monday" },
  );
  assert.equal(floored.chance, 0);
});

test("location eligibility, independent rolls, empty results, and multiple encounters work", async () => {
  let rolls = 0;
  const emptyGame = await createStartedGame({
    random: () => {
      rolls += 1;
      return 0.99;
    },
  });
  assert.equal(
    emptyGame.npcPresenceManager.getPresenceConfiguration(
      "npc_maya_chen",
      "location_gym",
    ),
    null,
  );
  emptyGame.selectMainActivity("activity_go_to_gym");
  assert.deepEqual(emptyGame.getPresentNpcIds(), []);
  assert.equal(rolls, 2);

  const oneGame = await createStartedGame({
    random: (() => {
      const values = [0, 0.99];
      return () => values.shift() ?? 0.99;
    })(),
  });
  oneGame.selectMainActivity("activity_go_to_gym");
  assert.deepEqual(oneGame.getPresentNpcIds(), ["npc_emil_reyes"]);

  const multipleGame = await createStartedGame({ random: () => 0 });
  multipleGame.selectMainActivity("activity_go_to_gym");
  assert.deepEqual(multipleGame.getPresentNpcIds(), [
    "npc_emil_reyes",
    "npc_lena_brooks",
  ]);
});

test("guaranteed and forbidden presence remain independent from conversation availability", async () => {
  let rolls = 0;
  const game = await createStartedGame({
    random: () => {
      rolls += 1;
      return 0.99;
    },
  });
  assert.equal(
    game.setNpcPresenceOverride("npc_lena_brooks", "guaranteed").success,
    true,
  );
  assert.equal(
    game.setNpcPresenceOverride("npc_emil_reyes", "forbidden").success,
    true,
  );
  assert.equal(
    game.setNpcInteractionAvailabilityOverride(
      "npc_lena_brooks",
      "busy",
    ).success,
    true,
  );
  game.selectMainActivity("activity_go_to_gym");

  assert.deepEqual(game.getPresentNpcIds(), ["npc_lena_brooks"]);
  assert.deepEqual(game.getAvailableNpcIds(), ["npc_lena_brooks"]);
  assert.deepEqual(game.getUnavailableNpcIds(), []);
  assert.equal(
    game.getNpcInteractionAvailability("npc_lena_brooks"),
    "available",
  );
  assert.equal(game.isNpcPresent("npc_lena_brooks"), true);
  assert.equal(game.isNpcPresent("npc_emil_reyes"), false);
  assert.equal(game.getNpcInteractionAvailability("unknown_npc"), null);
  assert.equal(rolls, 0);
});

test("presence remains stable across sub-activities and rerolls only for a new main activity", async () => {
  let rolls = 0;
  const game = await createStartedGame({
    random: () => {
      rolls += 1;
      return 0.99;
    },
  });
  game.selectMainActivity("activity_go_to_gym");
  const initialPresence = game.getSnapshot().activityPresence;
  assert.equal(rolls, 2);

  game.performSubActivity("sub_activity_treadmill");
  assert.deepEqual(game.getSnapshot().activityPresence, initialPresence);
  assert.equal(rolls, 2);

  for (let action = 0; action < 3; action += 1) {
    game.performSubActivity("sub_activity_weightlifting");
  }
  assert.equal(game.getSnapshot().activityPresence, null);
  game.selectMainActivity("activity_go_to_gym");
  assert.equal(rolls, 4);
});

test("invalid random values fail explicitly without leaving a partial activity or travel", async () => {
  const game = await createStartedGame({ random: () => 1 });
  const before = game.getSnapshot();
  assert.throws(
    () => game.selectMainActivity("activity_go_to_gym"),
    /random source must return a value in \[0, 1\)/,
  );
  const after = game.getSnapshot();
  assert.equal(after.activity.mainActivityId, null);
  assert.equal(after.location, before.location);
  assert.equal(after.time.minutesConsumed, before.time.minutesConsumed);
  assert.equal(after.activityPresence, null);
});

test("temporary presence overrides expire on the in-game calendar", async () => {
  const game = await createStartedGame({ random: () => 0.99 });
  game.setNpcPresenceOverride("npc_lena_brooks", "guaranteed", {
    day: 1,
    periodIndex: 1,
  });
  const gym = game.activityManager.getMainActivityById("activity_go_to_gym");
  assert.equal(
    game.npcPresenceManager
      .generateActivityPresence(gym, game.time.getSnapshot())
      .npcs.some((npc) => npc.npcId === "npc_lena_brooks"),
    true,
  );
  game.passTime();
  game.selectMainActivity("activity_go_to_gym");
  assert.equal(game.isNpcPresent("npc_lena_brooks"), false);
});

test("presence uses the selected activity destination without consuming selection time", async () => {
  let game;
  const rollsObserved = [];
  game = await createStartedGame({
    random: () => {
      const state = game.getSnapshot();
      rollsObserved.push({
        activityId: state.activity.mainActivityId,
        locationId: state.location,
        minutesConsumed: state.time.minutesConsumed,
      });
      return 0.99;
    },
  });
  game.passTime();
  game.selectMainActivity("activity_go_to_work");
  assert.equal(game.getSnapshot().location, "location_police_station");
  assert.ok(rollsObserved.length > 0);
  assert.ok(
    rollsObserved.every(
      (entry) =>
        entry.activityId === "activity_go_to_work" &&
        entry.locationId === "location_police_station" &&
        entry.minutesConsumed === 0,
    ),
  );

  const noLocationGame = await createStartedGame({
    random: () => {
      throw new Error("Nonphysical activities must not roll for NPCs.");
    },
  });
  noLocationGame.content
    .getCollection("activities")
    .mainActivities.push({
      id: "activity_test_nonphysical",
      name: "Review Notes",
      description: "Think over the day.",
      locationId: null,
      subActivityIds: ["sub_activity_practice_observation"],
      requirements: {},
    });
  noLocationGame.selectMainActivity("activity_test_nonphysical");
  assert.equal(noLocationGame.getSnapshot().location, "location_apartment");
  assert.equal(
    noLocationGame.getSnapshot().activityPresence.locationId,
    null,
  );
  assert.deepEqual(noLocationGame.getPresentNpcIds(), []);
});

test("loading restores active presence without rerolling, and v2 saves migrate empty presence", async () => {
  const storage = new MemorySaveStorage();
  let rolls = 0;
  const game = await createStartedGame({
    storage,
    random: () => {
      rolls += 1;
      return 0;
    },
  });
  game.selectMainActivity("activity_go_to_gym");
  const savedPresence = game.getSnapshot().activityPresence;
  game.createSave("presence_slot");
  const beforeLoadRolls = rolls;

  const restored = await createStartedGame({
    storage,
    random: () => {
      rolls += 1;
      return 0;
    },
  });
  assert.equal(restored.loadSave("presence_slot").success, true);
  assert.deepEqual(restored.getSnapshot().activityPresence, savedPresence);
  assert.equal(rolls, beforeLoadRolls);
  assert.equal(Object.keys(restored.getSnapshot().npcStates).length, 3);

  const legacyRecord = JSON.parse(storage.read("presence_slot"));
  legacyRecord.formatVersion = 2;
  convertSaveToLegacyAttributeScale(legacyRecord);
  delete legacyRecord.gameState.activityPresence;
  for (const npcState of Object.values(legacyRecord.gameState.npcStates)) {
    delete npcState.presenceOverride;
    delete npcState.interactionAvailabilityOverride;
  }
  storage.write("v2_presence_slot", JSON.stringify({
    ...legacyRecord,
    slotId: "v2_presence_slot",
  }));
  const legacyRestored = await createStartedGame({
    storage,
    random: () => {
      rolls += 1;
      return 0;
    },
  });
  const legacyLoad = legacyRestored.loadSave("v2_presence_slot");
  assert.equal(legacyLoad.success, true);
  assert.equal(legacyLoad.save.formatVersion, 6);
  assert.deepEqual(
    legacyRestored.getSnapshot().activityPresence.npcs,
    [],
  );
  assert.equal(rolls, beforeLoadRolls);
});

test("activity UI shows known people but hides identities of unknown NPCs", async () => {
  const game = await createStartedGame({ random: () => 0.99 });
  game.updateNpcRuntimeState("npc_emil_reyes", { known: false });
  game.setNpcPresenceOverride("npc_emil_reyes", "guaranteed");
  game.selectMainActivity("activity_go_to_gym");
  const activityView = game.getActivityView();
  assert.deepEqual(activityView.npcPresence.knownNpcs, []);
  assert.equal(activityView.npcPresence.unknownNpcCount, 1);
  const html = renderGameScreen(
    game.getSnapshot(),
    "home",
    activityView,
    null,
  );
  assert.match(html, /Someone unfamiliar/);
  assert.doesNotMatch(html, /Emil Reyes/);
});

test("sample bar activity exposes time-sensitive presence and selection", async () => {
  const game = await createStartedGame({ random: () => 0 });
  game.passTime();
  game.passTime();
  game.selectMainActivity("activity_visit_riverside_bar");
  const activityView = game.getActivityView();
  assert.deepEqual(
    activityView.npcPresence.knownNpcs.map((npc) => npc.id),
    ["npc_lena_brooks"],
  );
  const html = renderGameScreen(
    game.getSnapshot(),
    "home",
    activityView,
    null,
  );
  assert.match(html, /Lena Brooks/);
  assert.match(html, /data-start-conversation=/);
  assert.doesNotMatch(html, /data-presence-npc=/);
});
