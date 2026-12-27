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

test("emitSafely can isolate mutable payloads between listeners", () => {
  const events = new EventBus();
  const received = [];
  const payload = { nested: { value: 1 } };
  events.subscribe("sample", (entry) => {
    entry.nested.value = 99;
  });
  events.subscribe("sample", (entry) => {
    received.push(entry.nested.value);
  });

  events.emitSafely("sample", payload, { clonePayload: true });

  assert.deepEqual(received, [1]);
  assert.deepEqual(payload, { nested: { value: 1 } });
});

test("emitSafely preserves shared payload behavior unless isolation is requested", () => {
  const events = new EventBus();
  let received;
  events.subscribe("sample", (entry) => {
    entry.value = 2;
  });
  events.subscribe("sample", (entry) => {
    received = entry.value;
  });

  events.emitSafely("sample", { value: 1 });

  assert.equal(received, 2);
});
