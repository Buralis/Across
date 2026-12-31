export class ElectronPackStorage {
  constructor({
    api = globalThis.window?.across?.packs,
    getVersion = globalThis.window?.across?.version,
    mediaApi = globalThis.window?.across?.media,
  } = {}) {
    if (
      !api ||
      typeof api.list !== "function" ||
      typeof api.create !== "function" ||
      typeof api.saveManifest !== "function" ||
      typeof api.saveContent !== "function" ||
      typeof api.selectNpcPortrait !== "function" ||
      typeof api.selectContentImage !== "function" ||
      typeof api.deleteContent !== "function" ||
      typeof api.delete !== "function" ||
      typeof api.export !== "function" ||
      typeof api.import !== "function" ||
      typeof api.listLocations !== "function" ||
      typeof api.listNpcs !== "function" ||
      typeof api.listScenes !== "function" ||
      typeof api.listMainActivities !== "function" ||
      typeof api.listSubActivities !== "function" ||
      typeof api.listQuests !== "function" ||
      typeof api.listBaseOverrides !== "function" ||
      typeof api.saveBaseOverride !== "function" ||
      typeof api.deleteBaseOverride !== "function" ||
      typeof getVersion !== "function"
    ) {
      throw new Error("Electron pack storage is unavailable.");
    }

    this.mediaApi = mediaApi ?? null;
    this.api = api;
    this.getVersion = getVersion;
  }

  async list() {
    return this.api.list();
  }

  async create(manifest) {
    return this.api.create(manifest);
  }

  async saveManifest(packDirectory, manifest) {
    return this.api.saveManifest(packDirectory, manifest);
  }

  async saveContent(packDirectory, contentType, definition) {
    return this.api.saveContent(packDirectory, contentType, definition);
  }

  async selectNpcPortrait() {
    return this.api.selectNpcPortrait();
  }

  async selectContentImage() {
    return this.api.selectContentImage();
  }

  async deleteContent(packDirectory, contentType, contentId) {
    return this.api.deleteContent(packDirectory, contentType, contentId);
  }

  async deletePack(packDirectory) {
    return this.api.delete(packDirectory);
  }

  async exportPack(packDirectory) {
    return this.api.export(packDirectory);
  }

  async importPack() {
    return this.api.import();
  }

  async listLocations(packDirectory) {
    return this.api.listLocations(packDirectory);
  }

  async listNpcs(packDirectory) {
    return this.api.listNpcs(packDirectory);
  }

  async listScenes(packDirectory) {
    return this.api.listScenes(packDirectory);
  }

  async listMainActivities(packDirectory) {
    return this.api.listMainActivities(packDirectory);
  }

  async listSubActivities(packDirectory) {
    return this.api.listSubActivities(packDirectory);
  }

  async listQuests(packDirectory) {
    return this.api.listQuests(packDirectory);
  }

  async listBaseOverrides() { return this.api.listBaseOverrides(); }
  async saveBaseOverride(contentType, definition) { return this.api.saveBaseOverride(contentType, definition); }
  async deleteBaseOverride(contentType, contentId) { return this.api.deleteBaseOverride(contentType, contentId); }

  async importMedia(packId, mediaType, folderId) { if (!this.mediaApi) throw new Error("Media library is unavailable."); return this.mediaApi.import(packId, mediaType, folderId); }
  async listMedia(packId = null, includeBase = false) { if (!this.mediaApi) throw new Error("Media library is unavailable."); return this.mediaApi.list(packId, includeBase); }
  async listMediaFolders(packId) { if (!this.mediaApi || typeof this.mediaApi.listFolders !== "function") throw new Error("Media folder listing is unavailable."); return this.mediaApi.listFolders(packId); }
  async listMediaReferences(relativePath, packId, definitions) { if (!this.mediaApi || typeof this.mediaApi.references !== "function") throw new Error("Media reference lookup is unavailable."); return this.mediaApi.references(relativePath, packId, definitions); }
  async deleteMedia(relativePath, packId) { if (!this.mediaApi) throw new Error("Media library is unavailable."); return this.mediaApi.delete(relativePath, packId); }
  async revealMedia(relativePath, packId = null) { if (!this.mediaApi) throw new Error("Media library is unavailable."); return this.mediaApi.reveal(relativePath, packId); }

  async getGameVersion() {
    return this.getVersion();
  }
}
