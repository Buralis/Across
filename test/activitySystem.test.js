import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { TimeManager } from "../src/engine/TimeManager.js";

async function createStartedGame() {
  const game = new Game();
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

test("game starts in Morning with its configured period time budget", async () => {
  const game = new Game();
  await game.initialize();
  const state = game.getSnapshot();

  assert.equal(state.time.periodName, "Morning");
  assert.equal(state.time.periodDurationMinutes, 240);
  assert.equal(state.time.minutesConsumed, 0);
  assert.equal(state.time.minutesRemaining, 240);
});

test("main activity selection changes location without consuming time and locks the period choice", async () => {
  const game = await createStartedGame();
  game.passTime();

  const selection = game.selectMainActivity("activity_go_to_work");
  const state = game.getSnapshot();

  assert.equal(selection.success, true);
  assert.equal(state.location, "location_police_station");
  assert.equal(state.time.minutesConsumed, 0);
  assert.equal(state.time.minutesRemaining, 240);

  const secondSelection = game.selectMainActivity("activity_stay_home");
  assert.equal(secondSelection.success, false);
  assert.match(secondSelection.message, /already been selected/);
});

test("zero and omitted durations are free and failed validation consumes no time", async () => {
  const game = await createStartedGame();
  const originalRegistry = game.activityManager.contentRegistry;
  const definitions = structuredClone(
    originalRegistry.getCollection("activities"),
  );
  game.activityManager.contentRegistry = {
    getCollection(name) {
      return name === "activities"
        ? definitions
        : originalRegistry.getCollection(name);
    },
  };
  const home = definitions.mainActivities.find(
    (activity) => activity.id === "activity_stay_home",
  );
  const addedSubActivities = [
    {
      id: "sub_activity_zero_duration_test",
      name: "Pause",
      description: "Take a brief pause.",
      durationMinutes: 0,
      requirements: {},
      effects: [],
    },
    {
      id: "sub_activity_missing_duration_test",
      name: "Look Around",
      description: "Take in the room.",
      requirements: {},
      effects: [],
    },
    {
      id: "sub_activity_failed_requirement_test",
      name: "Locked Action",
      description: "This action has an unmet requirement.",
      durationMinutes: 30,
      requirements: { minimumMoney: 1000 },
      effects: [],
    },
  ];
  definitions.subActivities.push(...addedSubActivities);
  home.subActivityIds.push(
    ...addedSubActivities.map((activity) => activity.id),
  );
  assert.doesNotThrow(() => game.content.validateActivityReferences(definitions));
  game.selectMainActivity("activity_stay_home");

  assert.equal(
    game.performSubActivity("sub_activity_zero_duration_test").success,
    true,
  );
  assert.equal(
    game.performSubActivity("sub_activity_missing_duration_test").success,
    true,
  );
  const failed = game.performSubActivity(
    "sub_activity_failed_requirement_test",
  );

  assert.equal(failed.success, false);
  assert.equal(game.getSnapshot().time.minutesConsumed, 0);
});

test("multiple sub-activities consume time and apply centralized effects", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_stay_home");

  const shower = game.performSubActivity("sub_activity_take_shower");
  assert.equal(shower.success, true);
  assert.equal(shower.sceneStarted, true);
  assert.equal(
    game.getSnapshot().activity.mainActivityId,
    "activity_stay_home",
  );
  assert.equal(game.getSnapshot().time.minutesConsumed, 0);

  game.continueScene();
  game.chooseSceneOption("shower_relax");
  game.continueScene();
  assert.equal(
    game.performSubActivity("sub_activity_prepare_breakfast").success,
    true,
  );

  const state = game.getSnapshot();
  assert.equal(state.time.minutesConsumed, 60);
  assert.equal(state.time.minutesRemaining, 180);
  assert.equal(state.player.energy, undefined);
  assert.equal(state.player.hygiene, 95);
  assert.equal(state.player.mood, 53);
  assert.equal(state.money, 245);
});

test("work activity applies its configured money reward", async () => {
  const game = await createStartedGame({ random: () => 0.99 });
  game.passTime();
  game.selectMainActivity("activity_go_to_work");
  game.state.setActivityPresence({
    ...game.getSnapshot().activityPresence,
    npcs: [],
  });
  let periodTransitions = 0;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") periodTransitions += 1;
  });

  assert.equal(
    game.performSubActivity("sub_activity_work_shift").success,
    true,
  );
  assert.equal(game.getSnapshot().time.minutesConsumed, 120);
  const result = game.performSubActivity("sub_activity_work_shift");
  const state = game.getSnapshot();

  assert.equal(result.success, true);
  assert.equal(state.location, "location_police_station");
  assert.equal(state.money, 330);
  assert.equal(state.player.energy, undefined);
  assert.equal(state.influences.fatigue.intensity, 30);
  assert.equal(state.time.periodName, "Evening");
  assert.equal(state.time.minutesConsumed, 0);
  assert.equal(state.activity.mainActivityId, null);
  assert.equal(periodTransitions, 1);
});

