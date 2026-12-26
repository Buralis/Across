import { isValidSceneCheck } from "./SceneCheckResult.js";
import { isValidSceneVariables } from "./SceneVariables.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidMarker(marker) {
  return isRecord(marker) &&
    Number.isInteger(marker.day) && marker.day >= 1 &&
    Number.isInteger(marker.periodIndex) && marker.periodIndex >= 0;
}

function isValidSceneChoice(choice) {
  return isRecord(choice) &&
    typeof choice.sceneId === "string" && choice.sceneId.trim().length > 0 &&
    typeof choice.blockId === "string" && choice.blockId.trim().length > 0 &&
    typeof choice.choiceId === "string" && choice.choiceId.trim().length > 0;
}

export function isValidSceneHistoryEntry(entry) {
  if (!isRecord(entry)) return false;
  if (entry.sceneId !== undefined &&
    (typeof entry.sceneId !== "string" || !entry.sceneId.trim())) return false;
  if (entry.completed !== undefined && typeof entry.completed !== "boolean") return false;
  if (entry.choices !== undefined &&
    (!Array.isArray(entry.choices) || !entry.choices.every(isValidSceneChoice))) return false;
  if (entry.checks !== undefined &&
    (!Array.isArray(entry.checks) || !entry.checks.every(isValidSceneCheck))) return false;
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
  return true;
}