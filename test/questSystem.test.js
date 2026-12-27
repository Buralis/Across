import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { renderGameScreen } from "../src/ui/screens/GameScreen.js";
import { migrateSaveRecord } from "../src/systems/SaveMigrations.js";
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

async function createStartedGame(storage = new MemorySaveStorage()) {
  const game = new Game({
    random: () => 0,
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

test("quest JSON loads with categories and duplicate IDs are rejected", async () => {
  const game = await createStartedGame();
  const quests = game.content.getCollection("quests");

  assert.equal(quests.length, 4);
  assert.deepEqual(game.content.getCollection("questCategories").map((entry) => entry.id), [
    "main_story",
    "investigation",
    "professional",
    "personal",
    "social",
    "optional",
    "miscellaneous",
  ]);
  assert.throws(
    () =>
      game.content.validateQuestDefinitions(
        [...quests, structuredClone(quests[0])],
        game.content.getCollection("npcs"),
        game.content.getCollection("dialogues"),
      ),
    /duplicate ID/,
  );
  const invalid = structuredClone(quests[0]);
  invalid.stages[0].objectiveIds.push("missing_objective");
  assert.throws(
    () =>
      game.content.validateQuestDefinitions(
        [invalid],
        game.content.getCollection("npcs"),
        game.content.getCollection("dialogues"),
      ),
    /unknown or multiply assigned objective/,
  );
});

test("version 4 saves migrate to the quest schema and restore eligible quests", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame(storage);
  assert.equal(game.createSave("legacy_v4").success, true);
  const legacy = JSON.parse(storage.read("legacy_v4"));
  legacy.formatVersion = 4;
  convertSaveToLegacyAttributeScale(legacy);
  legacy.gameState.questProgress = {};
  delete legacy.gameState.nextDomainEventSequence;
  storage.write("legacy_v4", JSON.stringify(legacy));

  const migrated = migrateSaveRecord(legacy);
  assert.equal(migrated.formatVersion, 6);
  assert.deepEqual(migrated.gameState.questProgress, {
    quests: {},
    unlockedQuestIds: [],
    lastProcessedEventSequence: 0,
    pendingTriggers: [],
  });
  assert.equal(migrated.gameState.nextDomainEventSequence, 1);

  const restored = await createStartedGame(storage);
  assert.equal(restored.loadSave("legacy_v4").success, true);
  assert.equal(
    restored.getSnapshot().questProgress.quests.quest_personal_routine.status,
    "active",
  );
});

test("a quest whose opening stage effects fail is rolled back and can be retried", async () => {
  const game = await createStartedGame();
  const failingQuest = {
    id: "quest_failed_start_test",
    title: "A Costly Beginning",
    description: "Its opening effect cannot be paid.",
    category: "miscellaneous",
    priority: 10,
    startingConditions: [],
    allowAbandon: false,
    objectives: [
      {
        id: "continue",
        title: "Continue",
        description: "The quest has started.",
        stageId: "opening",
        conditions: [],
      },
    ],
    stages: [
      {
        id: "opening",
        title: "Opening",
        objectiveIds: ["continue"],
        effects: [{ type: "money", target: "money", value: -999999 }],
      },
    ],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    failingQuest,
  ]);

  const initialMoney = game.getSnapshot().money;
  const startedEvents = [];
  game.events.subscribe("quest:started", (event) => startedEvents.push(event));

  const failed = game.startQuest(failingQuest.id);
  assert.equal(failed.success, false);
  assert.match(failed.message, /money below zero/i);
  assert.equal(
    Object.hasOwn(game.getSnapshot().questProgress.quests, failingQuest.id),
    false,
  );
  assert.equal(game.getSnapshot().questProgress.pendingTriggers.length, 0);
  assert.equal(game.getSnapshot().money, initialMoney);
  assert.equal(startedEvents.length, 0);

  failingQuest.stages[0].effects[0].value = -1;
  const retried = game.startQuest(failingQuest.id);
  assert.equal(retried.success, true);
  assert.equal(
    game.getSnapshot().questProgress.quests[failingQuest.id].status,
    "active",
  );
  assert.equal(game.getSnapshot().money, initialMoney - 1);
  assert.equal(startedEvents.length, 1);
});

test("a failed destination stage keeps the quest on its completed previous stage", async () => {
  const game = await createStartedGame();
  const quest = {
    id: "quest_failed_transition_test",
    title: "A Fragile Transition",
    description: "The next stage has an unaffordable entry effect.",
    category: "miscellaneous",
    priority: 10,
    startingConditions: [],
    allowAbandon: false,
    objectives: [
      {
        id: "finish_opening",
        title: "Finish the opening",
        description: "Trigger the transition.",
        stageId: "opening",
        eventType: "test.opening-complete",
      },
      {
        id: "finish_destination",
        title: "Finish the destination",
        description: "Continue the quest.",
        stageId: "destination",
        conditions: [],
      },
    ],
    stages: [
      {
        id: "opening",
        title: "Opening",
        objectiveIds: ["finish_opening"],
        nextStageId: "destination",
      },
      {
        id: "destination",
        title: "Destination",
        objectiveIds: ["finish_destination"],
        effects: [{ type: "money", target: "money", value: -999999 }],
        triggers: [{ type: "scene", sceneId: "scene_text_only" }],
      },
    ],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    quest,
  ]);
  assert.equal(game.startQuest(quest.id).success, true);

  const initialMoney = game.getSnapshot().money;
  const failures = [];
  const requestedTriggers = [];
  game.events.subscribe("quest:stage-entry-failed", (event) => failures.push(event));
  game.events.subscribe("quest:trigger-requested", (event) => requestedTriggers.push(event));

  game.emitDomainEvent("test.opening-complete", {});
  let record = game.getSnapshot().questProgress.quests[quest.id];
  assert.equal(record.stageId, "opening");
  assert.deepEqual(record.enteredStages, ["opening"]);
  assert.equal(record.objectives.finish_opening.completed, true);
  assert.equal(game.getSnapshot().money, initialMoney);
  assert.equal(game.getSnapshot().questProgress.pendingTriggers.length, 0);
  assert.equal(requestedTriggers.length, 0);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].fromStageId, "opening");
  assert.equal(failures[0].toStageId, "destination");

  quest.stages[1].effects[0].value = -1;
  game.emitDomainEvent("test.retry-transition", {});
  record = game.getSnapshot().questProgress.quests[quest.id];
  assert.equal(record.stageId, "destination");
  assert.deepEqual(record.enteredStages, ["opening", "destination"]);
  assert.equal(game.getSnapshot().money, initialMoney - 1);
  assert.equal(game.getSnapshot().questProgress.pendingTriggers.length, 1);
  assert.equal(requestedTriggers.length, 1);
});

