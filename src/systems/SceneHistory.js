import { isValidSceneCheck } from "./SceneCheckResult.js";
import { isValidSceneVariables } from "./SceneVariables.js";
import { analyzeSceneFlow } from "./SceneFlowAnalyzer.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidSceneBlockVisit(visit, scenesById = null) {
  if (!isRecord(visit) ||
    typeof visit.sceneId !== "string" || !visit.sceneId.trim() ||
    typeof visit.blockId !== "string" || !visit.blockId.trim() ||
    typeof visit.blockType !== "string" || !visit.blockType.trim()) return false;
  if (!(scenesById instanceof Map)) return true;
  const scene = scenesById.get(visit.sceneId);
  return scene?.blocks?.some((block) =>
    block.id === visit.blockId && block.type === visit.blockType
  ) === true;
}

function isValidMarker(marker) {
  if (!isRecord(marker) ||
    !Number.isInteger(marker.day) || marker.day < 1 ||
    !Number.isInteger(marker.periodIndex) || marker.periodIndex < 0 || marker.periodIndex >= 4) {
    return false;
  }
  const periods = ["Morning", "Day", "Evening", "Night"];
  const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  if (marker.periodName !== undefined && marker.periodName !== periods[marker.periodIndex]) return false;
  if (marker.weekdayIndex !== undefined &&
    (!Number.isInteger(marker.weekdayIndex) || marker.weekdayIndex < 0 || marker.weekdayIndex >= 7)) return false;
  if (marker.weekdayName !== undefined &&
    (!Number.isInteger(marker.weekdayIndex) || marker.weekdayName !== weekdays[marker.weekdayIndex])) return false;
  if (marker.periodDurationMinutes !== undefined &&
    (!Number.isInteger(marker.periodDurationMinutes) || marker.periodDurationMinutes <= 0)) return false;
  if (marker.minutesConsumed !== undefined &&
    (!Number.isInteger(marker.minutesConsumed) || marker.minutesConsumed < 0 ||
      (marker.periodDurationMinutes !== undefined && marker.minutesConsumed > marker.periodDurationMinutes))) return false;
  if (marker.minutesRemaining !== undefined) {
    if (!Number.isInteger(marker.minutesRemaining) || marker.minutesRemaining < 0 ||
      marker.periodDurationMinutes === undefined || marker.minutesConsumed === undefined ||
      marker.minutesRemaining !== marker.periodDurationMinutes - marker.minutesConsumed) return false;
  }
  if (marker.date !== undefined) {
    const date = marker.date;
    const seasons = ["spring", "summer", "autumn", "winter"];
    if (!isRecord(date) ||
      !Number.isInteger(date.year) || date.year < 1 ||
      !seasons.includes(date.season) ||
      !Number.isInteger(date.dayOfSeason) || date.dayOfSeason < 1 || date.dayOfSeason > 28) return false;
    const calendarDay = (date.year - 1) * 112 + seasons.indexOf(date.season) * 28 + date.dayOfSeason;
    if (calendarDay !== marker.day) return false;
  }
  return true;
}

function compareMarkers(left, right) {
  return left.day - right.day ||
    left.periodIndex - right.periodIndex ||
    (left.minutesConsumed ?? 0) - (right.minutesConsumed ?? 0);
}

export function areSceneDecisionsWithinTimeRange(choices, checks, startedAt = null, endedAt = null) {
  if (!Array.isArray(choices) || !Array.isArray(checks)) return false;
  const decisionGroups = [choices, checks];
  for (const decisions of decisionGroups) {
    let previousAt = null;
    for (const decision of decisions) {
      if (decision?.at === undefined) continue;
      if (!isValidMarker(decision.at)) return false;
      if (startedAt && compareMarkers(decision.at, startedAt) < 0) return false;
      if (endedAt && compareMarkers(decision.at, endedAt) > 0) return false;
      if (previousAt && compareMarkers(decision.at, previousAt) < 0) return false;
      previousAt = decision.at;
    }
  }
  return true;
}
function isValidSceneChoice(choice) {
  return isRecord(choice) &&
    typeof choice.sceneId === "string" && choice.sceneId.trim().length > 0 &&
    typeof choice.blockId === "string" && choice.blockId.trim().length > 0 &&
    typeof choice.choiceId === "string" && choice.choiceId.trim().length > 0 &&
    (choice.at === undefined || isValidMarker(choice.at));
}

