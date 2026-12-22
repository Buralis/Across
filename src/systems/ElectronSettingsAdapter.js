export class ElectronSettingsAdapter {
  constructor({ api = globalThis.window?.across?.settings } = {}) {
    if (
      !api ||
      typeof api.load !== "function" ||
      typeof api.save !== "function"
    ) {
      throw new Error("Electron settings storage is unavailable.");
    }

    this.api = api;
  }

  async load() {
    return this.api.load();
  }

  async save(settings) {
    return this.api.save(settings);
  }
}