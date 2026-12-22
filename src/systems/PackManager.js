export class PackManager {
  constructor({ storage }) {
    if (!storage) {
      throw new Error("Pack storage is required.");
    }

    this.storage = storage;
    this.packs = [];
  }

  async discoverPacks() {
    this.packs = await this.storage.list();
    return this.packs;
  }

  getPacks() {
    return [...this.packs];
  }
}