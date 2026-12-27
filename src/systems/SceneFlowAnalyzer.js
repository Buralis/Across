import { isValidSceneVariableEntry } from "./SceneVariables.js";
import { ConditionEvaluator } from "./ConditionEvaluator.js";

const conditionEvaluator = new ConditionEvaluator();

function addDestination(edges, invalidDestinations, from, destination, ids, sceneId, explicit = true, allowSceneJump = false) {
  if (destination == null) return;
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) {
    invalidDestinations.push({ from, destination, reason: "Destination must be an object." });
    return;
  }

  if (destination.sceneId && destination.sceneId !== sceneId) {
    if (allowSceneJump && !destination.blockId) return;
    invalidDestinations.push({
      from,
      destination,
      reason: allowSceneJump
        ? "A scene jump must target either another scene or a local block, not both."
        : "Only jump blocks can target another scene.",
    });
    return;
  }

  if (typeof destination.blockId !== "string" || !destination.blockId) {
    if (destination.sceneId === sceneId) {
      invalidDestinations.push({ from, destination, reason: "A destination in this scene needs a block ID." });
    }
    return;
  }

  if (!ids.has(destination.blockId)) {
    invalidDestinations.push({
      from,
      destination,
      reason: 'Unknown block "' + destination.blockId + '".',
    });
    return;
  }

  edges.push({ from, to: destination.blockId, explicit });
}