test("fatigue does not block activities, while money and time requirements still apply", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_go_to_gym");

  game.applyEffects([
    { type: "influence", target: "fatigue", value: 100 },
  ]);

  const gymOptions = game.activityManager.getSubActivityOptions(
    game.getSnapshot(),
    game.time.getSnapshot(),
  );
  const weightlifting = gymOptions.find(
    (option) => option.subActivity.id === "sub_activity_weightlifting",
  );
  assert.equal(weightlifting.available, true);

  const performed = game.performSubActivity("sub_activity_weightlifting");
  assert.equal(performed.success, true);
  assert.equal(game.getSnapshot().time.minutesConsumed, 60);
  assert.equal(game.getSnapshot().influences.fatigue.intensity, 100);

  game.time.consumeMinutes(30);
  game.state.updateTime(game.time.getSnapshot());
  game.state.setLocation("location_apartment");
  game.state.resetPeriodActivity();
  game.applyEffects([{ type: "money", target: "money", value: -250 }]);
  game.selectMainActivity("activity_stay_home");

  const breakfast = game.activityManager
    .getSubActivityOptions(game.getSnapshot(), game.time.getSnapshot())
    .find((option) => option.subActivity.id === "sub_activity_prepare_breakfast");
  assert.equal(breakfast, undefined);

  const restResult = game.performSubActivity("sub_activity_rest");
  assert.equal(restResult.success, true);
  assert.equal(game.performSubActivity("sub_activity_rest").success, true);
  const exhaustedTime = game.performSubActivity("sub_activity_rest");
  assert.equal(exhaustedTime.success, false);
  assert.match(exhaustedTime.message, /time/);
  assert.equal(game.getSnapshot().time.minutesRemaining, 30);
});

test("Pass Time consumes the remaining period and ending Night advances the day", async () => {
  const game = await createStartedGame();
  game.time.periodIndex = 3;
  game.state.updateTime(game.time.getSnapshot());
  game.time.consumeMinutes(30);
  game.state.updateTime(game.time.getSnapshot());

  let endedPeriod;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") endedPeriod = event;
  });
  game.selectMainActivity("activity_pass_time");
  const nextDay = game.getSnapshot();

  assert.equal(nextDay.time.periodName, "Morning");
  assert.equal(nextDay.time.day, 2);
  assert.equal(nextDay.time.weekdayName, "Tuesday");
  assert.deepEqual(nextDay.time.date, {
    year: 2024,
    month: 1,
    dayOfMonth: 2,
  });
  assert.equal(nextDay.time.minutesConsumed, 0);
  assert.equal(nextDay.time.minutesRemaining, 240);
  assert.equal(nextDay.activity.mainActivityId, null);
  assert.equal(endedPeriod.payload.previousTime.minutesConsumed, 240);
  assert.equal(endedPeriod.payload.previousTime.minutesRemaining, 0);
});

test("sleep at the apartment advances to Morning and reduces fatigue", async () => {
  const game = await createStartedGame();
  game.passTime();
  game.passTime();
  game.applyEffects([
    { type: "influence", target: "fatigue", value: 70 },
  ]);

  const result = game.sleep();
  const state = game.getSnapshot();

  assert.equal(result.success, true);
  assert.match(result.message, /8 hours/);
  assert.equal(state.time.periodName, "Morning");
  assert.equal(state.time.day, 2);
  assert.equal(state.influences.fatigue.intensity, 22);
  assert.equal(state.player.energy, undefined);
  assert.equal(state.time.minutesConsumed, 0);
});

test("time manager rejects over-consumption and advances calendar consistently", () => {
  const time = new TimeManager({
    day: 1,
    periodIndex: 0,
    date: { year: 2024, month: 1, dayOfMonth: 1 },
    weekdayIndex: 0,
  });

  assert.throws(() => time.consumeMinutes(241), /not enough time/);
  time.consumeMinutes(240);
  assert.equal(time.getMinutesRemaining(), 0);
  const nextPeriod = time.advancePeriod();
  assert.equal(nextPeriod.periodName, "Day");
  assert.equal(nextPeriod.minutesRemaining, 240);
});
