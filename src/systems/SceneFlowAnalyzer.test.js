import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSceneFlow, analyzeSceneJumpTargets, analyzeSceneChoiceReferences, analyzeSceneVisitReferences } from "./SceneFlowAnalyzer.js";

test("accepts keep media blocks without requiring a replacement asset", () => {
  const valid = analyzeSceneFlow([
    { id: "keep", type: "media", action: "keep" },
    { id: "end", type: "end" },
  ]);
  assert.equal(valid.contentIssues.length, 0);
});

test("validates optional media presentation properties on hide blocks", () => {
  const valid = analyzeSceneFlow([
    { id: "hide", type: "media", action: "hide", alt: "", controls: false, autoplay: false },
    { id: "end", type: "end" },
  ]);
  assert.equal(valid.contentIssues.length, 0);

  const invalid = analyzeSceneFlow([
    { id: "hide", type: "media", action: "hide", alt: 42, controls: "no", autoplay: 1 },
    { id: "end", type: "end" },
  ]);
  assert.equal(invalid.contentIssues.length, 3);
  assert.match(invalid.contentIssues[0].message, /alt text/);
  assert.match(invalid.contentIssues[1].message, /controls/);
  assert.match(invalid.contentIssues[2].message, /autoplay/);
});

test("validates waitForContinue on hide media blocks", () => {
  const valid = analyzeSceneFlow([
    { id: "hide", type: "media", action: "hide", waitForContinue: true },
    { id: "end", type: "end" },
  ]);
  assert.equal(valid.contentIssues.some((issue) => /waitForContinue/.test(issue.message)), false);

  const invalid = analyzeSceneFlow([
    { id: "hide", type: "media", action: "hide", waitForContinue: "yes" },
    { id: "end", type: "end" },
  ]);
  assert.equal(invalid.contentIssues.some((issue) => /waitForContinue/.test(issue.message)), true);
});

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


test("only jump blocks may target another scene", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "choice", choices: [{ id: "go", text: "Go", destination: { sceneId: "scene_b" } }] },
    { id: "launch", type: "jump", destination: { sceneId: "scene_b" } },
  ], "start", "scene_a");

  assert.equal(result.invalidDestinations.length, 1);
  assert.equal(result.invalidDestinations[0].from, "start");
  assert.match(result.invalidDestinations[0].reason, /Only jump blocks/);
});

test("reports duplicated response IDs and malformed cross-scene jumps", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "choice", choices: [
      { id: "same", text: "First", destination: { blockId: "end" } },
      { id: "same", text: "Second", destination: { blockId: "end" } },
    ] },
    { id: "bad_jump", type: "jump", destination: { sceneId: "scene_b", blockId: "end" } },
    { id: "end", type: "end" },
  ], "start", "scene_a");

  assert.equal(result.contentIssues.filter((entry) => entry.message.includes("duplicated")).length, 1);
  assert.equal(result.invalidDestinations.length, 1);
  assert.match(result.invalidDestinations[0].reason, /either another scene or a local block/);
});

test("reports unsupported block types and empty effect blocks", () => {
  const result = analyzeSceneFlow([
    { id: "start", type: "mystery" },
    { id: "effect", type: "effect", effects: [] },
  ], "start", "scene_a");

  assert.equal(result.contentIssues.length, 2);
  assert.match(result.contentIssues[0].message, /Unsupported block type/);
  assert.match(result.contentIssues[1].message, /no effects/);
});


test("does not silently fall back when a configured start block is missing", () => {
  const result = analyzeSceneFlow([
    { id: "first", type: "text", content: "Hello" },
    { id: "last", type: "end" },
  ], "missing_start", "scene_a");

  assert.equal(result.reachable.size, 0);
  assert.deepEqual(result.unreachable, ["first", "last"]);
  assert.equal(result.startBlockIssues.length, 1);
  assert.match(result.startBlockIssues[0].message, /does not exist/);
});

