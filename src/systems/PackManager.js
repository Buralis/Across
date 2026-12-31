
import { ConditionEvaluator } from "./ConditionEvaluator.js";
import { TimeManager } from "../engine/TimeManager.js";

const AUTO_TRIGGER_ID_PATTERN = /^[a-z][a-z0-9_]*$/;
const AUTO_TRIGGER_EVENT_PATTERN = /^[a-z][a-z0-9_.-]*$/;
const autoTriggerConditionEvaluator = new ConditionEvaluator();

/** Validate trigger definitions before they enter the runtime scene registry. */
function isValidAutoTriggerPayloadFilters(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([path, expected]) => {
    if (!path || path.split(".").some((segment) => !segment)) return false;
    if (expected !== null && typeof expected === "object") {
      return !Array.isArray(expected) && isValidAutoTriggerPayloadFilters(expected);
    }
    return typeof expected === "string" ||
      (typeof expected === "number" && Number.isFinite(expected)) ||
      typeof expected === "boolean" ||
      expected === null;
  });
}

export function validateAutoSceneTriggers(value) {
  if (value === undefined) return { triggers: [], errors: [] };
  if (!Array.isArray(value)) {
    return { triggers: [], errors: ["autoTriggers must be an array."] };
  }

  const triggers = [];
  const errors = [];
  const seenIds = new Set();
  const positiveIntegerFields = [
    "withinPeriods",
    "delayDays",
    "validForPeriods",
    "cooldownPeriods",
  ];

  value.forEach((trigger, index) => {
    const label = "Automatic trigger " + (index + 1);
    const triggerErrors = [];
    if (!trigger || typeof trigger !== "object" || Array.isArray(trigger)) {
      errors.push(label + " must be an object.");
      return;
    }
    if (typeof trigger.id !== "string" || !AUTO_TRIGGER_ID_PATTERN.test(trigger.id)) {
      triggerErrors.push("needs a valid ID");
    } else if (seenIds.has(trigger.id)) {
      triggerErrors.push('duplicates ID "' + trigger.id + '"');
    } else {
      seenIds.add(trigger.id);
    }
    if (trigger.priority !== undefined && (!Number.isSafeInteger(trigger.priority) || trigger.priority < 0)) {
      triggerErrors.push("has an invalid priority");
    }
    if (trigger.repeatable !== undefined && typeof trigger.repeatable !== "boolean") {
      triggerErrors.push("has an invalid repeatable setting");
    }
    for (const field of positiveIntegerFields) {
      if (trigger[field] !== undefined && (!Number.isSafeInteger(trigger[field]) || trigger[field] < 1)) {
        triggerErrors.push("has an invalid " + field);
      }
    }
    if (!Array.isArray(trigger.steps) || trigger.steps.length === 0) {
      triggerErrors.push("must contain at least one event step");
    } else {
      trigger.steps.forEach((step, stepIndex) => {
        if (!step || typeof step !== "object" || Array.isArray(step) ||
            typeof step.eventType !== "string" || !AUTO_TRIGGER_EVENT_PATTERN.test(step.eventType)) {
          triggerErrors.push("has an invalid event step " + (stepIndex + 1));
          return;
        }
        if (step.match !== undefined && !isValidAutoTriggerPayloadFilters(step.match)) {
          triggerErrors.push("has invalid payload filters in event step " + (stepIndex + 1));
        }
      });
    }
    if (trigger.conditions !== undefined) {
      if (!Array.isArray(trigger.conditions)) {
        triggerErrors.push("conditions must be an array");
      } else {
        trigger.conditions.forEach((condition, conditionIndex) => {
          try {
            autoTriggerConditionEvaluator.validate(condition);
          } catch (error) {
            triggerErrors.push("has an invalid condition " + (conditionIndex + 1) + ": " + error.message);
          }
        });
      }
    }
    if (trigger.availability !== undefined) {
      const availability = trigger.availability;
      if (!availability || typeof availability !== "object" || Array.isArray(availability)) {
        triggerErrors.push("has invalid availability settings");
      } else {
        const supportedDimensions = new Set(["days", "periods"]);
        if (
          Object.keys(availability).length === 0 ||
          Object.keys(availability).some((field) => !supportedDimensions.has(field))
        ) {
          triggerErrors.push("has invalid availability dimensions (use days and/or periods)");
        }
        for (const [field, allowedValues] of [
          ["days", TimeManager.WEEKDAYS],
          ["periods", TimeManager.PERIODS],
        ]) {
          if (availability[field] !== undefined &&
              (!Array.isArray(availability[field]) || availability[field].length === 0 ||
               availability[field].some((entry) =>
                 typeof entry !== "string" ||
                 (!allowedValues.includes(entry) && entry !== "*")
               ))) {
            triggerErrors.push("has invalid availability " + field + " (use supported values or '*')");
          }
        }
      }
    }
    if (triggerErrors.length) {
      const id = typeof trigger.id === "string" ? ' "' + trigger.id + '"' : "";
      errors.push(label + id + ": " + triggerErrors.join("; ") + ".");
    } else {
      triggers.push(trigger);
    }
  });

  return { triggers, errors };
}

