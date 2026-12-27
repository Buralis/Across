import test from "node:test";
import assert from "node:assert/strict";
import { validateAutoSceneTriggers } from "./PackManager.js";

const validTrigger = {
  id: "after_intro",
  priority: 2,
  repeatable: false,
  steps: [{ eventType: "quest.completed", match: { questId: "intro" } }],
  conditions: [{ path: "money", operator: "gte", value: 0 }],
  availability: { days: ["Monday"], periods: ["Evening"] },
};

test("accepts a structurally valid automatic trigger", () => {
  const result = validateAutoSceneTriggers([validTrigger]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.triggers, [validTrigger]);
});

test("rejects unsafe integer values in automatic trigger timing fields", () => {
  for (const field of ["withinPeriods", "delayDays", "validForPeriods", "cooldownPeriods"]) {
    const result = validateAutoSceneTriggers([{
      ...validTrigger,
      [field]: Number.MAX_SAFE_INTEGER + 1,
    }]);
    assert.equal(result.triggers.length, 0, field);
    assert.match(result.errors[0], new RegExp(field));
  }
  const priority = validateAutoSceneTriggers([{
    ...validTrigger,
    priority: Number.MAX_SAFE_INTEGER + 1,
  }]);
  assert.equal(priority.triggers.length, 0);
  assert.match(priority.errors[0], /priority/);
});

test("rejects malformed trigger fields without discarding valid siblings", () => {
  const result = validateAutoSceneTriggers([
    validTrigger,
    { ...validTrigger, id: "bad_trigger", delayDays: 0 },
  ]);
  assert.equal(result.triggers.length, 1);
  assert.equal(result.triggers[0].id, "after_intro");
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /delayDays/);
});

test("rejects duplicate IDs, invalid conditions, and empty schedules", () => {
  const result = validateAutoSceneTriggers([
    validTrigger,
    { ...validTrigger },
    { ...validTrigger, id: "invalid_condition", conditions: [{ path: "unknown.path", operator: "eq", value: 1 }] },
    { ...validTrigger, id: "empty_schedule", availability: { days: [], periods: ["Morning"] } },
  ]);
  assert.equal(result.triggers.length, 1);
  assert.equal(result.errors.length, 3);
});

test("accepts nested scalar payload filters", () => {
  const result = validateAutoSceneTriggers([{
    ...validTrigger,
    steps: [{
      eventType: "npc.talked",
      match: { npc: { id: "maya", known: true }, interactionCount: 2, optional: null },
    }],
  }]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.triggers.length, 1);
});

test("rejects non-finite numeric payload filter values", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const result = validateAutoSceneTriggers([{
      ...validTrigger,
      steps: [{ eventType: "npc.talked", match: { interactionCount: value } }],
    }]);
    assert.equal(result.triggers.length, 0);
    assert.match(result.errors[0], /payload filters/);
  }
});

test("rejects payload filter arrays and empty path segments", () => {
  for (const match of [
    { tags: ["friend", "colleague"] },
    { "npc..id": "maya" },
    { npc: { tags: ["friend"] } },
  ]) {
    const result = validateAutoSceneTriggers([{
      ...validTrigger,
      steps: [{ eventType: "npc.talked", match }],
    }]);
    assert.equal(result.triggers.length, 0);
    assert.match(result.errors[0], /payload filters/);
  }
});

test("accepts scenes without automatic triggers", () => {
  assert.deepEqual(validateAutoSceneTriggers(undefined), { triggers: [], errors: [] });
});

test("rejects schedule values that cannot match the game clock", () => {
  const invalidDay = validateAutoSceneTriggers([
    { ...validTrigger, availability: { days: ["Funday"], periods: ["Evening"] } },
  ]);
  const invalidPeriod = validateAutoSceneTriggers([
    { ...validTrigger, availability: { days: ["Monday"], periods: ["evening"] } },
  ]);
  assert.equal(invalidDay.triggers.length, 0);
  assert.match(invalidDay.errors[0], /availability days/);
  assert.equal(invalidPeriod.triggers.length, 0);
  assert.match(invalidPeriod.errors[0], /availability periods/);
});

test("accepts wildcard schedule values", () => {
  const result = validateAutoSceneTriggers([
    { ...validTrigger, availability: { days: ["*"], periods: ["*"] } },
  ]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.triggers.length, 1);
});


test("rejects empty or unsupported automatic trigger availability dimensions", () => {
  for (const availability of [{}, { weekdays: ["Monday"] }, { days: ["Monday"], timeOfDay: ["Evening"] }]) {
    const result = validateAutoSceneTriggers([{ ...validTrigger, availability }]);
    assert.equal(result.triggers.length, 0);
    assert.match(result.errors[0], /availability dimensions/);
  }
});
