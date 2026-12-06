export const CURRENT_SAVE_FORMAT_VERSION = 6;

const migrations = new Map();

registerSaveMigration(1, (record) => {
  if (
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState)
  ) {
    throw new Error("Version 1 save data has no valid game state.");
  }
  return {
    ...record,
    gameState: {
      ...record.gameState,
      npcStates: record.gameState.npcStates ?? {},
      relationshipStatuses: record.gameState.relationshipStatuses ?? {},
      relationshipHistory: record.gameState.relationshipHistory ?? [],
    },
  };
});

registerSaveMigration(2, (record) => {
  if (
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState)
  ) {
    throw new Error("Version 2 save data has no valid game state.");
  }
  const gameState = structuredClone(record.gameState);
  for (const npcState of Object.values(gameState.npcStates ?? {})) {
    npcState.presenceOverride ??= null;
    npcState.interactionAvailabilityOverride ??= null;
  }
  gameState.activityPresence ??= gameState.activity?.mainActivityId
    ? {
        mainActivityId: gameState.activity.mainActivityId,
        locationId: gameState.location ?? null,
        generatedAt: {
          day: gameState.time?.day,
          periodIndex: gameState.time?.periodIndex,
        },
        npcs: [],
      }
    : null;
  return { ...record, gameState };
});

registerSaveMigration(3, (record) => {
  if (
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState)
  ) {
    throw new Error("Version 3 save data has no valid game state.");
  }
  const gameState = structuredClone(record.gameState);
  gameState.scene.lastCheckResult ??= null;
  gameState.dialogue ??= {
    active: false,
    npcId: null,
    dialogueId: null,
    currentNodeId: null,
    previousChoices: [],
    variables: {},
    flags: {},
    history: [],
    lastResponseText: null,
    startedAt: null,
  };
  gameState.dialogue.startedAt ??= null;

  for (const npcState of Object.values(gameState.npcStates ?? {})) {
    if (
      ["busy", "unknown"].includes(
        npcState.interactionAvailabilityOverride?.status,
      )
    ) {
      npcState.interactionAvailabilityOverride = null;
    }
  }
  for (const entry of gameState.activityPresence?.npcs ?? []) {
    if (["busy", "unknown"].includes(entry.interactionAvailability)) {
      entry.interactionAvailability = "available";
    }
  }
  return { ...record, gameState };
});

registerSaveMigration(4, (record) => {
  if (
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState)
  ) {
    throw new Error("Version 4 save data has no valid game state.");
  }
  const gameState = structuredClone(record.gameState);
  const previousProgress = gameState.questProgress;
  gameState.questProgress =
    previousProgress &&
    typeof previousProgress === "object" &&
    !Array.isArray(previousProgress) &&
    previousProgress.quests &&
    (Number.isInteger(previousProgress.lastProcessedEventSequence) ||
      Array.isArray(previousProgress.processedEventIds)) &&
    Array.isArray(previousProgress.pendingTriggers)
      ? previousProgress
      : {
          quests: {},
          unlockedQuestIds: [],
          lastProcessedEventSequence: 0,
          pendingTriggers: [],
        };
  gameState.questProgress.unlockedQuestIds ??= [];
  if (!Number.isInteger(gameState.questProgress.lastProcessedEventSequence)) {
    const processedEventIds = Array.isArray(
      gameState.questProgress.processedEventIds,
    )
      ? gameState.questProgress.processedEventIds
      : [];
    gameState.questProgress.lastProcessedEventSequence = Math.max(
      0,
      ...processedEventIds.map((eventId) => {
        const match = /^domain_event_(\d+)$/.exec(eventId);
        return match ? Number(match[1]) : 0;
      }),
    );
  }
  delete gameState.questProgress.processedEventIds;
  gameState.nextDomainEventSequence ??= 1;
  return { ...record, gameState };
});

registerSaveMigration(5, (record) => {
  if (
    !record.gameState ||
    typeof record.gameState !== "object" ||
    Array.isArray(record.gameState) ||
    !record.gameState.player
  ) {
    throw new Error("Version 5 save data has no valid player game state.");
  }
  const gameState = structuredClone(record.gameState);
  const player = gameState.player;
  const attributeIds = [
    "strength",
    "endurance",
    "intelligence",
    "perception",
    "charisma",
    "self_control",
  ];

  for (const field of ["attributes", "baseAttributes"]) {
    const values = player[field];
    if (
      !values ||
      typeof values !== "object" ||
      Array.isArray(values) ||
      attributeIds.some(
        (id) =>
          !Number.isFinite(values[id]) ||
          values[id] < 0 ||
          values[id] > 100,
      )
    ) {
      throw new Error(`Version 5 save data has invalid player ${field}.`);
    }
    for (const id of attributeIds) values[id] /= 10;
  }
  for (const effect of gameState.activeEffects ?? []) {
    if (
      effect.type === "attribute_modifier" &&
      attributeIds.includes(effect.target)
    ) {
      effect.value /= 10;
    }
  }
  gameState.activeEffects = (gameState.activeEffects ?? []).filter(
    (effect) =>
      !(
        ["stat", "stat_modifier"].includes(effect.type) &&
        ["health", "energy"].includes(effect.target)
      ),
  );
  delete player.health;
  delete player.maxHealth;
  delete player.energy;
  delete player.maxEnergy;
  if (player.baseStats && typeof player.baseStats === "object") {
    delete player.baseStats.health;
    delete player.baseStats.energy;
  }
  player.appearance ??= {
    profileId: "default",
    characteristics: {},
    flags: {},
  };
  gameState.influences ??= {};
  gameState.nextInfluenceSequence ??= 1;
  for (const quest of Object.values(gameState.questProgress?.quests ?? {})) {
    if (quest.status === "available") quest.status = "active";
  }
  if (record.summary && typeof record.summary === "object") {
    delete record.summary.health;
    delete record.summary.energy;
  }
  return { ...record, gameState };
});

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