test("uses the first block only when no start block is configured", () => {
  const result = analyzeSceneFlow([
    { id: "first", type: "text", content: "Hello" },
    { id: "last", type: "end" },
  ], "", "scene_a");

  assert.deepEqual([...result.reachable], ["first", "last"]);
  assert.equal(result.startBlockIssues.length, 0);
});

test("detects automatic navigation cycles but ignores cycles interrupted by player input", () => {
  const result = analyzeSceneFlow([
    { id: "condition_a", type: "condition", condition: {}, trueNext: { blockId: "effect_b" }, falseNext: { blockId: "text" } },
    { id: "effect_b", type: "effect", effects: [{ type: "money", value: 1 }], next: { blockId: "condition_a" } },
    { id: "text", type: "text", content: "Player sees this" },
  ], "condition_a", "scene_a");

  assert.equal(result.automaticCycles.length, 1);
  assert.deepEqual(result.automaticCycles[0].blockIds.sort(), ["condition_a", "effect_b"]);
  assert.match(result.automaticCycles[0].message, /Add a player-controlled block/);
});

test("does not flag a media cycle when it waits for player continuation", () => {
  const result = analyzeSceneFlow([
    { id: "media", type: "media", src: "assets/scenes/a.png", waitForContinue: true, next: { blockId: "effect" } },
    { id: "effect", type: "effect", effects: [{ type: "money", value: 1 }], next: { blockId: "media" } },
  ], "media", "scene_a");

  assert.equal(result.automaticCycles.length, 0);
});

test("detects self-referencing automatic blocks", () => {
  const result = analyzeSceneFlow([
    { id: "loop", type: "jump", destination: { blockId: "loop" } },
  ], "loop", "scene_a");

  assert.equal(result.automaticCycles.length, 1);
  assert.deepEqual(result.automaticCycles[0].blockIds, ["loop"]);
});


test("validates media type and asset path while allowing hide actions without an asset", () => {
  const result = analyzeSceneFlow([
    { id: "bad_image", type: "media", mediaType: "image", src: "assets/scenes/clip.mp4" },
    { id: "bad_video", type: "media", mediaType: "video", src: "assets/characters/clip.mp4" },
    { id: "hidden", type: "media", action: "hide", mediaType: "image", src: "" },
    { id: "valid", type: "media", mediaType: "video", src: "assets/scenes/clip.webm", waitForContinue: true },
  ], "bad_image", "scene_a");

  assert.equal(result.contentIssues.length, 2);
  assert.match(result.contentIssues[0].message, /Image media must use/);
  assert.match(result.contentIssues[1].message, /Video media must use/);
});

test("reports unsupported media types", () => {
  const result = analyzeSceneFlow([
    { id: "media", type: "media", mediaType: "audio", src: "assets/scenes/clip.mp3" },
  ], "media", "scene_a");

  assert.equal(result.contentIssues.length, 1);
  assert.match(result.contentIssues[0].message, /Unsupported media type/);
});


test("validates condition paths, operators and comparison values against runtime rules", () => {
  const result = analyzeSceneFlow([
    { id: "bad_root", type: "condition", condition: { path: "unknown.value", operator: "eq", value: 1 }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "bad_operator", type: "condition", condition: { path: "player.age", operator: "contains", value: 1 }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "missing_value", type: "condition", condition: { path: "player.age", operator: "eq" }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "end", type: "end" },
  ], "bad_root", "scene_a");

  assert.equal(result.contentIssues.length, 3);
  assert.match(result.contentIssues[0].message, /path is not allowed/);
  assert.match(result.contentIssues[1].message, /invalid path or operator/);
  assert.match(result.contentIssues[2].message, /requires a comparison value/);
});

test("validates numeric comparison values and story flag paths", () => {
  const result = analyzeSceneFlow([
    { id: "bad_number", type: "condition", condition: { path: "player.age", operator: "gte", value: "18" }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "bad_flag", type: "condition", condition: { path: "storyFlags.chapter.unlocked", operator: "hasFlag" }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "end", type: "end" },
  ], "bad_number", "scene_a");

  assert.equal(result.contentIssues.length, 2);
  assert.match(result.contentIssues[0].message, /requires a numeric value/);
  assert.match(result.contentIssues[1].message, /single story flag path/);
});


