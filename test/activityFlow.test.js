import test from "node:test";
import assert from "node:assert/strict";

import { Game } from "../src/engine/Game.js";
import { renderGameScreen } from "../src/ui/screens/GameScreen.js";

async function createStartedGame(options = {}) {
  const game = new Game({ autosaveEnabled: false, ...options });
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

test("activity selection includes Pass Time and excludes unavailable activities", async () => {
  const game = await createStartedGame();
  const originalRegistry = game.activityManager.contentRegistry;
  const activities = structuredClone(
    originalRegistry.getCollection("activities"),
  );
  activities.mainActivities.find(
    (activity) => activity.id === "activity_go_to_gym",
  ).requirements = { minimumMoney: 1000 };
  activities.mainActivities.find(
    (activity) => activity.id === "activity_go_to_work",
  ).requirements = { requiredFlags: ["missing_flag"] };
  activities.mainActivities.find(
    (activity) => activity.id === "activity_visit_riverside_bar",
  ).requirements = { requiredItems: ["missing_item"] };
  game.activityManager.contentRegistry = {
    getCollection(name) {
      return name === "activities"
        ? activities
        : originalRegistry.getCollection(name);
    },
  };

  const options = game.getActivityView().mainActivities;
  assert.deepEqual(
    options.map((option) => option.activity.id),
    ["activity_stay_home", "activity_pass_time"],
  );
  assert.equal(
    options.find((option) => option.activity.id === "activity_pass_time")
      .activity.name,
    "Pass Time",
  );

  for (const activity of activities.mainActivities) {
    activity.requirements = {};
  }
  game.time.consumeMinutes(225);
  game.state.updateTime(game.time.getSnapshot());
  assert.deepEqual(
    game.getActivityView().mainActivities.map((option) => option.activity.id),
    ["activity_stay_home", "activity_pass_time"],
  );
});

test("an activity with no sub-activities stays selected and offers Pass Time", async () => {
  const game = await createStartedGame({ random: () => 0.99 });
  game.passTime();
  game.passTime();

  const endedPeriods = [];
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") endedPeriods.push(event);
  });
  const result = game.selectMainActivity("activity_visit_riverside_bar");

  assert.equal(result.success, true, result.message);
  assert.equal(game.getSnapshot().time.periodName, "Evening");
  assert.equal(game.getSnapshot().activity.mainActivityId, "activity_visit_riverside_bar");
  assert.equal(endedPeriods.length, 0);
  assert.deepEqual(
    game.getActivityView().subActivities.map((option) => option.subActivity.id),
    ["sub_activity_pass_time"],
  );
});

test("Pass Time fallback skips a period with no available ordinary activity", async () => {
  const game = await createStartedGame();
  const validate = game.activityManager.validateMainActivity.bind(
    game.activityManager,
  );
  game.activityManager.validateMainActivity = (activityId, state, time) => {
    if (activityId !== "activity_pass_time" && time.periodIndex === 1) {
      return { success: false, message: "Unavailable for this period." };
    }
    return validate(activityId, state, time);
  };

  const endedPeriods = [];
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") endedPeriods.push(event);
  });
  game.selectMainActivity("activity_pass_time");

  assert.equal(game.getSnapshot().time.periodName, "Evening");
  assert.equal(endedPeriods.length, 2);
  assert.equal(endedPeriods[0].payload.source, "pass_time");
  assert.equal(endedPeriods[1].payload.source, "automatic_pass_time");
});

test("the active activity screen keeps Pass Time available and has no stop controls", async () => {
  const game = await createStartedGame();
  game.passTime();
  game.passTime();
  game.selectMainActivity("activity_stay_home");

  const markup = renderGameScreen(
    game.getSnapshot(),
    "activities",
    game.getActivityView(),
  );

  assert.doesNotMatch(markup, /Stop Activity|Finish activity|End this period/);
  assert.match(markup, /data-action="pass-time"/);
  assert.match(markup, />Pass Time</);
  assert.doesNotMatch(markup, /Turn in for the night|Sleep until morning/);
  assert.equal(typeof game.finishCurrentActivity, "undefined");
  assert.equal(typeof game.endCurrentPeriod, "undefined");
});