export function areSceneProgressReferencesValid(choices, checks, scenesById = null) {
  if (!Array.isArray(choices) || !choices.every(isValidSceneChoice) ||
    !Array.isArray(checks) || !checks.every((check) =>
      isValidSceneCheck(check) && (check.at === undefined || isValidMarker(check.at))
    )) return false;
  if (!(scenesById instanceof Map)) return true;

  // Resolve each referenced scene's blocks once; saves may contain many
  // decisions from the same scene across repeated visits.
  const blocksBySceneId = new Map();
  const getBlocksById = (sceneId) => {
    if (!blocksBySceneId.has(sceneId)) {
      const scene = scenesById.get(sceneId);
      blocksBySceneId.set(
        sceneId,
        scene
          ? new Map((scene.blocks ?? []).map((block) => [
            block.id,
            {
              type: block.type,
              choiceIds: block.type === "choice" && Array.isArray(block.choices)
                ? new Set(block.choices.map((choice) => choice?.id))
                : null,
            },
          ]))
          : null,
      );
    }
    return blocksBySceneId.get(sceneId);
  };

  for (const choice of choices) {
    const block = getBlocksById(choice.sceneId)?.get(choice.blockId);
    if (block?.type !== "choice" || !block.choiceIds?.has(choice.choiceId)) return false;
  }
  for (const check of checks) {
    if (getBlocksById(check.sceneId)?.get(check.blockId)?.type !== "check") return false;
  }
  return true;
}

function getLocalDestinationIds(destination, sceneId) {
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) return [];
  if (destination.sceneId && destination.sceneId !== sceneId) return [];
  return typeof destination.blockId === "string" && destination.blockId
    ? [destination.blockId]
    : [];
}

function getPossibleNextBlockIds(scene, block, blockIndexById = null) {
  if (!scene || !block) return [];
  if (block.type === "choice") {
    return (block.choices ?? []).flatMap((choice) =>
      getLocalDestinationIds(choice?.destination, scene.id)
    );
  }
  if (block.type === "condition") {
    return [
      ...getLocalDestinationIds(block.trueNext, scene.id),
      ...getLocalDestinationIds(block.falseNext, scene.id),
    ];
  }
  if (block.type === "check") {
    return [
      ...getLocalDestinationIds(block.check?.successNext, scene.id),
      ...getLocalDestinationIds(block.check?.failureNext, scene.id),
    ];
  }
  if (block.type === "jump") {
    return getLocalDestinationIds(block.destination, scene.id);
  }
  if (block.type === "end") return [];
  if (["text", "media", "effect"].includes(block.type)) {
    if (Object.hasOwn(block, "next")) return getLocalDestinationIds(block.next, scene.id);
    const index = blockIndexById?.get(block.id) ??
      scene.blocks.findIndex((entry) => entry.id === block.id);
    const next = scene.blocks[index + 1];
    return next?.id ? [next.id] : [];
  }
  return [];
}

