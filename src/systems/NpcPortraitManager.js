function isPortraitPath(value) {
  return typeof value === "string" && value.startsWith("assets/characters/") && !value.includes("..") && !value.includes("\\") && /\.(png|jpe?g|webp)$/i.test(value);
}

export class NpcPortraitManager {
  constructor({ contentRegistry }) {
    if (!contentRegistry) throw new Error("NpcPortraitManager requires content.");
    this.contentRegistry = contentRegistry;
  }
  getNpc(npcId) {
    if (typeof npcId !== "string" || npcId.length === 0) return null;
    return this.contentRegistry.getCollection("npcs").find((npc) => npc.id === npcId) ?? null;
  }
  getPortrait(npcId, variant = "card") {
    const npc = this.getNpc(npcId);
    if (!npc) return null;
    const portraits = npc.portraits ?? {};
    const candidate = portraits[variant] ?? portraits.card;
    return isPortraitPath(candidate) ? candidate : null;
  }
  getCardPortrait(npcId) { return this.getPortrait(npcId, "card"); }
  getScenePortrait(npcId) { return this.getPortrait(npcId, "scene"); }
}