test("main and sub-activity schedules use the in-game day and period", async () => {
  const game = await createStartedGame();
  const mainOptions = () =>
    game.getActivityView().mainActivities.map((option) => option.activity.id);

  assert.equal(mainOptions().includes("activity_go_to_work"), false);
  assert.equal(mainOptions().includes("activity_visit_riverside_bar"), false);
  assert.equal(
    game.selectMainActivity("activity_go_to_work").success,
    false,
  );
  game.passTime();
  assert.equal(mainOptions().includes("activity_go_to_work"), true);
  assert.equal(mainOptions().includes("activity_visit_riverside_bar"), false);
  game.passTime();
  assert.equal(mainOptions().includes("activity_go_to_work"), false);
  assert.equal(mainOptions().includes("activity_visit_riverside_bar"), true);

  game.selectMainActivity("activity_stay_home");
  const subActivityIds = () =>
    game.getActivityView().subActivities.map(
      (option) => option.subActivity.id,
    );
  assert.equal(
    subActivityIds().includes("sub_activity_prepare_breakfast"),
    false,
  );
  assert.equal(subActivityIds().includes("sub_activity_take_shower"), true);
  assert.equal(
    subActivityIds().includes("sub_activity_watch_television"),
    true,
  );
  assert.equal(
    game.performSubActivity("sub_activity_prepare_breakfast").success,
    false,
  );
});

test("Friday Night and Saturday Night schedules are distinguished", async () => {
  const game = await createStartedGame();
  const originalRegistry = game.activityManager.contentRegistry;
  const activities = structuredClone(
    originalRegistry.getCollection("activities"),
  );
  game.activityManager.contentRegistry = {
    getCollection(name) {
      return name === "activities"
        ? activities
        : originalRegistry.getCollection(name);
    },
  };
  const bar = activities.mainActivities.find(
      (activity) => activity.id === "activity_visit_riverside_bar",
    );
  bar.availability = { days: ["Friday"], periods: ["Night"] };

  for (let index = 0; index < 19; index += 1) {
    game.passTime();
  }
  assert.equal(game.getSnapshot().time.weekdayName, "Friday");
  assert.equal(game.getSnapshot().time.periodName, "Night");
  assert.equal(
    game.getActivityView().mainActivities.some(
      (option) => option.activity.id === bar.id,
    ),
    true,
  );

  for (let index = 0; index < 4; index += 1) {
    game.passTime();
  }
  assert.equal(game.getSnapshot().time.weekdayName, "Saturday");
  assert.equal(game.getSnapshot().time.periodName, "Night");
  assert.equal(
    game.getActivityView().mainActivities.some(
      (option) => option.activity.id === bar.id,
    ),
    false,
  );
});

test("Pass Time interrupts an activity scene without completing its action twice", async () => {
  const game = await createStartedGame();
  game.selectMainActivity("activity_stay_home");
  game.performSubActivity("sub_activity_take_shower");
  let periodTransitions = 0;
  let subActivityCompletions = 0;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") periodTransitions += 1;
    if (
      event.type === "activity.completed" &&
      event.payload.kind === "sub"
    ) {
      subActivityCompletions += 1;
    }
  });

  const result = game.passTime();
  const state = game.getSnapshot();

  assert.equal(result.success, true);
  assert.equal(state.time.periodName, "Day");
  assert.equal(state.scene.active, false);
  assert.equal(state.activity.pendingSubActivityId, null);
  assert.equal(state.player.hygiene, 70);
  assert.equal(periodTransitions, 1);
  assert.equal(subActivityCompletions, 0);
});

test("a reentrant Pass Time request cannot advance a period twice", async () => {
  const game = await createStartedGame();
  let periodTransitions = 0;
  let nestedResult;
  game.events.subscribe("game:domain-event", (event) => {
    if (event.type === "time.period-ended") {
      periodTransitions += 1;
      nestedResult = game.passTime();
    }
  });

  const result = game.passTime();

  assert.equal(result.success, true);
  assert.equal(nestedResult.success, false);
  assert.equal(periodTransitions, 1);
  assert.equal(game.getSnapshot().time.periodName, "Day");
});
