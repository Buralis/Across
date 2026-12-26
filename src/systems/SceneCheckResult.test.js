import test from "node:test";
import assert from "node:assert/strict";
import { isValidSceneCheck, isValidSceneCheckResult } from "./SceneCheckResult.js";

const validResult = {
  success: true,
  roll: 4,
  target: 60,
  outcome: "critical_success",
};

test("accepts valid normal and critical D100 results", () => {
  assert.equal(isValidSceneCheckResult(validResult), true);
  assert.equal(isValidSceneCheckResult({
    success: false,
    roll: 98,
    target: 60,
    outcome: "critical_failure",
  }), true);
});

test("rejects D100 results with contradictory outcome data", () => {
  assert.equal(isValidSceneCheckResult({
    ...validResult,
    success: false,
  }), false);
  assert.equal(isValidSceneCheckResult({
    ...validResult,
    outcome: "failure",
  }), false);
  assert.equal(isValidSceneCheckResult({
    ...validResult,
    roll: 101,
  }), false);
  assert.equal(isValidSceneCheckResult({
    ...validResult,
    target: 0,
  }), false);
});

test("validates the scene and block identity attached to a check", () => {
  assert.equal(isValidSceneCheck({
    sceneId: "intro",
    blockId: "strength_check",
    result: validResult,
  }), true);
  assert.equal(isValidSceneCheck({
    sceneId: "",
    blockId: "strength_check",
    result: validResult,
  }), false);
  assert.equal(isValidSceneCheck({
    sceneId: "intro",
    blockId: "strength_check",
    result: { ...validResult, roll: 101 },
  }), false);
});