test("a quest outcome is not published when its effects fail", async () => {
  const game = await createStartedGame();
  const quest = {
    id: "quest_failed_outcome_test",
    title: "An Unaffordable Reward",
    description: "Its reward cannot be applied.",
    category: "miscellaneous",
    priority: 10,
    startingConditions: [],
    allowAbandon: true,
    objectives: [
      {
        id: "complete",
        title: "Complete",
        description: "Finish the quest.",
        stageId: "final",
        conditions: [],
      },
    ],
    stages: [{ id: "final", title: "Final", objectiveIds: ["complete"] }],
    completionConditions: [],
    failureConditions: [],
    rewards: [{ type: "money", target: "money", value: -999999 }],
    consequences: [],
    abandonConsequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    quest,
  ]);
  assert.equal(game.startQuest(quest.id).success, true);

  const initialMoney = game.getSnapshot().money;
  const completedEvents = [];
  game.events.subscribe("quest:completed", (event) => completedEvents.push(event));
  const failed = game.completeQuest(quest.id);
  assert.equal(failed.success, false);
  assert.match(failed.message, /money below zero/i);
  let record = game.getSnapshot().questProgress.quests[quest.id];
  assert.equal(record.status, "active");
  assert.equal(record.outcome, null);
  assert.equal(record.outcomeEffectsApplied, false);
  assert.equal(game.getSnapshot().money, initialMoney);
  assert.equal(completedEvents.length, 0);

  quest.rewards[0].value = 5;
  const retried = game.completeQuest(quest.id);
  assert.equal(retried.success, true);
  record = game.getSnapshot().questProgress.quests[quest.id];
  assert.equal(record.status, "completed");
  assert.equal(record.outcomeEffectsApplied, true);
  assert.equal(game.getSnapshot().money, initialMoney + 5);
  assert.equal(completedEvents.length, 1);
});

