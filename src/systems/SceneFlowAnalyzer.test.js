import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSceneFlow } from "./SceneFlowAnalyzer.js";

test("follows sequential blocks and explicit branches from the configured start", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "text" },
    { id: "branch", type: "condition", trueNext: { blockId: "yes" }, falseNext: { blockId: "no" } },
    { id: "yes", type: "end" },
    { id: "no", type: "end" },
    { id: "unused", type: "end" },
  ], "start", "scene_a");

  assert.deepEqual([...result.reachable].sort(), ["branch", "no", "start", "yes"]);
  assert.deepEqual(result.unreachable, ["unused"]);
  assert.equal(result.invalidDestinations.length, 0);
  assert.equal(result.edgeCount, 3);
});

test("does not mistake a jump to another scene for a local block link", () => {
  const result = analyzeSceneFlow([
    { id: "launch", type: "jump", destination: { sceneId: "scene_b" } },
    { id: "same_id_elsewhere", type: "end" },
  ], "launch", "scene_a");

  assert.deepEqual([...result.reachable], ["launch"]);
  assert.deepEqual(result.unreachable, ["same_id_elsewhere"]);
  assert.equal(result.invalidDestinations.length, 0);
});

test("reports dangling local destinations and duplicate block IDs", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "jump", destination: { blockId: "missing" } },
    { id: "duplicate", type: "end" },
    { id: "duplicate", type: "end" },
  ], "start", "scene_a");

  assert.equal(result.invalidDestinations.length, 1);
  assert.equal(result.invalidDestinations[0].from, "start");
  assert.deepEqual([...result.duplicateIds], ["duplicate"]);
  assert.equal(result.invalidByBlock.has("start"), true);
});

test("reports incomplete content and missing destinations by block", () => {
  const result = analyzeSceneFlow([
    { id: "empty_text", type: "text", content: "  " },
    { id: "empty_media", type: "media", src: "" },
    { id: "choice", type: "choice", choices: [{ id: "", text: "", destination: null }] },
    { id: "condition", type: "condition", condition: {}, trueNext: null, falseNext: null },
    { id: "jump", type: "jump", destination: null },
  ], "empty_text", "scene_a");

  assert.equal(result.contentIssues.length, 8);
  assert.deepEqual([...new Set(result.contentIssues.map((entry) => entry.blockId))], [
    "empty_text", "empty_media", "choice", "condition", "jump",
  ]);
});

test("tracks explicit incoming links for safe deletion", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "choice", choices: [{ destination: { blockId: "target" } }] },
    { id: "target", type: "end" },
  ], "start", "scene_a");

  assert.deepEqual(result.explicitIncoming.get("target"), ["start"]);
});
