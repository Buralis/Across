export class ElectronPackStorage {
  constructor({ api = globalThis.window?.across?.packs } = {}) {
    if (!api || typeof api.list !== "function") {
      throw new Error("Electron pack storage is unavailable.");
    }

    this.api = api;
  }

  async list() {
    return this.api.list();
  }
}