test("quest rewards cannot recursively re-enter the same quest while publishing completion", async () => {
  const game = await createStartedGame();
  const baseScene = structuredClone(
    game.content.getCollection("scenes").find((scene) => scene.id === "scene_text_only"),
  );
  baseScene.id = "scene_after_quest_reward";
  baseScene.title = "After the reward";
  baseScene.autoTriggers = [{
    id: "after_test_quest",
    priority: 1,
    repeatable: false,
    steps: [{ eventType: "quest.completed", match: { questId: "quest_reentrant_reward_test" } }],
    conditions: [{
      path: "gameVariables.test_finish",
      operator: "eq",
      value: 1,
    }],
  }];
  game.content.registerCollection("scenes", [
    ...game.content.getCollection("scenes"),
    baseScene,
  ]);

  const quest = {
    id: "quest_reentrant_reward_test",
    title: "A reward that emits an event",
    description: "Its reward publishes a domain event before completion.",
    category: "miscellaneous",
    priority: 10,
    startingConditions: [],
    allowAbandon: true,
    objectives: [{
      id: "ready",
      title: "Ready",
      description: "The player is ready.",
      stageId: "final",
      type: "condition",
      condition: { path: "player.firstName", operator: "eq", value: "Alex" },
    }],
    stages: [{
      id: "final",
      title: "Final",
      objectiveIds: ["ready"],
      objectiveMode: "independent",
      effects: [],
    }],
    completionConditions: [],
    failureConditions: [],
    rewards: [{
      type: "game_variable",
      target: "test_finish",
      value: 1,
      operation: "set",
    }],
    consequences: [],
    abandonConsequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    quest,
  ]);

  const completedEvents = [];
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "quest.completed" && event.payload.questId === quest.id) {
      completedEvents.push(event);
    }
  });

  assert.equal(game.startQuest(quest.id).success, true);
  assert.equal(game.getSnapshot().questProgress.quests[quest.id].status, "completed");
  assert.equal(game.getSnapshot().gameVariables.test_finish, 1);
  assert.equal(completedEvents.length, 1);
  assert.equal(game.getSnapshot().scene.active, true);
  assert.equal(game.getSnapshot().scene.sceneId, baseScene.id);
});