test("validates media options and rejects unsupported media actions", () => {
  const result = analyzeSceneFlow([
    { id: "bad_action", type: "media", action: "replace", mediaType: "image", src: "assets/scenes/a.png" },
    { id: "bad_image_options", type: "media", mediaType: "image", src: "assets/scenes/b.png", controls: true },
    { id: "bad_wait", type: "media", mediaType: "video", src: "assets/scenes/c.mp4", waitForContinue: "yes" },
  ], "bad_action", "scene_a");

  assert.equal(result.contentIssues.length, 3);
  assert.match(result.contentIssues[0].message, /Unsupported media action/);
  assert.match(result.contentIssues[1].message, /cannot define video controls/);
  assert.match(result.contentIssues[2].message, /waitForContinue must be a boolean/);
});

test("validates individual effect entries and scene variable definitions", () => {
  const result = analyzeSceneFlow([
    { id: "bad_effects", type: "effect", effects: [null, { target: "money" }] },
    { id: "bad_variable", type: "effect", effects: [{ type: "sceneVariable", key: " ", value: 1 }] },
    { id: "valid", type: "effect", effects: [{ type: "scene_variable", key: "met_npc", value: true }] },
  ], "bad_effects", "scene_a");

  assert.equal(result.contentIssues.length, 3);
  assert.match(result.contentIssues[0].message, /Effect 1 must be/);
  assert.match(result.contentIssues[1].message, /Effect 2 must be/);
  assert.match(result.contentIssues[2].message, /Scene variable effects need/);
});

test("accepts embedded image data URLs in scene media blocks", () => {
  const result = analyzeSceneFlow([
    { id: "image", type: "media", mediaType: "image", src: "data:image/png;base64,iVBORw0KGgo=" },
    { id: "end", type: "end" },
  ], "image", "scene_a");

  assert.equal(result.contentIssues.length, 0);
});


test("warns when an implicit continuation falls into another explicit branch destination", () => {
  const result = analyzeSceneFlow([
    {
      id: "choice",
      type: "choice",
      choices: [
        { id: "first", text: "First", destination: { blockId: "first_branch" } },
        { id: "second", text: "Second", destination: { blockId: "second_branch" } },
      ],
    },
    { id: "first_branch", type: "text", content: "First branch" },
    { id: "second_branch", type: "text", content: "Second branch" },
    { id: "end", type: "end" },
  ], "choice", "scene_a");

  assert.equal(result.branchFallthroughs.length, 1);
  assert.equal(result.branchFallthroughs[0].from, "first_branch");
  assert.equal(result.branchFallthroughs[0].to, "second_branch");
  assert.match(result.branchFallthroughs[0].message, /explicit next destination/);
});

test("does not warn about ordinary sequential text blocks after a branch", () => {
  const result = analyzeSceneFlow([
    {
      id: "choice",
      type: "choice",
      choices: [{ id: "first", text: "First", destination: { blockId: "branch" } }],
    },
    { id: "branch", type: "text", content: "Branch text" },
    { id: "followup", type: "text", content: "Normal follow-up" },
    { id: "end", type: "end" },
  ], "choice", "scene_a");

  assert.equal(result.branchFallthroughs.length, 0);
});
test("centralizes duplicate ID and configured entry validation", () => {
  const duplicate = analyzeSceneFlow([
    { id: "entry", type: "text", content: "Hello" },
    { id: "entry", type: "end" },
  ], "entry", "scene_a");

  assert.deepEqual([...duplicate.duplicateIds], ["entry"]);
  assert.equal(duplicate.contentIssues.some((entry) => entry.message === 'Scene contains duplicate block ID "entry".'), true);
  assert.equal(duplicate.startBlockId, "entry");

  const missingEntry = analyzeSceneFlow([
    { id: "entry", type: "text", content: "Hello" },
  ], "missing", "scene_a");
  assert.equal(missingEntry.startBlockId, "");
  assert.equal(missingEntry.startBlockIssues.length, 1);
});

