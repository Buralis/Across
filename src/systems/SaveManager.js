import { LocalStorageAdapter } from "./LocalStorageAdapter.js";
import { CURRENT_SAVE_FORMAT_VERSION } from "./SaveMigrations.js";
import { SaveSerializer } from "./SaveSerializer.js";

export const AUTOSAVE_SLOT_PREFIX = "autosave_day_";

function isValidSlotId(slotId) {
  return typeof slotId === "string" && /^[a-zA-Z0-9_-]+$/.test(slotId);
}

function isAutosaveSlot(slotId) {
  return typeof slotId === "string" && slotId.startsWith(AUTOSAVE_SLOT_PREFIX);
}

function createSlotId() {
  const randomId = globalThis.crypto?.randomUUID?.();
  return randomId
    ? `save_${randomId.replaceAll("-", "")}`
    : `save_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function formatGameDate(time) {
  const { year, season, dayOfSeason } = time.date;
  return `Year ${year} · ${season} ${dayOfSeason}`;
}

function getAutosaveSlotId(time) {
  const { year, season, dayOfSeason } = time.date;
  return `${AUTOSAVE_SLOT_PREFIX}${year}_${season}_${dayOfSeason}`
    .replace(/[^a-zA-Z0-9_-]/g, "_");
}
export class SaveManager {
  constructor({
    storage = new LocalStorageAdapter(),
    serializer = new SaveSerializer(),
    getGameState,
    validateGameState,
    restoreGameState,
    getLocationName = (locationId) => locationId,
    events = null,
    autosaveEnabled = true,
    now = () => new Date(),
    idFactory = createSlotId,
  }) {
    if (
      !storage ||
      typeof storage.entries !== "function" ||
      typeof storage.read !== "function" ||
      typeof storage.write !== "function" ||
      typeof storage.delete !== "function" ||
      typeof getGameState !== "function" ||
      typeof validateGameState !== "function" ||
      typeof restoreGameState !== "function" ||
      typeof getLocationName !== "function" ||
      typeof autosaveEnabled !== "boolean" ||
      typeof now !== "function" ||
      typeof idFactory !== "function"
    ) {
      throw new Error("SaveManager requires storage and game state interfaces.");
    }

    this.storage = storage;
    this.serializer = serializer;
    this.getGameState = getGameState;
    this.validateGameState = validateGameState;
    this.restoreGameState = restoreGameState;
    this.getLocationName = getLocationName;
    this.events = events;
    this.autosaveEnabled = autosaveEnabled;
    this.now = now;
    this.idFactory = idFactory;
    this.storageOperation = Promise.resolve();

    this.events?.subscribe("time:advanced", () => {
      void this.handleAutosave();
    });

    this.events?.subscribe("time:slept", () => {
      void this.handleAutosave();
    });
  }

  async withStorageLock(operation) {
    const previous = this.storageOperation;
    let release;
    this.storageOperation = new Promise((resolve) => {
      release = resolve;
    });

    await previous.catch(() => {});
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async createSave(slotId = this.idFactory()) {
    if (!isValidSlotId(slotId)) {
      return { success: false, message: "That save slot ID is invalid." };
    }
    return this.withStorageLock(async () => {
    if (isAutosaveSlot(slotId)) {
      return {
        success: false,
        message: "The autosave slot is managed automatically.",
      };
    }

    try {
      if (await this.storage.read(slotId) !== null) {
        return {
          success: false,
          message: "That save slot already exists. Choose overwrite instead.",
        };
      }

      return await this.#writeSaveUnlocked(slotId);
    } catch (error) {
      return { success: false, message: error.message };
    }
    });
  }

  async overwriteSave(slotId) {
    if (!isValidSlotId(slotId)) {
      return { success: false, message: "That save slot ID is invalid." };
    }
    return this.withStorageLock(async () => {
    if (isAutosaveSlot(slotId)) {
      return {
        success: false,
        message: "The autosave slot is managed automatically.",
      };
    }

    try {
      const serialized = await this.storage.read(slotId);

      if (serialized === null) {
        return { success: false, message: "That save slot is empty." };
      }

      const existing = this.serializer.deserialize(serialized, slotId);
      return await this.#writeSaveUnlocked(slotId, existing.createdAt);
    } catch (error) {
      return { success: false, message: error.message };
    }
    });
  }

  async #writeSaveUnlocked(slotId, createdAt = null) {
    if (!isValidSlotId(slotId)) {
      return { success: false, message: "That save slot ID is invalid." };
    }
    try {
      const state = this.getGameState();

      if (!state.player) {
        return {
          success: false,
          message: "Create a character before saving the game.",
        };
      }

      this.validateGameState(state);

      const savedAt = this.now().toISOString();
      const { player, time } = state;

      const locationName = state.location
        ? this.getLocationName(state.location)
        : "No specific location";

      const record = {
        formatVersion: CURRENT_SAVE_FORMAT_VERSION,
        slotId,
        createdAt: createdAt ?? savedAt,
        lastSavedAt: savedAt,
        summary: {
          firstName: player.firstName,
          lastName: player.lastName,
          day: time.day,
          date: formatGameDate(time),
          periodName: time.periodName,
          locationId: state.location,
          locationName,
          money: state.money,
        },
        gameState: state,
      };

      const serialized = this.serializer.serialize(record);
      this.serializer.deserialize(serialized, slotId);

      await this.storage.write(slotId, serialized);

      return { success: true, save: record };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async saveAutosave() {
    if (!this.autosaveEnabled) {
      return {
        success: false,
        skipped: true,
        message: "Autosave is disabled.",
      };
    }

    try {
      return await this.withStorageLock(async () => {
        // Read the state only after entering the queue so the slot date and
        // serialized snapshot always describe the same game moment.
        const state = this.getGameState();

        if (!state.player || state.scene.active) {
          return {
            success: false,
            skipped: true,
            message: "Autosave skipped at an unsafe transition.",
          };
        }

        const slotId = getAutosaveSlotId(state.time);
        const existing = await this.storage.read(slotId);
        let createdAt = null;

        if (existing !== null) {
          try {
            createdAt = this.serializer.deserialize(existing, slotId).createdAt;
          } catch {
            createdAt = null;
          }
        }

        const result = await this.#writeSaveUnlocked(slotId, createdAt);

        if (result.success) {
          await this.#pruneAutosavesUnlocked();
        }

        return result;
      });
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async pruneAutosaves() {
    return this.withStorageLock(() => this.#pruneAutosavesUnlocked());
  }

  async #pruneAutosavesUnlocked() {
    const entries = await this.storage.entries();

    const autosaves = entries
      .filter(({ slotId }) => isValidSlotId(slotId) && isAutosaveSlot(slotId))
      .map(({ slotId, serialized }) => {
        try {
          const record = this.serializer.deserialize(serialized, slotId);

          return {
            slotId,
            lastSavedAt: record.lastSavedAt ?? "",
          };
        } catch {
          return {
            slotId,
            lastSavedAt: "",
          };
        }
      });

    autosaves.sort((a, b) =>
      b.lastSavedAt.localeCompare(a.lastSavedAt),
    );

    const obsolete = autosaves.slice(5);

    for (const save of obsolete) {
      await this.storage.delete(save.slotId);
    }
  }

  async handleAutosave() {
    const result = await this.saveAutosave();

    if (!result.success && !result.skipped) {
      this.events?.emit("save:autosave-failed", {
        message: result.message,
      });
    } else if (result.success) {
      this.events?.emit("save:autosaved", {
        slotId: result.save.slotId,
        lastSavedAt: result.save.lastSavedAt,
      });
    }

    return result;
  }

  async loadSave(slotId) {
    if (!isValidSlotId(slotId)) {
      return { success: false, message: "That save slot ID is invalid." };
    }
    return this.withStorageLock(async () => {
      try {
        const serialized = await this.storage.read(slotId);

        if (serialized === null) {
          return { success: false, message: "That save slot is empty." };
        }

        const record = this.serializer.deserialize(serialized, slotId);
        this.restoreGameState(record.gameState);

        return { success: true, save: record };
      } catch (error) {
        return { success: false, message: error.message };
      }
    });
  }

  async deleteSave(slotId) {
    if (!isValidSlotId(slotId)) {
      return { success: false, message: "That save slot ID is invalid." };
    }
    return this.withStorageLock(async () => {
      try {
        const deleted = await this.storage.delete(slotId);

        return deleted
          ? { success: true }
          : { success: false, message: "That save slot is already empty." };
      } catch (error) {
        return { success: false, message: error.message };
      }
    });
  }

  async listSaves() {
    return this.withStorageLock(async () => {
    try {
      const entries = await this.storage.entries();

      const saves = entries.map(({ slotId, serialized, readError }) => {
        try {
          if (readError) throw new Error(readError);
          const record = this.serializer.deserialize(serialized, slotId);

          return {
            ...record,
            isAutosave: isAutosaveSlot(slotId),
            corrupted: false,
          };
        } catch (error) {
          return {
            slotId,
            isAutosave: isAutosaveSlot(slotId),
            corrupted: true,
            error: error.message,
          };
        }
      });

      saves.sort((left, right) => {
        const leftIsAutosave = isAutosaveSlot(left.slotId);
        const rightIsAutosave = isAutosaveSlot(right.slotId);

        if (leftIsAutosave !== rightIsAutosave) {
          return leftIsAutosave ? -1 : 1;
        }

        return (right.lastSavedAt ?? "").localeCompare(
          left.lastSavedAt ?? "",
        );
      });

      return { success: true, saves };
    } catch (error) {
      return { success: false, message: error.message, saves: [] };
    }
    });
  }
}