function parseVersion(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    return null;
  }

  const parts = version.split(".").map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function isVersionCompatible(gameVersion, minimumGameVersion) {
  const game = parseVersion(gameVersion);
  const minimum = parseVersion(minimumGameVersion);

  if (!game || !minimum) return false;

  for (let i = 0; i < 3; i++) {
    if (game[i] > minimum[i]) return true;
    if (game[i] < minimum[i]) return false;
  }

  return true;
}

export class PackManager {
  constructor({ storage }) {
    if (!storage) {
      throw new Error("Pack storage is required.");
    }

    this.storage = storage;
    this.packs = [];
    this.locations = [];
    this.npcs = [];
    this.scenes = [];
    this.mainActivities = [];
    this.subActivities = [];
    this.quests = [];
  }

  async createPack(manifest) {
    const result = await this.storage.create(manifest);
    await this.discoverPacks();
    return result;
  }

  async deletePack(packDirectory) {
    const result = await this.storage.deletePack(packDirectory);
    await this.discoverPacks();
    return result;
  }

  async exportPack(packDirectory) {
    return this.storage.exportPack(packDirectory);
  }

  async importPack() {
    const result = await this.storage.importPack();
    if (!result.canceled) await this.discoverPacks();
    return result;
  }

  async savePackManifest(packDirectory, manifest) {
    const result = await this.storage.saveManifest(packDirectory, manifest);
    await this.discoverPacks();
    return result;
  }

  async saveContent(packDirectory, contentType, definition) {
    const result = await this.storage.saveContent(
      packDirectory,
      contentType,
      definition,
    );
    await this.discoverPacks();
    return result;
  }

  async deleteContent(packDirectory, contentType, contentId) {
    const result = await this.storage.deleteContent(
      packDirectory,
      contentType,
      contentId,
    );
    await this.discoverPacks();
    return result;
  }

