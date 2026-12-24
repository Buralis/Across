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
}
