import test from "node:test";
import assert from "node:assert/strict";
import { ConditionEvaluator } from "./ConditionEvaluator.js";

const evaluator = new ConditionEvaluator();

test("scene visit conditions compare completed-session counts", () => {
  const state = { sceneVisits: { introduction: 2, work_shift: 1 } };
  assert.equal(evaluator.evaluate({ path: "sceneVisits.introduction", operator: "eq", value: 2 }, state), true);
  assert.equal(evaluator.evaluate({ path: "sceneVisits.work_shift", operator: "gte", value: 1 }, state), true);
  assert.equal(evaluator.evaluate({ path: "sceneVisits.work_shift", operator: "lt", value: 2 }, state), true);
});

test("an unvisited scene has a visit count of zero", () => {
  assert.equal(evaluator.evaluate({ path: "sceneVisits.first_meeting", operator: "eq", value: 0 }, {}), true);
  assert.equal(evaluator.evaluate({ path: "sceneVisits.first_meeting", operator: "gt", value: 0 }, {}), false);
});

test("scene visit conditions reject invalid paths and counts", () => {
  assert.throws(() => evaluator.validate({ path: "sceneVisits", operator: "eq", value: 1 }), /one specific scene/);
  assert.throws(() => evaluator.validate({ path: "sceneVisits.intro.extra", operator: "eq", value: 1 }), /one specific scene/);
  assert.throws(() => evaluator.validate({ path: "sceneVisits.intro", operator: "eq", value: -1 }), /non-negative whole-number/);
  assert.throws(() => evaluator.validate({ path: "sceneVisits.intro", operator: "eq", value: 1.5 }), /non-negative whole-number/);
  assert.throws(() => evaluator.validate({ path: "sceneVisits.intro", operator: "hasFlag" }), /one specific scene/);
});
