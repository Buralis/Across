import test from "node:test";
import assert from "node:assert/strict";

import { GameState } from "../src/engine/GameState.js";
import { TimeManager } from "../src/engine/TimeManager.js";
import { Game } from "../src/engine/Game.js";
import { renderGameScreen } from "../src/ui/screens/GameScreen.js";

test("new game state has sensible status and apartment defaults", () => {
  const state = new GameState().getSnapshot();

  assert.equal(state.location, "location_apartment");
  assert.equal(state.money, 250);
  assert.equal(state.time.weekdayName, "Monday");
  assert.deepEqual(state.time.date, {
    year: 1,
    season: "spring",
    dayOfSeason: 1,
  });
});

test("time manager advances the in-game date and weekday after Night", () => {
  const time = new TimeManager({
    day: 1,
    periodIndex: 3,
    date: { year: 1, season: "spring", dayOfSeason: 1 },
    weekdayIndex: 0,
  });

  const nextDay = time.advancePeriod();

  assert.equal(nextDay.day, 2);
  assert.equal(nextDay.periodName, "Morning");
  assert.equal(nextDay.weekdayName, "Tuesday");
  assert.deepEqual(nextDay.date, {
    year: 1,
    season: "spring",
    dayOfSeason: 2,
  });
});

test("game screen renders the persistent player sidebar and contextual activities", async () => {
  const game = new Game();
  await game.initialize();
  const draft = game.getCharacterCreationDraft();
  draft.firstName = "Alex";
  draft.lastName = "Morgan";
  for (const attributeId of game.characterCreation.ATTRIBUTE_IDS.slice(0, 3)) {
    draft.attributes[attributeId] += 1;
  }
  game.createCharacter(draft);

  const markup = renderGameScreen(
    game.getSnapshot(),
    "home",
    game.getActivityView(),
  );

  assert.match(markup, /Alex Morgan/);
  assert.match(markup, /Spring 1, Year 1/);
  assert.match(markup, /Monday/);
  assert.match(markup, /Morning/);
  assert.match(markup, /aria-label="Player"/);
  assert.match(markup, /aria-valuemax="10"/);
  assert.match(markup, /Available money/);
  assert.match(markup, /0–10/);
  assert.match(markup, /Apartment/);
  assert.match(markup, /Stay at Home/);
  assert.match(markup, /Go to the Gym/);
  assert.match(markup, /Pass Time/);
  assert.match(markup, /data-action="save-load"/);
  assert.match(markup, /data-action="inventory"/);
  assert.match(markup, /aspect-ratio:1 \/ 2/);

  assert.match(markup, /data-game-panel="journal"/);
  assert.doesNotMatch(markup, /data-section="(?:character|relationships|map)"/);
  assert.doesNotMatch(markup, />Relationships</);
});

test("game screen escapes player-provided names", () => {
  const player = {
    firstName: "<script>",
    lastName: "Morgan",
    attributes: {},
  };
  const state = {
    player,
    time: {
      day: 1,
      periodIndex: 0,
      periodName: "Morning",
      periodDurationMinutes: 240,
      minutesConsumed: 0,
      minutesRemaining: 240,
      date: { year: 1, season: "spring", dayOfSeason: 1 },
      weekdayName: "Monday",
    },
    location: "location_apartment",
    money: 250,
  };

  const markup = renderGameScreen(state);
  assert.match(markup, /&lt;script&gt; Morgan/);
  assert.doesNotMatch(markup, /<script> Morgan/);
});

test("time manager advances seasons and years correctly", () => {
  const time = new TimeManager({
    day: 112,
    periodIndex: 3,
    date: {
      year: 1,
      season: "winter",
      dayOfSeason: 28,
    },
    weekdayIndex: 6,
  });

  const nextDay = time.advancePeriod();

  assert.equal(nextDay.day, 113);
  assert.equal(nextDay.weekdayName, "Monday");
  assert.deepEqual(nextDay.date, {
    year: 2,
    season: "spring",
    dayOfSeason: 1,
  });
});
