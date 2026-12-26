import { isValidSceneCheck } from "./SceneCheckResult.js";
import { isValidSceneVariables } from "./SceneVariables.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidMarker(marker) {
  return isRecord(marker) &&
    Number.isInteger(marker.day) && marker.day >= 1 &&
    Number.isInteger(marker.periodIndex) && marker.periodIndex >= 0 && marker.periodIndex < 4;
}

function isValidSceneChoice(choice) {
  return isRecord(choice) &&
    typeof choice.sceneId === "string" && choice.sceneId.trim().length > 0 &&
    typeof choice.blockId === "string" && choice.blockId.trim().length > 0 &&
    typeof choice.choiceId === "string" && choice.choiceId.trim().length > 0;
}

export function areSceneProgressReferencesValid(choices, checks, scenesById = null) {
  if (!Array.isArray(choices) || !choices.every(isValidSceneChoice) ||
    !Array.isArray(checks) || !checks.every(isValidSceneCheck)) return false;
  if (!(scenesById instanceof Map)) return true;

  for (const choice of choices) {
    const scene = scenesById.get(choice.sceneId);
    const block = scene?.blocks?.find((candidate) => candidate.id === choice.blockId);
    if (block?.type !== "choice" || !Array.isArray(block.choices) ||
      !block.choices.some((candidate) => candidate?.id === choice.choiceId)) return false;
  }
  for (const check of checks) {
    const scene = scenesById.get(check.sceneId);
    if (scene?.blocks?.find((candidate) => candidate.id === check.blockId)?.type !== "check") return false;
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
  if (!areSceneProgressReferencesValid(entry.choices ?? [], entry.checks ?? [], scenesById)) return false;
  if (entry.variables !== undefined && !isValidSceneVariables(entry.variables)) return false;
  if (entry.visitedSceneIds !== undefined &&
    (!Array.isArray(entry.visitedSceneIds) ||
      entry.visitedSceneIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(entry.visitedSceneIds).size !== entry.visitedSceneIds.length)) return false;
  if (entry.source !== undefined && entry.source !== null && !isRecord(entry.source)) return false;
  if (entry.npcId !== undefined && entry.npcId !== null &&
    (typeof entry.npcId !== "string" || !entry.npcId.trim())) return false;
  if (entry.startedAt !== undefined && !isValidMarker(entry.startedAt)) return false;
  if (entry.endedAt !== undefined && !isValidMarker(entry.endedAt)) return false;
  if (entry.startedAt && entry.endedAt &&
    (entry.endedAt.day < entry.startedAt.day ||
      (entry.endedAt.day === entry.startedAt.day &&
        entry.endedAt.periodIndex < entry.startedAt.periodIndex))) return false;

  if (entry.source !== undefined && entry.source !== null) {
    const source = entry.source;
    if (!["npc", "activity", "quest"].includes(source.type)) return false;
    if (source.type === "npc" &&
      (typeof source.npcId !== "string" || !source.npcId.trim())) return false;
    if (source.type === "activity" &&
      (typeof source.mainActivityId !== "string" || !source.mainActivityId.trim() ||
        typeof source.subActivityId !== "string" || !source.subActivityId.trim())) return false;
    if (source.type === "quest" &&
      (typeof source.questId !== "string" || !source.questId.trim() ||
        typeof source.stageId !== "string" || !source.stageId.trim())) return false;
    if (source.type === "npc" && entry.npcId !== undefined && entry.npcId !== source.npcId) return false;
    if (source.type !== "npc" && entry.npcId != null) return false;
  } else if (entry.npcId != null) {
    return false;
  }

  if (context && !(context instanceof Map) && entry.source != null) {
    const source = entry.source;
    if (source.type === "npc" && !context.npcsById?.has(source.npcId)) return false;
    if (source.type === "activity") {
      const mainActivity = context.mainActivitiesById?.get(source.mainActivityId);
      const subActivity = context.subActivitiesById?.get(source.subActivityId);
      if (!mainActivity || !subActivity || !mainActivity.subActivityIds?.includes(subActivity.id)) return false;
    }
    if (source.type === "quest") {
      const quest = context.questsById?.get(source.questId);
      if (!quest || !quest.stages?.some((stage) => stage.id === source.stageId)) return false;
    }
  }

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