export function areSceneBlockPathTransitionsValid(blockHistory, scenesById = null) {
  // A scene path must contain at least its entry block.
  if (!Array.isArray(blockHistory) || blockHistory.length === 0) return false;
  if (!(scenesById instanceof Map)) return true;
  // Build each scene's block lookup and transition table once. Histories can
  // contain many visits to the same scene, so repeatedly scanning its block
  // array for every visit would make restore validation unnecessarily costly.
  const sceneAnalysisById = new Map();
  const getSceneAnalysis = (sceneId) => {
    if (!sceneAnalysisById.has(sceneId)) {
      const scene = scenesById.get(sceneId);
      if (!scene) {
        sceneAnalysisById.set(sceneId, null);
      } else {
        const blocksByKey = new Map();
        const blockIndexById = new Map();
        for (const [index, block] of (scene.blocks ?? []).entries()) {
          blocksByKey.set(`${block.id}\u0000${block.type}`, block);
          blockIndexById.set(block.id, index);
        }
        const nextBlockIdsByKey = new Map();
        for (const [key, block] of blocksByKey) {
          nextBlockIdsByKey.set(
            key,
            getPossibleNextBlockIds(scene, block, blockIndexById),
          );
        }
        sceneAnalysisById.set(sceneId, { blocksByKey, nextBlockIdsByKey });
      }
    }
    return sceneAnalysisById.get(sceneId);
  };
  if (!blockHistory.every((visit) => {
    if (!isRecord(visit) ||
      typeof visit.sceneId !== "string" || !visit.sceneId.trim() ||
      typeof visit.blockId !== "string" || !visit.blockId.trim() ||
      typeof visit.blockType !== "string" || !visit.blockType.trim()) return false;
    return getSceneAnalysis(visit.sceneId)?.blocksByKey.has(
      `${visit.blockId}\u0000${visit.blockType}`,
    ) === true;
  })) return false;

  // Cache scene entry analysis: a long session can jump between the same
  // scenes repeatedly, but their entry points do not change during validation.
  const entryAnalysisBySceneId = new Map();
  const getEntryAnalysis = (sceneId) => {
    if (!entryAnalysisBySceneId.has(sceneId)) {
      const scene = scenesById.get(sceneId);
      entryAnalysisBySceneId.set(
        sceneId,
        scene
          ? analyzeSceneFlow(scene.blocks, scene.startBlockId ?? "", scene.id)
          : null,
      );
    }
    return entryAnalysisBySceneId.get(sceneId);
  };
  const isValidEntry = (analysis) =>
    Boolean(analysis?.startBlockId) &&
    analysis.contentIssues.length === 0 &&
    analysis.invalidDestinations.length === 0 &&
    analysis.startBlockIssues.length === 0;

  // A recorded session must begin at the same entry point the game would
  // resolve when starting that scene, not at an arbitrary valid block.
  const firstVisit = blockHistory[0];
  const rootEntry = getEntryAnalysis(firstVisit.sceneId);
  if (!isValidEntry(rootEntry) || firstVisit.blockId !== rootEntry.startBlockId) {
    return false;
  }

  for (let index = 1; index < blockHistory.length; index += 1) {
    const previous = blockHistory[index - 1];
    const current = blockHistory[index];
    const previousAnalysis = getSceneAnalysis(previous.sceneId);
    const previousKey = `${previous.blockId}\u0000${previous.blockType}`;
    const previousBlock = previousAnalysis?.blocksByKey.get(previousKey);
    if (!previousBlock) return false;

    if (previous.sceneId !== current.sceneId) {
      const targetEntry = getEntryAnalysis(current.sceneId);
      if (previousBlock.type !== "jump" ||
        previousBlock.destination?.sceneId !== current.sceneId ||
        !isValidEntry(targetEntry) ||
        current.blockId !== targetEntry.startBlockId) return false;
      continue;
    }

    if (!previousAnalysis.nextBlockIdsByKey.get(previousKey)?.includes(current.blockId)) {
      return false;
    }
  }
  return true;
}

export function areActiveSceneProgressConsistent({
  sceneId,
  rootSceneId = sceneId,
  blockId,
  visitedSceneIds,
  blockHistory,
} = {}) {
  if (blockHistory === undefined) return true;
  if (!Array.isArray(blockHistory) || blockHistory.length === 0 ||
    !blockHistory.every((visit) => isValidSceneBlockVisit(visit, null)) ||
    !areSceneBlockPathTransitionsValid(blockHistory)) return false;
  const firstVisit = blockHistory[0];
  const lastVisit = blockHistory.at(-1);
  if (rootSceneId && firstVisit.sceneId !== rootSceneId) return false;
  if (lastVisit.sceneId !== sceneId || lastVisit.blockId !== blockId) return false;
  if (visitedSceneIds !== undefined) {
    if (!Array.isArray(visitedSceneIds)) return false;
    const scenesInHistory = [...new Set(blockHistory.map((visit) => visit.sceneId))];
    if (scenesInHistory.length !== visitedSceneIds.length ||
      scenesInHistory.some((id, index) => id !== visitedSceneIds[index])) return false;
  }
  return true;
}

