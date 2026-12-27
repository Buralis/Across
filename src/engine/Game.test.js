import test from "node:test";
import assert from "node:assert/strict";
import { Game } from "./Game.js";
import { GameState } from "./GameState.js";
import { EventBus } from "./EventBus.js";

function createGameForDomainEvents() {
  const game = Object.create(Game.prototype);
  game.state = new GameState();
  game.time = { getSnapshot: () => ({ day: 1, periodIndex: 0, minutesConsumed: 0 }) };
  game.events = new EventBus();
  game.domainEventDeliveryErrors = [];
  return game;
}

test("persists domain events even when a notification listener throws", () => {
  const game = createGameForDomainEvents();
  const received = [];
  game.events.subscribe("game:domain-event", () => {
    throw new Error("observer failed");
  });
  game.events.subscribe("game:domain-event", (event) => {
    received.push(event.eventId);
  });

  const event = game.emitDomainEvent("scene.started", { sceneId: "intro" });

  assert.equal(event.eventId, "domain_event_1");
  assert.deepEqual(game.getDomainEvents(), [event]);
  assert.deepEqual(received, ["domain_event_1"]);
  assert.deepEqual(game.getDomainEventDeliveryErrors(), [{
    eventId: "domain_event_1",
    type: "scene.started",
    errors: ["observer failed"],
  }]);
});

test("does not reserve a domain event ID when its payload cannot be cloned", () => {
  const game = createGameForDomainEvents();
  const circular = {};
  circular.self = circular;

  assert.throws(() => game.emitDomainEvent("scene.started", circular));
  const event = game.emitDomainEvent("scene.started", { sceneId: "intro" });

  assert.equal(event.eventId, "domain_event_1");
  assert.deepEqual(game.getDomainEvents(), [event]);
});

test("keeps only the latest 100 domain event delivery diagnostics", () => {
  const game = createGameForDomainEvents();
  game.events.subscribe("game:domain-event", (event) => {
    throw new Error("failure " + event.eventId);
  });

  for (let index = 0; index < 105; index += 1) {
    game.emitDomainEvent("sample", { index });
  }

  const errors = game.getDomainEventDeliveryErrors();
  assert.equal(errors.length, 100);
  assert.equal(errors[0].eventId, "domain_event_6");
  assert.equal(errors.at(-1).eventId, "domain_event_105");
});