  async discoverPacks() {
    const [discovered, gameVersion] = await Promise.all([
      this.storage.list(),
      this.storage.getGameVersion(),
    ]);

    this.packs = discovered.map((pack) => {
      const errors = [];

      if (
        !pack.manifest ||
        typeof pack.manifest !== "object" ||
        Array.isArray(pack.manifest)
      ) {
        errors.push(pack.error || "Invalid manifest.");
      } else {
        const {
          id,
          name,
          author,
          version,
          minimumGameVersion,
        } = pack.manifest;

        for (const [field, value] of Object.entries({
          id,
          name,
          author,
          version,
        })) {
          if (typeof value !== "string" || !value.trim()) {
            errors.push(`Missing or invalid field: ${field}`);
          }
        }

        if (typeof id === "string" && !/^[a-z][a-z0-9_]*$/.test(id)) {
          errors.push("Invalid field: id");
        }
        if (typeof version === "string" && !parseVersion(version)) {
          errors.push("Invalid field: version");
        }

        if (minimumGameVersion !== undefined) {
          if (!parseVersion(minimumGameVersion)) {
            errors.push("Invalid field: minimumGameVersion");
          } else if (!isVersionCompatible(gameVersion, minimumGameVersion)) {
            errors.push(
              `Requires Across ${minimumGameVersion} or newer. Current version: ${gameVersion}.`
            );
          }
        }
      }

      return {
        ...pack,
        valid: errors.length === 0,
        errors,
      };
    });

    const packsById = new Map();

    for (const pack of this.packs) {
      if (!pack.valid) continue;

      const id = pack.manifest.id;
      const matching = packsById.get(id) ?? [];
      matching.push(pack);
      packsById.set(id, matching);
    }

    for (const matching of packsById.values()) {
      if (matching.length > 1) {
        for (const pack of matching) {
          pack.valid = false;
          pack.errors.push("Duplicate pack ID.");
        }
      }
    }

    this.locations = [];
    this.npcs = [];
    this.scenes = [];
    this.mainActivities = [];
    this.subActivities = [];
    this.quests = [];

    const locationEntries = [];
    const npcEntries = [];
    const sceneEntries = [];
    const mainActivityEntries = [];
    const subActivityEntries = [];
    const questEntries = [];

    await Promise.all(
      this.packs.filter((pack) => pack.valid).map(async (pack) => {
        try {
          const files = await this.storage.listLocations(pack.directory);
          for (const file of files) {
            const location = file.location;
            if (file.error || !location || typeof location !== "object" || Array.isArray(location) || typeof location.id !== "string" || !/^[a-z][a-z0-9_]*$/.test(location.id) || typeof location.name !== "string" || !location.name.trim() || typeof location.description !== "string" || !location.description.trim()) {
              pack.errors.push(`Location file "${file.filename}": Invalid location definition.`);
              continue;
            }
            locationEntries.push({ location, pack, filename: file.filename });
          }
        } catch (error) {
          pack.errors.push(`Unable to load location files: ${error.message}`);
        }
        try {
          pack.npcFiles = await this.storage.listNpcs(pack.directory);

          for (const file of pack.npcFiles) {
            const npc = file.npc;

            if (
              file.error ||
              !npc ||
              typeof npc !== "object" ||
              Array.isArray(npc) ||
              typeof npc.id !== "string" ||
              !/^[a-z][a-z0-9_]*$/.test(npc.id) ||
              ![
                "firstName",
                "lastName",
                "gender",
                "occupation",
                "description",
              ].every(
                (field) =>
                  typeof npc[field] === "string" && npc[field].trim()
              ) ||
              !Number.isInteger(npc.age) ||
              npc.age < 1
            ) {
              pack.errors.push(
                `NPC file "${file.filename}": Invalid or incomplete NPC definition.`
              );
              continue;
            }

            npcEntries.push({
              npc,
              pack,
              filename: file.filename,
            });
          }
        } catch (error) {
          pack.npcFiles = [];
          pack.errors.push(`Unable to load NPC files: ${error.message}`);
        }

        try {
          pack.sceneFiles = await this.storage.listScenes(pack.directory);

          for (const file of pack.sceneFiles) {
            if (file.error) {
              pack.errors.push(
                `Scene file "${file.filename}": ${file.error}`
              );
              continue;
            }

            const scene = file.scene;

            if (
              !scene ||
              typeof scene !== "object" ||
              Array.isArray(scene) ||
              typeof scene.id !== "string" ||
              !/^[a-z][a-z0-9_]*$/.test(scene.id)
            ) {
              pack.errors.push(
                `Scene file "${file.filename}": Invalid scene definition.`
              );
              continue;
            }

            const triggerValidation = validateAutoSceneTriggers(scene.autoTriggers);
            for (const error of triggerValidation.errors) {
              pack.errors.push(`Scene "${scene.id}" (${file.filename}): ${error}`);
            }
            sceneEntries.push({
              ...scene,
              ...(scene.autoTriggers !== undefined
                ? { autoTriggers: triggerValidation.triggers }
                : {}),
              source: {
                packId: pack.manifest.id,
                packName: pack.manifest.name,
                filename: file.filename,
              },
            });
          }
        } catch (error) {
          pack.sceneFiles = [];
          pack.errors.push(`Scene loading failed: ${error.message}`);
        }

        for (const [method, property, target, label] of [
          ["listMainActivities", "activity", mainActivityEntries, "main activity"],
          ["listSubActivities", "activity", subActivityEntries, "sub-activity"],
          ["listQuests", "quest", questEntries, "quest"],
        ]) {
          try {
            const files = await this.storage[method](pack.directory);

            for (const file of files) {
              const definition = file[property];

              if (
                file.error ||
                !definition ||
                typeof definition !== "object" ||
                Array.isArray(definition) ||
                typeof definition.id !== "string" ||
                !/^[a-z][a-z0-9_]*$/.test(definition.id)
              ) {
                pack.errors.push(
                  `${label} file "${file.filename}": Invalid ${label} definition.`
                );
                continue;
              }

              target.push({ definition, pack, filename: file.filename });
            }
          } catch (error) {
            pack.errors.push(`Unable to load ${label} files: ${error.message}`);
          }
        }
      })
    );

    this.locations = this.removeDuplicateEntries(
      locationEntries,
      (entry) => entry.location.id,
      "location"
    ).map(({ location, pack, filename }) => ({
      ...location,
      source: { packId: pack.manifest.id, packName: pack.manifest.name, filename },
    }));

    this.npcs = this.removeDuplicateEntries(
      npcEntries,
      (entry) => entry.npc.id,
      "NPC"
    ).map(({ npc, pack, filename }) => ({
      ...npc,
      source: {
        packId: pack.manifest.id,
        packName: pack.manifest.name,
        filename,
      },
    }));

    this.scenes = this.removeDuplicateEntries(
      sceneEntries.map((scene) => ({
        scene,
        pack: this.packs.find(
          (pack) => pack.manifest?.id === scene.source.packId
        ),
      })),
      (entry) => entry.scene.id,
      "scene"
    ).map(({ scene }) => scene);

    this.mainActivities = this.removeDuplicateEntries(
      mainActivityEntries,
      (entry) => entry.definition.id,
      "main activity"
    ).map(({ definition, pack, filename }) => ({
      ...definition,
      source: { packId: pack.manifest.id, packName: pack.manifest.name, filename },
    }));

    this.subActivities = this.removeDuplicateEntries(
      subActivityEntries,
      (entry) => entry.definition.id,
      "sub-activity"
    ).map(({ definition, pack, filename }) => ({
      ...definition,
      source: { packId: pack.manifest.id, packName: pack.manifest.name, filename },
    }));

    this.quests = this.removeDuplicateEntries(
      questEntries,
      (entry) => entry.definition.id,
      "quest"
    ).map(({ definition, pack, filename }) => ({
      ...definition,
      source: { packId: pack.manifest.id, packName: pack.manifest.name, filename },
    }));

    return this.getPacks();
  }