test("uses runtime scene-variable validation for effect block definitions", () => {
  const result = analyzeSceneFlow([
    { id: "empty_key", type: "effect", effects: [{ type: "sceneVariable", key: " ", value: true }] },
    { id: "non_finite", type: "effect", effects: [{ type: "sceneVariable", key: "count", value: Number.POSITIVE_INFINITY }] },
    { id: "valid", type: "effect", effects: [{ type: "sceneVariable", key: "count", value: 2 }] },
  ], "empty_key", "scene_a");

  assert.equal(result.contentIssues.length, 2);
  assert.match(result.contentIssues[0].message, /Scene variable effects need/);
  assert.match(result.contentIssues[1].message, /Scene variable effects need/);
});

test("validates the full target scene before allowing a cross-scene jump", async () => {
  const { analyzeSceneJumpTargets } = await import("./SceneFlowAnalyzer.js");
  const issues = analyzeSceneJumpTargets([
    { id: "missing", type: "jump", destination: { sceneId: "unknown_scene" } },
    { id: "empty", type: "jump", destination: { sceneId: "empty_scene" } },
    { id: "bad_entry", type: "jump", destination: { sceneId: "bad_entry_scene" } },
    { id: "bad_content", type: "jump", destination: { sceneId: "bad_content_scene" } },
    { id: "bad_cycle", type: "jump", destination: { sceneId: "cycle_scene" } },
    { id: "valid", type: "jump", destination: { sceneId: "valid_scene" } },
  ], [
    { id: "empty_scene", blocks: [] },
    { id: "bad_entry_scene", startBlockId: "missing", blocks: [{ id: "entry", type: "text", content: "Entry" }] },
    { id: "bad_content_scene", blocks: [{ id: "entry", type: "text", content: " " }] },
    { id: "cycle_scene", blocks: [{ id: "loop", type: "jump", destination: { blockId: "loop" } }] },
    { id: "valid_scene", startBlockId: "entry", blocks: [{ id: "entry", type: "text", content: "Ready" }] },
  ]);

  assert.equal(issues.length, 5);
  assert.match(issues[0].message, /unknown scene/);
  assert.match(issues[1].message, /has no blocks/);
  assert.match(issues[2].message, /invalid configured start block/);
  assert.match(issues[3].message, /Text block has no content/);
  assert.match(issues[4].message, /automatic navigation cycle/i);
});

test("detects automatic loops that span multiple scenes", () => {
  const scenes = [
    { id: "scene_a", blocks: [{ id: "to_b", type: "jump", destination: { sceneId: "scene_b" } }] },
    { id: "scene_b", blocks: [{ id: "to_c", type: "jump", destination: { sceneId: "scene_c" } }] },
    { id: "scene_c", blocks: [{ id: "to_a", type: "jump", destination: { sceneId: "scene_a" } }] },
  ];
  const issues = analyzeSceneJumpTargets(scenes[0].blocks, scenes, "scene_a");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].blockId, "to_b");
  assert.match(issues[0].message, /automatic loop/);
});

test("does not report cross-scene loops through unreachable jump blocks", () => {
  const scenes = [
    { id: "scene_a", blocks: [
      { id: "start", type: "text", content: "Visible", next: { blockId: "end" } },
      { id: "unused_jump", type: "jump", destination: { sceneId: "scene_b" } },
      { id: "end", type: "end" },
    ] },
    { id: "scene_b", blocks: [{ id: "to_a", type: "jump", destination: { sceneId: "scene_a" } }] },
  ];
  const issues = analyzeSceneJumpTargets(scenes[0].blocks, scenes, "scene_a");
  assert.equal(issues.length, 0);
});

test("accepts acyclic cross-scene navigation", () => {
  const scenes = [
    { id: "scene_a", blocks: [{ id: "to_b", type: "jump", destination: { sceneId: "scene_b" } }] },
    { id: "scene_b", blocks: [{ id: "text", type: "text", content: "Reached destination" }] },
  ];
  const issues = analyzeSceneJumpTargets(scenes[0].blocks, scenes, "scene_a");
  assert.equal(issues.length, 0);
});

