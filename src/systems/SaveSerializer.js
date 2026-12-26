import {
  CURRENT_SAVE_FORMAT_VERSION,
  migrateSaveRecord,
} from "./SaveMigrations.js";

function assertPlainJsonValue(value, seen = new Set()) {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Save data contains a non-finite number.");
    }
    return;
  }
  if (typeof value !== "object") {
    throw new Error("Save data contains a value that cannot be serialized.");
  }
  if (seen.has(value)) {
    throw new Error("Save data contains a circular reference.");
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const entry of value) {
      assertPlainJsonValue(entry, seen);
    }
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error("Save data must contain plain objects only.");
    }
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === "undefined") {
        throw new Error(`Save data contains an undefined value at "${key}".`);
      }
      assertPlainJsonValue(entry, seen);
    }
  }

  seen.delete(value);
}

function isValidTimestamp(value) {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function validateEnvelope(record, expectedSlotId) {
  if (
    record.formatVersion !== CURRENT_SAVE_FORMAT_VERSION ||
    typeof record.slotId !== "string" ||
    !/^[a-zA-Z0-9_-]+$/.test(record.slotId) ||
    (expectedSlotId !== undefined && record.slotId !== expectedSlotId) ||
    !isValidTimestamp(record.createdAt) ||
    !isValidTimestamp(record.lastSavedAt) ||
    !record.summary ||
    typeof record.summary !== "object" ||
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState)
  ) {
    throw new Error("Save data has an invalid envelope.");
  }

  const { summary } = record;
  if (
    typeof summary.firstName !== "string" ||
    typeof summary.lastName !== "string" ||
    !Number.isInteger(summary.day) ||
    summary.day < 1 ||
    typeof summary.date !== "string" ||
    typeof summary.periodName !== "string" ||
    typeof summary.locationId !== "string" ||
    typeof summary.locationName !== "string" ||
    !Number.isFinite(summary.money)
  ) {
    throw new Error("Save data has an invalid player summary.");
  }

  const { gameState } = record;
  const player = gameState.player;
  const time = gameState.time;
  const date = time?.date;
  if (
    !player ||
    typeof player !== "object" ||
    !time ||
    typeof time !== "object" ||
    !date ||
    typeof date !== "object" ||
    typeof date.year !== "number" ||
    typeof date.season !== "string" ||
    typeof date.dayOfSeason !== "number"
  ) {
    throw new Error("Save data has an incomplete game state.");
  }

  const expectedDate = `Year ${date.year} · ${date.season} ${date.dayOfSeason}`;
  if (
    summary.firstName !== player.firstName ||
    summary.lastName !== player.lastName ||
    summary.day !== time.day ||
    summary.date !== expectedDate ||
    summary.periodName !== time.periodName ||
    summary.locationId !== gameState.location ||
    summary.money !== gameState.money
  ) {
    throw new Error("Save summary does not match its game state.");
  }
}

export class SaveSerializer {
  serialize(record) {
    assertPlainJsonValue(record);
    return JSON.stringify(record);
  }

  deserialize(serialized, expectedSlotId) {
    if (typeof serialized !== "string") {
      throw new Error("Save data must be a serialized string.");
    }

    let record;
    try {
      record = JSON.parse(serialized);
    } catch (error) {
      throw new Error(`Save data is corrupted: ${error.message}`);
    }

    assertPlainJsonValue(record);
    const migrated = migrateSaveRecord(record);
    assertPlainJsonValue(migrated);
    validateEnvelope(migrated, expectedSlotId);
    return migrated;
  }
}
