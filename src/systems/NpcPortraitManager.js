
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class NpcPortraitManager {
  constructor({ contentRegistry }) {
    if (!contentRegistry) {
      throw new Error("NpcPortraitManager requires content.");
    }

    this.contentRegistry = contentRegistry;
  }

  getNpc(npcId) {
    if (typeof npcId !== "string" || npcId.length === 0) {
      return null;
    }

    return this.contentRegistry
      .getCollection("npcs")
      .find((npc) => npc.id === npcId) ?? null;
  }

  getCardPortrait(npcId) {
    const npc = this.getNpc(npcId);
    const portrait = npc?.portraits?.card;

    return typeof portrait === "string" && portrait.length > 0
      ? portrait
      : null;
  }

  getConversationPortrait(
    npcId,
    {
      locationId = null,
      periodId = null,
      expression = "normal",
    } = {},
  ) {
    const npc = this.getNpc(npcId);
    const conversation = npc?.portraits?.conversation;

    if (!isRecord(conversation)) {
      return null;
    }

    const candidates = [];

    if (locationId && isRecord(conversation[locationId])) {
      const locationPortraits = conversation[locationId];

      if (periodId && isRecord(locationPortraits[periodId])) {
        candidates.push(locationPortraits[periodId][expression]);
      }

      if (isRecord(locationPortraits.default)) {
        candidates.push(locationPortraits.default[expression]);
      }
    }

    if (isRecord(conversation.default)) {
      candidates.push(conversation.default[expression]);
      candidates.push(conversation.default.normal);
    }

    return candidates.find(
      (path) => typeof path === "string" && path.length > 0,
    ) ?? null;
  }
}
