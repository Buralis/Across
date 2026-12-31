function isPortraitPath(value) {
  if (typeof value !== "string") return false;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value.length <= 11 * 1024 * 1024;
  return (value.startsWith("assets/characters/") || value.startsWith("assets/library/")) && !value.includes("..") &&
    !value.includes("\\") && /\.(png|jpe?g|webp)$/i.test(value);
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