test("eligible quests auto-start and objectives grant rewards exactly once", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame(storage);
  const completionTracker = {
    id: "quest_completion_tracker_test",
    title: "Track a Completed Quest",
    description: "Wait for another quest to finish.",
    category: "miscellaneous",
    priority: 8,
    startingConditions: [],
    allowAbandon: true,
    objectives: [
      {
        id: "observe_completion",
        title: "Observe a completed quest",
        description: "See another opportunity through.",
        stageId: "track",
        eventType: "quest.completed",
        match: { questId: "quest_personal_routine" },
      },
    ],
    stages: [
      {
        id: "track",
        title: "Wait for the outcome",
        objectiveIds: ["observe_completion"],
      },
    ],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    completionTracker,
  ]);
  game.startQuest(completionTracker.id);
  let completedQuestEvent;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "quest.completed") completedQuestEvent = event;
  });
  const before = game.getQuestJournalView();
  assert.equal(
    before.find((quest) => quest.id === "quest_personal_routine").status,
    "active",
  );
  assert.equal(game.startQuest("quest_personal_routine").success, false);
  game.selectMainActivity("activity_stay_home");
  game.performSubActivity("sub_activity_read_book");
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_personal_routine.objectives.read_something.completed,
    false,
  );
  game.performSubActivity("sub_activity_prepare_breakfast");
  let state = game.getSnapshot();
  assert.equal(
    state.questProgress.quests.quest_personal_routine.objectives.prepare_breakfast.completed,
    true,
  );
  assert.equal(
    state.questProgress.quests.quest_personal_routine.objectives.read_something.completed,
    false,
  );

  let completedEvent;
  game.events.subscribe("game:domain-event", (event) => {
    if (
      event.type === "activity.completed" &&
      event.payload.subActivityId === "sub_activity_read_book"
    ) {
      completedEvent = event;
    }
  });
  game.performSubActivity("sub_activity_read_book");
  state = game.getSnapshot();
  assert.equal(
    state.questProgress.quests.quest_personal_routine.status,
    "completed",
  );
  assert.equal(state.inventory.item_personal_notebook, 1);
  assert.equal(completedQuestEvent.payload.questId, "quest_personal_routine");
  assert.equal(
    game.getSnapshot().questProgress.quests[
      completionTracker.id
    ].status,
    "completed",
  );
  assert.equal(game.createSave("completed_quest_slot").success, true);

  const restored = await createStartedGame(storage);
  restored.content.registerCollection("quests", [
    ...restored.content.getCollection("quests"),
    completionTracker,
  ]);
  assert.equal(restored.loadSave("completed_quest_slot").success, true);
  restored.questManager.processEvent(completedEvent);
  assert.equal(restored.getSnapshot().inventory.item_personal_notebook, 1);
  assert.equal(
    restored.getSnapshot().questProgress.quests.quest_personal_routine.status,
    "completed",
  );
});

test("dialogue choices can trigger a quest and branch through recorded decisions", async () => {
  const game = await createStartedGame();
  game.passTime();
  game.selectMainActivity("activity_go_to_work");
  assert.equal(
    game.startConversation("npc_maya_chen", "dialogue_maya_professional").success,
    true,
  );
  game.continueScene();
  game.chooseSceneOption("ask_about_work");
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_professional_report.status,
    "active",
  );
  assert.equal(
    game.getSnapshot().questProgress.unlockedQuestIds.includes(
      "quest_optional_observation",
    ),
    false,
  );
  game.endConversation();
  game.performSubActivity("sub_activity_work_shift");
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_professional_report.status,
    "completed",
  );
  assert.equal(
    game.getSnapshot().questProgress.unlockedQuestIds.includes(
      "quest_optional_observation",
    ),
    true,
  );

  assert.equal(
    game.getSnapshot().questProgress.quests.quest_social_lena.status,
    "active",
  );
  assert.equal(game.startQuest("quest_social_lena").success, false);
  game.emitDomainEvent("dialogue.started", {
    dialogueId: "dialogue_lena_personal",
    npcId: "npc_lena_brooks",
  });
  game.emitDomainEvent("dialogue.choice-selected", {
    dialogueId: "dialogue_lena_personal",
    npcId: "npc_lena_brooks",
    choiceId: "share_a_story",
  });
  const socialQuest =
    game.getSnapshot().questProgress.quests.quest_social_lena;
  assert.equal(socialQuest.stageId, "open");
  assert.equal(socialQuest.decisions.approach, "share_a_story");
  assert.equal(socialQuest.variables.last_approach, "share_a_story");
});

test("counter objectives deduplicate events and hidden objectives reveal by condition", async () => {
  const storage = new MemorySaveStorage();
  const game = await createStartedGame(storage);
  game.applyEffects([
    {
      type: "story_flag",
      target: "maya_report_completed",
      value: true,
    },
  ]);
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_optional_observation.status,
    "active",
  );
  assert.equal(game.startQuest("quest_optional_observation").success, false);

  let firstVisit;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "location.visited") firstVisit ??= event;
  });
  game.emitDomainEvent("location.visited", {
    locationId: "location_harbor_market",
  });
  assert.equal(
    game.getQuestJournalView()
      .find((quest) => quest.id === "quest_optional_observation")
      .objectives.some((objective) => objective.id === "hidden_observation"),
    false,
  );

  assert.equal(game.createSave("quest_slot").success, true);
  const restored = await createStartedGame(storage);
  assert.equal(restored.loadSave("quest_slot").success, true);
  restored.questManager.processEvent(firstVisit);
  assert.equal(
    restored.getSnapshot().questProgress.quests.quest_optional_observation.objectives.visit_market.progress,
    1,
  );

  restored.emitDomainEvent("location.visited", {
    locationId: "location_harbor_market",
  });
  let quest = restored.getSnapshot().questProgress.quests.quest_optional_observation;
  assert.equal(quest.objectives.visit_market.completed, true);
  assert.equal(quest.objectives.hidden_observation.revealed, true);

  restored.emitDomainEvent("skill-check.resolved", {
    skillId: "observation",
  });
  quest = restored.getSnapshot().questProgress.quests.quest_optional_observation;
  assert.equal(quest.objectives.hidden_observation.completed, true);
});