export function areSceneVisitsConsistent({
  sceneId,
  rootSceneId = sceneId,
  active = false,
  visitedSceneIds,
  choices = [],
  checks = [],
} = {}) {
  if (visitedSceneIds === undefined) return true;
  if (!Array.isArray(visitedSceneIds)) return false;

  const visited = new Set(visitedSceneIds);
  if (visited.size !== visitedSceneIds.length) return false;
  if (rootSceneId && !visited.has(rootSceneId)) return false;
  if (active && sceneId && !visited.has(sceneId)) return false;
  if (choices.some((choice) => !visited.has(choice.sceneId))) return false;
  if (checks.some((check) => !visited.has(check.sceneId))) return false;
  return true;
}
export function createSceneSourceContext({
  scenes = [],
  npcs = [],
  activities = {},
  quests = [],
} = {}) {
  const mainActivities = Array.isArray(activities)
    ? activities.filter((activity) => activity.type !== "sub")
    : activities.mainActivities ?? [];
  const subActivities = Array.isArray(activities)
    ? activities.filter((activity) => activity.type === "sub")
    : activities.subActivities ?? [];

  return {
    scenesById: new Map(scenes.map((scene) => [scene.id, scene])),
    npcsById: new Map(npcs.map((npc) => [npc.id, npc])),
    mainActivitiesById: new Map(mainActivities.map((activity) => [activity.id, activity])),
    subActivitiesById: new Map(subActivities.map((activity) => [activity.id, activity])),
    questsById: new Map(quests.map((quest) => [quest.id, quest])),
  };
}

export function isValidSceneSource(source, context = null) {
  if (source == null) return true;
  if (!isRecord(source) ||
    !["npc", "activity", "quest", "automatic"].includes(source.type)) return false;

  if (source.type === "npc") {
    if (typeof source.npcId !== "string" || !source.npcId.trim()) return false;
  } else if (source.type === "activity") {
    if (typeof source.mainActivityId !== "string" || !source.mainActivityId.trim() ||
      typeof source.subActivityId !== "string" || !source.subActivityId.trim()) return false;
  } else if (source.type === "quest") {
    if (typeof source.questId !== "string" || !source.questId.trim() ||
      typeof source.stageId !== "string" || !source.stageId.trim()) return false;
  } else if (
    typeof source.triggerId !== "string" || !source.triggerId.trim() ||
    !Array.isArray(source.eventIds) || source.eventIds.length === 0 ||
    source.eventIds.some((eventId) =>
      typeof eventId !== "string" || !eventId.trim()
    ) ||
    new Set(source.eventIds).size !== source.eventIds.length
  ) {
    return false;
  }

  if (!context || context instanceof Map || source.type === "automatic") return true;
  if (source.type === "npc") return context.npcsById?.has(source.npcId) === true;
  if (source.type === "activity") {
    const mainActivity = context.mainActivitiesById?.get(source.mainActivityId);
    const subActivity = context.subActivitiesById?.get(source.subActivityId);
    return Boolean(mainActivity && subActivity &&
      mainActivity.subActivityIds?.includes(subActivity.id));
  }
  const quest = context.questsById?.get(source.questId);
  return Boolean(quest?.stages?.some((stage) => stage.id === source.stageId));
}

export function areSceneHistoryEntriesChronological(entries) {
  if (!Array.isArray(entries)) return false;
  for (let index = 1; index < entries.length; index += 1) {
    const previous = entries[index - 1];
    const current = entries[index];
    if (!isRecord(previous) || !isRecord(current)) return false;
    if (previous.endedAt && current.startedAt &&
      compareMarkers(current.startedAt, previous.endedAt) < 0) return false;
  }
  return true;
}