export function analyzeSceneFlow(blocks, startBlockId = "", sceneId = "") {
  const entries = Array.isArray(blocks) ? blocks : [];
  const ids = new Set();
  const duplicateIds = new Set();
  for (const block of entries) {
    if (!block?.id) continue;
    if (ids.has(block.id)) duplicateIds.add(block.id);
    ids.add(block.id);
  }

  const edges = [];
  const invalidDestinations = [];
  const contentIssues = [];
  const issue = (block, message) => contentIssues.push({ blockId: block?.id ?? "", message });
  for (const id of duplicateIds) {
    issue({ id }, 'Scene contains duplicate block ID "' + id + '".');
  }

  entries.forEach((block, index) => {
    if (!block || typeof block !== "object") return;
    if (typeof block.id !== "string" || !block.id.trim()) issue(block, "Missing block ID.");
    if (!block.id) return;

    if (block.type === "text") {
      if (typeof block.content !== "string" || !block.content.trim()) issue(block, "Text block has no content.");
    } else if (block.type === "media") {
      if (block.action !== undefined && !["show", "hide", "keep"].includes(block.action)) {
        issue(block, 'Unsupported media action "' + String(block.action) + '".');
      }
      if (block.action !== "hide" && block.action !== "keep") {
        if (typeof block.src !== "string" || !block.src.trim()) {
          issue(block, "Media block has no asset path.");
        } else {
          const path = block.src;
          const isImage = /^assets\/scenes\/.+\.(svg|png|jpe?g|webp)$/i.test(path) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(path);
          const isVideo = /^assets\/scenes\/.+\.(mp4|webm)$/i.test(path);
          if (block.mediaType === "image" && !isImage) issue(block, "Image media must use an assets/scenes/ path with an SVG, PNG, JPG or WEBP extension.");
          else if (block.mediaType === "video" && !isVideo) issue(block, "Video media must use an assets/scenes/ path with an MP4 or WEBM extension.");
          else if (!["image", "video"].includes(block.mediaType)) issue(block, 'Unsupported media type "' + String(block.mediaType ?? "") + '".');
          if (block.mediaType === "image" && (block.controls !== undefined || block.autoplay !== undefined)) {
            issue(block, "Image media cannot define video controls or autoplay.");
          }
        }
      }
      if (block.alt !== undefined && typeof block.alt !== "string") issue(block, "Media alt text must be a string.");
      if (block.controls !== undefined && typeof block.controls !== "boolean") issue(block, "Media controls must be a boolean.");
      if (block.autoplay !== undefined && typeof block.autoplay !== "boolean") issue(block, "Media autoplay must be a boolean.");
      if (block.waitForContinue !== undefined && typeof block.waitForContinue !== "boolean") {
        issue(block, "Media waitForContinue must be a boolean.");
      }
    } else if (block.type === "choice") {
      if (!Array.isArray(block.choices) || !block.choices.length) issue(block, "Choice block has no responses.");
      const choiceIds = new Set();
      for (const [choiceIndex, choice] of (block.choices ?? []).entries()) {
        const choiceId = typeof choice?.id === "string" ? choice.id.trim() : "";
        const choiceText = typeof choice?.text === "string" ? choice.text.trim() : "";
        if (!choiceId || !choiceText) issue(block, "Response " + (choiceIndex + 1) + " needs an ID and text.");
        if (choiceId && choiceIds.has(choiceId)) issue(block, 'Response ID "' + choiceId + '" is duplicated in this choice block.');
        if (choiceId) choiceIds.add(choiceId);
        if (!choice?.destination) issue(block, "Response " + (choiceIndex + 1) + " has no destination.");
      }
    } else if (block.type === "condition") {
      try {
        conditionEvaluator.validate(block.condition);
      } catch (error) {
        issue(block, error.message || "Condition is invalid.");
      }
      if (!block.trueNext) issue(block, "True destination is missing.");
      if (!block.falseNext) issue(block, "False destination is missing.");
    } else if (block.type === "check") {
      if (!block.check?.attributeId || !Number.isFinite(block.check?.difficulty)) issue(block, "D100 check needs an attribute and difficulty.");
      if (!block.check?.successNext) issue(block, "Success destination is missing.");
      if (!block.check?.failureNext) issue(block, "Failure destination is missing.");
    } else if (block.type === "jump") {
      if (!block.destination) issue(block, "Jump destination is missing.");
    } else if (block.type === "effect") {
      if (!Array.isArray(block.effects) || block.effects.length === 0) {
        issue(block, "Effect block has no effects.");
      } else {
        for (const [effectIndex, effect] of block.effects.entries()) {
          if (!effect || typeof effect !== "object" || Array.isArray(effect) || typeof effect.type !== "string" || !effect.type) {
            issue(block, "Effect " + (effectIndex + 1) + " must be a valid effect object with a type.");
            continue;
          }
          if (["sceneVariable", "scene_variable"].includes(effect.type)) {
            if (
              !Object.hasOwn(effect, "value") ||
              !isValidSceneVariableEntry(effect.key, effect.value)
            ) {
              issue(block, "Scene variable effects need a non-empty key and a finite scalar value.");
            }
          }
        }
      }
    } else if (block.type !== "end") {
      issue(block, 'Unsupported block type "' + String(block.type ?? "") + '".');
    }

    if (block.type === "choice") {
      for (const choice of block.choices ?? []) {
        addDestination(edges, invalidDestinations, block.id, choice?.destination, ids, sceneId);
      }
    } else if (block.type === "condition") {
      addDestination(edges, invalidDestinations, block.id, block.trueNext, ids, sceneId);
      addDestination(edges, invalidDestinations, block.id, block.falseNext, ids, sceneId);
    } else if (block.type === "check") {
      addDestination(edges, invalidDestinations, block.id, block.check?.successNext, ids, sceneId);
      addDestination(edges, invalidDestinations, block.id, block.check?.failureNext, ids, sceneId);
    } else if (block.type === "jump") {
      addDestination(edges, invalidDestinations, block.id, block.destination, ids, sceneId, true, true);
    } else if (block.type !== "end" && ["text", "media", "effect"].includes(block.type)) {
      if (Object.hasOwn(block, "next")) {
        addDestination(edges, invalidDestinations, block.id, block.next, ids, sceneId);
      } else {
        const next = entries[index + 1];
        if (next?.id) edges.push({ from: block.id, to: next.id, explicit: false });
      }
    }
  });

  const outgoing = new Map();
  const incoming = new Map();
  const explicitIncoming = new Map();
  const invalidByBlock = new Set(invalidDestinations.map((entry) => entry.from));
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge.to);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    if (edge.explicit) {
      explicitIncoming.set(edge.to, [...(explicitIncoming.get(edge.to) ?? []), edge.from]);
    }
  }

  // An implicit sequential edge between two blocks that are both explicit
  // branch destinations is often an accidental fallthrough: selecting the
  // first branch silently enters the next branch when its text is continued.
  const branchFallthroughs = edges
    .filter((edge) => !edge.explicit && explicitIncoming.has(edge.from) && explicitIncoming.has(edge.to))
    .map((edge) => ({
      from: edge.from,
      to: edge.to,
      message: 'Implicit continuation from "' + edge.from + '" enters "' + edge.to + '", which is also a branch destination. Add an explicit next destination or reorder the blocks if this is intentional.',
    }));

  // Automatic blocks are processed without player input. A cycle made entirely
  // of these blocks would hit the runtime safety limit instead of presenting content.
  const automaticTypes = new Set(["condition", "jump", "effect", "media"]);
  const automaticIds = new Set(entries
    .filter((block) => automaticTypes.has(block?.type) && !(block.type === "media" && block.waitForContinue === true))
    .map((block) => block.id)
    .filter((id) => typeof id === "string" && id));
  const automaticGraph = new Map();
  for (const edge of edges) {
    if (automaticIds.has(edge.from) && automaticIds.has(edge.to)) {
      if (!automaticGraph.has(edge.from)) automaticGraph.set(edge.from, []);
      automaticGraph.get(edge.from).push(edge.to);
    }
  }
  let cycleIndex = 0;
  const cycleStack = [];
  const cycleIndexes = new Map();
  const cycleLowLinks = new Map();
  const cycleOnStack = new Set();
  const automaticCycles = [];
  const visitAutomatic = (id) => {
    cycleIndexes.set(id, cycleIndex);
    cycleLowLinks.set(id, cycleIndex++);
    cycleStack.push(id);
    cycleOnStack.add(id);
    for (const next of automaticGraph.get(id) ?? []) {
      if (!cycleIndexes.has(next)) {
        visitAutomatic(next);
        cycleLowLinks.set(id, Math.min(cycleLowLinks.get(id), cycleLowLinks.get(next)));
      } else if (cycleOnStack.has(next)) {
        cycleLowLinks.set(id, Math.min(cycleLowLinks.get(id), cycleIndexes.get(next)));
      }
    }
    if (cycleLowLinks.get(id) !== cycleIndexes.get(id)) return;
    const component = [];
    let member;
    do {
      member = cycleStack.pop();
      cycleOnStack.delete(member);
      component.push(member);
    } while (member !== id);
    const selfLoop = (automaticGraph.get(id) ?? []).includes(id);
    if (component.length > 1 || selfLoop) {
      automaticCycles.push({
        blockIds: component.reverse(),
        message: "Automatic navigation cycle: " + component.join(" → ") + ". Add a player-controlled block or change a destination.",
      });
    }
  };
  for (const id of automaticIds) {
    if (!cycleIndexes.has(id)) visitAutomatic(id);
  }

  const startBlockIssues = [];
  const firstBlockId = entries.find((block) => typeof block?.id === "string" && block.id.trim())?.id ?? "";
  const start = startBlockId ? (ids.has(startBlockId) ? startBlockId : "") : firstBlockId;
  if (startBlockId && !ids.has(startBlockId)) {
    startBlockIssues.push({
      blockId: startBlockId,
      message: 'Scene "' + sceneId + '" has an invalid configured start block "' + startBlockId + '".',
    });
  }

  // Track automatic-only reachability separately from ordinary reachability.
  // A cross-scene loop is only a guaranteed automatic loop when every jump in
  // the route can run without waiting for player input.
  const automaticReachable = new Set();
  const automaticPending = automaticIds.has(startBlockId ? start : firstBlockId)
    ? [startBlockId ? start : firstBlockId]
    : [];
  while (automaticPending.length) {
    const current = automaticPending.pop();
    if (automaticReachable.has(current)) continue;
    automaticReachable.add(current);
    automaticPending.push(...(automaticGraph.get(current) ?? []));
  }

  const reachable = new Set();
  const pending = start ? [start] : [];
  while (pending.length) {
    const current = pending.pop();
    if (reachable.has(current)) continue;
    reachable.add(current);
    pending.push(...(outgoing.get(current) ?? []));
  }

  return {
    reachable,
    automaticReachable,
    unreachable: entries.map((block) => block?.id).filter((id) => id && !reachable.has(id)),
    incoming,
    explicitIncoming,
    invalidDestinations,
    contentIssues,
    automaticCycles,
    branchFallthroughs,
    startBlockIssues,
    startBlockId: start,
    invalidByBlock,
    duplicateIds,
    edgeCount: edges.length,
  };
}