test("location-dependent quest objectives are evaluated when an activity is entered", async () => {
  const game = await createStartedGame();
  const quest = {
    id: "quest_location_entry_condition_test",
    title: "Be at home",
    description: "The location condition is checked on activity entry.",
    category: "miscellaneous",
    priority: 10,
    startingConditions: [],
    allowAbandon: true,
    objectives: [{
      id: "be_home",
      title: "Be at home",
      description: "Enter the apartment.",
      stageId: "final",
      type: "condition",
      condition: {
        path: "player.firstName",
        operator: "eq",
        value: "Alex",
      },
      conditions: [{
        path: "location",
        operator: "eq",
        value: "location_apartment",
      }],
    }],
    stages: [{
      id: "final",
      title: "Final",
      objectiveIds: ["be_home"],
      objectiveMode: "independent",
      effects: [],
    }],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
    abandonConsequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    quest,
  ]);

  assert.equal(game.startQuest(quest.id).success, true);
  assert.equal(
    game.getSnapshot().questProgress.quests[quest.id].objectives.be_home.completed,
    false,
  );

  // A generic event must not validate the location requirement just because
  // the current state happens to contain the apartment location.
  game.emitDomainEvent("time.advanced", {});
  assert.equal(
    game.getSnapshot().questProgress.quests[quest.id].status,
    "active",
  );
  assert.equal(
    game.getSnapshot().questProgress.quests[quest.id].objectives.be_home.completed,
    false,
  );

  // The location is set before location.visited is emitted on activity entry.
  const result = game.selectMainActivity("activity_stay_home");
  assert.equal(result.success, true);
  assert.equal(
    game.getSnapshot().questProgress.quests[quest.id].objectives.be_home.completed,
    true,
  );
  assert.equal(
    game.getSnapshot().questProgress.quests[quest.id].status,
    "completed",
  );
});

test("deadlines fail quests once, while suspended paused deadlines resume with remaining time", async () => {
  const game = await createStartedGame();
  game.startQuest("quest_professional_report");
  const initialRespect =
    game.getSnapshot().relationships.npc_maya_chen.respect;
  for (let period = 0; period < 8; period += 1) {
    game.passTime();
  }
  let state = game.getSnapshot();
  assert.equal(
    state.questProgress.quests.quest_professional_report.status,
    "failed",
  );
  assert.equal(
    state.relationships.npc_maya_chen.respect,
    initialRespect - 2,
  );

  game.startQuest("quest_social_lena");
  game.suspendQuest("quest_social_lena");
  const pausedDeadline = structuredClone(
    game.getSnapshot().questProgress.quests.quest_social_lena.deadline,
  );
  game.passTime();
  game.passTime();
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_social_lena.status,
    "suspended",
  );
  game.resumeQuest("quest_social_lena");
  const resumedDeadline =
    game.getSnapshot().questProgress.quests.quest_social_lena.deadline;
  assert.ok(
    resumedDeadline.day > pausedDeadline.day ||
      resumedDeadline.periodIndex > pausedDeadline.periodIndex,
  );
});

