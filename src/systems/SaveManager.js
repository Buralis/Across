import { LocalStorageAdapter } from "./LocalStorageAdapter.js";
import { CURRENT_SAVE_FORMAT_VERSION } from "./SaveMigrations.js";
import { SaveSerializer } from "./SaveSerializer.js";

export const AUTOSAVE_SLOT_PREFIX = "autosave_day_";

function isAutosaveSlot(slotId) {
  return slotId.startsWith(AUTOSAVE_SLOT_PREFIX);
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

    this.events?.subscribe("time:advanced", () => {
      void this.handleAutosave();
    });

    this.events?.subscribe("time:slept", () => {
      void this.handleAutosave();
    });
  }

  async createSave(slotId = this.idFactory()) {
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

      return await this.writeSave(slotId);
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async overwriteSave(slotId) {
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
      return await this.writeSave(slotId, existing.createdAt);
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async writeSave(slotId, createdAt = null) {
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
    try {
      if (!this.autosaveEnabled) {
        return {
          success: false,
          skipped: true,
          message: "Autosave is disabled.",
        };
      }

      const state = this.getGameState();

      if (!state.player || state.scene.active) {
        return {
          success: false,
          skipped: true,
          message: "Autosave skipped at an unsafe transition.",
        };
      }

      const existing = await this.storage.read(AUTOSAVE_SLOT_ID);
      let createdAt = null;

      if (existing !== null) {
        try {
          createdAt = this.serializer.deserialize(
            existing,
            AUTOSAVE_SLOT_ID,
          ).createdAt;
        } catch {
          createdAt = null;
        }
      }

      return await this.writeSave(AUTOSAVE_SLOT_ID, createdAt);
    } catch (error) {
      return { success: false, message: error.message };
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
        slotId: AUTOSAVE_SLOT_ID,
        lastSavedAt: result.save.lastSavedAt,
      });
    }

    return result;
  }

  async loadSave(slotId) {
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
  }

  async deleteSave(slotId) {
    try {
      const deleted = await this.storage.delete(slotId);

      return deleted
        ? { success: true }
        : { success: false, message: "That save slot is already empty." };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async listSaves() {
    try {
      const entries = await this.storage.entries();

      const saves = entries.map(({ slotId, serialized }) => {
        try {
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
        if (isAutosaveSlot(left.slotId)) return -1;
        if (isAutosaveSlot(right.slotId)) return 1;

        return (right.lastSavedAt ?? "").localeCompare(
          left.lastSavedAt ?? "",
        );
      });

      return { success: true, saves };
    } catch (error) {
      return { success: false, message: error.message, saves: [] };
    }
  }
}