  removeDuplicateEntries(entries, getId, label) {
    const grouped = new Map();

    for (const entry of entries) {
      const id = getId(entry);
      const matching = grouped.get(id) ?? [];
      matching.push(entry);
      grouped.set(id, matching);
    }

    const validEntries = [];

    for (const [id, matching] of grouped) {
      if (matching.length > 1) {
        for (const entry of matching) {
          entry.pack?.errors.push(`Duplicate ${label} ID "${id}".`);
        }
      } else {
        validEntries.push(matching[0]);
      }
    }

    return validEntries;
  }

  addContentValidationErrors(validationErrors, label) {
    for (const error of validationErrors ?? []) {
      const packId = error.source?.packId;
      if (!packId) continue;

      const pack = this.packs.find(
        (entry) => entry.manifest?.id === packId,
      );
      if (!pack) continue;

      const contentName = error.contentId
        ? `${label} "${error.contentId}"`
        : label;
      const filename = error.source.filename
        ? ` (${error.source.filename})`
        : "";
      pack.errors.push(`${contentName}${filename}: ${error.message}`);
    }
  }

  addNpcValidationErrors(validationErrors) {
    for (const error of validationErrors) {
      const npc = this.npcs.find((entry) => entry.id === error.npcId);
      if (!npc) continue;

      const pack = this.packs.find(
        (entry) => entry.manifest?.id === npc.source.packId
      );

      pack?.errors.push(`NPC "${npc.id}": ${error.message}`);
    }
  }

  addSceneValidationErrors(validationErrors) {
    for (const error of validationErrors) {
      const scene = this.scenes.find(
        (entry) => entry.id === error.sceneId
      );

      if (!scene?.source) continue;

      const pack = this.packs.find(
        (entry) => entry.manifest?.id === scene.source.packId
      );

      pack?.errors.push(`Scene "${scene.id}": ${error.message}`);
    }
  }

  getPacks() {
    return this.packs.map((pack) => ({
      ...pack,
      errors: [...pack.errors],
    }));
  }

  getLocations() {
    return this.locations.map((location) => ({ ...location, source: { ...location.source } }));
  }

  getNpcs() {
    return this.npcs.map((npc) => ({
      ...npc,
      source: { ...npc.source },
    }));
  }

  getMainActivities() {
    return this.mainActivities.map((entry) => ({ ...entry, source: { ...entry.source } }));
  }

  getSubActivities() {
    return this.subActivities.map((entry) => ({ ...entry, source: { ...entry.source } }));
  }

  getQuests() {
    return this.quests.map((entry) => ({ ...entry, source: { ...entry.source } }));
  }

  getScenes() {
    return this.scenes.map((scene) => ({
      ...scene,
      source: { ...scene.source },
    }));
  }
}
