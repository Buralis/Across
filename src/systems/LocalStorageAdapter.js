const SLOT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export class LocalStorageAdapter {
  constructor({ storage = null, prefix = "across.save." } = {}) {
    if (typeof prefix !== "string" || prefix.length === 0) {
      throw new Error("A storage key prefix is required.");
    }
    this.storage = storage;
    this.prefix = prefix;
  }

  getStorage() {
    if (this.storage) {
      return this.storage;
    }

    try {
      if (typeof globalThis.window === "undefined") {
        throw new Error("Local storage is only available in a browser.");
      }
      if (!globalThis.localStorage) {
        throw new Error("Local storage is unavailable in this environment.");
      }
      return globalThis.localStorage;
    } catch (error) {
      throw new Error(`Save storage is unavailable: ${error.message}`);
    }
  }

  getKey(slotId) {
    if (typeof slotId !== "string" || !SLOT_ID_PATTERN.test(slotId)) {
      throw new Error("A valid save slot ID is required.");
    }
    return `${this.prefix}${slotId}`;
  }

  entries() {
    try {
      const storage = this.getStorage();
      const entries = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(this.prefix)) {
          entries.push({
            slotId: key.slice(this.prefix.length),
            serialized: storage.getItem(key),
          });
        }
      }
      return entries;
    } catch (error) {
      throw new Error(`Could not list saves: ${error.message}`);
    }
  }

  read(slotId) {
    try {
      return this.getStorage().getItem(this.getKey(slotId));
    } catch (error) {
      throw new Error(`Could not read save: ${error.message}`);
    }
  }

  write(slotId, serialized) {
    if (typeof serialized !== "string") {
      throw new Error("Serialized save data must be a string.");
    }
    try {
      this.getStorage().setItem(this.getKey(slotId), serialized);
    } catch (error) {
      throw new Error(`Could not write save: ${error.message}`);
    }
  }

  delete(slotId) {
    try {
      const storage = this.getStorage();
      const key = this.getKey(slotId);
      if (storage.getItem(key) === null) {
        return false;
      }
      storage.removeItem(key);
      return true;
    } catch (error) {
      throw new Error(`Could not delete save: ${error.message}`);
    }
  }
}
