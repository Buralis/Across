import test from "node:test";
import assert from "node:assert/strict";
import { EventBus } from "./EventBus.js";

test("emitSafely continues notifying listeners after one listener throws", () => {
  const events = new EventBus();
  const received = [];
  events.subscribe("sample", () => { received.push("first"); throw new Error("listener failed"); });
  events.subscribe("sample", () => received.push("second"));
  const errors = events.emitSafely("sample", { value: 1 });
  assert.deepEqual(received, ["first", "second"]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, "listener failed");
});

test("emit preserves its existing fail-fast behavior", () => {
  const events = new EventBus();
  let laterListenerCalled = false;
  events.subscribe("sample", () => { throw new Error("listener failed"); });
  events.subscribe("sample", () => { laterListenerCalled = true; });
  assert.throws(() => events.emit("sample"), /listener failed/);
  assert.equal(laterListenerCalled, false);
});