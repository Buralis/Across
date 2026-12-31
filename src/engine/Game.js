import { EventBus } from "./EventBus.js";
import { GameState } from "./GameState.js";
import { TimeManager } from "./TimeManager.js";
import { ContentRegistry } from "../systems/ContentRegistry.js";
import { CharacterCreation } from "../systems/CharacterCreation.js";
import { ActivityManager } from "./ActivityManager.js";
import { EffectManager } from "./EffectManager.js";
import { DiceManager } from "./DiceManager.js";
import { SceneManager } from "../systems/SceneManager.js";
import { SceneTriggerManager } from "../systems/SceneTriggerManager.js";
import { SaveManager } from "../systems/SaveManager.js";
import { ElectronSaveAdapter } from "../systems/ElectronSaveAdapter.js";
import { NpcManager } from "../systems/NpcManager.js";
import { RelationshipManager } from "../systems/RelationshipManager.js";
import { NPCPresenceManager } from "../systems/NPCPresenceManager.js";
import { QuestManager } from "../systems/QuestManager.js";
import { PortraitManager } from "../systems/PortraitManager.js";
import { NpcPortraitManager } from "../systems/NpcPortraitManager.js";
import { PackManager } from "../systems/PackManager.js";
import { ElectronPackStorage } from "../systems/ElectronPackStorage.js";
import { isValidSceneCheckResult, isValidSceneCheck } from "../systems/SceneCheckResult.js";
import { isValidSceneVariables } from "../systems/SceneVariables.js";
import { areSceneHistoryEntriesChronological, areSceneDecisionsWithinTimeRange, areActiveSceneProgressConsistent, areSceneBlockPathTransitionsValid, areSceneProgressReferencesValid, areSceneVisitsConsistent, createSceneSourceContext, isValidSceneHistoryEntry, isValidSceneSource } from "../systems/SceneHistory.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isValidPendingAutomaticSceneTrigger(entry) {
  return isRecord(entry) &&
    typeof entry.sceneId === "string" &&
    Boolean(entry.sceneId.trim()) &&
    typeof entry.triggerId === "string" &&
    Boolean(entry.triggerId.trim()) &&
    entry.key === `${entry.sceneId}:${entry.triggerId}` &&
    Number.isSafeInteger(entry.priority) &&
    entry.priority >= 0 &&
    (entry.repeatable === undefined || typeof entry.repeatable === "boolean") &&
    (entry.delayDays === undefined ||
      (Number.isSafeInteger(entry.delayDays) && entry.delayDays > 0)) &&
    (entry.validForPeriods === undefined ||
      (Number.isSafeInteger(entry.validForPeriods) && entry.validForPeriods > 0)) &&
    (entry.dueAtPeriod === undefined ||
      (Number.isSafeInteger(entry.dueAtPeriod) && entry.dueAtPeriod >= 0)) &&
    (entry.expiresAtPeriod === undefined ||
      (Number.isSafeInteger(entry.expiresAtPeriod) &&
        entry.expiresAtPeriod >= 0 &&
        (entry.dueAtPeriod === undefined || entry.expiresAtPeriod >= entry.dueAtPeriod))) &&
    Array.isArray(entry.matchedEventIds) &&
    entry.matchedEventIds.length > 0 &&
    entry.matchedEventIds.every((id, index) => {
      const match = typeof id === "string"
        ? /^domain_event_([1-9]\d*)$/.exec(id)
        : null;
      const sequence = match ? Number(match[1]) : NaN;
      if (!Number.isSafeInteger(sequence)) return false;
      if (index === 0) return true;
      const previousMatch = /^domain_event_([1-9]\d*)$/.exec(
        entry.matchedEventIds[index - 1],
      );
      const previousSequence = previousMatch ? Number(previousMatch[1]) : NaN;
      return Number.isSafeInteger(previousSequence) && sequence > previousSequence;
    }) &&
    typeof entry.queuedAt === "string" &&
    entry.queuedAt === entry.matchedEventIds.at(-1);
}

export function areValidPendingAutomaticSceneTriggers(entries, domainEvents) {
  if (!Array.isArray(entries) || !Array.isArray(domainEvents)) return false;
  const eventIds = new Set(domainEvents.map((event) => event?.eventId));
  const triggerKeys = new Set();

  return entries.every((entry) => {
    if (
      !isValidPendingAutomaticSceneTrigger(entry) ||
      triggerKeys.has(entry.key) ||
      entry.matchedEventIds.some((eventId) => !eventIds.has(eventId))
    ) {
      return false;
    }
    triggerKeys.add(entry.key);
    return true;
  });
}

function compareGameTimeMarkers(left, right) {
  const leftValues = [left.day, left.periodIndex, left.minutesConsumed ?? 0];
  const rightValues = [right.day, right.periodIndex, right.minutesConsumed ?? 0];
  for (let index = 0; index < leftValues.length; index += 1) {
    if (leftValues[index] !== rightValues[index]) {
      return leftValues[index] - rightValues[index];
    }
  }
  return 0;
}
function validateNumericRecord(value, label) {
  if (
    !isRecord(value) ||
    Object.values(value).some((entry) => !Number.isFinite(entry))
  ) {
    throw new Error(`Saved ${label} must contain numeric values.`);
  }
}

function validateBoundedNumericRecord(value, label, minimum, maximum) {
  validateNumericRecord(value, label);
  if (
    Object.values(value).some(
      (entry) => entry < minimum || entry > maximum,
    )
  ) {
    throw new Error(`Saved ${label} must stay within its configured range.`);
  }
}

const CORE_ATTRIBUTE_IDS = [
  "strength",
  "endurance",
  "intelligence",
  "perception",
  "charisma",
  "self_control",
];

const MAX_AUTOMATIC_PASS_TIME_PERIODS =
  TimeManager.PERIODS.length * TimeManager.WEEKDAYS.length;

function getAbsoluteGamePeriod(time) {
  if (
    !time ||
    !Number.isSafeInteger(time.day) ||
    time.day < 1 ||
    !Number.isInteger(time.periodIndex) ||
    time.periodIndex < 0 ||
    time.periodIndex >= TimeManager.PERIODS.length
  ) {
    return null;
  }
  const period = (time.day - 1) * TimeManager.PERIODS.length + time.periodIndex;
  return Number.isSafeInteger(period) ? period : null;
}