export function isValidSceneHistoryEntry(entry, context = null) {
  const scenesById = context instanceof Map ? context : context?.scenesById ?? null;
  if (!isRecord(entry)) return false;
  if (entry.sceneId !== undefined &&
    (typeof entry.sceneId !== "string" || !entry.sceneId.trim())) return false;
  if (entry.completed !== undefined && typeof entry.completed !== "boolean") return false;
  if (entry.choices !== undefined && !Array.isArray(entry.choices)) return false;
  if (entry.checks !== undefined && !Array.isArray(entry.checks)) return false;
  // Validate visit shape here; the transition validator below checks scene,
  // block and type references using its per-scene lookup cache.
  if (entry.blockHistory !== undefined &&
    (!Array.isArray(entry.blockHistory) ||
      !entry.blockHistory.every((visit) => isValidSceneBlockVisit(visit)))) return false;
  if (!areSceneProgressReferencesValid(entry.choices ?? [], entry.checks ?? [], scenesById)) return false;
  if (entry.variables !== undefined && !isValidSceneVariables(entry.variables)) return false;
  if (entry.visitedSceneIds !== undefined &&
    (!Array.isArray(entry.visitedSceneIds) ||
      entry.visitedSceneIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(entry.visitedSceneIds).size !== entry.visitedSceneIds.length)) return false;
  if (!areSceneVisitsConsistent({
    sceneId: entry.sceneId,
    visitedSceneIds: entry.visitedSceneIds,
    choices: entry.choices ?? [],
    checks: entry.checks ?? [],
  })) return false;
  if (entry.blockHistory !== undefined) {
    if (entry.blockHistory.length === 0 ||
      !areSceneBlockPathTransitionsValid(entry.blockHistory, scenesById)) return false;
    const firstVisit = entry.blockHistory[0];
    const lastVisit = entry.blockHistory.at(-1);
    if (entry.sceneId && firstVisit.sceneId !== entry.sceneId) return false;
    if (entry.visitedSceneIds) {
      const scenesInBlockHistory = [...new Set(entry.blockHistory.map((visit) => visit.sceneId))];
      if (scenesInBlockHistory.length !== entry.visitedSceneIds.length ||
        scenesInBlockHistory.some((sceneId, index) => sceneId !== entry.visitedSceneIds[index])) return false;
    }
    if (entry.currentSceneId !== undefined &&
      (lastVisit.sceneId !== entry.currentSceneId || lastVisit.blockId !== entry.currentBlockId)) return false;
  }
  if (entry.source !== undefined && entry.source !== null && !isRecord(entry.source)) return false;
  if (entry.npcId !== undefined && entry.npcId !== null &&
    (typeof entry.npcId !== "string" || !entry.npcId.trim())) return false;
  if (entry.startedAt !== undefined && !isValidMarker(entry.startedAt)) return false;
  if (entry.endedAt !== undefined && !isValidMarker(entry.endedAt)) return false;
  if (entry.startedAt && entry.endedAt &&
    compareMarkers(entry.endedAt, entry.startedAt) < 0) return false;
  if (!areSceneDecisionsWithinTimeRange(
    entry.choices ?? [],
    entry.checks ?? [],
    entry.startedAt ?? null,
    entry.endedAt ?? null,
  )) return false;

  if (!isValidSceneSource(entry.source, context)) return false;
  if (entry.source?.type === "npc" && entry.npcId !== undefined &&
    entry.npcId !== entry.source.npcId) return false;
  if (entry.source?.type !== "npc" && entry.npcId != null) return false;
  if (entry.source == null && entry.npcId != null) return false;

  if (scenesById instanceof Map) {
    const referencedSceneIds = [
      ...(entry.sceneId ? [entry.sceneId] : []),
      ...(entry.visitedSceneIds ?? []),
      ...(entry.choices ?? []).map((choice) => choice.sceneId),
      ...(entry.checks ?? []).map((check) => check.sceneId),
    ];
    if (referencedSceneIds.some((sceneId) => !scenesById.has(sceneId))) return false;


  }

  return true;
}