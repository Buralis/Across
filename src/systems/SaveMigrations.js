export const CURRENT_SAVE_FORMAT_VERSION = 0;

const migrations = new Map();

export function registerSaveMigration(fromVersion, migration) {
  if (
    !Number.isInteger(fromVersion) ||
    fromVersion < 1 ||
    fromVersion >= CURRENT_SAVE_FORMAT_VERSION ||
    typeof migration !== "function" ||
    migrations.has(fromVersion)
  ) {
    throw new Error("A save migration requires a unique supported source version.");
  }
  migrations.set(fromVersion, migration);
}

export function migrateSaveRecord(record) {
  if (
    !record ||
    typeof record !== "object" ||
    Array.isArray(record) ||
    !Number.isInteger(record.formatVersion)
  ) {
    throw new Error("Save data has no valid format version.");
  }
  if (
    record.formatVersion < 1 ||
    record.formatVersion > CURRENT_SAVE_FORMAT_VERSION
  ) {
    throw new Error(
      `Save format version ${record.formatVersion} is not supported.`,
    );
  }

  let migrated = structuredClone(record);
  while (migrated.formatVersion < CURRENT_SAVE_FORMAT_VERSION) {
    const migration = migrations.get(migrated.formatVersion);
    if (!migration) {
      throw new Error(
        `No migration is available for save format version ${migrated.formatVersion}.`,
      );
    }

    migrated = migration(migrated);
    if (
      !migrated ||
      typeof migrated !== "object" ||
      Array.isArray(migrated)
    ) {
      throw new Error("A save migration returned invalid save data.");
    }
    migrated.formatVersion += 1;
  }

  return migrated;
}
