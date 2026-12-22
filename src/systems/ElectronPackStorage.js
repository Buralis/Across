export class ElectronPackStorage {
  constructor({ api = globalThis.window?.across?.packs, getVersion = globalThis.window?.across?.version } = {}) {
    if (
      !api ||
      typeof api.list !== "function" ||
      typeof api.listNpcs !== "function" ||
      typeof api.listDialogues !== "function" ||
      typeof getVersion !== "function"
    ) {
      throw new Error("Electron pack storage is unavailable.");
    }

    this.api = api;
    this.getVersion = getVersion;
  }

  async list() {
    return this.api.list();
  }

  async getGameVersion() {
    return this.getVersion();
  }

  async listNpcs(packDirectory) {
    return this.api.listNpcs(packDirectory);
  }

  async listDialogues(packDirectory) {
    return this.api.listDialogues(packDirectory);
  }
}