export class Game {
  constructor({
    random = Math.random,
    saveStorage = new ElectronSaveAdapter(),
    autosaveEnabled = true,
    now,
    idFactory,
  } = {}) {
    this.events = new EventBus();
    this.state = new GameState();
    this.time = new TimeManager(this.state.getSnapshot().time);
    this.content = new ContentRegistry();
    this.packManager = new PackManager({
      storage: new ElectronPackStorage(),
    });
    this.characterCreation = new CharacterCreation();
    this.random = random;
    this.periodTransitionInProgress = false;
    this.passTimeInProgress = false;
    this.scheduledQuestTriggerIds = new Set();
    this.domainEventDeliveryErrors = [];
    this.sceneTerminationErrors = [];
    this.effectManager = new EffectManager({
      getGameState: () => this.getSnapshot(),
      applyState: (effectState) => {
        this.state.applyEffectState(effectState);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      getTime: () => this.time.getSnapshot(),
      getInfluenceDefinitions: () =>
        this.content.getCollection("influences"),
      events: this.events,
    });
    this.diceManager = null;
    this.activityManager = null;
    this.npcManager = null;
    this.relationshipManager = null;
    this.npcPresenceManager = null;
    this.questManager = null;
    this.portraitManager = null;
    this.npcPortraitManager = null;
    this.sceneTriggerManager = null;
    this.processingAutomaticSceneQueue = false;
    this.events.subscribe("effect:applied", (entry) => {
      const effect = entry.effect;
      this.emitDomainEvent("effect.applied", {
        effect,
        source: entry.source,
      });
      if (effect.type === "relationship" && entry.relationshipChange) {
        this.emitDomainEvent("relationship.changed", {
          characterId: effect.target.characterId,
          metric: effect.target.metric,
          change: entry.relationshipChange.delta,
          source: entry.source,
        });
      } else if (effect.type === "item" && effect.value > 0) {
        this.emitDomainEvent("item.obtained", {
          itemId: effect.target,
          count: effect.value,
          source: entry.source,
        });
      }
    });
    this.sceneManager = new SceneManager({
      contentRegistry: this.content,
      getGameState: () => this.getSnapshot(),
      updateSceneState: (sceneState) => this.state.updateScene(sceneState),
      applyEffects: (effects, source) =>
        this.applySceneEffects(effects, source),
      resolveCheck: (configuration) => this.performCheck(configuration),
      recordSceneChoice: (sceneId, blockId, choiceId) => {
        this.state.updateSceneChoice(sceneId, blockId, choiceId);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      recordSceneVisits: (sceneIds) => {
        this.state.updateSceneVisits(sceneIds);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      events: this.events,
    });
    this.state.updateTime(this.time.getSnapshot());
    this.saveManager = new SaveManager({
      storage: saveStorage,
      getGameState: () => this.getSnapshot(),
      validateGameState: (snapshot) => this.validateSnapshot(snapshot),
      restoreGameState: (snapshot) => this.restoreSnapshot(snapshot),
      getLocationName: (locationId) =>
        this.content
          .getCollection("locations")
          .find((location) => location.id === locationId)?.name ?? locationId,
      events: this.events,
      autosaveEnabled,
      ...(now ? { now } : {}),
      ...(idFactory ? { idFactory } : {}),
    });
    this.events.subscribe("scene:started", (view) => {
      this.emitDomainEvent("scene.started", {
        sceneId: view.rootSceneId ?? view.scene?.id ?? view.sceneId,
        npcId: view.source?.type === "npc" ? view.source.npcId : null,
        source: view.source ?? null,
      });
    });
    this.events.subscribe("scene:choice-selected", (entry) => {
      this.emitDomainEvent("scene.choice-selected", entry);
    });
    this.events.subscribe("scene:check-resolved", (entry) => {
      this.emitDomainEvent("scene.check-resolved", entry);
    });
    this.pendingContentReload = false;
    this.events.subscribe("scene:completed", (result) =>
      this.handleSceneTermination(result),
    );
    this.events.subscribe("scene:failed", (result) =>
      this.handleSceneTermination(result),
    );
    this.events.subscribe("scene:cancelled", (result) =>
      this.handleSceneCancellation(result),
    );
  }

  async initialize() {
    await this.packManager.discoverPacks();

    const additionalLocations = this.packManager.getLocations();
    const additionalNpcs = this.packManager.getNpcs();
    const additionalScenes = this.packManager.getScenes();
    const additionalMainActivities = this.packManager.getMainActivities();
    const additionalSubActivities = this.packManager.getSubActivities();
    const additionalQuests = this.packManager.getQuests();
    const baseOverrides = await this.packManager.storage.listBaseOverrides();
    this.baseOverrides = baseOverrides;

    await this.content.load({
      additionalLocations,
      additionalNpcs,
      additionalScenes,
      additionalMainActivities,
      additionalSubActivities,
      additionalQuests,
      baseOverrides,
    });

    for (const [collection, label] of [
      ["locationContentErrors", "Location"],
      ["npcContentErrors", "NPC"],
      ["sceneContentErrors", "Scene"],
      ["mainActivityContentErrors", "Main activity"],
      ["subActivityContentErrors", "Sub-activity"],
      ["questContentErrors", "Quest"],
    ]) {
      this.packManager.addContentValidationErrors(
        this.content.getCollection(collection),
        label,
      );
    }

    const relationshipRules = this.content.getCollection("relationshipRules");
    this.effectManager.setRelationshipScale(
      relationshipRules.relationshipScale,
    );
    this.effectManager.setRelationshipMetrics(
      relationshipRules.metrics.map((metric) => metric.id),
    );
    this.activityManager = new ActivityManager({
      contentRegistry: this.content,
    });
    this.diceManager = new DiceManager({
      getGameState: () => this.getSnapshot(),
      random: this.random,
      rules: this.content.getCollection("d100Rules"),
      events: this.events,
      getInfluenceDefinitions: () =>
        this.content.getCollection("influences"),
    });
    this.events.subscribe("check:resolved", (result) => {
      this.emitDomainEvent("skill-check.resolved", result);
    });
    this.npcManager = new NpcManager({
      contentRegistry: this.content,
      getGameState: () => this.getSnapshot(),
      updateNpcRuntimeStates: (npcStates) => {
        this.state.updateNpcRuntimeStates(npcStates);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      updateGameState: (snapshot) => {
        this.effectManager.recalculateEffectiveValues(snapshot);
        this.state.restoreSnapshot(snapshot);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      events: this.events,
    });
    this.relationshipManager = new RelationshipManager({
      npcManager: this.npcManager,
      getGameState: () => this.getSnapshot(),
      applyEffects: (effects, source) => this.applyEffects(effects, source),
      updateStatuses: (npcId, statuses, historyEntry) => {
        const time = this.time.getSnapshot();
        this.state.updateRelationshipStatuses(npcId, statuses, {
          ...historyEntry,
          day: time.day,
          periodIndex: time.periodIndex,
        });
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      rules: relationshipRules,
      events: this.events,
    });
    this.npcPresenceManager = new NPCPresenceManager({
      contentRegistry: this.content,
      getGameState: () => this.getSnapshot(),
      getRelationshipValues: (npcId) =>
        this.relationshipManager.getValues(npcId),
      npcManager: this.npcManager,
      random: this.random,
    });
    this.questManager = new QuestManager({
      contentRegistry: this.content,
      // QuestManager clones only quest progress when it needs to mutate it.
      // Its condition checks are read-only, so avoid cloning domainEvents with the full save.
      getGameState: () => this.state.state,
      getTime: () => this.time.getSnapshot(),
      updateQuestProgress: (progress) => {
        this.state.updateQuestProgress(progress);
        this.events.emit("game:state-changed", this.getSnapshot());
      },
      applyEffects: (effects, source) => this.applyEffects(effects, source),
      events: this.events,
      emitDomainEvent: (type, payload) =>
        this.emitDomainEvent(type, payload),
      scheduleTrigger: (trigger) => this.scheduleQuestTrigger(trigger),
    });
    this.sceneTriggerManager = new SceneTriggerManager({
      getScenes: () => this.content.getCollection("scenes"),
      // Trigger evaluation is read-only. Expose the live state internally so
      // checking event history does not structuredClone the entire save state
      // for every domain event.
      getGameState: () => this.state.state,
    });
    this.events.subscribe("game:domain-event", (event) => {
      this.handleAutomaticSceneEvent(event);
    });
    this.portraitManager = new PortraitManager({
      contentRegistry: this.content,
    });
    this.npcPortraitManager = new NpcPortraitManager({
      contentRegistry: this.content,
    });
    const initializedState = this.npcManager.reconcileSnapshot(
      this.getSnapshot(),
    );
    this.effectManager.recalculateEffectiveValues(initializedState);
    this.state.restoreSnapshot(initializedState);
    this.events.emit("game:initialized", this.getSnapshot());
  }

  reconcileContentReferences() {
    const snapshot = this.getSnapshot();
    const locationIds = new Set(
      this.content.getCollection("locations").map(({ id }) => id),
    );
    const activityDefinitions = this.content.getCollection("activities");
    const mainActivityIds = new Set(
      activityDefinitions.mainActivities.map(({ id }) => id),
    );
    const subActivityIds = new Set(
      activityDefinitions.subActivities.map(({ id }) => id),
    );
    const questIds = new Set(
      this.content.getCollection("quests").map(({ id }) => id),
    );

    if (!locationIds.has(snapshot.location)) {
      const fallbackLocation = locationIds.has("location_apartment")
        ? "location_apartment"
        : this.content.getCollection("locations")[0]?.id ?? null;
      snapshot.location = fallbackLocation;
    }

    if (
      snapshot.activity.mainActivityId &&
      !mainActivityIds.has(snapshot.activity.mainActivityId)
    ) {
      snapshot.activity = {
        mainActivityId: null,
        isFinished: false,
        pendingSubActivityId: null,
      };
      snapshot.activityPresence = null;
    } else if (
      snapshot.activity.pendingSubActivityId &&
      !subActivityIds.has(snapshot.activity.pendingSubActivityId)
    ) {
      snapshot.activity.pendingSubActivityId = null;
      snapshot.activityPresence = null;
    }

    const progress = snapshot.questProgress;
    if (progress && isRecord(progress.quests)) {
      for (const questId of Object.keys(progress.quests)) {
        if (!questIds.has(questId)) delete progress.quests[questId];
      }
      progress.unlockedQuestIds = (progress.unlockedQuestIds ?? []).filter(
        (questId) => questIds.has(questId),
      );
      progress.pendingTriggers = (progress.pendingTriggers ?? []).filter(
        (trigger) => questIds.has(trigger?.questId),
      );
    }

    this.state.restoreSnapshot(snapshot);
  }

  async refreshPackContent({ discoverPacks = true } = {}) {
    if (discoverPacks) {
      await this.packManager.discoverPacks();
    }

    if (this.getSnapshot().scene.active) {
      this.pendingContentReload = true;
      return { deferred: true };
    }

    const baseOverrides = await this.packManager.storage.listBaseOverrides();
    this.baseOverrides = baseOverrides;
    await this.content.load({
      baseOverrides,
      additionalLocations: this.packManager.getLocations(),
      additionalNpcs: this.packManager.getNpcs(),
      additionalScenes: this.packManager.getScenes(),
      additionalMainActivities: this.packManager.getMainActivities(),
      additionalSubActivities: this.packManager.getSubActivities(),
      additionalQuests: this.packManager.getQuests(),
    });

    for (const [collection, label] of [
      ["locationContentErrors", "Location"],
      ["npcContentErrors", "NPC"],
      ["sceneContentErrors", "Scene"],
      ["mainActivityContentErrors", "Main activity"],
      ["subActivityContentErrors", "Sub-activity"],
      ["questContentErrors", "Quest"],
    ]) {
      this.packManager.addContentValidationErrors(
        this.content.getCollection(collection),
        label,
      );
    }

    const relationshipRules = this.content.getCollection("relationshipRules");
    this.effectManager.setRelationshipScale(relationshipRules.relationshipScale);
    this.effectManager.setRelationshipMetrics(
      relationshipRules.metrics.map((metric) => metric.id),
    );

    this.diceManager = new DiceManager({
      getGameState: () => this.getSnapshot(),
      random: this.random,
      rules: this.content.getCollection("d100Rules"),
      events: this.events,
      getInfluenceDefinitions: () => this.content.getCollection("influences"),
    });

    this.reconcileContentReferences();

    if (this.npcManager) {
      const reconciledState = this.npcManager.reconcileSnapshot(this.getSnapshot());
      this.effectManager.recalculateEffectiveValues(reconciledState);
      this.state.restoreSnapshot(reconciledState);
    }

    // Content packs can add or modify NPCs while an activity is already selected.
    // Rebuild its presence so newly loaded characters are immediately eligible.
    const activeActivityId = this.getSnapshot().activity?.mainActivityId;
    const activeActivity = activeActivityId
      ? this.activityManager?.getMainActivityById(activeActivityId)
      : null;
    if (activeActivity && activeActivity.type !== "pass_time") {
      this.state.setActivityPresence(
        this.npcPresenceManager.generateActivityPresence(
          activeActivity,
          this.time.getSnapshot(),
        ),
      );
    }

    this.questManager?.assignEligibleQuests();
    this.events.emit("game:content-reloaded", this.getSnapshot());
    this.events.emit("game:state-changed", this.getSnapshot());
    return { deferred: false };
  }

  getSnapshot() {
    return this.state.getSnapshot();
  }

  async createContentPack(manifest) {
    return this.packManager.createPack(manifest);
  }

  async selectNpcPortraitImage() {
    return this.packManager.storage.selectNpcPortrait();
  }

  async selectContentImage() {
    return this.packManager.storage.selectContentImage();
  }
  async importMediaAsset(packId, mediaType, folderId) { return this.packManager.storage.importMedia(packId, mediaType, folderId); }
  async listMediaAssets(packId = null, includeBase = false) { return this.packManager.storage.listMedia(packId, includeBase); }
  async listMediaFolders(packId) { return this.packManager.storage.listMediaFolders(packId); }
  async listMediaReferences(relativePath, packId) {
    const definitions = {
      locations: this.content.getCollection("locations"),
      npcs: this.content.getCollection("npcs"),
      scenes: this.content.getCollection("scenes"),
      activities: [
        ...this.content.getCollection("activities").mainActivities,
        ...this.content.getCollection("activities").subActivities,
      ],
      quests: this.content.getCollection("quests"),
    };
    return this.packManager.storage.listMediaReferences(relativePath, packId, definitions);
  }
  async deleteMediaAsset(relativePath, packId) { return this.packManager.storage.deleteMedia(relativePath, packId); }
  async revealMediaAsset(relativePath, packId = null) { return this.packManager.storage.revealMedia(relativePath, packId); }


  async exportContentPack(packId) {
    const pack = this.packManager.getPacks().find(
      (entry) => (entry.manifest?.id ?? entry.directory) === packId,
    );
    if (!pack) throw new Error(`Content pack "${packId}" was not found.`);
    return this.packManager.exportPack(pack.directory);
  }

  async importContentPack() {
    const result = await this.packManager.importPack();
    if (!result.canceled) {
      await this.refreshPackContent({ discoverPacks: false });
    }
    return result;
  }

  async deleteContentPack(packId) {
    const pack = this.packManager.getPacks().find(
      (entry) => (entry.manifest?.id ?? entry.directory) === packId,
    );
    if (!pack) throw new Error(`Content pack "${packId}" was not found.`);
    const result = await this.packManager.deletePack(pack.directory);
    await this.refreshPackContent({ discoverPacks: false });
    return result;
  }

  async savePackManifest(packId, manifest) {
    const pack = this.packManager.getPacks().find(
      (entry) => (entry.manifest?.id ?? entry.directory) === packId,
    );
    if (!pack) throw new Error('Content pack "' + packId + '" was not found.');
    return this.packManager.savePackManifest(pack.directory, manifest);
  }

  async getApplicationVersion() {
    return this.packManager.storage.getGameVersion();
  }
  getPackView() {
    const base = {
      locations: this.content.getCollection("locations").filter((entry) => entry.source?.packId === "base_game"),
      npcs: this.content.getCollection("npcs").filter((entry) => entry.source?.packId === "base_game"),
      scenes: this.content.getCollection("scenes").filter((entry) => entry.source?.packId === "base_game"),
      mainActivities: this.content.getCollection("activities").mainActivities.filter((entry) => entry.source?.packId === "base_game"),
      subActivities: this.content.getCollection("activities").subActivities.filter((entry) => entry.source?.packId === "base_game"),
      quests: this.content.getCollection("quests").filter((entry) => entry.source?.packId === "base_game"),
    };
    return [{
      id: "base_game", directory: null, name: "Across — Base Game", author: "Across",
      description: "Built-in content. Your edits are stored separately and never change the original game files.",
      version: null,
      valid: true,
      errors: [
        "locationContentErrors", "npcContentErrors", "sceneContentErrors",
        "mainActivityContentErrors", "subActivityContentErrors", "questContentErrors",
      ].flatMap((collection) =>
        this.content.getCollection(collection)
          .filter((error) => error.source?.packId === "base_game")
          .map((error) => {
            const id = error.contentId ? ' "' + error.contentId + '"' : "";
            return collection.replace("ContentErrors", "") + id + ": " + error.message;
          })
      ),
      isBaseGame: true,
      locationCount: base.locations.length, npcCount: base.npcs.length, sceneCount: base.scenes.length,
      mainActivityCount: base.mainActivities.length, subActivityCount: base.subActivities.length, questCount: base.quests.length,
    }, ...this.packManager.getPacks().map((pack) => ({
      id: pack.manifest?.id ?? pack.directory,
      directory: pack.directory,
      name: pack.manifest?.name ?? pack.directory,
      author: pack.manifest?.author ?? "Unknown",
      description: pack.manifest?.description ?? "",
      version: pack.manifest?.version ?? null,
      valid: pack.valid,
      errors: [...pack.errors],
      locationCount: this.packManager
        .getLocations()
        .filter((location) => location.source.packId === pack.manifest?.id)
        .length,
      npcCount: this.packManager
        .getNpcs()
        .filter((npc) => npc.source.packId === pack.manifest?.id)
        .length,
      sceneCount: this.packManager
        .getScenes()
        .filter((scene) => scene.source.packId === pack.manifest?.id)
        .length,
      mainActivityCount: this.packManager
        .getMainActivities()
        .filter((entry) => entry.source.packId === pack.manifest?.id)
        .length,
      subActivityCount: this.packManager
        .getSubActivities()
        .filter((entry) => entry.source.packId === pack.manifest?.id)
        .length,
      questCount: this.packManager
        .getQuests()
        .filter((entry) => entry.source.packId === pack.manifest?.id)
        .length,
    }))];
  }

  async savePackContent(packId, contentType, definition) {
    if (packId === "base_game") {
      const current = this.getPackContentView("base_game");
      if (!Object.values(current.categories).some((items) => items.some((item) => item.id === definition.id))) throw new Error("Only existing base-game content can be overridden.");
      const result = await this.packManager.storage.saveBaseOverride(contentType, definition);
      await this.refreshPackContent({ discoverPacks: false });
      return result;
    }
    const result = await this.packManager.saveContent(packId, contentType, definition);
    await this.refreshPackContent({ discoverPacks: false });
    return result;
  }

  async deletePackContent(packId, contentType, contentId) {
    if (packId === "base_game") {
      const result = await this.packManager.storage.deleteBaseOverride(contentType, contentId);
      await this.refreshPackContent({ discoverPacks: false });
      return result;
    }
    const pack = this.packManager.getPacks().find(
      (entry) => (entry.manifest?.id ?? entry.directory) === packId,
    );
    if (!pack) throw new Error(`Content pack "${packId}" was not found.`);
    const result = await this.packManager.deleteContent(
      pack.directory,
      contentType,
      contentId,
    );
    await this.refreshPackContent({ discoverPacks: false });
    return result;
  }

  getContentEditorOptions() {
    const relationshipRules = this.content.getCollection("relationshipRules");
    const labels = { strength: "Strength", endurance: "Endurance", intelligence: "Intelligence", perception: "Perception", charisma: "Charisma", self_control: "Self-control" };
    const locations = this.content.getCollection("locations");
    const characters = this.content.getCollection("npcs");
    const properties = {};
    const addProperty = (category, path, label, valueType = "string", values = []) => {
      if (!properties[category]) properties[category] = [];
      const existing = properties[category].find((entry) => entry.path === path);
      if (existing) { for (const value of values) if (!existing.values.some((item) => item.value === value.value)) existing.values.push(value); return; }
      properties[category].push({ path, label, valueType, values: [...values] });
    };
    const asOptions = (values) => [...new Set(values.filter((value) => value != null).map(String))].map((value) => ({ value, label: value.replaceAll("_", " ") }));
    const skillIds = new Set(), variableIds = new Set(), itemIds = new Set(), flagIds = new Set(), sceneVariableIds = new Set(), discoveredConditions = [];
    const scan = (value) => {
      if (Array.isArray(value)) { value.forEach(scan); return; }
      if (!value || typeof value !== "object") return;
      if (typeof value.path === "string" && typeof value.operator === "string") discoveredConditions.push(value);
      if (["skill", "skill_modifier"].includes(value.type) && typeof value.target === "string") skillIds.add(value.target);
      if (value.type === "game_variable" && typeof value.target === "string") variableIds.add(value.target);
      if (value.type === "item" && typeof value.target === "string") itemIds.add(value.target);
      if (["story_flag", "remove_story_flag"].includes(value.type) && typeof value.target === "string") flagIds.add(value.target);
      if (value.initialVariables && typeof value.initialVariables === "object") Object.keys(value.initialVariables).forEach((id) => sceneVariableIds.add(id));
      Object.values(value).forEach(scan);
    };
    scan(this.content.getCollection("scenes")); scan(this.content.getCollection("quests")); scan(this.content.getCollection("activities")); scan(characters);
    for (const npc of characters) Object.keys(npc.initialSkills ?? {}).forEach((id) => skillIds.add(id));
    for (const id of CORE_ATTRIBUTE_IDS) addProperty("player", "attributes." + id, labels[id] || id, "number");
    for (const id of ["mood", "hygiene"]) addProperty("player", id, id[0].toUpperCase() + id.slice(1), "number");
    for (const id of skillIds) addProperty("player", "skills." + id, "Skill: " + id.replaceAll("_", " "), "number");
    addProperty("money", "", "Available money", "number");
    for (const id of variableIds) addProperty("gameVariables", id, id.replaceAll("_", " "), "number");
    for (const id of itemIds) addProperty("inventory", id, id.replaceAll("_", " "), "number");
    for (const npc of characters) for (const metric of relationshipRules.metrics) addProperty("relationships", npc.id + "." + metric.id, (npc.firstName ? npc.firstName + " " : "") + metric.label, "number");
    for (const id of flagIds) addProperty("storyFlags", id, id.replaceAll("_", " "), "boolean", [{ value: "true", label: "True" }, { value: "false", label: "False" }]);
    addProperty("location", "", "Current location", "string", this.content.getCollection("locations").map((entry) => ({ value: entry.id, label: entry.name || entry.id })));
    addProperty("time", "periodName", "Period of the day", "string", asOptions(TimeManager.PERIODS));
    addProperty("time", "weekdayName", "Day of the week", "string", asOptions(TimeManager.WEEKDAYS));
    addProperty("time", "date.season", "Season", "string", asOptions(TimeManager.SEASONS));
    addProperty("time", "date.year", "Year", "number"); addProperty("time", "date.dayOfSeason", "Day of the season", "number");
    addProperty("time", "day", "Day number", "number"); addProperty("time", "periodIndex", "Period index", "number");
    addProperty("activeEffects", "length", "Number of active effects", "number");
    for (const id of sceneVariableIds) addProperty("scene", "variables." + id, "Scene variable: " + id.replaceAll("_", " "), "string");
    for (const condition of discoveredConditions) {
      const [category, ...segments] = condition.path.split("."); if (!category) continue;
      const path = segments.join("."), valueType = typeof condition.value === "number" ? "number" : typeof condition.value === "boolean" ? "boolean" : "string";
      const values = ["string", "boolean"].includes(valueType) && condition.value !== undefined ? [{ value: String(condition.value), label: String(condition.value) }] : [];
      addProperty(category, path, path ? path.replaceAll(".", " / ").replaceAll("_", " ") : category, valueType, values);
    }
    const conditionCategories = [["player","Player"],["money","Money"],["gameVariables","Game variables"],["inventory","Inventory"],["relationships","Relationships"],["questProgress","Quest progress"],["storyFlags","Story flags"],["activeEffects","Active effects"],["location","Location"],["time","Time"],["scene","Scene"]].map(([id,label]) => ({ id, label, properties: properties[id] || [] }));
    return {
      attributes: CORE_ATTRIBUTE_IDS.map((id) => ({ id, label: labels[id] })),
      stats: ["mood", "hygiene"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
      influences: this.content.getCollection("influences").map(({ id, name }) => ({ id, label: name || id })),
      characters: characters.map((entry) => ({ id: entry.id, label: [entry.firstName, entry.lastName].filter(Boolean).join(" ") || entry.id })),
      personalityTraits: relationshipRules.personalityTraits.map((id) => ({ id, label: id.replaceAll("_", " ") })),
      relationshipMetrics: relationshipRules.metrics.map(({ id, label }) => ({ id, label })),
      relationshipStatuses: relationshipRules.statuses.map(({ id, label }) => ({ id, label })),
      interactionStatuses: this.content.getCollection("presenceRules").interactionStatuses.map((id) => ({ id, label: id.replaceAll("_", " ") })),
      weekdays: TimeManager.WEEKDAYS.map((id) => ({ id, label: id })), periods: TimeManager.PERIODS.map((id) => ({ id, label: id })),
      seasons: TimeManager.SEASONS.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
      questCategories: this.content.getCollection("questCategories").map(({ id, label }) => ({ id, label })), conditionCategories,
    };
  }
  getPackContentView(packId) {
    const editorOptions = this.getContentEditorOptions();
    if (packId === "base_game") {
      const overrides = this.baseOverrides ?? {};
      const mapItems = (entries, title, subtitle = () => "", type = null) => entries.filter((entry) => entry.source?.packId === "base_game").map((entry) => {
        const savedOverride = type ? (overrides[type] ?? []).find((item) => item.id === entry.id) : null;
        const definition = savedOverride ?? entry;
        return {
          id: entry.id, title: title(definition) || entry.id, subtitle: subtitle(definition), filename: entry.source.filename,
          definition: { ...definition }, isOverridden: Boolean(savedOverride),
        };
      });
      const activities = this.content.getCollection("activities");
      return {
        id: "base_game", name: "Across — Base Game", description: "Built-in game content", isBaseGame: true,
        categories: {
          characters: mapItems(this.content.getCollection("npcs"), (entry) => [entry.firstName, entry.lastName].filter(Boolean).join(" "), (entry) => entry.occupation, "npc"),
          locations: mapItems(this.content.getCollection("locations"), (entry) => entry.name, (entry) => entry.description, "location"),
          scenes: mapItems(this.content.getCollection("scenes"), (entry) => entry.title, () => "", "scene"),
          activities: [
            ...mapItems(activities.mainActivities, (entry) => entry.name, () => "Main activity", "mainActivity").map((item) => ({ ...item, contentType: "mainActivity" })),
            ...mapItems(activities.subActivities, (entry) => entry.name, () => "Sub-activity", "subActivity").map((item) => ({ ...item, contentType: "subActivity" })),
          ],
          quests: mapItems(this.content.getCollection("quests"), (entry) => entry.title, (entry) => entry.description, "quest"),
        },
        editorOptions,
        references: {
          characters: this.content.getCollection("npcs").map((entry) => ({ id: entry.id, label: [entry.firstName, entry.lastName].filter(Boolean).join(" ") || entry.id })),
          locations: this.content.getCollection("locations").map((entry) => ({ id: entry.id, label: entry.name || entry.id })),
          scenes: this.content.getCollection("scenes").map((entry) => ({ id: entry.id, label: entry.title || entry.id, blocks: (entry.blocks ?? []).map((block) => ({ id: block.id })) })),
          activities: [...activities.mainActivities.map((entry) => ({ id: entry.id, label: entry.name || entry.id, contentType: "mainActivity" })), ...activities.subActivities.map((entry) => ({ id: entry.id, label: entry.name || entry.id, contentType: "subActivity" }))],
          quests: this.content.getCollection("quests").map((entry) => ({ id: entry.id, label: entry.title || entry.id })),
        },
      };
    }
    const pack = this.packManager.getPacks().find(
      (entry) => (entry.manifest?.id ?? entry.directory) === packId,
    );
    if (!pack) return null;

    const belongsToPack = (entry) => entry.source?.packId === packId;
    const mapItems = (entries, getTitle, getSubtitle = () => "") =>
      entries.filter(belongsToPack).map((entry) => ({
        id: entry.id,
        title: getTitle(entry) || entry.id,
        subtitle: getSubtitle(entry),
        filename: entry.source?.filename ?? entry.id + ".json",
        definition: { ...entry },
      }));

    const activities = this.content.getCollection("activities");
    const allNpcs = [...this.content.getCollection("npcs"), ...this.packManager.getNpcs()];
    const uniqueNpcs = [...new Map(allNpcs.map((entry) => [entry.id, entry])).values()];
    const references = {
      characters: uniqueNpcs.map((entry) => ({ id: entry.id, label: [entry.firstName, entry.lastName].filter(Boolean).join(" ") || entry.id })),
      locations: this.content.getCollection("locations").map((entry) => ({ id: entry.id, label: entry.name || entry.id })),
      scenes: this.content.getCollection("scenes").map((entry) => ({ id: entry.id, label: entry.title || entry.id, blocks: (entry.blocks ?? []).map((block) => ({ id: block.id })) })),
      activities: [
        ...(activities?.mainActivities ?? []).map((entry) => ({ id: entry.id, label: entry.name || entry.id, contentType: "mainActivity" })),
        ...(activities?.subActivities ?? []).map((entry) => ({ id: entry.id, label: entry.name || entry.id, contentType: "subActivity" })),
      ],
      quests: this.content.getCollection("quests").map((entry) => ({ id: entry.id, label: entry.title || entry.id })),
    };

    return {
      id: packId,
      manifest: { ...pack.manifest },
      name: pack.manifest?.name ?? pack.directory,
      description: pack.manifest?.description ?? "",
      categories: {
        characters: mapItems(this.packManager.getNpcs(), (entry) => entry.firstName + " " + entry.lastName, (entry) => entry.occupation),
        locations: mapItems(this.packManager.getLocations(), (entry) => entry.name, (entry) => entry.description),
        scenes: mapItems(this.packManager.getScenes(), (entry) => entry.title),
        activities: [
          ...mapItems(this.packManager.getMainActivities(), (entry) => entry.name, () => "Main activity").map((item) => ({ ...item, contentType: "mainActivity" })),
          ...mapItems(this.packManager.getSubActivities(), (entry) => entry.name, () => "Sub-activity").map((item) => ({ ...item, contentType: "subActivity" })),
        ],
        quests: mapItems(this.packManager.getQuests(), (entry) => entry.title, (entry) => entry.description),
      },
      references,
      editorOptions,
    };
  }

  getPortraitView() {
    if (!this.portraitManager) {
      throw new Error("Game content must be loaded before requesting a portrait.");
    }

    const appearance = this.getSnapshot().player?.appearance;

    if (!appearance) {
      throw new Error("Player appearance is unavailable.");
    }

    return this.portraitManager.select(appearance);
  }

  updatePlayerAppearance(appearance) {
    if (!this.portraitManager) {
      throw new Error("Game content must be loaded before changing appearance.");
    }

    this.portraitManager.validateAppearance(appearance);
    this.state.updatePlayerAppearance(appearance);

    const state = this.getSnapshot();

    this.events.emit("game:state-changed", state);

    const portrait = this.portraitManager.select(
      state.player.appearance,
    );

    this.events.emit("player:appearance-changed", portrait);

    return portrait;
  }

  setTemporaryPlayerAppearance(changes) {
    if (
      !changes ||
      typeof changes !== "object" ||
      Array.isArray(changes)
    ) {
      throw new Error("Temporary appearance changes must be an object.");
    }

    const appearance = this.getSnapshot().player?.appearance;

    if (!appearance) {
      throw new Error("Player appearance is unavailable.");
    }

    const nextAppearance = {
      ...appearance,
      temporary: {
        ...(appearance.temporary ?? {}),
        ...structuredClone(changes),
      },
    };

    return this.updatePlayerAppearance(nextAppearance);
  }

  clearTemporaryPlayerAppearance() {
    const appearance = this.getSnapshot().player?.appearance;

    if (!appearance) {
      throw new Error("Player appearance is unavailable.");
    }

    return this.updatePlayerAppearance({
      ...appearance,
      temporary: null,
    });
  }

  updateOriginalPlayerAppearance(changes) {
    if (
      !changes ||
      typeof changes !== "object" ||
      Array.isArray(changes)
    ) {
      throw new Error("Original appearance changes must be an object.");
    }

    const appearance = this.getSnapshot().player?.appearance;

    if (!appearance) {
      throw new Error("Player appearance is unavailable.");
    }

    return this.updatePlayerAppearance({
      ...appearance,
      original: {
        ...appearance.original,
        ...structuredClone(changes),
      },
    });
  }

  getInfluenceView() {
    const state = this.getSnapshot();
    const time = state.time;
    const absolutePeriod = (marker) =>
      (marker.day - 1) * TimeManager.PERIODS.length + marker.periodIndex;
    return this.content
      .getCollection("influences")
      .map((definition) => {
        const influence = state.influences[definition.id];
        if (
          !influence ||
          influence.intensity < definition.activeThreshold
        ) {
          return null;
        }
        const severity = [...definition.severityLabels]
          .reverse()
          .find((entry) => influence.intensity >= entry.minimum);
        const remainingPeriods = influence.expiresAt
          ? Math.max(
            0,
            absolutePeriod(influence.expiresAt) -
            absolutePeriod(time),
          )
          : null;
        return {
          id: definition.id,
          name: definition.name,
          icon: definition.icon ?? null,
          description: definition.description ?? "",
          severity: severity?.label ?? null,
          remainingPeriods,
        };
      })
      .filter(Boolean);
  }

  recordSceneTerminationError(step, error) {
    if (!Array.isArray(this.sceneTerminationErrors)) {
      this.sceneTerminationErrors = [];
    }
    this.sceneTerminationErrors.push({
      step,
      message: error instanceof Error ? error.message : String(error),
    });
    if (this.sceneTerminationErrors.length > 100) {
      this.sceneTerminationErrors.splice(
        0,
        this.sceneTerminationErrors.length - 100,
      );
    }
  }

  runSceneTerminationStep(step, callback) {
    try {
      callback();
      return true;
    } catch (error) {
      this.recordSceneTerminationError(step, error);
      return false;
    }
  }

  getSceneTerminationErrors() {
    return structuredClone(this.sceneTerminationErrors ?? []);
  }

  handleSceneTermination(result) {
    this.runSceneTerminationStep("complete-pending-sub-activity", () =>
      this.completePendingSubActivity(result),
    );
    this.runSceneTerminationStep("record-scene-domain-event", () =>
      this.emitDomainEvent(
        result.completed ? "scene.completed" : "scene.failed",
        result,
      ),
    );
    this.runSceneTerminationStep("process-automatic-scene-queue", () =>
      this.processPendingAutomaticScenes(),
    );
    if (!this.passTimeInProgress) {
      this.runSceneTerminationStep("process-pending-quest-triggers", () =>
        this.processPendingQuestTriggers(),
      );
    }

    if (!this.pendingContentReload) return;
    this.pendingContentReload = false;
    Promise.resolve()
      .then(() => this.refreshPackContent({ discoverPacks: false }))
      .catch((error) => {
        this.recordSceneTerminationError("reload-content-after-scene", error);
        this.events.emit("game:notification", {
          success: false,
          message: error.message || "Unable to reload updated content.",
        });
      });
  }

  handleSceneCancellation(result) {
    // Cancelled activity scenes release their pending action without applying
    // the deferred activity effects.
    this.runSceneTerminationStep("release-cancelled-sub-activity", () =>
      this.completePendingSubActivity(result),
    );
  }

  emitDomainEvent(type, payload = {}) {
    if (typeof type !== "string" || !type) {
      throw new Error("A domain event type is required.");
    }

    // Clone caller-owned data before reserving an ID so malformed payloads
    // cannot leave gaps in the persistent event sequence.
    const eventPayload = structuredClone(payload);
    const eventTime = structuredClone(this.time.getSnapshot());
    const event = {
      eventId: this.state.nextDomainEventId(),
      type,
      payload: eventPayload,
      time: eventTime,
    };
    this.state.recordDomainEvent(event);

    const errors = typeof this.events.emitSafely === "function"
      ? this.events.emitSafely("game:domain-event", event, { clonePayload: true })
      : this.emitDomainEventSafelyFallback(event);
    if (errors.length > 0) {
      this.domainEventDeliveryErrors.push({
        eventId: event.eventId,
        type: event.type,
        errors: errors.map((error) =>
          error instanceof Error ? error.message : String(error),
        ),
      });
      if (this.domainEventDeliveryErrors.length > 100) {
        this.domainEventDeliveryErrors.splice(
          0,
          this.domainEventDeliveryErrors.length - 100,
        );
      }
    }

    return event;
  }

  handleAutomaticSceneEvent(event) {
    if (!this.sceneTriggerManager) return;
    try {
      // Record the activation from the authoritative scene.started event.
      // This also covers scenes that complete synchronously during launch.
      if (
        event?.type === "scene.started" &&
        event.payload?.source?.type === "automatic"
      ) {
        this.state.recordAutomaticSceneTriggerActivation({
          sceneId: event.payload.sceneId,
          triggerId: event.payload.source.triggerId,
          eventId: event.eventId,
          matchedEventIds: event.payload.source.eventIds,
          time: event.time,
        });
        this.events.emit("game:state-changed", this.getSnapshot());
      }
      const candidates = this.sceneTriggerManager.evaluate(event);
      if (candidates.length === 0) return;
      const snapshot = this.getSnapshot();
      const pending = snapshot.pendingAutoSceneTriggers ?? [];
      const nextPending = [...pending];
      let changed = false;
      for (const candidate of candidates) {
        const key = `${candidate.sceneId}:${candidate.triggerId}`;
        const existingIndex = nextPending.findIndex((entry) =>
          entry.sceneId === candidate.sceneId && entry.triggerId === candidate.triggerId,
        );
        // The last matched event is always the event currently being evaluated.
        // Reuse it instead of cloning and rescanning the full game snapshot.
        const matchedEvent = event;
        const matchedPeriod = getAbsoluteGamePeriod(matchedEvent?.time);
        const dueAtPeriod = matchedPeriod === null
          ? null
          : matchedPeriod + (candidate.delayDays ?? 0) * TimeManager.PERIODS.length;
        const expiresAtPeriod = dueAtPeriod !== null &&
          Number.isInteger(candidate.validForPeriods)
          ? dueAtPeriod + candidate.validForPeriods
          : null;
        if (
          (dueAtPeriod !== null && !Number.isSafeInteger(dueAtPeriod)) ||
          (expiresAtPeriod !== null && !Number.isSafeInteger(expiresAtPeriod))
        ) {
          continue;
        }
        if (existingIndex >= 0) {
          // Keep the first matched sequence and its original due date. Later
          // matching events must not keep postponing or replacing a queued run.
          continue;
        }
        nextPending.push({
          ...candidate,
          key,
          queuedAt: event.eventId,
          ...(dueAtPeriod !== null ? { dueAtPeriod } : {}),
          ...(expiresAtPeriod !== null ? { expiresAtPeriod } : {}),
        });
        changed = true;
      }
      if (!changed) return;
      this.state.updatePendingAutoSceneTriggers(nextPending);
      this.events.emit("game:state-changed", this.getSnapshot());
      this.processPendingAutomaticScenes();
    } catch (error) {
      this.events.emit("game:notification", {
        success: false,
        message: `Automatic scene trigger failed: ${error.message}`,
      });
    }
  }

  processPendingAutomaticScenes() {
    if (this.processingAutomaticSceneQueue || this.getSnapshot().scene.active) return;
    this.processingAutomaticSceneQueue = true;
    const processedTriggerKeys = new Set();
    try {
      while (!this.getSnapshot().scene.active) {
        const pending = this.getSnapshot().pendingAutoSceneTriggers ?? [];
        const currentPeriod = getAbsoluteGamePeriod(this.time.getSnapshot());
        const unexpiredPending = pending.filter((entry) => {
          const isExpired = Number.isInteger(entry.expiresAtPeriod) &&
            currentPeriod !== null &&
            currentPeriod > entry.expiresAtPeriod;
          const targetStillExists = this.sceneTriggerManager?.hasCandidate
            ? this.sceneTriggerManager.hasCandidate(entry)
            : true;
          return !isExpired && targetStillExists;
        });
        if (unexpiredPending.length !== pending.length) {
          this.state.updatePendingAutoSceneTriggers(unexpiredPending);
          this.events.emit("game:state-changed", this.getSnapshot());
        }
        // Each trigger may run at most once in a single queue drain. This
        // breaks cross-scene cycles (A starts B, B starts A) without losing
        // unrelated queued scenes.
        const repeatedEntries = unexpiredPending.filter((entry) =>
          processedTriggerKeys.has(entry.key),
        );
        if (repeatedEntries.length > 0) {
          this.state.updatePendingAutoSceneTriggers(
            unexpiredPending.filter((entry) => !processedTriggerKeys.has(entry.key)),
          );
          this.events.emit("game:state-changed", this.getSnapshot());
        }
        const availablePending = unexpiredPending.filter(
          (entry) => !processedTriggerKeys.has(entry.key),
        );
        if (availablePending.length === 0) break;
        if (pending.length === 0) break;
        const duePending = availablePending.filter(
          (entry) =>
            !Number.isInteger(entry.dueAtPeriod) ||
            (currentPeriod !== null && entry.dueAtPeriod <= currentPeriod),
        );
        if (duePending.length === 0) break;

        // A due trigger may wait for its configured weekday/period window.
        // Keep it queued rather than discarding it when the current schedule
        // does not yet allow the scene to start.
        const currentTime = this.time.getSnapshot();
        const scheduledPending = duePending.filter((entry) =>
          this.sceneTriggerManager?.isCandidateAvailableNow(entry, currentTime) ?? true,
        );
        if (scheduledPending.length === 0) break;
        const getQueueSequence = (entry) => {
          const match = /^domain_event_(\d+)$/.exec(entry.queuedAt ?? "");
          return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
        };
        const next = [...scheduledPending].sort((left, right) =>
          (right.priority ?? 0) - (left.priority ?? 0) ||
          getQueueSequence(left) - getQueueSequence(right) ||
          left.key.localeCompare(right.key),
        )[0];
        // Remove before launch: synchronous scene events may enqueue this trigger again.
        processedTriggerKeys.add(next.key);
        this.state.updatePendingAutoSceneTriggers(
          this.getSnapshot().pendingAutoSceneTriggers.filter(
            (entry) => entry.key !== next.key,
          ),
        );
        this.events.emit("game:state-changed", this.getSnapshot());
        // The sequence was already matched when this entry was queued.
        // Revalidate only its live eligibility here; re-running the full
        // history matcher can discard a valid queued sequence unnecessarily.
        const currentMatch = this.sceneTriggerManager?.isCandidateValid(
          next,
          this.time.getSnapshot(),
        ) ? next : null;
        if (!currentMatch) continue;
        const result = this.launchScene(currentMatch.sceneId, {
          source: {
            type: "automatic",
            triggerId: currentMatch.triggerId,
            eventIds: currentMatch.matchedEventIds,
          },
        });
        if (!result.success) {
          this.events.emit("game:notification", {
            success: false,
            message: result.message ?? ("Automatic scene \"" + currentMatch.sceneId + "\" could not be started."),
          });
          continue;
        }

        // Multiple triggers may independently qualify the same scene while
        // another scene is running. They represent competing reasons to show
        // that scene, not multiple consecutive copies of it.
        const queuedAfterStart = this.getSnapshot().pendingAutoSceneTriggers;
        const remainingPending = queuedAfterStart.filter(
          (entry) => entry.sceneId !== currentMatch.sceneId,
        );
        if (remainingPending.length !== queuedAfterStart.length) {
          this.state.updatePendingAutoSceneTriggers(remainingPending);
          this.events.emit("game:state-changed", this.getSnapshot());
        }
        break;
      }
    } finally {
      this.processingAutomaticSceneQueue = false;
    }
  }

  emitDomainEventSafelyFallback(event) {
    try {
      this.events.emit("game:domain-event", event);
      return [];
    } catch (error) {
      return [error];
    }
  }

  getDomainEventDeliveryErrors() {
    return structuredClone(this.domainEventDeliveryErrors ?? []);
  }

  getDomainEvents(filters = {}) {
    return this.state.getDomainEvents(filters);
  }

  getPendingAutomaticSceneTriggersView() {
    const state = this.getSnapshot();
    const currentPeriod = getAbsoluteGamePeriod(this.time.getSnapshot());
    const scenes = new Map(
      (this.content.getCollection("scenes") ?? []).map((scene) => [scene.id, scene]),
    );

    const formatPeriod = (absolutePeriod) => {
      if (!Number.isInteger(absolutePeriod) || absolutePeriod < 0) return null;
      const day = Math.floor(absolutePeriod / TimeManager.PERIODS.length) + 1;
      const period = TimeManager.PERIODS[absolutePeriod % TimeManager.PERIODS.length];
      return `Day ${day} · ${period}`;
    };

    return (state.pendingAutoSceneTriggers ?? []).map((entry) => {
      const scene = scenes.get(entry.sceneId);
      const trigger = scene?.autoTriggers?.find((candidate) => candidate.id === entry.triggerId);
      const dueAtPeriod = Number.isInteger(entry.dueAtPeriod) ? entry.dueAtPeriod : null;
      const expiresAtPeriod = Number.isInteger(entry.expiresAtPeriod)
        ? entry.expiresAtPeriod
        : null;
      return {
        sceneTitle: scene?.interaction?.title ?? scene?.title ?? entry.sceneId,
        triggerLabel: trigger?.name ?? trigger?.title ?? entry.triggerId,
        triggerId: entry.triggerId,
        dueLabel: dueAtPeriod === null ? "As soon as possible" : formatPeriod(dueAtPeriod),
        expiryLabel: expiresAtPeriod === null ? null : formatPeriod(expiresAtPeriod),
        remainingPeriods: expiresAtPeriod === null || currentPeriod === null
          ? null
          : Math.max(0, expiresAtPeriod - currentPeriod),
        matchedEventCount: Array.isArray(entry.matchedEventIds) ? entry.matchedEventIds.length : 0,
        isDue: dueAtPeriod === null || (currentPeriod !== null && dueAtPeriod <= currentPeriod),
      };
    });
  }

  getSceneHistoryView() {
    const state = this.getSnapshot();
    const scenes = new Map(this.content.getCollection("scenes").map((scene) => [scene.id, scene]));
    const npcs = new Map(this.content.getCollection("npcs").map((npc) => [npc.id, `${npc.firstName} ${npc.lastName}`]));
    const activities = this.content.getCollection("activities") ?? {};
    const mainActivities = new Map(
      (activities.mainActivities ?? []).map((activity) => [activity.id, activity]),
    );
    const subActivities = new Map(
      (activities.subActivities ?? []).map((activity) => [activity.id, activity]),
    );
    const quests = new Map(this.content.getCollection("quests").map((quest) => [quest.id, quest]));

    return [...(state.scene.history ?? [])].reverse().map((entry, index) => {
      const scene = scenes.get(entry.sceneId);
      const source = entry.source;
      let sourceLabel = "Free scene";
      if (source?.type === "npc") sourceLabel = npcs.get(source.npcId) ?? "Unknown person";
      if (source?.type === "activity") {
        const main = mainActivities.get(source.mainActivityId);
        const sub = subActivities.get(source.subActivityId);
        sourceLabel = [main?.name, sub?.name].filter(Boolean).join(" · ") || "Activity";
      }
      if (source?.type === "quest") sourceLabel = quests.get(source.questId)?.title ?? "Quest";

      const visitedSceneIds = entry.visitedSceneIds?.length
        ? entry.visitedSceneIds
        : [entry.sceneId];
      const choices = (entry.choices ?? []).map((choice) => {
        const choiceScene = scenes.get(choice.sceneId);
        const block = choiceScene?.blocks?.find((candidate) => candidate.id === choice.blockId);
        const option = block?.choices?.find((candidate) => candidate.id === choice.choiceId);
        return {
          sceneTitle: choiceScene?.interaction?.title ?? choiceScene?.title ?? choice.sceneId,
          text: option?.text ?? option?.label ?? option?.title ?? choice.choiceId,
        };
      });
      const checks = (entry.checks ?? []).map((check) => ({
        sceneTitle: scenes.get(check.sceneId)?.interaction?.title ??
          scenes.get(check.sceneId)?.title ?? check.sceneId,
        prompt: scenes.get(check.sceneId)?.blocks?.find((block) => block.id === check.blockId)?.prompt ?? "Skill check",
        roll: check.result?.roll,
        target: check.result?.target,
        outcome: check.result?.outcome ?? (check.result?.success ? "success" : "failure"),
      }));
      return {
        id: `${entry.sceneId ?? "scene"}-${entry.startedAt?.day ?? 0}-${entry.startedAt?.periodIndex ?? 0}-${index}`,
        title: scene?.interaction?.title ?? scene?.title ?? entry.sceneId ?? "Untitled scene",
        sourceLabel,
        completed: entry.completed === true,
        outcomeLabel: entry.completed === true ? "Completed" : "Interrupted",
        startedAt: entry.startedAt ? {
          day: entry.startedAt.day,
          periodName: TimeManager.PERIODS[entry.startedAt.periodIndex],
        } : null,
        endedAt: entry.endedAt ? {
          day: entry.endedAt.day,
          periodName: TimeManager.PERIODS[entry.endedAt.periodIndex],
        } : null,
        visitedScenes: [...new Set(visitedSceneIds)].map((id) => {
          const visited = scenes.get(id);
          return visited?.interaction?.title ?? visited?.title ?? id;
        }),
        choices,
        checks,
      };
    });
  }

  getQuestJournalView() {
    if (!this.questManager) {
      throw new Error("Game content must be loaded before requesting the quest journal.");
    }
    const npcs = new Map(
      this.content
        .getCollection("npcs")
        .map((npc) => [npc.id, `${npc.firstName} ${npc.lastName}`]),
    );
    const locations = new Map(
      this.content
        .getCollection("locations")
        .map((location) => [location.id, location.name]),
    );
    return this.questManager.getJournalView().map((quest) => ({
      ...quest,
      associatedNpcs: quest.associatedNpcIds.map(
        (id) => npcs.get(id) ?? id,
      ),
      associatedLocations: quest.associatedLocations.map(
        (id) => locations.get(id) ?? id,
      ),
      deadline: quest.deadline
        ? {
          ...quest.deadline,
          periodName: TimeManager.PERIODS[quest.deadline.periodIndex],
        }
        : null,
    }));
  }

  scheduleQuestTrigger(trigger) {
    if (this.scheduledQuestTriggerIds.has(trigger.id)) return;
    this.scheduledQuestTriggerIds.add(trigger.id);
    queueMicrotask(() => {
      try {
        this.executeQuestTrigger(trigger);
      } finally {
        this.scheduledQuestTriggerIds.delete(trigger.id);
      }
    });
  }

  executeQuestTrigger(trigger) {
    if (!this.questManager) {
      return;
    }

    const state = this.getSnapshot();

    if (
      state.scene.active ||
      !state.questProgress.pendingTriggers.some(
        (pending) => pending.id === trigger.id,
      )
    ) {
      return;
    }

    let result;

    this.questManager.finishTrigger(trigger.id);

    if (trigger.type === "scene") {
      result = this.launchScene(trigger.sceneId, {
        source: {
          type: "quest",
          questId: trigger.questId,
          stageId: trigger.stageId,
        },
      });
    } else {
      result = {
        success: false,
        message: "The quest scene could not be started.",
      };
    }

    if (result.success) {
      return;
    }

    this.questManager.restoreTrigger(trigger);

    const failure = {
      success: false,
      message: result.message ?? "The quest scene could not be started.",
    };

    this.events.emit("quest:trigger-failed", {
      trigger,
      message: failure.message,
    });
    this.events.emit("game:notification", failure);
  }

  processPendingQuestTriggers() {
    this.questManager?.resumePendingTriggers();
  }

  restoreSnapshot(snapshot) {
    // Older saves predate the durable scene-choice index.
    const normalizedSnapshot = structuredClone(snapshot);
    normalizedSnapshot.sceneChoices ??= {};
    normalizedSnapshot.sceneVisits ??= {};
    normalizedSnapshot.pendingAutoSceneTriggers ??= [];
    normalizedSnapshot.domainEvents ??= [];
    this.validateSnapshot(normalizedSnapshot);

    const restoredSnapshot = this.npcManager
      ? this.npcManager.reconcileSnapshot(normalizedSnapshot)
      : normalizedSnapshot;
    this.effectManager.recalculateEffectiveValues(restoredSnapshot);

    // Reconciliation and effect recalculation can alter the snapshot. Validate
    // the final candidate before committing anything to the live game state.
    const restoredTime = this.validateSnapshot(restoredSnapshot);

    this.sceneManager.clearCompletionCallback();
    this.state.restoreSnapshot(restoredSnapshot);
    this.time = restoredTime;
    this.state.updateTime(restoredTime.getSnapshot());
    if (!this.getSnapshot().activity.mainActivityId) {
      this.ensureActivitySelection();
    }

    // A save should normally point at an interactive block. Re-run automatic
    // navigation on restore as a recovery path for interrupted/older saves.
    if (this.getSnapshot().scene.active) {
      this.sceneManager.resume();
    }

    const state = this.getSnapshot();
    this.events.emit("game:state-restored", state);
    this.events.emit("game:state-changed", state);
    if (!state.scene.active) {
      this.processPendingAutomaticScenes();
    }
    return this.getSnapshot();
  }

  validateSnapshot(snapshot) {
    if (!this.activityManager) {
      throw new Error("Game content must be loaded before restoring a save.");
    }
    if (
      !isRecord(snapshot) ||
      !snapshot.player ||
      !isRecord(snapshot.time) ||
      !isRecord(snapshot.activity) ||
      !isRecord(snapshot.scene) ||
      !(snapshot.activityPresence === null || isRecord(snapshot.activityPresence)) ||
      !isRecord(snapshot.inventory) ||
      !isRecord(snapshot.influences) ||
      !Number.isInteger(snapshot.nextInfluenceSequence) ||
      snapshot.nextInfluenceSequence < 1 ||
      !isRecord(snapshot.storyFlags) ||
      !isRecord(snapshot.questProgress) ||
      !Number.isInteger(snapshot.nextDomainEventSequence) ||
      snapshot.nextDomainEventSequence < 1 ||
      !Array.isArray(snapshot.domainEvents) ||
      snapshot.domainEvents.some((event, index) => {
        const eventIdMatch = isRecord(event) && typeof event.eventId === "string"
          ? /^domain_event_([1-9]\d*)$/.exec(event.eventId)
          : null;
        const sequence = eventIdMatch ? Number(eventIdMatch[1]) : NaN;
        const previousEvent = index > 0 ? snapshot.domainEvents[index - 1] : null;
        const previousMatch = isRecord(previousEvent) && typeof previousEvent.eventId === "string"
          ? /^domain_event_([1-9]\d*)$/.exec(previousEvent.eventId)
          : null;
        const previousSequence = previousMatch ? Number(previousMatch[1]) : NaN;
        if (
          !isRecord(event) ||
          !Number.isSafeInteger(sequence) ||
          sequence >= snapshot.nextDomainEventSequence ||
          (index === 0 ? sequence < 1 : sequence !== previousSequence + 1) ||
          typeof event.type !== "string" || !event.type.trim() ||
          !isRecord(event.payload) ||
          !isRecord(event.time) ||
          !Number.isInteger(event.time.day) || event.time.day < 1 ||
          !Number.isInteger(event.time.periodIndex) ||
          event.time.periodIndex < 0 || event.time.periodIndex >= 4 ||
          (event.time.minutesConsumed !== undefined &&
            (!Number.isInteger(event.time.minutesConsumed) || event.time.minutesConsumed < 0)) ||
          !isRecord(snapshot.time) ||
          !Number.isInteger(snapshot.time.day) || snapshot.time.day < 1 ||
          !Number.isInteger(snapshot.time.periodIndex) ||
          snapshot.time.periodIndex < 0 || snapshot.time.periodIndex >= 4 ||
          (snapshot.time.minutesConsumed !== undefined &&
            (!Number.isInteger(snapshot.time.minutesConsumed) || snapshot.time.minutesConsumed < 0)) ||
          compareGameTimeMarkers(event.time, snapshot.time) > 0
        ) {
          return true;
        }
        if (index === 0) return false;
        const previous = snapshot.domainEvents[index - 1]?.time;
        if (!isRecord(previous)) return true;
        const previousTime = [previous.day, previous.periodIndex, previous.minutesConsumed ?? 0];
        const currentTime = [event.time.day, event.time.periodIndex, event.time.minutesConsumed ?? 0];
        for (let part = 0; part < previousTime.length; part += 1) {
          if (currentTime[part] !== previousTime[part]) {
            return currentTime[part] < previousTime[part];
          }
        }
        return false;
      }) ||
      snapshot.domainEvents.length >= snapshot.nextDomainEventSequence ||
      !Array.isArray(snapshot.activeEffects) ||
      !isRecord(snapshot.npcStates) ||
      !isRecord(snapshot.relationshipStatuses) ||
      !Array.isArray(snapshot.relationshipHistory)
    ) {
      throw new Error("Save data does not contain a player game state.");
    }
    if (!areValidPendingAutomaticSceneTriggers(
      snapshot.pendingAutoSceneTriggers ?? [],
      snapshot.domainEvents,
    )) {
      throw new Error("Save data contains invalid pending automatic scenes.");
    }
    const sceneVisits = snapshot.sceneVisits ?? {};
    if (!isRecord(sceneVisits) || Object.entries(sceneVisits).some(([sceneId, count]) =>
      !sceneId.trim() || !Number.isInteger(count) || count < 0
    )) {
      throw new Error("Save data contains invalid scene-visit history.");
    }

    const autoSceneTriggerHistory = snapshot.autoSceneTriggerHistory ?? {};
    if (!isRecord(autoSceneTriggerHistory) ||
        Object.entries(autoSceneTriggerHistory).some(([key, activation]) =>
          !key.trim() || !isRecord(activation) ||
          !Number.isInteger(activation.activationCount) || activation.activationCount < 1 ||
          !Number.isSafeInteger(activation.lastActivatedEventSequence) ||
          activation.lastActivatedEventSequence < 1 ||
          !Array.isArray(activation.lastMatchedEventIds) ||
          activation.lastMatchedEventIds.length === 0 ||
          activation.lastMatchedEventIds.some((id) =>
            typeof id !== "string" || !/^domain_event_[1-9][0-9]*$/.test(id)
          ) ||
          !isRecord(activation.lastActivatedAt) ||
          !Number.isInteger(activation.lastActivatedAt.day) || activation.lastActivatedAt.day < 1 ||
          !Number.isInteger(activation.lastActivatedAt.periodIndex) ||
          activation.lastActivatedAt.periodIndex < 0 || activation.lastActivatedAt.periodIndex >= 4
        )) {
      throw new Error("Save data contains invalid automatic scene trigger history.");
    }
    const sceneChoices = snapshot.sceneChoices ?? {};
    if (!isRecord(sceneChoices) || Object.entries(sceneChoices).some(([sceneId, decisions]) =>
      !sceneId.trim() || !isRecord(decisions) || Object.entries(decisions).some(([blockId, choiceId]) =>
        !blockId.trim() || typeof choiceId !== "string" || !choiceId.trim()
      )
    )) {
      throw new Error("Save data contains invalid scene-choice history.");
    }
    this.questManager?.validateProgress(
      snapshot.questProgress,
      snapshot.nextDomainEventSequence,
    );
    if (
      !Number.isInteger(snapshot.time.day) ||
      snapshot.time.day < 1 ||
      !Number.isInteger(snapshot.time.periodIndex) ||
      !Number.isInteger(snapshot.time.minutesConsumed) ||
      !Number.isInteger(snapshot.time.minutesRemaining) ||
      !isRecord(snapshot.time.date) ||
      !Number.isInteger(snapshot.time.weekdayIndex)
    ) {
      throw new Error("Save data has invalid in-game time.");
    }

    const restoredTime = new TimeManager(
      snapshot.time,
      this.content.getCollection("time"),
    );
    const restoredTimeSnapshot = restoredTime.getSnapshot();
    if (
      snapshot.time.periodDurationMinutes !==
      restoredTimeSnapshot.periodDurationMinutes ||
      snapshot.time.minutesRemaining !== restoredTimeSnapshot.minutesRemaining ||
      snapshot.time.periodName !== restoredTimeSnapshot.periodName ||
      snapshot.time.weekdayName !== restoredTimeSnapshot.weekdayName ||
      snapshot.time.day < 1
    ) {
      throw new Error("Save data has inconsistent in-game time.");
    }

    const { player } = snapshot;
    if (
      typeof player.firstName !== "string" ||
      player.firstName.trim().length === 0 ||
      typeof player.lastName !== "string" ||
      player.lastName.trim().length === 0
    ) {
      throw new Error("Save data has an invalid player identity.");
    }
    if (
      ["health", "maxHealth", "energy", "maxEnergy"].some((field) =>
        Object.hasOwn(player, field),
      )
    ) {
      throw new Error("Save data contains obsolete Health or Energy resources.");
    }
    for (const field of ["mood", "hygiene"]) {
      if (!Number.isFinite(player[field])) {
        throw new Error(`Save data has an invalid player value for ${field}.`);
      }
    }
    for (const field of [
      "baseStats",
      "baseAttributes",
      "attributes",
      "baseSkills",
      "skills",
    ]) {
      validateNumericRecord(player[field], `player ${field}`);
    }
    for (const field of ["baseAttributes", "attributes"]) {
      validateBoundedNumericRecord(
        player[field],
        `player ${field}`,
        0,
        10,
      );
      if (CORE_ATTRIBUTE_IDS.some((id) => !Object.hasOwn(player[field], id))) {
        throw new Error(`Save data has incomplete player ${field}.`);
      }
    }
    if (!isRecord(player.appearance)) {
      throw new Error("Save data has an invalid player appearance.");
    }

    this.portraitManager.validateAppearance(player.appearance);

    if (
      !Number.isFinite(snapshot.money) ||
      snapshot.money < 0 ||
      typeof snapshot.location !== "string" ||
      !this.content
        .getCollection("locations")
        .some((location) => location.id === snapshot.location)
    ) {
      throw new Error("Save data has invalid money or location state.");
    }
    if (
      Object.entries(snapshot.inventory).some(
        ([itemId, count]) =>
          !/^[a-z][a-z0-9_]*$/.test(itemId) ||
          !Number.isInteger(count) ||
          count < 0,
      )
    ) {
      throw new Error("Save data has invalid inventory counts.");
    }

    if (
      !isRecord(snapshot.activity) ||
      typeof snapshot.activity.isFinished !== "boolean" ||
      (snapshot.activity.mainActivityId !== null &&
        !this.activityManager.getMainActivityById(
          snapshot.activity.mainActivityId,
        )) ||
      (snapshot.activity.pendingSubActivityId !== null &&
        !this.activityManager.getSubActivityById(
          snapshot.activity.pendingSubActivityId,
        ))
    ) {
      throw new Error("Save data has invalid activity state.");
    }
    const activeActivity = snapshot.activity.mainActivityId
      ? this.activityManager.getMainActivityById(
        snapshot.activity.mainActivityId,
      )
      : null;
    if (
      (!activeActivity && snapshot.activityPresence !== null) ||
      (activeActivity && !snapshot.activityPresence) ||
      (snapshot.activityPresence &&
        (snapshot.activityPresence.mainActivityId !== activeActivity?.id ||
          snapshot.activityPresence.locationId !==
          (activeActivity?.locationId ?? null) ||
          !isRecord(snapshot.activityPresence.generatedAt) ||
          snapshot.activityPresence.generatedAt.day !== snapshot.time.day ||
          snapshot.activityPresence.generatedAt.periodIndex !==
          snapshot.time.periodIndex ||
          !Array.isArray(snapshot.activityPresence.npcs)))
    ) {
      throw new Error("Save data has invalid activity presence state.");
    }
    if (snapshot.activityPresence) {
      const statuses = new Set(
        this.content.getCollection("presenceRules").interactionStatuses,
      );
      const knownNpcIds = new Set(
        this.content.getCollection("npcs").map((npc) => npc.id),
      );
      const npcIds = new Set();
      for (const entry of snapshot.activityPresence.npcs) {
        if (
          !isRecord(entry) ||
          typeof entry.npcId !== "string" ||
          !knownNpcIds.has(entry.npcId) ||
          npcIds.has(entry.npcId) ||
          !statuses.has(entry.interactionAvailability) ||
          (entry.activityLabel !== null &&
            typeof entry.activityLabel !== "string")
        ) {
          throw new Error("Save data has an invalid NPC activity presence entry.");
        }
        npcIds.add(entry.npcId);
      }
    }
    if (
      snapshot.activity.mainActivityId === null &&
      (snapshot.activity.isFinished ||
        snapshot.activity.pendingSubActivityId !== null)
    ) {
      throw new Error("Save data has inconsistent activity progress.");
    }
    if (
      snapshot.activity.pendingSubActivityId &&
      (!snapshot.scene?.active ||
        !this.activityManager
          .getMainActivityById(snapshot.activity.mainActivityId)
          ?.subActivityIds.includes(snapshot.activity.pendingSubActivityId) ||
        snapshot.scene.source?.type !== "activity" ||
        snapshot.scene.source.subActivityId !==
        snapshot.activity.pendingSubActivityId)
    ) {
      throw new Error("Save data has an incomplete pending activity scene.");
    }

    const sceneHistoryContext = createSceneSourceContext({
      scenes: this.content.getCollection("scenes"),
      npcs: this.content.getCollection("npcs"),
      activities: this.content.getCollection("activities"),
      quests: this.content.getCollection("quests"),
    });
    const scenesById = sceneHistoryContext.scenesById;
    if (
      !isRecord(snapshot.scene) ||
      typeof snapshot.scene.active !== "boolean" ||
      typeof snapshot.scene.completed !== "boolean" ||
      !Array.isArray(snapshot.scene.choices) ||
      !Array.isArray(snapshot.scene.history) ||
      !areSceneHistoryEntriesChronological(snapshot.scene.history) ||
      (snapshot.scene.checks !== undefined && !Array.isArray(snapshot.scene.checks)) ||
      (snapshot.scene.mediaHidden !== undefined && typeof snapshot.scene.mediaHidden !== "boolean") ||
      !isValidSceneVariables(snapshot.scene.variables) ||
      !Number.isInteger(snapshot.scene.stepCount) ||
      snapshot.scene.stepCount < 0
    ) {
      throw new Error("Save data has invalid scene state.");
    }
    if (
      !areSceneProgressReferencesValid(snapshot.scene.choices, snapshot.scene.checks ?? [], scenesById) ||
      (snapshot.scene.active && !areSceneDecisionsWithinTimeRange(
        snapshot.scene.choices,
        snapshot.scene.checks ?? [],
        snapshot.scene.startedAt ?? null,
      )) ||
      (snapshot.scene.active && !areActiveSceneProgressConsistent({
        sceneId: snapshot.scene.sceneId,
        rootSceneId: snapshot.scene.rootSceneId,
        blockId: snapshot.scene.blockId,
        visitedSceneIds: snapshot.scene.visitedSceneIds,
        blockHistory: snapshot.scene.blockHistory,
      })) ||
      !areSceneVisitsConsistent({
        sceneId: snapshot.scene.sceneId,
        rootSceneId: snapshot.scene.rootSceneId,
        active: snapshot.scene.active,
        visitedSceneIds: snapshot.scene.visitedSceneIds,
        choices: snapshot.scene.choices,
        checks: snapshot.scene.checks ?? [],
      }) ||
      (snapshot.scene.lastCheckResult != null &&
        !isValidSceneCheckResult(snapshot.scene.lastCheckResult)) ||
      (snapshot.scene.rootSceneId !== undefined &&
        (typeof snapshot.scene.rootSceneId !== "string" ||
          !scenesById.has(snapshot.scene.rootSceneId))) ||
      (snapshot.scene.visitedSceneIds !== undefined &&
        (!Array.isArray(snapshot.scene.visitedSceneIds) ||
          snapshot.scene.visitedSceneIds.some((sceneId) =>
            typeof sceneId !== "string" || !sceneId || !scenesById.has(sceneId)
          ) ||
          new Set(snapshot.scene.visitedSceneIds).size !== snapshot.scene.visitedSceneIds.length ||
          (snapshot.scene.active &&
            (!snapshot.scene.visitedSceneIds.includes(snapshot.scene.sceneId) ||
              (snapshot.scene.rootSceneId &&
                !snapshot.scene.visitedSceneIds.includes(snapshot.scene.rootSceneId)))))) ||
      snapshot.scene.history.some((entry) => !isValidSceneHistoryEntry(entry, sceneHistoryContext))
    ) {
      throw new Error("Save data has invalid scene progress.");
    }

    const sceneMedia = snapshot.scene.media;
    if (
      sceneMedia !== null &&
      (!isRecord(sceneMedia) ||
        !["image", "video"].includes(sceneMedia.type) ||
        !this.content.isLocalSceneAssetPath(sceneMedia.src) ||
        !(
          sceneMedia.type === "image"
            ? /\.(svg|png|jpe?g|webp)$/i.test(sceneMedia.src)
            : /\.(mp4|webm)$/i.test(sceneMedia.src)
        ) ||
        (sceneMedia.alt !== undefined && typeof sceneMedia.alt !== "string") ||
        (sceneMedia.controls !== undefined &&
          typeof sceneMedia.controls !== "boolean") ||
        (sceneMedia.autoplay !== undefined &&
          typeof sceneMedia.autoplay !== "boolean") ||
        Object.keys(sceneMedia).some(
          (key) => !["type", "src", "alt", "controls", "autoplay"].includes(key),
        ))
    ) {
      throw new Error("Save data has invalid scene media state.");
    }
    if (
      snapshot.scene.sceneId !== null &&
      !this.content
        .getCollection("scenes")
        .some((entry) => entry.id === snapshot.scene.sceneId)
    ) {
      throw new Error("Save data references an unknown scene.");
    }
    if (snapshot.scene.active) {
      const scene = this.content
        .getCollection("scenes")
        .find((entry) => entry.id === snapshot.scene.sceneId);
      if (
        !scene ||
        !scene.blocks.some((block) => block.id === snapshot.scene.blockId) ||
        (snapshot.scene.rootSceneId &&
          !this.content
            .getCollection("scenes")
            .some((entry) => entry.id === snapshot.scene.rootSceneId))
      ) {
        throw new Error("Save data points to an invalid active scene block.");
      }

      if (!isValidSceneSource(snapshot.scene.source, sceneHistoryContext)) {
        throw new Error("Save data has an invalid active scene source.");
      }
      if (
        snapshot.scene.blockHistory !== undefined &&
        (!Array.isArray(snapshot.scene.blockHistory) ||
          !areSceneBlockPathTransitionsValid(snapshot.scene.blockHistory, scenesById) ||
          snapshot.scene.blockHistory.length === 0 ||
          snapshot.scene.blockHistory.some((visit) => {
            const visitedScene = sceneHistoryContext.scenesById.get(visit?.sceneId);
            return !visitedScene ||
              typeof visit.blockId !== "string" ||
              !visitedScene.blocks.some((block) =>
                block.id === visit.blockId && block.type === visit.blockType
              );
          }) ||
          snapshot.scene.blockHistory.at(-1)?.sceneId !== snapshot.scene.sceneId ||
          snapshot.scene.blockHistory.at(-1)?.blockId !== snapshot.scene.blockId)
      ) {
        throw new Error("Save data has invalid active scene block history.");
      }
    }

    if (
      !Array.isArray(snapshot.activeEffects) ||
      !Number.isInteger(snapshot.nextEffectSequence) ||
      snapshot.nextEffectSequence < 1
    ) {
      throw new Error("Save data has invalid active effect state.");
    }
    const effectIds = new Set();
    const relationshipMetricIds = new Set(
      this.content
        .getCollection("relationshipRules")
        .metrics.map((metric) => metric.id),
    );
    let highestEffectSequence = 0;
    let highestInfluenceSequence = 0;
    for (const effect of snapshot.activeEffects) {
      if (
        !isRecord(effect) ||
        typeof effect.id !== "string" ||
        effectIds.has(effect.id)
      ) {
        throw new Error("Save data contains an invalid or duplicate effect ID.");
      }
      effectIds.add(effect.id);
      EffectManager.validateDefinition(effect, relationshipMetricIds);
      const effectSequence = /^effect_(\d+)$/.exec(effect.id);
      if (effectSequence) {
        highestEffectSequence = Math.max(
          highestEffectSequence,
          Number(effectSequence[1]),
        );
      }
      const isCalendarMarker = (marker) =>
        isRecord(marker) &&
        Number.isInteger(marker.day) &&
        marker.day >= 1 &&
        Number.isInteger(marker.periodIndex) &&
        marker.periodIndex >= 0 &&
        marker.periodIndex < TimeManager.PERIODS.length;
      if (
        !isCalendarMarker(effect.startedAt) ||
        (effect.duration.type === "temporary"
          ? !isCalendarMarker(effect.expiresAt)
          : effect.expiresAt !== null)
      ) {
        throw new Error(`Save data has invalid timing for effect "${effect.id}".`);
      }
    }
    if (snapshot.nextEffectSequence <= highestEffectSequence) {
      throw new Error("Save data has an invalid next effect sequence.");
    }
    const influenceDefinitions = new Map(
      this.content
        .getCollection("influences")
        .map((definition) => [definition.id, definition]),
    );
    const influenceIds = new Set();
    for (const [influenceId, influence] of Object.entries(snapshot.influences)) {
      const definition = influenceDefinitions.get(influenceId);
      const markerIsValid = (marker) =>
        isRecord(marker) &&
        Number.isInteger(marker.day) &&
        marker.day >= 1 &&
        Number.isInteger(marker.periodIndex) &&
        marker.periodIndex >= 0 &&
        marker.periodIndex < TimeManager.PERIODS.length;
      if (
        !definition ||
        !isRecord(influence) ||
        influence.influenceId !== influenceId ||
        typeof influence.id !== "string" ||
        influenceIds.has(influence.id) ||
        !Number.isFinite(influence.intensity) ||
        influence.intensity <= definition.activeThreshold ||
        influence.intensity > definition.maximumIntensity ||
        !markerIsValid(influence.startedAt) ||
        (influence.expiresAt !== null && !markerIsValid(influence.expiresAt)) ||
        (influence.source !== null && !isRecord(influence.source))
      ) {
        throw new Error(`Save data has invalid influence "${influenceId}".`);
      }
      influenceIds.add(influence.id);
      const sequence = /^influence_(\d+)$/.exec(influence.id);
      if (sequence) {
        highestInfluenceSequence = Math.max(
          highestInfluenceSequence,
          Number(sequence[1]),
        );
      }
    }
    if (snapshot.nextInfluenceSequence <= highestInfluenceSequence) {
      throw new Error("Save data has an invalid next influence sequence.");
    }

    for (const [field, label] of [
      ["gameVariables", "game variables"],
      ["relationshipBases", "relationship bases"],
      ["relationships", "relationships"],
    ]) {
      if (!isRecord(snapshot[field])) {
        throw new Error(`Save data has invalid ${label}.`);
      }
    }
    for (const [key, value] of Object.entries(snapshot.gameVariables)) {
      if (!Number.isFinite(value)) {
        throw new Error(`Saved game variable "${key}" must be numeric.`);
      }
    }
    for (const [flagId, value] of Object.entries(snapshot.storyFlags)) {
      if (typeof value !== "boolean") {
        throw new Error(`Saved story flag "${flagId}" must be boolean.`);
      }
    }
    for (const field of ["relationshipBases", "relationships"]) {
      for (const [characterId, relationship] of Object.entries(
        snapshot[field],
      )) {
        validateNumericRecord(
          relationship,
          `${field} for character "${characterId}"`,
        );
      }
    }
    const knownNpcIds = new Set(
      this.content.getCollection("npcs").map((npc) => npc.id),
    );
    for (const field of ["npcStates", "relationships", "relationshipBases", "relationshipStatuses"]) {
      const unknownNpcId = Object.keys(snapshot[field]).find(
        (npcId) => !knownNpcIds.has(npcId),
      );
      if (unknownNpcId) {
        throw new Error(
          `Save data references NPC "${unknownNpcId}" that is not available in the loaded content.`,
        );
      }
    }

    const knownStatusIds = new Set(
      this.content.getCollection("relationshipRules").statuses.map(
        (status) => status.id,
      ),
    );
    const npcScale =
      this.content.getCollection("relationshipRules").relationshipScale;
    for (const [npcId, npcState] of Object.entries(snapshot.npcStates)) {
      const validOverride = (override, statuses) =>
        override === null ||
        (isRecord(override) &&
          statuses.has(override.status) &&
          (override.expiresAt === null ||
            (isRecord(override.expiresAt) &&
              Number.isInteger(override.expiresAt.day) &&
              override.expiresAt.day >= 1 &&
              Number.isInteger(override.expiresAt.periodIndex) &&
              override.expiresAt.periodIndex >= 0 &&
              override.expiresAt.periodIndex < TimeManager.PERIODS.length)));
      if (
        !isRecord(npcState) ||
        typeof npcState.known !== "boolean" ||
        (npcState.currentLocationId !== null &&
          (typeof npcState.currentLocationId !== "string" ||
            !this.content
              .getCollection("locations")
              .some((location) => location.id === npcState.currentLocationId))) ||
        (npcState.currentAvailability !== null &&
          typeof npcState.currentAvailability !== "boolean") ||
        (npcState.mood !== null &&
          (!Number.isFinite(npcState.mood) ||
            npcState.mood < npcScale.minimum ||
            npcState.mood > npcScale.maximum)) ||
        (npcState.health !== null &&
          (!Number.isFinite(npcState.health) ||
            npcState.health < npcScale.minimum ||
            npcState.health > npcScale.maximum)) ||
        typeof npcState.employmentStatus !== "string" ||
        !npcState.employmentStatus.trim() ||
        !validOverride(
          npcState.presenceOverride,
          new Set(["guaranteed", "forbidden"]),
        ) ||
        !validOverride(
          npcState.interactionAvailabilityOverride,
          new Set(this.content.getCollection("presenceRules").interactionStatuses),
        )
      ) {
        throw new Error(`Save data has invalid runtime state for NPC "${npcId}".`);
      }
      validateBoundedNumericRecord(
        npcState.attributes,
        `NPC "${npcId}" attributes`,
        0,
        100,
      );
      validateBoundedNumericRecord(
        npcState.skills,
        `NPC "${npcId}" skills`,
        0,
        100,
      );
      validateNumericRecord(npcState.variables, `NPC "${npcId}" variables`);
      if (
        !isRecord(npcState.flags) ||
        Object.values(npcState.flags).some((value) => typeof value !== "boolean")
      ) {
        throw new Error(`Save data has invalid flags for NPC "${npcId}".`);
      }
    }
    for (const [npcId, statuses] of Object.entries(
      snapshot.relationshipStatuses,
    )) {
      if (
        !Array.isArray(statuses) ||
        statuses.some((status) => !knownStatusIds.has(status)) ||
        new Set(statuses).size !== statuses.length
      ) {
        throw new Error(
          `Save data has invalid relationship statuses for NPC "${npcId}".`,
        );
      }
    }
    if (
      snapshot.relationshipHistory.some(
        (entry) =>
          !isRecord(entry) ||
          typeof entry.npcId !== "string" ||
          !knownNpcIds.has(entry.npcId) ||
          typeof entry.type !== "string" ||
          typeof entry.action !== "string",
      )
    ) {
      throw new Error("Save data has invalid relationship history.");
    }

    return restoredTime;
  }




  createSave(slotId) {
    return this.saveManager.createSave(slotId);
  }

  overwriteSave(slotId) {
    return this.saveManager.overwriteSave(slotId);
  }

  loadSave(slotId) {
    return this.saveManager.loadSave(slotId);
  }

  deleteSave(slotId) {
    return this.saveManager.deleteSave(slotId);
  }

  listSaves() {
    return this.saveManager.listSaves();
  }

  getCharacterCreationDraft() {
    return this.characterCreation.createDraft();
  }

  adjustCharacterAttribute(draft, attributeId, change) {
    return this.characterCreation.adjustAttribute(
      draft,
      attributeId,
      change,
    );
  }

  validateCharacterCreation(draft) {
    return this.characterCreation.validate(draft);
  }

  createCharacter(draft) {
    const player = this.characterCreation.createPlayer(draft);
    this.state.createPlayer(player);
    this.questManager?.assignEligibleQuests();
    this.ensureActivitySelection();
    this.events.emit("character:created", player);
    const state = this.getSnapshot();

    this.events.emit("game:state-changed", state);
    return state;
  }

  getRelationshipView() {
    if (!this.npcManager || !this.relationshipManager) {
      throw new Error("Game content must be loaded before requesting relationships.");
    }

    for (const definition of this.npcManager.getDefinitions()) {
      this.npcManager.ensureState(definition.id);
    }
    const relationshipRules = this.content.getCollection("relationshipRules");
    return {
      metrics: relationshipRules.metrics,
      scale: relationshipRules.relationshipScale,
      npcs: this.npcManager.getKnownNpcs().map(({ definition, runtime }) => ({
        id: definition.id,
        firstName: definition.firstName,
        lastName: definition.lastName,
        occupation: definition.occupation,
        description: definition.description,
        currentLocationId: runtime.currentLocationId,
        currentAvailability: runtime.currentAvailability,
        values: this.relationshipManager.getValues(definition.id),
        statuses: this.relationshipManager.getStatuses(definition.id).map(
          (id) => ({
            id,
            label:
              relationshipRules.statuses.find((status) => status.id === id)
                ?.label ?? id,
          }),
        ),
      })),
      contentErrors: this.content.getCollection("npcContentErrors"),
    };
  }

  getInteractionContext(npcId) {
    const initialized = this.npcManager?.ensureState(npcId);
    if (!initialized?.success) {
      return null;
    }
    const definition = this.npcManager?.getDefinition(npcId);
    const runtime = this.npcManager?.getRuntimeState(npcId);
    if (!definition || !runtime) {
      return null;
    }
    return {
      definition,
      runtime,
      personality: this.npcManager.getPersonalityTraits(npcId),
      relationships: this.relationshipManager.getValues(npcId),
      statuses: this.relationshipManager.getStatuses(npcId),
    };
  }

  updateNpcRuntimeState(npcId, updates) {
    if (!this.npcManager) {
      throw new Error("Game content must be loaded before updating NPC state.");
    }
    return this.npcManager.updateRuntimeState(npcId, updates);
  }

  setNpcPresenceOverride(npcId, status, expiresAt = null) {
    if (!this.npcPresenceManager) {
      throw new Error("Game content must be loaded before changing NPC presence.");
    }
    return this.npcPresenceManager.setPresenceOverride(
      npcId,
      status,
      expiresAt,
    );
  }

  setNpcInteractionAvailabilityOverride(npcId, status, expiresAt = null) {
    if (!this.npcPresenceManager) {
      throw new Error("Game content must be loaded before changing NPC availability.");
    }
    return this.npcPresenceManager.setInteractionAvailabilityOverride(
      npcId,
      status,
      expiresAt,
    );
  }

  getPresentNpcIds() {
    return this.npcPresenceManager?.getPresentNpcIds() ?? [];
  }

  getAvailableNpcIds() {
    return this.npcPresenceManager?.getAvailableNpcIds() ?? [];
  }

  getUnavailableNpcIds() {
    return this.npcPresenceManager?.getUnavailableNpcIds() ?? [];
  }

  getNpcInteractionAvailability(npcId) {
    return this.npcPresenceManager?.getNpcInteractionAvailability(npcId) ?? null;
  }

  isNpcPresent(npcId) {
    return this.npcPresenceManager?.isNpcPresent(npcId) ?? false;
  }

  ensureNpcState(npcId) {
    if (!this.npcManager) {
      throw new Error("Game content must be loaded before initializing NPC state.");
    }
    return this.npcManager.ensureState(npcId);
  }

  modifyRelationship(npcId, changes, source = null) {
    if (!this.relationshipManager) {
      throw new Error("Game content must be loaded before modifying relationships.");
    }
    return this.relationshipManager.modify(npcId, changes, source);
  }

  getRelationshipFeedback(npcId, change) {
    if (!this.relationshipManager) {
      throw new Error("Game content must be loaded before requesting relationship feedback.");
    }
    return this.relationshipManager.getQualitativeFeedback(npcId, change);
  }

  setRelationshipStatuses(npcId, statuses, source = null) {
    if (!this.relationshipManager) {
      throw new Error("Game content must be loaded before changing relationship statuses.");
    }
    return this.relationshipManager.setStatuses(npcId, statuses, source);
  }

  addRelationshipStatus(npcId, statusId, source = null) {
    if (!this.relationshipManager) {
      throw new Error("Game content must be loaded before changing relationship statuses.");
    }
    return this.relationshipManager.addStatus(npcId, statusId, source);
  }

  removeRelationshipStatus(npcId, statusId, source = null) {
    if (!this.relationshipManager) {
      throw new Error("Game content must be loaded before changing relationship statuses.");
    }
    return this.relationshipManager.removeStatus(npcId, statusId, source);
  }

  getActivityView() {
    if (!this.activityManager) {
      throw new Error("Game content must be loaded before requesting activities.");
    }
    const state = this.getSnapshot();
    const time = this.time.getSnapshot();
    const selectedActivity = state.activity.mainActivityId
      ? this.activityManager.getMainActivityById(state.activity.mainActivityId)
      : null;
    const npcPresence = this.npcPresenceManager.getCurrentPresenceView();
    if (npcPresence) {
      npcPresence.knownNpcs = npcPresence.knownNpcs.map((npc) => ({
        ...npc,
        portrait: this.npcPortraitManager.getCardPortrait(npc.id),
        scenes: this.getAvailableScenesForNpc(npc.id),
      }));
      npcPresence.unknownPresenceSlots =
        npcPresence.unknownPresenceSlots.map((slot) => ({
          slot,
          scenes: this.getAvailableScenesAtUnknownSlot(slot),
        }));
    }
    return {
      mainActivities: this.activityManager.getActivityOptions(state, time),
      selectedActivity,
      selectedActivityFinished: state.activity.isFinished,
      subActivities: selectedActivity
        ? this.activityManager.getSubActivityOptions(state, time)
        : [],
      npcPresence,
      locations: this.content.getCollection("locations"),
    };
  }

  hasAvailableOrdinaryMainActivity() {
    const state = this.getSnapshot();
    return this.activityManager
      .getActivityOptions(state, this.time.getSnapshot())
      .some((option) => option.activity.type !== "pass_time");
  }

  hasPendingSceneQuestTrigger() {
    return (this.getSnapshot().questProgress.pendingTriggers ?? []).some(
      (trigger) => trigger.type === "scene",
    );
  }

  hasDueAutomaticSceneTrigger() {
    const currentPeriod = getAbsoluteGamePeriod(this.time.getSnapshot());
    if (currentPeriod === null) return false;
    return (this.getSnapshot().pendingAutoSceneTriggers ?? []).some(
      (trigger) => {
        const isExpired = Number.isInteger(trigger.expiresAtPeriod) &&
          currentPeriod > trigger.expiresAtPeriod;
        if (
          isExpired ||
          (Number.isInteger(trigger.dueAtPeriod) &&
            trigger.dueAtPeriod > currentPeriod)
        ) {
          return false;
        }
        if (this.sceneTriggerManager?.hasCandidate &&
            !this.sceneTriggerManager.hasCandidate(trigger)) {
          return false;
        }
        const currentTime = this.time.getSnapshot();
        if (this.sceneTriggerManager?.isCandidateValid) {
          return this.sceneTriggerManager.isCandidateValid(trigger, currentTime);
        }
        return this.sceneTriggerManager?.isCandidateAvailableNow
          ? this.sceneTriggerManager.isCandidateAvailableNow(trigger, currentTime)
          : true;
      },
    );
  }

  ensureActivitySelection() {
    const state = this.getSnapshot();
    if (
      !state.player ||
      !this.activityManager ||
      state.activity.mainActivityId ||
      state.scene.active ||
      this.periodTransitionInProgress ||
      this.hasAvailableOrdinaryMainActivity() ||
      this.hasPendingSceneQuestTrigger()
    ) {
      return this.getSnapshot();
    }

    return this.advancePeriodWithFallback("automatic_pass_time");
  }

  finishActivityIfNoOptions() {
    const state = this.getSnapshot();
    if (
      !state.activity.mainActivityId ||
      state.activity.pendingSubActivityId ||
      state.scene.active ||
      this.periodTransitionInProgress
    ) {
      return false;
    }
    if (state.activity.isFinished) {
      this.advancePeriodWithFallback("activity_exhausted");
      return true;
    }

    const activityView = this.getActivityView();

    const hasAvailableSubActivity = activityView.subActivities.some(
      (option) => option.subActivity.id !== "sub_activity_pass_time",
    );
    const hasAvailableNpcInteraction =
      activityView.npcPresence?.knownNpcs.some((npc) => npc.scenes.length > 0) ||
      activityView.npcPresence?.unknownPresenceSlots.some((entry) => entry.scenes.length > 0);
    const canSleep =
      state.location === "location_apartment" && state.time.periodIndex >= 2;

    if (
      hasAvailableSubActivity ||
      hasAvailableNpcInteraction ||
      canSleep ||
      this.hasPendingSceneQuestTrigger()
    ) {
      return false;
    }

    this.advancePeriodWithFallback(
      "activity_exhausted",
      state.activity.mainActivityId,
    );
    return true;
  }

  advancePeriodWithFallback(source, completedActivityId = null) {
    if (this.periodTransitionInProgress) {
      return this.getSnapshot();
    }

    this.periodTransitionInProgress = true;
    try {
      if (completedActivityId) {
        this.state.markActivityCompleted();
        this.emitDomainEvent("activity.completed", {
          activityId: completedActivityId,
          subActivityId: null,
          locationId: this.getSnapshot().location,
          kind: "main",
        });
      }
      this.advanceOnePeriod(source);
      let automaticPasses = 0;
      while (
        !this.hasAvailableOrdinaryMainActivity() &&
        !this.hasPendingSceneQuestTrigger() &&
        !this.hasDueAutomaticSceneTrigger() &&
        automaticPasses < MAX_AUTOMATIC_PASS_TIME_PERIODS
      ) {
        this.advanceOnePeriod("automatic_pass_time");
        automaticPasses += 1;
      }
    } finally {
      this.periodTransitionInProgress = false;
    }
    this.processPendingAutomaticScenes();
    return this.getSnapshot();
  }

  advanceOnePeriod(source) {
    const previousTime = this.time.consumeRemainingTime();
    this.state.updateTime(previousTime);
    const timeSnapshot = this.time.advancePeriod();
    this.state.updateTime(timeSnapshot);
    this.effectManager.expire();
    this.state.resetPeriodActivity();
    this.emitDomainEvent("time.period-ended", {
      previousTime,
      time: timeSnapshot,
      source,
    });
    this.emitDomainEvent("time.advanced", {
      previousTime,
      time: timeSnapshot,
      source,
    });
    if (timeSnapshot.day > previousTime.day) {
      this.emitDomainEvent("time.day-advanced", {
        previousTime,
        time: timeSnapshot,
        source,
      });
    }
    this.events.emit("time:advanced", timeSnapshot);
  }

  selectMainActivity(activityId) {
    if (!this.activityManager) {
      throw new Error("Game content must be loaded before selecting activities.");
    }
    const activity = this.activityManager.getMainActivityById(activityId);
    if (activity?.type === "pass_time") {
      return this.passTime();
    }
    if (this.periodTransitionInProgress || this.passTimeInProgress) {
      return this.reportActionResult({
        success: false,
        message: "A period transition is already in progress.",
      });
    }

    const previousState = this.getSnapshot();

    const result = this.activityManager.validateMainActivity(
      activityId,
      previousState,
      this.time.getSnapshot(),
    );
    if (!result.success) {
      return this.reportActionResult(result);
    }

    const previousTime = this.time.getSnapshot();
    try {
      if (result.activity.locationId) {
        this.state.setLocation(result.activity.locationId);
      }
      this.state.selectMainActivity(result.activity.id);
      this.state.setActivityPresence(
        this.npcPresenceManager.generateActivityPresence(
          result.activity,
          this.time.getSnapshot(),
        ),
      );
      if (result.activity.locationId) {
        this.emitDomainEvent("location.visited", {
          locationId: result.activity.locationId,
          activityId: result.activity.id,
        });
      }
      this.processPendingQuestTriggers();
    } catch (error) {
      this.state.restoreSnapshot(previousState);
      this.time = new TimeManager(
        previousTime,
        this.content.getCollection("time"),
      );
      throw error;
    }

    // An activity without configured sub-activities is still a valid place
    // to spend the period. Keep it selected and let the player choose Pass Time.
    const hasConfiguredSubActivities = (result.activity.subActivityIds ?? []).length > 0;
    const periodAdvanced = hasConfiguredSubActivities
      ? this.finishActivityIfNoOptions()
      : false;
    return this.reportActionResult({
      success: true,
      message: periodAdvanced
        ? `${result.activity.name} had no further available actions. The period ended.`
        : "",
    });
  }

  performSubActivity(subActivityId) {
    if (!this.activityManager) {
      throw new Error("Game content must be loaded before performing activities.");
    }
    if (subActivityId === "sub_activity_pass_time") {
      return this.passTime();
    }
    const state = this.getSnapshot();

    if (state.scene.active) {
      return this.reportActionResult({
        success: false,
        message: "Finish the active scene before performing another activity.",
      });
    }

    const result = this.activityManager.prepareSubActivity(
      subActivityId,
      state,
      this.time.getSnapshot(),
    );
    if (!result.success) {
      return this.reportActionResult(result);
    }

    if (result.sceneId) {
      this.state.setPendingSubActivity(subActivityId);
      const sceneResult = this.launchScene(result.sceneId, {
        source: {
          type: "activity",
          mainActivityId: state.activity.mainActivityId,
          subActivityId,
        },
      });

      if (!sceneResult.success) {
        this.state.clearPendingSubActivity();
        return this.reportActionResult(sceneResult);
      }

      if (!sceneResult.active) {
        return this.reportActionResult({
          success: Boolean(sceneResult.view.completed),
          sceneStarted: false,
          message: sceneResult.view.completed
            ? `${result.subActivity.name} completed.`
            : sceneResult.view.error ?? "The activity scene could not be completed.",
        });
      }

      return this.reportActionResult({
        success: true,
        sceneStarted: true,
        message: `Scene started for ${result.subActivity.name}.`,
      });
    }

    return this.completeSubActivity(subActivityId, result);
  }

  completeSubActivity(subActivityId, preparedResult = null) {
    const result =
      preparedResult ??
      this.activityManager.prepareSubActivity(
        subActivityId,
        this.getSnapshot(),
        this.time.getSnapshot(),
      );
    if (!result.success) {
      this.state.clearPendingSubActivity();
      return this.reportActionResult(result);
    }

    const effectResult = this.applyEffects(result.effects, {
      type: "sub_activity",
      id: subActivityId,
    });
    if (!effectResult.success) {
      this.state.clearPendingSubActivity();
      return this.reportActionResult(effectResult);
    }
    if (result.durationMinutes > 0) {
      this.time.consumeMinutes(result.durationMinutes);
      this.state.updateTime(this.time.getSnapshot());
    }
    this.state.clearPendingSubActivity();

    const state = this.getSnapshot();

    this.emitDomainEvent("activity.completed", {
      activityId: state.activity.mainActivityId,
      subActivityId,
      locationId: state.location,
      kind: "sub",
    });
    const periodAdvanced = this.finishActivityIfNoOptions();
    this.emitStateChange("activity:performed");

    const message = this.appendNotifications(
      result.message,
      effectResult.notifications,
    );
    return this.reportActionResult({
      success: true,
      message: periodAdvanced ? `${message} The period ended.` : message,
    });
  }

  completePendingSubActivity(sceneResult) {
    const activityState = this.getSnapshot().activity;
    const subActivityId = activityState.pendingSubActivityId;
    if (
      !subActivityId ||
      sceneResult.source?.type !== "activity" ||
      sceneResult.source.subActivityId !== subActivityId
    ) {
      return;
    }

    if (!sceneResult.completed) {
      this.state.clearPendingSubActivity();
      this.events.emit("activity:scene-failed", sceneResult);
      this.events.emit("game:state-changed", this.getSnapshot());
      return;
    }

    this.completeSubActivity(subActivityId);
  }

  sleep() {
    if (this.getSnapshot().location !== "location_apartment") {
      return this.reportActionResult({
        success: false,
        message: "You can only sleep at your apartment.",
      });
    }

    const minutesSlept = this.time.getSleepMinutesUntilNextMorning();
    const recoveryResult = this.applyEffects(
      [
        {
          type: "influence",
          target: "fatigue",
          value: -Math.ceil(minutesSlept / 10),
        },
      ],
      { type: "sleep" },
    );
    if (!recoveryResult.success) {
      return this.reportActionResult(recoveryResult);
    }
    const previousTime = this.time.getSnapshot();
    const result = this.time.sleepUntilNextMorning();
    this.state.updateTime(result.time);
    const expirationResult = this.effectManager.expire();
    this.state.resetPeriodActivity();
    this.emitDomainEvent("time.advanced", {
      previousTime,
      time: result.time,
      source: "sleep",
    });
    if (result.time.day > previousTime.day) {
      this.emitDomainEvent("time.day-advanced", {
        previousTime,
        time: result.time,
        source: "sleep",
      });
    }
    this.processPendingAutomaticScenes();
    this.ensureActivitySelection();
    this.emitStateChange("time:slept");

    return this.reportActionResult({
      success: true,
      message: this.appendNotifications(
        `You slept for ${this.formatDuration(minutesSlept)}.`,
        [
          ...recoveryResult.notifications,
          ...expirationResult.notifications,
        ],
      ),
    });
  }

  passTime() {
    if (!this.activityManager) {
      throw new Error("Game content must be loaded before passing time.");
    }
    if (this.periodTransitionInProgress || this.passTimeInProgress) {
      return this.reportActionResult({
        success: false,
        message: "A period transition is already in progress.",
      });
    }

    this.passTimeInProgress = true;
    try {
      const state = this.getSnapshot();
      const activeActivityId = state.activity.mainActivityId;
      if (!activeActivityId) {
        const validation = this.activityManager.validateMainActivity(
          "activity_pass_time",
          state,
          this.time.getSnapshot(),
        );
        if (!validation.success) {
          return this.reportActionResult(validation);
        }
        if (state.scene.active) {
          return this.reportActionResult({
            success: false,
            message: "Finish the active scene before passing time.",
          });
        }
        this.state.selectMainActivity("activity_pass_time");
      } else if (state.scene.active) {
        if (state.scene.source?.type === "npc") {
          this.sceneManager.end("You end the interaction.");
        } else if (
          state.scene.source?.type === "activity" &&
          state.activity.pendingSubActivityId
        ) {
          this.sceneManager.cancel("The activity scene was interrupted.");
          this.state.clearPendingSubActivity();
        } else {
          return this.reportActionResult({
            success: false,
            message: "This scene cannot be interrupted to pass time.",
          });
        }
      }

      this.advancePeriodWithFallback(
        "pass_time",
        activeActivityId ?? "activity_pass_time",
      );
      return this.reportActionResult({
        success: true,
        message: `You passed time. It is now ${this.time.getSnapshot().periodName}.`,
      });
    } finally {
      this.passTimeInProgress = false;
    }
  }

  getLocationName(locationId) {
    const location = this.content
      .getCollection("locations")
      .find((entry) => entry.id === locationId);
    return location?.name ?? locationId;
  }

  launchScene(sceneId, options = {}) {
    return this.sceneManager.start(sceneId, options);
  }

  continueScene() {
    const result = this.sceneManager.continue();
    this.finishActivityIfNoOptions();
    return result;
  }

  chooseSceneOption(choiceId) {
    const result = this.sceneManager.choose(choiceId);
    this.finishActivityIfNoOptions();
    return result;
  }

  getSceneView() {
    const view = this.sceneManager.getView();
    if (!view.active || view.source?.type !== "npc" || !this.npcPortraitManager) return view;
    const state = this.getSnapshot();
    const npcId = view.source.npcId;
    const npcDefinition = this.content.getCollection("npcs").find((entry) => entry.id === npcId);
    const isKnown = state.npcStates?.[npcId]?.known === true;
    return {
      ...view,
      npc: {
        id: npcId,
        name: isKnown && npcDefinition ? `${npcDefinition.firstName} ${npcDefinition.lastName}` : "Someone unfamiliar",
        portrait: isKnown ? this.npcPortraitManager.getScenePortrait(npcId, {
          locationId: state.location,
          periodId: state.time.periodName?.toLowerCase() ?? null,
          expression: "normal",
        }) : null,
      },
    };
  }

  getAvailableScenesForNpc(npcId) {
    if (typeof npcId !== "string" ||
        !this.npcPresenceManager.canInteract(npcId).available ||
        this.getSnapshot().scene.active) return [];

    const state = this.getSnapshot();
    const isKnown = state.npcStates?.[npcId]?.known === true;
    const history = state.scene.history ?? [];
    const candidates = this.content.getCollection("scenes").filter((scene) => {
      const interaction = scene.interaction;
      if (!interaction || (interaction.npcId !== npcId && interaction.npcId !== "*")) return false;
      if (interaction.repeatable === false && history.some((entry) =>
        (entry.sceneId === scene.id || entry.visitedSceneIds?.includes(scene.id)) &&
        entry.npcId === npcId && entry.completed === true
      )) return false;
      return this.sceneManager.conditionEvaluator.evaluateAll(interaction.availableWhen ?? [], state);
    });
    const specific = isKnown ? candidates.filter((scene) => scene.interaction.npcId === npcId) : [];
    const available = specific.length ? specific : candidates.filter((scene) => scene.interaction.npcId === "*");
    return available.map((scene) => ({
      id: scene.id,
      title: scene.interaction.title ?? scene.title ?? scene.id,
    }));
  }

  getAvailableScenesAtUnknownSlot(slot) {
    const npcId = this.npcPresenceManager.getUnknownNpcIdAtSlot(slot);
    if (!npcId) return [];
    return this.getAvailableScenesForNpc(npcId).filter((entry) =>
      this.content.getCollection("scenes").find((scene) => scene.id === entry.id)?.interaction?.npcId === "*"
    );
  }

  startSceneForNpc(npcId, sceneId = null) {
    const availability = this.npcPresenceManager.canInteract(npcId);
    if (!availability.available) return { success: false, message: availability.reason };
    if (this.getSnapshot().scene.active) return { success: false, message: "Finish the active scene first." };
    const available = this.getAvailableScenesForNpc(npcId);
    const selected = sceneId ? available.find((entry) => entry.id === sceneId) : available[0];
    if (!selected) return { success: false, message: "There is no available scene for this person." };
    const definition = this.content.getCollection("scenes").find((entry) => entry.id === selected.id);
    const interactionCount = (this.getSnapshot().scene.history ?? []).filter((entry) => entry.npcId === npcId).length;
    return this.launchScene(definition.id, {
      source: { type: "npc", npcId },
      initialVariables: {
        ...(definition.interaction.initialVariables ?? {}),
        interactionCount,
      },
    });
  }

  startSceneAtUnknownSlot(slot) {
    const npcId = this.npcPresenceManager.getUnknownNpcIdAtSlot(slot);
    if (!npcId) return { success: false, message: "That person is no longer here." };
    const available = this.getAvailableScenesAtUnknownSlot(slot);
    if (!available.length) return { success: false, message: "There is no available scene for this person." };
    return this.startSceneForNpc(npcId, available[0].id);
  }

  endScene() {
    const result = this.sceneManager.end("You end the scene.");
    this.finishActivityIfNoOptions();
    return result;
  }

  resolveSceneCheck() {
    const result = this.sceneManager.resolveCurrentCheck();
    this.finishActivityIfNoOptions();
    return result;
  }

  startQuest(questId) {
    if (!this.questManager) {
      throw new Error("Game content must be loaded before starting quests.");
    }
    return this.questManager.startQuest(questId);
  }

  suspendQuest(questId) {
    if (!this.questManager) {
      throw new Error("Game content must be loaded before suspending quests.");
    }
    return this.questManager.suspendQuest(questId);
  }

  resumeQuest(questId) {
    if (!this.questManager) {
      throw new Error("Game content must be loaded before resuming quests.");
    }
    return this.questManager.resumeQuest(questId);
  }

  abandonQuest(questId) {
    if (!this.questManager) {
      throw new Error("Game content must be loaded before abandoning quests.");
    }
    return this.questManager.abandonQuest(questId);
  }



  applySceneEffects(effects, source = null) {
    const result = this.applyEffects(
      effects,
      source ?? { type: "scene_choice" },
    );
    if (result.success) {
      this.events.emit("scene:effects-applied", this.getSnapshot());
    }
    return result;
  }

  applyEffects(effects, source = null) {
    const result = this.effectManager.apply(effects, { source });
    if (result.success) {
      this.ensureActivitySelection();
    }
    return result;
  }

  performCheck(configuration) {
    if (!this.diceManager) {
      throw new Error("Game content must be loaded before resolving checks.");
    }

    return this.diceManager.resolve(configuration);
  }

  appendNotifications(message, notifications = []) {
    return [message, ...notifications].filter(Boolean).join(" ");
  }

  reportActionResult(result) {
    this.events.emit("game:notification", result);
    if (result.success) {
      this.events.emit("game:state-changed", this.getSnapshot());
    }
    return result;
  }

  emitStateChange(eventName) {
    const state = this.getSnapshot();

    this.events.emit(eventName, state);
    this.events.emit("game:state-changed", state);
  }

  formatDuration(minutes) {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    const parts = [];

    if (hours > 0) {
      parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
    }
    if (remainingMinutes > 0) {
      parts.push(
        `${remainingMinutes} ${remainingMinutes === 1 ? "minute" : "minutes"}`,
      );
    }

    return parts.length > 0 ? parts.join(" ") : "no time";
  }
}