test("does not classify cross-scene routes separated by player input as automatic loops", () => {
  const scenes = [
    { id: "scene_a", blocks: [
      { id: "start", type: "text", content: "Continue", next: { blockId: "to_b" } },
      { id: "to_b", type: "jump", destination: { sceneId: "scene_b" } },
    ] },
    { id: "scene_b", blocks: [{ id: "to_a", type: "jump", destination: { sceneId: "scene_a" } }] },
  ];
  const issues = analyzeSceneJumpTargets(scenes[0].blocks, scenes, "scene_a");
  assert.equal(issues.length, 0);
});


test("validates references to previously selected scene choices", () => {
  const scenes = [
    { id: "origin", blocks: [{ id: "ask", type: "choice", choices: [{ id: "yes", text: "Yes" }, { id: "no", text: "No" }] }] },
    { id: "other", blocks: [{ id: "plain", type: "text", content: "Hello" }] },
  ];
  const blocks = [
    { id: "valid", type: "condition", condition: { path: "sceneChoices.origin.ask", operator: "eq", value: "yes" } },
    { id: "missing_scene", type: "condition", condition: { path: "sceneChoices.unknown.ask", operator: "eq", value: "yes" } },
    { id: "missing_block", type: "condition", condition: { path: "sceneChoices.origin.missing", operator: "eq", value: "yes" } },
    { id: "wrong_type", type: "condition", condition: { path: "sceneChoices.other.plain", operator: "eq", value: "yes" } },
    { id: "missing_choice", type: "condition", condition: { path: "sceneChoices.origin.ask", operator: "eq", value: "maybe" } },
    { id: "bad_path", type: "condition", condition: { path: "sceneChoices.origin", operator: "eq", value: "yes" } },
  ];
  const issues = analyzeSceneChoiceReferences(blocks, scenes);
  assert.equal(issues.length, 5);
  assert.deepEqual(issues.map((entry) => entry.blockId), ["missing_scene", "missing_block", "wrong_type", "missing_choice", "bad_path"]);
});

test("uses the current draft when validating references to its own choices", () => {
  const issues = analyzeSceneChoiceReferences([
    { id: "gate", type: "condition", condition: { path: "sceneChoices.current.ask", operator: "eq", value: "continue" } },
  ], [], "current", [
    { id: "ask", type: "choice", choices: [{ id: "continue", text: "Continue" }] },
  ]);
  assert.deepEqual(issues, []);
});


test("rejects malformed past-choice condition operators and values", () => {
  const result = analyzeSceneFlow([
    { id: "bad_operator", type: "condition", condition: { path: "sceneChoices.origin.ask", operator: "gt", value: 1 }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "bad_value", type: "condition", condition: { path: "sceneChoices.origin.ask", operator: "eq", value: 1 }, trueNext: { blockId: "end" }, falseNext: { blockId: "end" } },
    { id: "end", type: "end" },
  ], "bad_operator", "scene");
  assert.equal(result.contentIssues.length, 2);
  assert.match(result.contentIssues[0].message, /equals or does not equal/);
  assert.match(result.contentIssues[1].message, /valid choice ID/);
});


test("validates references to scenes used by visit-count conditions", () => {
  const issues = analyzeSceneVisitReferences([
    { id: "valid", type: "condition", condition: { path: "sceneVisits.intro", operator: "gte", value: 1 } },
    { id: "missing", type: "condition", condition: { path: "sceneVisits.unknown", operator: "gte", value: 1 } },
    { id: "bad_path", type: "condition", condition: { path: "sceneVisits.intro.extra", operator: "eq", value: 1 } },
  ], [{ id: "intro" }]);
  assert.equal(issues.length, 2);
  assert.deepEqual(issues.map((entry) => entry.blockId), ["missing", "bad_path"]);
});