export function analyzeSceneJumpTargets(blocks, scenes, currentSceneId = "", currentStartBlockId = "") {
  const sceneById = new Map(
    (Array.isArray(scenes) ? scenes : [])
      .filter((scene) => typeof scene?.id === "string" && scene.id)
      .map((scene) => [scene.id, scene]),
  );
  if (currentSceneId) {
    sceneById.set(currentSceneId, { id: currentSceneId, startBlockId: currentStartBlockId, blocks });
  }

  const issues = [];
  const validationCache = new Map();
  const flowCache = new Map();
  const graph = new Map();
  const currentFlow = currentSceneId
    ? analyzeSceneFlow(blocks, currentStartBlockId, currentSceneId)
    : null;

  const getFlow = (scene) => {
    if (!flowCache.has(scene.id)) {
      flowCache.set(scene.id, analyzeSceneFlow(scene.blocks, scene.startBlockId ?? "", scene.id));
    }
    return flowCache.get(scene.id);
  };

  for (const scene of sceneById.values()) {
    if (!Array.isArray(scene.blocks) || scene.blocks.length === 0) continue;
    const flow = getFlow(scene);
    for (const block of scene.blocks) {
      if (block?.type !== "jump" || !flow.automaticReachable.has(block.id) || !block.destination?.sceneId) continue;
      const targetId = block.destination.sceneId;
      if (!sceneById.has(targetId)) continue;
      if (!graph.has(scene.id)) graph.set(scene.id, []);
      graph.get(scene.id).push({ targetId, blockId: block.id });
    }
  }

  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.type !== "jump" || !block.destination?.sceneId) continue;
    const targetId = block.destination.sceneId;
    const target = sceneById.get(targetId);

    if (!target) {
      issues.push({
        blockId: block.id ?? "",
        targetSceneId: targetId,
        message: 'Jump targets unknown scene "' + targetId + '".',
      });
      continue;
    }

    if (!validationCache.has(targetId)) {
      if (!Array.isArray(target.blocks) || target.blocks.length === 0) {
        validationCache.set(targetId, ['Scene "' + targetId + '" has no blocks.']);
      } else {
        const flow = getFlow(target);
        validationCache.set(targetId, [
          ...flow.contentIssues.map((entry) => entry.message),
          ...flow.invalidDestinations.map((entry) => entry.reason),
          ...flow.automaticCycles.map((entry) => entry.message),
          ...flow.startBlockIssues.map((entry) => entry.message),
        ]);
      }
    }

    for (const message of validationCache.get(targetId)) {
      issues.push({
        blockId: block.id ?? "",
        targetSceneId: targetId,
        message: 'Jump target scene "' + targetId + '" is invalid: ' + message,
      });
    }

    if (currentSceneId && currentFlow?.automaticReachable.has(block.id)) {
      const pending = [targetId];
      const visited = new Set();
      let returnsToSource = false;
      while (pending.length && !returnsToSource) {
        const sceneId = pending.shift();
        if (sceneId === currentSceneId) {
          returnsToSource = true;
          break;
        }
        if (visited.has(sceneId)) continue;
        visited.add(sceneId);
        pending.push(...(graph.get(sceneId) ?? []).map((edge) => edge.targetId));
      }
      if (returnsToSource) {
        issues.push({
          blockId: block.id ?? "",
          targetSceneId: targetId,
          message: 'Cross-scene jump can create an automatic loop returning to scene "' + currentSceneId + '".',
        });
      }
    }
  }

  return issues;
}