test("pending quest triggers are scheduled only once and resume in order", async () => {
  const game = await createStartedGame();
  const triggerQuest = {
    id: "quest_duplicate_trigger_schedule_test",
    title: "Two Quiet Moments",
    description: "Two triggers must run sequentially.",
    category: "miscellaneous",
    priority: 9,
    startingConditions: [],
    allowAbandon: false,
    objectives: [
      {
        id: "finish_scene",
        title: "Finish the scenes",
        description: "Complete both scenes.",
        stageId: "scene",
        eventType: "scene.completed",
        match: { sceneId: "scene_text_only" },
        requiredCount: 2,
      },
    ],
    stages: [
      {
        id: "scene",
        title: "Two scenes",
        objectiveIds: ["finish_scene"],
        triggers: [
          { type: "scene", sceneId: "scene_text_only" },
          { type: "scene", sceneId: "scene_text_only" },
        ],
      },
    ],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    triggerQuest,
  ]);

  const executions = [];
  const execute = game.executeQuestTrigger.bind(game);
  game.executeQuestTrigger = (trigger) => {
    executions.push(trigger.id);
    return execute(trigger);
  };

  assert.equal(game.startQuest(triggerQuest.id).success, true);
  assert.equal(game.createSave("quest_trigger_resume").success, true);
  assert.equal(game.loadSave("quest_trigger_resume").success, true);
  const queued = game.getSnapshot().questProgress.pendingTriggers;
  assert.deepEqual(
    queued.map((trigger) => trigger.id),
    [
      `${triggerQuest.id}:scene:trigger_0`,
      `${triggerQuest.id}:scene:trigger_1`,
    ],
  );

  game.questManager.resumePendingTriggers();
  game.questManager.resumePendingTriggers();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(executions, [queued[0].id]);
  assert.equal(game.getSnapshot().scene.active, true);
  assert.deepEqual(
    game.getSnapshot().questProgress.pendingTriggers.map((trigger) => trigger.id),
    [queued[1].id],
  );

  game.continueScene();
  game.continueScene();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(executions, [queued[0].id, queued[1].id]);
  assert.equal(game.getSnapshot().scene.active, true);
  assert.equal(game.getSnapshot().questProgress.pendingTriggers.length, 0);
});

test("quest stages can trigger scenes and abandonment is persisted", async () => {
  const game = await createStartedGame();
  const triggerQuest = {
    id: "quest_scene_trigger_test",
    title: "A Quiet Moment",
    description: "A scene is triggered by entering this stage.",
    category: "miscellaneous",
    priority: 9,
    startingConditions: [],
    allowAbandon: true,
    objectives: [
      {
        id: "finish_scene",
        title: "Finish the scene",
        description: "Take a quiet moment.",
        stageId: "scene",
        eventType: "scene.completed",
        match: { sceneId: "scene_text_only" },
      },
    ],
    stages: [
      {
        id: "scene",
        title: "A quiet moment",
        objectiveIds: ["finish_scene"],
        triggers: [{ type: "scene", sceneId: "scene_text_only" }],
      },
    ],
    completionConditions: [],
    failureConditions: [],
    rewards: [],
    consequences: [],
  };
  game.content.registerCollection("quests", [
    ...game.content.getCollection("quests"),
    triggerQuest,
  ]);
  assert.equal(game.startQuest(triggerQuest.id).success, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(game.getSnapshot().scene.active, true);
  game.continueScene();
  game.continueScene();
  assert.equal(
    game.getSnapshot().questProgress.quests[triggerQuest.id].status,
    "completed",
  );

  game.startQuest("quest_social_lena");
  assert.equal(game.abandonQuest("quest_social_lena").success, true);
  assert.equal(
    game.getSnapshot().questProgress.quests.quest_social_lena.status,
    "abandoned",
  );
});

test("Journal lists tracked quests without acceptance controls or hidden objectives", async () => {
  const game = await createStartedGame();
  const journal = game.getQuestJournalView();
  const markup = renderGameScreen(
    game.getSnapshot(),
    "journal",
    game.getActivityView(),
    null,
    journal,
  );

  assert.match(markup, /Journal/);
  assert.doesNotMatch(markup, /Accept|Reject/);
  assert.match(markup, /A Little Time for Yourself/);
  assert.doesNotMatch(markup, /Notice an interesting detail/);
});