export function analyzeSceneChoiceReferences(blocks, scenes, currentSceneId = "", currentBlocks = blocks) {
  const sceneById = new Map(
    (Array.isArray(scenes) ? scenes : [])
      .filter((scene) => typeof scene?.id === "string" && scene.id)
      .map((scene) => [scene.id, scene]),
  );
  if (currentSceneId) sceneById.set(currentSceneId, { id: currentSceneId, blocks: currentBlocks });

  const issues = [];
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.type !== "condition" || typeof block.condition?.path !== "string") continue;
    const segments = block.condition.path.split(".");
    if (segments[0] !== "sceneChoices") continue;
    if (segments.length !== 3 || segments.some((segment) => !segment)) {
      issues.push({ blockId: block.id ?? "", message: "Past-choice conditions must reference a specific scene and choice block." });
      continue;
    }

    const [, sceneId, choiceBlockId] = segments;
    const scene = sceneById.get(sceneId);
    if (!scene) {
      issues.push({ blockId: block.id ?? "", message: 'Past-choice condition references unknown scene "' + sceneId + '".' });
      continue;
    }
    const matches = (Array.isArray(scene.blocks) ? scene.blocks : []).filter((entry) => entry?.id === choiceBlockId);
    if (matches.length !== 1) {
      issues.push({ blockId: block.id ?? "", message: matches.length ? 'Past-choice condition references ambiguous block "' + choiceBlockId + '".' : 'Past-choice condition references missing block "' + choiceBlockId + '".' });
      continue;
    }
    const choiceBlock = matches[0];
    if (choiceBlock.type !== "choice") {
      issues.push({ blockId: block.id ?? "", message: 'Past-choice reference "' + sceneId + "." + choiceBlockId + '" is not a choice block.' });
      continue;
    }
    const choiceId = block.condition.value;
    const matchingChoices = (Array.isArray(choiceBlock.choices) ? choiceBlock.choices : []).filter((choice) => choice?.id === choiceId);
    if (matchingChoices.length !== 1) {
      issues.push({ blockId: block.id ?? "", message: matchingChoices.length ? 'Past-choice condition references ambiguous response "' + choiceId + '".' : 'Past-choice condition references missing response "' + String(choiceId ?? "") + '".' });
    }
  }
  return issues;
}


export function analyzeSceneVisitReferences(blocks, scenes, currentSceneId = "") {
  const knownSceneIds = new Set((Array.isArray(scenes) ? scenes : [])
    .map((scene) => scene?.id).filter((id) => typeof id === "string" && id));
  if (currentSceneId) knownSceneIds.add(currentSceneId);
  const issues = [];
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.type !== "condition" || typeof block.condition?.path !== "string") continue;
    const segments = block.condition.path.split(".");
    if (segments[0] !== "sceneVisits") continue;
    if (segments.length !== 2 || !segments[1]) {
      issues.push({ blockId: block.id ?? "", message: "Scene-visit conditions must reference exactly one scene." });
    } else if (!knownSceneIds.has(segments[1])) {
      issues.push({ blockId: block.id ?? "", message: 'Scene-visit condition references unknown scene "' + segments[1] + '".' });
    }
  }
  return issues;
}
