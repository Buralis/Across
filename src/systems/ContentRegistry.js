import worldData from "../config/world.json" with { type: "json" };
import timeConfiguration from "../config/time.json" with { type: "json" };
import d100Rules from "../config/d100Rules.json" with { type: "json" };
import relationshipRules from "../config/relationshipRules.json" with { type: "json" };
import presenceRules from "../config/presenceRules.json" with { type: "json" };
import questCategories from "../config/questCategories.json" with { type: "json" };
import influenceDefinitions from "../config/influences.json" with { type: "json" };
import portraitDefinitions from "../config/portraits.json" with { type: "json" };

const locationDefinitions = Object.values(import.meta.glob("../data/locations/*.json", { eager: true, import: "default" }));
const npcDefinitions = Object.values(import.meta.glob("../data/npcs/*.json", { eager: true, import: "default" }));
const sceneDefinitions = Object.values(import.meta.glob("../data/scenes/*.json", { eager: true, import: "default" }));
const mainActivityDefinitions = Object.values(import.meta.glob("../data/activities/main/*.json", { eager: true, import: "default" }));
const subActivityDefinitions = Object.values(import.meta.glob("../data/activities/sub/*.json", { eager: true, import: "default" }));
const questDefinitions = Object.values(import.meta.glob("../data/quests/*.json", { eager: true, import: "default" }));
import { ConditionEvaluator } from "./ConditionEvaluator.js";
import { EffectManager } from "../engine/EffectManager.js";
import { TimeManager } from "../engine/TimeManager.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidTriggerAvailability(availability) {
  if (!isRecord(availability)) return false;
  const validDimensions = {
    days: TimeManager.WEEKDAYS,
    periods: TimeManager.PERIODS,
  };

  return Object.entries(availability).every(([dimension, values]) =>
    Object.hasOwn(validDimensions, dimension) &&
    Array.isArray(values) &&
    values.length > 0 &&
    values.every((value) =>
      typeof value === "string" &&
      (value === "*" || validDimensions[dimension].includes(value))
    )
  );
}

function isEmbeddedImageDataUrl(value) {
  return typeof value === "string" && value.length <= 11 * 1024 * 1024 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function applyBaseOverrides(definitions, overrides, contentType) {
  const entries = new Map((overrides?.[contentType] ?? []).map((entry) => [entry.id, entry]));
  return definitions.map((definition) => {
    const override = entries.get(definition.id);
    return {
      ...definition,
      ...(override ?? {}),
      source: {
        packId: "base_game",
        packName: "Across (Base Game)",
        filename: definition.id + ".json",
        isBaseGame: true,
        isOverridden: Boolean(override),
        baseDefinition: override ? { ...definition } : undefined,
      },
    };
  });
}

export class ContentRegistry {
  constructor() {
    this.collections = new Map();
  }

  validateScenes(sceneEntries, knownScenes = sceneEntries, validateDestinations = true) {
    this.validateIdCollection("scenes", sceneEntries);
    const sceneById = new Map(
      knownScenes.map((scene) => [scene.id, scene]),
    );
    const conditionEvaluator = new ConditionEvaluator();
    const supportedBlockTypes = new Set([
      "text",
      "media",
      "choice",
      "condition",
      "check",
      "effect",
      "jump",
      "end",
    ]);

    for (const scene of sceneEntries) {
      if (typeof scene.title !== "string" || !scene.title.trim()) {
        throw new Error(`Scene "${scene.id}" requires a non-empty title.`);
      }
      if (!Array.isArray(scene.blocks) || scene.blocks.length === 0) {
        throw new Error(`Scene "${scene.id}" has invalid scene metadata.`);
      }
      if (scene.autoTriggers !== undefined) {
        if (!Array.isArray(scene.autoTriggers)) {
          throw new Error(`Scene "${scene.id}" autoTriggers must be an array.`);
        }
        const triggerIds = new Set();
        for (const trigger of scene.autoTriggers) {
          if (
            !isRecord(trigger) ||
            typeof trigger.id !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(trigger.id) ||
            triggerIds.has(trigger.id) ||
            !Array.isArray(trigger.steps) ||
            trigger.steps.length === 0 ||
            (trigger.priority !== undefined &&
              (!Number.isInteger(trigger.priority) || trigger.priority < 0)) ||
            (trigger.repeatable !== undefined &&
              typeof trigger.repeatable !== "boolean") ||
            (trigger.withinPeriods !== undefined &&
              (!Number.isInteger(trigger.withinPeriods) ||
                trigger.withinPeriods < 1)) ||
            (trigger.cooldownPeriods !== undefined &&
              (!Number.isInteger(trigger.cooldownPeriods) ||
                trigger.cooldownPeriods < 1)) ||
            (trigger.delayDays !== undefined &&
              (!Number.isInteger(trigger.delayDays) || trigger.delayDays < 1)) ||
            (trigger.validForPeriods !== undefined &&
              (!Number.isInteger(trigger.validForPeriods) || trigger.validForPeriods < 1)) ||
            (trigger.availability !== undefined &&
              !isValidTriggerAvailability(trigger.availability))
          ) {
            throw new Error(`Scene "${scene.id}" has an invalid automatic trigger.`);
          }
          triggerIds.add(trigger.id);
          for (const step of trigger.steps) {
            if (
              !isRecord(step) ||
              typeof step.eventType !== "string" ||
              !/^[a-z][a-z0-9_.-]*$/.test(step.eventType) ||
              (step.match !== undefined && !isRecord(step.match))
            ) {
              throw new Error(
                `Automatic trigger "${trigger.id}" in scene "${scene.id}" has an invalid event step.`,
              );
            }
          }
          if (
            trigger.conditions !== undefined &&
            !Array.isArray(trigger.conditions)
          ) {
            throw new Error(
              `Automatic trigger "${trigger.id}" in scene "${scene.id}" has invalid conditions.`,
            );
          }
          for (const condition of trigger.conditions ?? []) {
            conditionEvaluator.validate(condition);
          }
        }
      }
      if (scene.interaction !== undefined) {
        const interaction = scene.interaction;
        const npcIds = new Set(
          this.getCollection("npcs").map((npc) => npc.id),
        );

        if (
          !isRecord(interaction) ||
          typeof interaction.npcId !== "string" ||
          (interaction.npcId !== "*" &&
            !npcIds.has(interaction.npcId)) ||
          (interaction.title !== undefined &&
            (typeof interaction.title !== "string" ||
              !interaction.title.trim())) ||
          (interaction.repeatable !== undefined &&
            typeof interaction.repeatable !== "boolean") ||
          (interaction.availableWhen !== undefined &&
            !Array.isArray(interaction.availableWhen)) ||
          (interaction.initialVariables !== undefined &&
            (!isRecord(interaction.initialVariables) ||
              Object.entries(interaction.initialVariables).some(
                ([key, value]) =>
                  !/^[a-z][a-z0-9_]*$/.test(key) ||
                  !["string", "number", "boolean"].includes(typeof value) ||
                  (typeof value === "number" && !Number.isFinite(value)),
              )))
        ) {
          throw new Error(
            `Scene "${scene.id}" has invalid interaction metadata.`,
          );
        }

        for (const condition of interaction.availableWhen ?? []) {
          conditionEvaluator.validate(condition);
        }
      }
      const blockIds = new Set();
      const destinations = [];
      for (const block of scene.blocks) {
        if (
          !block ||
          typeof block.id !== "string" ||
          block.id.length === 0 ||
          blockIds.has(block.id) ||
          !supportedBlockTypes.has(block.type)
        ) {
          throw new Error(
            `Scene "${scene.id}" contains a missing or duplicate block ID or invalid type.`,
          );
        }
        blockIds.add(block.id);
      }

      const startBlockId = scene.startBlockId ?? scene.blocks[0].id;
      if (!blockIds.has(startBlockId)) {
        throw new Error(
          `Scene "${scene.id}" has an invalid starting block "${startBlockId}".`,
        );
      }

      for (const block of scene.blocks) {
        if (block.type === "text") {
          if (typeof block.content !== "string") {
            throw new Error(
              `Text block "${block.id}" in scene "${scene.id}" requires content.`,
            );
          }
          if (
            block.speaker !== undefined &&
            typeof block.speaker !== "string"
          ) {
            throw new Error(`Text block "${block.id}" has an invalid speaker.`);
          }
        }

        if (block.type === "media") {
          if (block.action !== undefined && !["show", "hide"].includes(block.action)) {
            throw new Error(`Media block "${block.id}" in scene "${scene.id}" has an invalid action.`);
          }
          if (block.action === "hide") {
            if (
              ["mediaType", "src", "alt", "controls", "autoplay", "waitForContinue"].some((key) =>
                Object.hasOwn(block, key),
              )
            ) {
              throw new Error(
                `Media hide block "${block.id}" in scene "${scene.id}" cannot define media properties.`,
              );
            }
          } else {
            if (
              !["image", "video"].includes(block.mediaType) ||
              !(block.mediaType === "image" && isEmbeddedImageDataUrl(block.src)) && !this.isLocalSceneAssetPath(block.src) ||
              (block.mediaType === "image" && !isEmbeddedImageDataUrl(block.src) && !/\.(svg|png|jpe?g|webp)$/i.test(block.src)) ||
              (block.mediaType === "video" && !/\.(mp4|webm)$/i.test(block.src))
            ) {
              throw new Error(
                `Media block "${block.id}" in scene "${scene.id}" has an invalid media definition.`,
              );
            }

            if (
              (block.alt !== undefined && typeof block.alt !== "string") ||
              (block.controls !== undefined &&
                typeof block.controls !== "boolean") ||
              (block.autoplay !== undefined &&
                typeof block.autoplay !== "boolean") ||
              (block.waitForContinue !== undefined &&
                typeof block.waitForContinue !== "boolean") ||
              (block.mediaType === "image" &&
                (block.controls !== undefined || block.autoplay !== undefined))
            ) {
              throw new Error(
                `Media block "${block.id}" in scene "${scene.id}" has invalid options.`,
              );
            }
          }
        }

        if (block.type === "choice") {
          if (!Array.isArray(block.choices) || block.choices.length === 0) {
            throw new Error(
              `Choice block "${block.id}" in scene "${scene.id}" must define choices.`,
            );
          }

          const choiceIds = new Set();
          for (const choice of block.choices) {
            if (
              !choice ||
              typeof choice.id !== "string" ||
              choice.id.length === 0 ||
              choiceIds.has(choice.id) ||
              typeof choice.text !== "string" ||
              !choice.text.trim() ||
              !choice.destination ||
              choice.check !== undefined ||
              choice.effects !== undefined ||
              choice.requirements !== undefined ||
              choice.once !== undefined ||
              choice.responseText !== undefined
            ) {
              throw new Error(
                `Choice block "${block.id}" has an invalid or duplicate choice.`,
              );
            }
            choiceIds.add(choice.id);
            destinations.push({
              destination: choice.destination,
              allowSceneJump: false,
              label: "Choice " + choice.id,
            });
          }
        }

        if (block.type === "condition") {
          conditionEvaluator.validate(block.condition);
          destinations.push(
            { destination: block.trueNext, allowSceneJump: false, label: "Condition " + block.id + " true destination" },
            { destination: block.falseNext, allowSceneJump: false, label: "Condition " + block.id + " false destination" },
          );
        }

        if (block.type === "check") {
          this.validateCheckDefinition(block.check, block.id);
          destinations.push(
            { destination: block.check.successNext, allowSceneJump: false, label: "Check " + block.id + " success destination" },
            { destination: block.check.failureNext, allowSceneJump: false, label: "Check " + block.id + " failure destination" },
          );
          if (block.prompt !== undefined && typeof block.prompt !== "string") {
            throw new Error(`Check block "${block.id}" has invalid prompt text.`);
          }
        }

        if (block.type === "effect") {
          if (!Array.isArray(block.effects) || block.effects.length === 0) {
            throw new Error(`Effect block "${block.id}" in scene "${scene.id}" requires at least one effect.`);
          }
          this.validateSceneEffects(block.effects, block.id);
        }

        if (block.type === "end") {
          if (
            (block.text !== undefined && typeof block.text !== "string") ||
            (block.message !== undefined && typeof block.message !== "string")
          ) {
            throw new Error(`End block "${block.id}" has invalid text or message.`);
          }
        }

        if (block.type === "jump") {
          destinations.push({
            destination: block.destination,
            allowSceneJump: true,
            label: "Jump " + block.id + " destination",
          });
        }

        if (block.next !== undefined && block.next !== null) {
          destinations.push({
            destination: block.next,
            allowSceneJump: false,
            label: "Block " + block.id + " next destination",
          });
        }
      }

      if (validateDestinations) {
        for (const entry of destinations) {
          this.validateSceneDestination(scene, entry.destination, sceneById, {
            allowSceneJump: entry.allowSceneJump,
            label: entry.label,
          });
        }
      }
    }
  }

  getRelationshipMetricIds() {
    const rules = this.collections.get("relationshipRules") ?? relationshipRules;
    return new Set(rules.metrics.map((metric) => metric.id));
  }

  validateEffectReferences(effects, label, npcIds = new Set(this.getCollection("npcs").map((npc) => npc.id))) {
    for (const effect of effects) {
      if (
        ["relationship", "relationship_modifier"].includes(effect?.type) &&
        !npcIds.has(effect.target?.characterId)
      ) {
        throw new Error(
          `${label} references an unknown NPC "${effect.target?.characterId ?? ""}".`,
        );
      }
    }
  }

  validateSceneEffects(effects, blockId) {
    if (!Array.isArray(effects)) {
      throw new Error(`Block "${blockId}" effects must be an array.`);
    }

    for (const effect of effects) {
      if (effect?.type === "sceneVariable" || effect?.type === "scene_variable") {
        if (
          typeof effect.key !== "string" ||
          !effect.key.trim() ||
          !Object.hasOwn(effect, "value") ||
          !["boolean", "string", "number"].includes(typeof effect.value) ||
          (typeof effect.value === "number" && !Number.isFinite(effect.value))
        ) {
          throw new Error(`Block "${blockId}" contains an invalid scene variable effect.`);
        }
      } else {
        EffectManager.validateDefinition(
          effect,
          this.getRelationshipMetricIds(),
          this.collections.get("influences") ?? influenceDefinitions,
        );
      }
    }
    this.validateEffectReferences(effects, `Block "${blockId}"`);
  }

  validateCheckDefinition(check, blockId) {
    const attributes = new Set([
      "strength",
      "endurance",
      "intelligence",
      "perception",
      "charisma",
      "self_control",
    ]);
    if (
      !check ||
      typeof check !== "object" ||
      Array.isArray(check) ||
      !attributes.has(check.attributeId) ||
      (check.skillId !== undefined &&
        (typeof check.skillId !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(check.skillId))) ||
      (check.context !== undefined &&
        (typeof check.context !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(check.context))) ||
      !Number.isFinite(check.difficulty) ||
      !Array.isArray(check.modifiers ?? []) ||
      (check.modifiers ?? []).some(
        (modifier) =>
          !modifier ||
          typeof modifier.id !== "string" ||
          !Number.isFinite(modifier.value),
      ) ||
      !check.successNext ||
      !check.failureNext
    ) {
      throw new Error(`Block "${blockId}" has an invalid D100 check.`);
    }
  }

  validateSceneDestination(sourceScene, destination, sceneById, { allowSceneJump = false, label = "Scene destination" } = {}) {
    if (
      !destination ||
      typeof destination !== "object" ||
      Array.isArray(destination) ||
      (destination.sceneId !== undefined &&
        (typeof destination.sceneId !== "string" || !destination.sceneId)) ||
      (destination.blockId !== undefined &&
        (typeof destination.blockId !== "string" || !destination.blockId)) ||
      (destination.sceneId === undefined && destination.blockId === undefined)
    ) {
      throw new Error(`Scene "${sourceScene.id}" has an invalid ${label.toLowerCase()}.`);
    }

    if (destination.sceneId !== undefined) {
      if (!allowSceneJump || destination.blockId !== undefined || destination.sceneId === sourceScene.id) {
        throw new Error(`Scene "${sourceScene.id}" has an invalid ${label.toLowerCase()}: only Jump blocks may launch another scene, and they must target its entry point.`);
      }
      if (!sceneById.has(destination.sceneId)) {
        throw new Error(`Scene "${sourceScene.id}" points to unknown scene "${destination.sceneId}".`);
      }
      return;
    }

    if (!sourceScene.blocks.some((block) => block.id === destination.blockId)) {
      throw new Error(`Scene "${sourceScene.id}" points to unknown block "${destination.blockId}" in its own scene.`);
    }
  }

  isLocalSceneAssetPath(path) {
    return (
      typeof path === "string" &&
      path.startsWith("assets/scenes/") &&
      !path.includes("..") &&
      !path.includes("\\") &&
      !/^[a-z][a-z0-9+.-]*:/i.test(path) &&
      /\.(svg|png|jpe?g|webp|mp4|webm)$/i.test(path)
    );
  }

  async load({
    additionalLocations = [],
    additionalNpcs = [],
    additionalScenes = [],
    additionalMainActivities = [],
    additionalSubActivities = [],
    additionalQuests = [],
    baseOverrides = {},
  } = {}) {
    this.registerCollection("world", worldData);
    this.registerCollection("time", timeConfiguration);
    this.registerCollection("d100Rules", d100Rules);
    this.registerCollection("relationshipRules", relationshipRules);
    this.registerCollection("presenceRules", presenceRules);
    this.registerCollection("questCategories", questCategories);
    this.registerCollection("influences", influenceDefinitions);
    this.registerCollection("portraits", portraitDefinitions);

    // Core configuration is shipped with the game: an error here is a game
    // defect, not a community-pack issue, so it should remain fatal.
    this.validateTimeConfiguration(this.getCollection("time"));
    this.validateD100Rules(this.getCollection("d100Rules"));
    this.validateRelationshipRules(this.getCollection("relationshipRules"));
    this.validateInfluences(this.getCollection("influences"));
    this.validatePortraits(this.getCollection("portraits"));
    this.validatePresenceRules(this.getCollection("presenceRules"));
    this.validateIdCollection("quest categories", questCategories);
    if (
      questCategories.some(
        (category) =>
          !/^[a-z][a-z0-9_]*$/.test(category.id) ||
          typeof category.label !== "string" ||
          !category.label.trim(),
      )
    ) {
      throw new Error("Quest categories contain an invalid label or ID.");
    }

    const contentErrors = {
      locations: [],
      npcs: [],
      scenes: [],
      mainActivities: [],
      subActivities: [],
      quests: [],
    };

    const locations = this.filterDuplicateContent(
      [...applyBaseOverrides(locationDefinitions, baseOverrides, "location"), ...additionalLocations],
      "location",
      contentErrors.locations,
    ).filter((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        !/^[a-z][a-z0-9_]*$/.test(entry.id) ||
        typeof entry.name !== "string" ||
        !entry.name.trim() ||
        typeof entry.description !== "string" ||
        !entry.description.trim() ||
        (entry.image !== undefined &&
          (typeof entry.image !== "string" ||
            !entry.image.startsWith("assets/locations/") ||
            entry.image.includes("..") ||
            entry.image.includes("\\") ||
            !/\.(svg|png|jpe?g|webp)$/i.test(entry.image))) ||
        (entry.tags !== undefined &&
          (!Array.isArray(entry.tags) ||
            entry.tags.some((tag) => typeof tag !== "string" || !tag.trim()) ||
            new Set(entry.tags).size !== entry.tags.length))
      ) {
        this.recordContentError(contentErrors.locations, entry, "Invalid location definition.");
        return false;
      }
      return true;
    });
    this.registerCollection("locations", locations);

    const npcValidation = this.validateNpcDefinitions(
      this.filterDuplicateContent(
        [...applyBaseOverrides(npcDefinitions, baseOverrides, "npc"), ...additionalNpcs],
        "NPC",
        contentErrors.npcs,
      ),
    );
    this.registerCollection("npcs", npcValidation.definitions);
    contentErrors.npcs.push(...npcValidation.errors);

    // Validate scenes individually first. A malformed scene is excluded before
    // other scenes' navigation references are checked against the survivors.
    const sceneCandidates = this.filterDuplicateContent(
      [...applyBaseOverrides(sceneDefinitions, baseOverrides, "scene"), ...additionalScenes],
      "scene",
      contentErrors.scenes,
    );
    let validScenes = [];
    for (const scene of sceneCandidates) {
      try {
        this.validateScenes([scene], sceneCandidates, false);
        validScenes.push(scene);
      } catch (error) {
        if (scene.source?.isOverridden && scene.source.baseDefinition) {
          const fallback = {
            ...scene.source.baseDefinition,
            source: { ...scene.source, isOverridden: true },
          };
          try {
            this.validateScenes([fallback], sceneCandidates, false);
            validScenes.push(fallback);
            this.recordContentError(contentErrors.scenes, scene,
              "Saved override was ignored; the original scene is being used. " + error.message);
            continue;
          } catch {
            // The original definition is also invalid.
          }
        }
        this.recordContentError(contentErrors.scenes, scene, error.message);
      }
    }

    // Recheck navigation against only valid scenes. Repeat because excluding a
    // target can invalidate another scene that points to it.
    let scenesChanged = true;
    while (scenesChanged) {
      scenesChanged = false;
      const survivors = [];
      for (const scene of validScenes) {
        try {
          this.validateScenes([scene], validScenes);
          survivors.push(scene);
        } catch (error) {
          this.recordContentError(contentErrors.scenes, scene, error.message);
          scenesChanged = true;
        }
      }
      validScenes = survivors;
    }
    this.registerCollection("scenes", validScenes);

    const questValidation = this.validateQuestDefinitions(
      this.filterDuplicateContent(
        [...applyBaseOverrides(questDefinitions, baseOverrides, "quest"), ...additionalQuests],
        "quest",
        contentErrors.quests,
      ),
      this.getCollection("npcs"),
    );
    this.registerCollection("quests", questValidation.definitions);
    contentErrors.quests.push(...questValidation.errors);

    const mainActivityCandidates = this.filterDuplicateContent(
      [...applyBaseOverrides(mainActivityDefinitions, baseOverrides, "mainActivity"), ...additionalMainActivities],
      "main activity", contentErrors.mainActivities,
    );
    const subActivityCandidates = this.filterDuplicateContent(
      [...applyBaseOverrides(subActivityDefinitions, baseOverrides, "subActivity"), ...additionalSubActivities],
      "sub-activity", contentErrors.subActivities,
    );
    let activityValidation = this.validateActivityReferences({
      mainActivities: mainActivityCandidates, subActivities: subActivityCandidates,
    });
    const restoreInvalidOverrides = (candidates, errors, targetErrors) => {
      let restored = false;
      for (const error of errors) {
        const candidate = candidates.find((entry) => entry.id === error.contentId);
        if (!candidate?.source?.isOverridden || !candidate.source.baseDefinition) continue;
        candidates[candidates.indexOf(candidate)] = {
          ...candidate.source.baseDefinition,
          source: { ...candidate.source, isOverridden: true },
        };
        this.recordContentError(targetErrors, candidate,
          "Saved override was ignored; the original definition is being used. " + error.message);
        restored = true;
      }
      return restored;
    };
    const restoredSub = restoreInvalidOverrides(subActivityCandidates, activityValidation.subActivityErrors, contentErrors.subActivities);
    const restoredMain = restoreInvalidOverrides(mainActivityCandidates, activityValidation.mainActivityErrors, contentErrors.mainActivities);
    if (restoredSub || restoredMain) {
      activityValidation = this.validateActivityReferences({
        mainActivities: mainActivityCandidates, subActivities: subActivityCandidates,
      });
    }
    this.registerCollection("activities", activityValidation.activities);
    contentErrors.mainActivities.push(...activityValidation.mainActivityErrors);
    contentErrors.subActivities.push(...activityValidation.subActivityErrors);

    this.registerCollection("locationContentErrors", contentErrors.locations);
    this.registerCollection("npcContentErrors", contentErrors.npcs);
    this.registerCollection("sceneContentErrors", contentErrors.scenes);
    this.registerCollection("mainActivityContentErrors", contentErrors.mainActivities);
    this.registerCollection("subActivityContentErrors", contentErrors.subActivities);
    this.registerCollection("questContentErrors", contentErrors.quests);
  }

  filterDuplicateContent(entries, label, errors) {
    const seen = new Set();
    const valid = [];
    for (const entry of entries) {
      const id = entry?.id;
      if (typeof id !== "string" || !id.trim()) {
        this.recordContentError(errors, entry, "Missing or invalid content ID.");
        continue;
      }
      if (seen.has(id)) {
        this.recordContentError(errors, entry, `Duplicate ${label} ID "${id}".`);
        continue;
      }
      seen.add(id);
      valid.push(entry);
    }
    return valid;
  }

  recordContentError(errors, definition, message) {
    errors.push({
      contentId: typeof definition?.id === "string" ? definition.id : null,
      source: definition?.source ?? null,
      message,
    });
  }
  validateInfluences(definitions) {
    this.validateIdCollection("influences", definitions);
    const attributeIds = new Set([
      "strength",
      "endurance",
      "intelligence",
      "perception",
      "charisma",
      "self_control",
    ]);

    for (const definition of definitions) {
      if (
        !/^[a-z][a-z0-9_]*$/.test(definition.id) ||
        typeof definition.name !== "string" ||
        !definition.name.trim() ||
        !Number.isFinite(definition.maximumIntensity) ||
        definition.maximumIntensity <= 0 ||
        !Number.isFinite(definition.activeThreshold) ||
        definition.activeThreshold < 0 ||
        definition.activeThreshold >= definition.maximumIntensity ||
        (definition.icon !== undefined && typeof definition.icon !== "string") ||
        (definition.description !== undefined &&
          typeof definition.description !== "string") ||
        !Array.isArray(definition.severityLabels) ||
        !Array.isArray(definition.checkModifiers)
      ) {
        throw new Error(`Influence "${definition.id}" has invalid metadata.`);
      }

      let previousMinimum = -1;
      for (const severity of definition.severityLabels) {
        if (
          !isRecord(severity) ||
          !Number.isFinite(severity.minimum) ||
          severity.minimum < 0 ||
          severity.minimum > definition.maximumIntensity ||
          severity.minimum <= previousMinimum ||
          typeof severity.label !== "string" ||
          !severity.label.trim()
        ) {
          throw new Error(`Influence "${definition.id}" has invalid severity labels.`);
        }
        previousMinimum = severity.minimum;
      }

      for (const modifier of definition.checkModifiers) {
        if (
          !isRecord(modifier) ||
          !Number.isFinite(modifier.valuePerIntensity) ||
          !Array.isArray(modifier.contexts ?? []) ||
          (modifier.contexts ?? []).some(
            (context) => typeof context !== "string" || !/^[a-z][a-z0-9_]*$/.test(context),
          ) ||
          !Array.isArray(modifier.attributeIds ?? []) ||
          (modifier.attributeIds ?? []).some(
            (id) => !attributeIds.has(id),
          ) ||
          !Array.isArray(modifier.skillIds ?? []) ||
          (modifier.skillIds ?? []).some(
            (id) => typeof id !== "string" || !/^[a-z][a-z0-9_]*$/.test(id),
          ) ||
          (!(modifier.contexts?.length) &&
            !(modifier.attributeIds?.length) &&
            !(modifier.skillIds?.length))
        ) {
          throw new Error(`Influence "${definition.id}" has an invalid check modifier.`);
        }
      }
    }
  }

  validatePortraits(definitions) {
    this.validateIdCollection("portraits", definitions);
    let fallbackCount = 0;
    for (const definition of definitions) {
      const isFallback = definition.fallback === true;
      if (isFallback) fallbackCount += 1;
      if (
        !/^[a-z][a-z0-9_]*$/.test(definition.id) ||
        !Number.isFinite(definition.priority ?? 0) ||
        (definition.appearanceProfile !== undefined &&
          (typeof definition.appearanceProfile !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(definition.appearanceProfile))) ||
        (definition.image !== null &&
          (typeof definition.image !== "string" ||
            !definition.image.startsWith("assets/portraits/") ||
            definition.image.includes("..") ||
            definition.image.includes("\\"))) ||
        (definition.image === null && !isFallback) ||
        (definition.characteristics !== undefined &&
          (!isRecord(definition.characteristics) ||
            Object.values(definition.characteristics).some(
              (value) =>
                !["string", "number", "boolean"].includes(typeof value),
            ))) ||
        (definition.flags !== undefined &&
          (!isRecord(definition.flags) ||
            Object.values(definition.flags).some(
              (value) => typeof value !== "boolean",
            )))
      ) {
        throw new Error(`Portrait "${definition.id}" has invalid metadata.`);
      }
    }
    if (fallbackCount > 1) {
      throw new Error("Portrait definitions may include only one fallback.");
    }
  }

  validateRelationshipRules(rules) {
    const validateScale = (scale, name) => {
      if (
        !isRecord(scale) ||
        !Number.isFinite(scale.minimum) ||
        !Number.isFinite(scale.maximum) ||
        scale.minimum >= scale.maximum
      ) {
        throw new Error(`The ${name} scale contains invalid limits.`);
      }
    };
    validateScale(rules.relationshipScale, "relationship");
    validateScale(rules.personalityScale, "personality");

    for (const [name, entries] of [
      ["relationship metrics", rules.metrics],
      ["relationship statuses", rules.statuses],
    ]) {
      if (!Array.isArray(entries) || entries.length === 0) {
        throw new Error(`The ${name} configuration must be a non-empty array.`);
      }
      this.validateIdCollection(name, entries);
      if (entries.some((entry) => typeof entry.label !== "string" || !entry.label.trim())) {
        throw new Error(`The ${name} configuration contains an invalid label.`);
      }
    }

    if (
      !Array.isArray(rules.personalityTraits) ||
      rules.personalityTraits.length === 0 ||
      rules.personalityTraits.some(
        (trait) => typeof trait !== "string" || !/^[a-z][a-z0-9_]*$/.test(trait),
      ) ||
      new Set(rules.personalityTraits).size !== rules.personalityTraits.length
    ) {
      throw new Error("The personality trait configuration is invalid.");
    }

    const requiredMetrics = [
      "trust",
      "affinity",
      "respect",
      "attraction",
    ];
    const requiredStatuses = [
      "stranger",
      "acquaintance",
      "friend",
      "close_friend",
      "romantic_interest",
      "partner",
      "colleague",
      "rival",
      "enemy",
    ];
    const requiredTraits = [
      "confidence",
      "sociability",
      "patience",
      "impulsiveness",
      "honesty",
      "ambition",
      "empathy",
    ];
    for (const [label, required, configured] of [
      ["relationship metric", requiredMetrics, rules.metrics.map(({ id }) => id)],
      ["relationship status", requiredStatuses, rules.statuses.map(({ id }) => id)],
      ["personality trait", requiredTraits, rules.personalityTraits],
    ]) {
      if (required.some((id) => !configured.includes(id))) {
        throw new Error(`The ${label} configuration is missing required values.`);
      }
    }
  }

  validatePresenceRules(rules) {
    if (
      !isRecord(rules) ||
      !Number.isFinite(rules.maximumContextualAdjustment) ||
      rules.maximumContextualAdjustment < 0 ||
      rules.maximumContextualAdjustment > 100 ||
      !Array.isArray(rules.interactionStatuses) ||
      !["available", "busy", "unavailable", "unknown"].every((status) =>
        rules.interactionStatuses.includes(status),
      ) ||
      rules.interactionStatuses.some(
        (status) => typeof status !== "string" || !/^[a-z][a-z0-9_]*$/.test(status),
      ) ||
      new Set(rules.interactionStatuses).size !== rules.interactionStatuses.length
    ) {
      throw new Error("The NPC presence rules contain invalid configuration.");
    }
  }

  validateNpcDefinitions(definitions) {
    if (!Array.isArray(definitions)) {
      return {
        definitions: [],
        errors: [{ npcId: null, message: "NPC content must be an array." }],
      };
    }

    const locationIds = new Set(
      this.getCollection("locations").map((location) => location.id),
    );
    const rules = this.getCollection("relationshipRules");
    const metricIds = new Set(rules.metrics.map((metric) => metric.id));
    const statusIds = new Set(rules.statuses.map((status) => status.id));
    if (
      rules.feedback !== undefined &&
      (!isRecord(rules.feedback) ||
        !Number.isFinite(rules.feedback.minimumChange) ||
        rules.feedback.minimumChange <= 0 ||
        typeof rules.feedback.positive !== "string" ||
        !rules.feedback.positive.includes("{name}") ||
        typeof rules.feedback.negative !== "string" ||
        !rules.feedback.negative.includes("{name}"))
    ) {
      throw new Error("Relationship feedback thresholds or messages are invalid.");
    }
    const traitIds = new Set(rules.personalityTraits);
    const presenceConfiguration = this.getCollection("presenceRules");
    const attributeIds = new Set([
      "strength",
      "endurance",
      "intelligence",
      "perception",
      "charisma",
      "self_control",
    ]);
    const validDefinitions = [];
    const errors = [];
    const seenIds = new Set();

    for (const definition of definitions) {
      const npcId = typeof definition?.id === "string" ? definition.id : null;
      if (npcId && seenIds.has(npcId)) {
        errors.push({
          npcId,
          message: `Duplicate NPC ID "${npcId}".`,
        });
        continue;
      }
      if (npcId) {
        seenIds.add(npcId);
      }

      try {
        this.validateNpcDefinition(definition, {
          locationIds,
          metricIds,
          statusIds,
          traitIds,
          attributeIds,
          rules,
          presenceConfiguration,
        });
        validDefinitions.push(definition);
      } catch (error) {
        errors.push({
          npcId,
          source: definition?.source ?? null,
          message: error.message,
        });
      }
    }

    return { definitions: validDefinitions, errors };
  }

  validateQuestDefinitions(definitions, npcs) {
    if (!Array.isArray(definitions)) {
      throw new Error("Quest content must be an array.");
    }
    const categories = new Set(
      this.getCollection("questCategories").map((category) => category.id),
    );
    const npcIds = new Set(npcs.map((npc) => npc.id));
    const locationIds = new Set(
      this.getCollection("locations").map((location) => location.id),
    );
    const sceneIds = new Set(this.getCollection("scenes").map((scene) => scene.id));
    const evaluator = new ConditionEvaluator();
    const seenQuestIds = new Set();
    const validDefinitions = [];
    const errors = [];
    const validateConditions = (conditions, label, allowEmpty = true) => {
      if (
        !Array.isArray(conditions) ||
        (!allowEmpty && conditions.length === 0)
      ) {
        throw new Error(`${label} must be a${allowEmpty ? "n" : " non-empty"} array.`);
      }
      for (const condition of conditions) evaluator.validate(condition);
    };
    const validateEffects = (effects, label) => {
      if (!Array.isArray(effects)) {
        throw new Error(`${label} must be an array.`);
      }
      for (const effect of effects) {
        EffectManager.validateDefinition(
          effect,
          this.getRelationshipMetricIds(),
          this.getCollection("influences"),
        );
        if (
          ["relationship", "relationship_modifier"].includes(effect.type) &&
          !npcIds.has(effect.target.characterId)
        ) {
          throw new Error(
            `${label} reference an unknown NPC "${effect.target.characterId}".`,
          );
        }
      }
    };
    const validateEventType = (eventType, label) => {
      if (
        typeof eventType !== "string" ||
        !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(eventType)
      ) {
        throw new Error(`${label} has an invalid event type.`);
      }
    };
    const validatePayloadPath = (path, label) => {
      if (
        typeof path !== "string" ||
        !path.split(".").every(
          (segment) =>
            /^[a-zA-Z0-9_]+$/.test(segment) &&
            !["__proto__", "prototype", "constructor"].includes(segment),
        )
      ) {
        throw new Error(`${label} has an invalid payload path.`);
      }
    };
    const validateMatch = (match, label) => {
      if (!isRecord(match)) {
        throw new Error(`${label} must be an object.`);
      }
      const referenceCollections = {
        npcId: { ids: npcIds, label: "NPC", allowWildcard: true },
        locationId: { ids: locationIds, label: "location", allowWildcard: false },
      };
      for (const [path, value] of Object.entries(match)) {
        validatePayloadPath(path, label);
        const reference = referenceCollections[path];
        if (reference) {
          if (
            typeof value !== "string" ||
            (!reference.allowWildcard || value !== "*") &&
              !reference.ids.has(value)
          ) {
            throw new Error(
              `${label} references an unknown ${reference.label} "${String(value)}".`,
            );
          }
          continue;
        }
        if (isRecord(value)) {
          validateMatch(value, label);
        } else if (
          !["string", "number", "boolean"].includes(typeof value) ||
          (typeof value === "number" && !Number.isFinite(value))
        ) {
          throw new Error(`${label} contains an invalid comparison value.`);
        }
      }
    };

    for (const definition of definitions) {
      const questId = typeof definition?.id === "string" ? definition.id : null;
      try {
      if (questId && seenQuestIds.has(questId)) {
        throw new Error(`Quest content contains duplicate ID "${questId}".`);
      }
      if (questId) seenQuestIds.add(questId);
      if (!isRecord(definition)) {
        throw new Error("Quest content contains an invalid definition.");
      }
      if (
        typeof questId !== "string" ||
        !/^[a-z][a-z0-9_]*$/.test(questId) ||
        typeof definition.title !== "string" ||
        !definition.title.trim() ||
        typeof definition.description !== "string" ||
        !definition.description.trim() ||
        !categories.has(definition.category) ||
        !Number.isInteger(definition.priority) ||
        definition.priority < 0 ||
        !Array.isArray(definition.objectives) ||
        !Array.isArray(definition.stages) ||
        definition.stages.length === 0 ||
        typeof (definition.allowAbandon ?? false) !== "boolean"
      ) {
        throw new Error(`Quest "${questId ?? "unknown"}" has invalid metadata.`);
      }
      if (
        (definition.startTriggers !== undefined &&
          !Array.isArray(definition.startTriggers)) ||
        (definition.tags !== undefined &&
          (!Array.isArray(definition.tags) ||
            definition.tags.some(
              (tag) =>
                typeof tag !== "string" ||
                !/^[a-z][a-z0-9_-]*$/.test(tag),
            ) ||
            new Set(definition.tags).size !== definition.tags.length))
      ) {
        throw new Error(`Quest "${questId}" has invalid trigger or tag lists.`);
      }
      validateConditions(
        definition.startingConditions ?? [],
        `Quest "${questId}" starting conditions`,
      );
      validateConditions(
        definition.completionConditions ?? [],
        `Quest "${questId}" completion conditions`,
      );
      validateConditions(
        definition.failureConditions ?? [],
        `Quest "${questId}" failure conditions`,
      );
      for (const trigger of definition.startTriggers ?? []) {
        if (!isRecord(trigger)) {
          throw new Error(`Quest "${questId}" has an invalid start trigger.`);
        }
        validateEventType(trigger.eventType, `Quest "${questId}" start trigger`);
        validateMatch(trigger.match ?? {}, `Quest "${questId}" start trigger`);
      }
      if (definition.deadline !== undefined) {
        const deadline = definition.deadline;
        const validDuration =
          isRecord(deadline) &&
          Number.isInteger(deadline.durationPeriods) &&
          deadline.durationPeriods > 0;
        const validDate =
          isRecord(deadline) &&
          isRecord(deadline.date) &&
          Number.isInteger(deadline.date.year) &&
          deadline.date.year >= 1 &&
          TimeManager.SEASONS.includes(deadline.date.season) &&
          Number.isInteger(deadline.date.dayOfSeason) &&
          deadline.date.dayOfSeason >= 1 &&
          deadline.date.dayOfSeason <= TimeManager.DAYS_PER_SEASON &&
          Number.isInteger(deadline.periodIndex) &&
          deadline.periodIndex >= 0 &&
          deadline.periodIndex < TimeManager.PERIODS.length;
        if (
          validDuration === validDate ||
          (deadline.pauseWhileSuspended !== undefined &&
            typeof deadline.pauseWhileSuspended !== "boolean")
        ) {
          throw new Error(`Quest "${questId}" has an invalid deadline.`);
        }
        if (validDate) {
          new TimeManager(
            { date: deadline.date },
            this.getCollection("time"),
          );
        }
      }

      const objectiveIds = new Set();
      for (const objective of definition.objectives) {
        if (
          !isRecord(objective) ||
          typeof objective.id !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(objective.id) ||
          objectiveIds.has(objective.id) ||
          typeof objective.title !== "string" ||
          !objective.title.trim() ||
          typeof objective.description !== "string" ||
          !objective.description.trim() ||
          typeof objective.stageId !== "string" ||
          (objective.type !== undefined &&
            !["event", "condition"].includes(objective.type)) ||
          (objective.optional !== undefined &&
            typeof objective.optional !== "boolean") ||
          (objective.hidden !== undefined &&
            typeof objective.hidden !== "boolean") ||
          (objective.requiredCount !== undefined &&
            (!Number.isInteger(objective.requiredCount) ||
              objective.requiredCount < 1)) ||
          (objective.progressPerEvent !== undefined &&
            (!Number.isInteger(objective.progressPerEvent) ||
              objective.progressPerEvent < 1)) ||
          (objective.match !== undefined && !isRecord(objective.match))
        ) {
          throw new Error(`Quest "${questId}" contains an invalid objective.`);
        }
        objectiveIds.add(objective.id);
        const objectiveType =
          objective.type ?? (objective.eventType ? "event" : "condition");
        if (objectiveType === "event") {
          validateEventType(objective.eventType, `Objective "${objective.id}"`);
          validateMatch(
            objective.match ?? {},
            `Objective "${objective.id}" event match`,
          );
        } else if (!isRecord(objective.condition)) {
          throw new Error(`Condition objective "${objective.id}" requires a condition.`);
        } else {
          evaluator.validate(objective.condition);
        }
        validateConditions(
          objective.conditions ?? [],
          `Objective "${objective.id}" conditions`,
        );
        if (objective.hidden) {
          validateConditions(
            objective.revealWhen ?? [],
            `Hidden objective "${objective.id}" reveal conditions`,
            false,
          );
        }
        if (objective.recordDecision !== undefined) {
          const decision = objective.recordDecision;
          if (
            !isRecord(decision) ||
            typeof decision.key !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(decision.key) ||
            typeof decision.from !== "string" ||
            !/^[a-zA-Z0-9_.]+$/.test(decision.from)
          ) {
            throw new Error(`Objective "${objective.id}" has an invalid decision mapping.`);
          }
          validatePayloadPath(
            decision.from,
            `Objective "${objective.id}" decision mapping`,
          );
        }
        if (objective.setVariable !== undefined) {
          const variable = objective.setVariable;
          if (
            !isRecord(variable) ||
            typeof variable.key !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(variable.key) ||
            (variable.from !== undefined) ===
            Object.hasOwn(variable, "value") ||
            (variable.from !== undefined &&
              typeof variable.from !== "string") ||
            (Object.hasOwn(variable, "value") &&
              !["string", "number", "boolean"].includes(
                typeof variable.value,
              ))
          ) {
            throw new Error(`Objective "${objective.id}" has an invalid variable mapping.`);
          }
          if (variable.from !== undefined) {
            validatePayloadPath(
              variable.from,
              `Objective "${objective.id}" variable mapping`,
            );
          }
        }
      }

      const stageIds = new Set();
      const assignedObjectives = new Set();
      for (const stage of definition.stages) {
        if (
          !isRecord(stage) ||
          typeof stage.id !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(stage.id) ||
          stageIds.has(stage.id) ||
          typeof stage.title !== "string" ||
          !stage.title.trim() ||
          !Array.isArray(stage.objectiveIds) ||
          (stage.branches !== undefined &&
            !Array.isArray(stage.branches)) ||
          (stage.triggers !== undefined &&
            !Array.isArray(stage.triggers)) ||
          (stage.unlockQuestIds !== undefined &&
            (!Array.isArray(stage.unlockQuestIds) ||
              stage.unlockQuestIds.some(
                (id) =>
                  typeof id !== "string" ||
                  !/^[a-z][a-z0-9_]*$/.test(id),
              ) ||
              new Set(stage.unlockQuestIds).size !==
              stage.unlockQuestIds.length)) ||
          (stage.objectiveMode !== undefined &&
            !["independent", "sequential"].includes(stage.objectiveMode)) ||
          (stage.nextStageId !== undefined &&
            (typeof stage.nextStageId !== "string" ||
              !/^[a-z][a-z0-9_]*$/.test(stage.nextStageId)))
        ) {
          throw new Error(`Quest "${questId}" contains an invalid stage.`);
        }
        stageIds.add(stage.id);
        for (const objectiveId of stage.objectiveIds) {
          if (
            !objectiveIds.has(objectiveId) ||
            assignedObjectives.has(objectiveId)
          ) {
            throw new Error(
              `Quest "${questId}" has an unknown or multiply assigned objective.`,
            );
          }
          assignedObjectives.add(objectiveId);
          if (
            definition.objectives.find(
              (objective) => objective.id === objectiveId,
            ).stageId !== stage.id
          ) {
            throw new Error(
              `Objective "${objectiveId}" has an inconsistent stage reference.`,
            );
          }
        }
        const branchIds = new Set();
        for (const branch of stage.branches ?? []) {
          if (
            !isRecord(branch) ||
            typeof branch.id !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(branch.id) ||
            branchIds.has(branch.id) ||
            typeof branch.nextStageId !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(branch.nextStageId)
          ) {
            throw new Error(`Stage "${stage.id}" has an invalid branch.`);
          }
          branchIds.add(branch.id);
          validateConditions(
            branch.conditions ?? [],
            `Branch "${branch.id}" conditions`,
            false,
          );
        }
        validateEffects(stage.effects ?? [], `Stage "${stage.id}" effects`);
        for (const trigger of stage.triggers ?? []) {
          if (trigger?.type === "scene") {
            if (!sceneIds.has(trigger.sceneId)) {
              throw new Error(`Stage "${stage.id}" references an unknown scene.`);
            }
          } else {
            throw new Error(`Stage "${stage.id}" has an invalid trigger.`);
          }
        }
      }
      if (
        assignedObjectives.size !== objectiveIds.size ||
        (definition.startStageId !== undefined &&
          !stageIds.has(definition.startStageId))
      ) {
        throw new Error(`Quest "${questId}" has incomplete stage references.`);
      }
      for (const stage of definition.stages) {
        if (
          (stage.nextStageId && !stageIds.has(stage.nextStageId)) ||
          (stage.branches ?? []).some(
            (branch) => !stageIds.has(branch.nextStageId),
          )
        ) {
          throw new Error(`Stage "${stage.id}" points to an unknown stage.`);
        }
      }
      for (const [field, ids, label] of [
        ["associatedNpcIds", npcIds, "NPC"],
        ["associatedLocations", locationIds, "location"],
      ]) {
        const entries = definition[field] ?? [];
        if (
          !Array.isArray(entries) ||
          entries.some((id) => !ids.has(id)) ||
          new Set(entries).size !== entries.length
        ) {
          throw new Error(`Quest "${questId}" has invalid associated ${label}s.`);
        }
      }
      validateEffects(definition.rewards ?? [], `Quest "${questId}" rewards`);
      validateEffects(
        definition.consequences ?? [],
        `Quest "${questId}" consequences`,
      );
      validateEffects(
        definition.abandonConsequences ?? [],
        `Quest "${questId}" abandonment consequences`,
      );
      validDefinitions.push(definition);
      } catch (error) {
        errors.push({
          contentId: questId,
          source: definition?.source ?? null,
          message: error.message,
        });
      }
    }

    let questsWithValidLinks = validDefinitions;
    let invalidLinksFound = true;
    while (invalidLinksFound) {
      invalidLinksFound = false;
      const validQuestIds = new Set(
        questsWithValidLinks.map((definition) => definition.id),
      );
      const survivors = [];
      for (const definition of questsWithValidLinks) {
        const invalidUnlock = definition.stages
          .flatMap((stage) => stage.unlockQuestIds ?? [])
          .find((questId) => !validQuestIds.has(questId));
        if (invalidUnlock) {
          errors.push({
            contentId: definition.id,
            source: definition.source ?? null,
            message: `Quest references unknown or invalid quest "${invalidUnlock}".`,
          });
          invalidLinksFound = true;
        } else {
          survivors.push(definition);
        }
      }
      questsWithValidLinks = survivors;
    }
    return { definitions: questsWithValidLinks, errors };
  }

  validateNpcDefinition(definition, context) {
    const {
      locationIds,
      metricIds,
      statusIds,
      traitIds,
      attributeIds,
      rules,
      presenceConfiguration,
    } = context;
    if (
      !isRecord(definition) ||
      typeof definition.id !== "string" ||
      !/^[a-z][a-z0-9_]*$/.test(definition.id) ||
      !["firstName", "lastName", "gender", "occupation", "description"].every(
        (field) =>
          typeof definition[field] === "string" &&
          definition[field].trim().length > 0,
      ) ||
      !Number.isInteger(definition.age) ||
      definition.age < 1
    ) {
      throw new Error("NPC identity fields are incomplete or invalid.");
    }

    if (
      typeof definition.residenceId !== "string" ||
      !locationIds.has(definition.residenceId)
    ) {
      throw new Error(`NPC "${definition.id}" references an unknown residence.`);
    }
    if (
      definition.workplaceId !== undefined &&
      (typeof definition.workplaceId !== "string" ||
        !locationIds.has(definition.workplaceId))
    ) {
      throw new Error(`NPC "${definition.id}" references an unknown workplace.`);
    }
    if (
      !isRecord(definition.personality) ||
      Object.keys(definition.personality).length === 0
    ) {
      throw new Error(`NPC "${definition.id}" needs independent personality traits.`);
    }
    for (const [trait, value] of Object.entries(definition.personality)) {
      if (
        !traitIds.has(trait) ||
        !Number.isFinite(value) ||
        value < rules.personalityScale.minimum ||
        value > rules.personalityScale.maximum
      ) {
        throw new Error(`NPC "${definition.id}" has an invalid personality trait "${trait}".`);
      }
    }

    this.validateNpcNumericMap(
      definition.initialAttributes ?? {},
      attributeIds,
      `attributes for NPC "${definition.id}"`,
    );
    this.validateNpcNumericMap(
      definition.initialSkills ?? {},
      null,
      `skills for NPC "${definition.id}"`,
    );
    this.validateNpcNumericMap(
      definition.initialRelationships ?? {},
      metricIds,
      `relationships for NPC "${definition.id}"`,
      rules.relationshipScale,
    );

    const initialStatuses = definition.initialStatuses ?? [];
    if (
      !Array.isArray(initialStatuses) ||
      initialStatuses.some((status) => !statusIds.has(status)) ||
      new Set(initialStatuses).size !== initialStatuses.length
    ) {
      throw new Error(`NPC "${definition.id}" has invalid initial relationship statuses.`);
    }
    if (
      !isRecord(definition.availability ?? {}) ||
      (definition.tags !== undefined &&
        (!Array.isArray(definition.tags) ||
          definition.tags.some((tag) => typeof tag !== "string" || !tag.trim()) ||
          new Set(definition.tags).size !== definition.tags.length)) ||
      (definition.initialEmploymentStatus !== undefined &&
        (typeof definition.initialEmploymentStatus !== "string" ||
          !definition.initialEmploymentStatus.trim())) ||
      (definition.initiallyKnown !== undefined &&
        typeof definition.initiallyKnown !== "boolean") ||
      (definition.portraits !== undefined &&
        (!isRecord(definition.portraits) ||
          (definition.portraits.card !== undefined &&
            (typeof definition.portraits.card !== "string" ||
              !(
                /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(definition.portraits.card) &&
                definition.portraits.card.length <= 11 * 1024 * 1024
              ) && !(
                definition.portraits.card.startsWith("assets/characters/") &&
                !definition.portraits.card.includes("..") &&
                !definition.portraits.card.includes("\\") &&
                /\.(png|jpe?g|webp)$/i.test(definition.portraits.card)
              ))) ||
          Object.keys(definition.portraits).some((key) => key !== "card")))
    ) {
      throw new Error(`NPC "${definition.id}" has invalid availability, tags, portrait, or visibility.`);
    }
    if (definition.presence !== undefined) {
      this.validateNpcPresence(definition.id, definition.presence, {
        locationIds,
        traitIds,
        metricIds,
        rules,
        presenceConfiguration,
      });
    }
  }

  validateNpcPresence(npcId, presence, context) {
    const {
      locationIds,
      traitIds,
      metricIds,
      rules,
      presenceConfiguration,
    } = context;
    if (!isRecord(presence) || !isRecord(presence.locations)) {
      throw new Error(`NPC "${npcId}" has invalid presence configuration.`);
    }
    const statusIds = new Set(presenceConfiguration.interactionStatuses);
    const validateAdjustmentMap = (map, allowedIds, label) => {
      if (!isRecord(map ?? {})) {
        throw new Error(`NPC "${npcId}" has invalid ${label}.`);
      }
      for (const [id, value] of Object.entries(map ?? {})) {
        if (!allowedIds.has(id) || !Number.isFinite(value) || value < -100 || value > 100) {
          throw new Error(`NPC "${npcId}" has an invalid ${label} value for "${id}".`);
        }
      }
    };
    const validateFactorMap = (map, allowedIds, scale, label) => {
      if (!isRecord(map ?? {})) {
        throw new Error(`NPC "${npcId}" has invalid ${label}.`);
      }
      for (const [id, factor] of Object.entries(map ?? {})) {
        if (
          !allowedIds.has(id) ||
          !isRecord(factor) ||
          !Number.isFinite(factor.factor) ||
          (factor.reference !== undefined &&
            (!Number.isFinite(factor.reference) ||
              factor.reference < scale.minimum ||
              factor.reference > scale.maximum))
        ) {
          throw new Error(`NPC "${npcId}" has an invalid ${label} modifier for "${id}".`);
        }
      }
    };

    for (const [locationId, configuration] of Object.entries(presence.locations)) {
      if (
        !locationIds.has(locationId) ||
        !isRecord(configuration) ||
        !Number.isFinite(configuration.baseChance) ||
        configuration.baseChance < 0 ||
        configuration.baseChance > 100 ||
        (configuration.guaranteed !== undefined &&
          typeof configuration.guaranteed !== "boolean") ||
        (configuration.forbidden !== undefined &&
          typeof configuration.forbidden !== "boolean") ||
        (configuration.guaranteed === true &&
          configuration.forbidden === true) ||
        (configuration.interactionAvailability !== undefined &&
          !statusIds.has(configuration.interactionAvailability)) ||
        (configuration.activityLabel !== undefined &&
          (typeof configuration.activityLabel !== "string" ||
            !configuration.activityLabel.trim()))
      ) {
        throw new Error(`NPC "${npcId}" has invalid presence for location "${locationId}".`);
      }

      validateAdjustmentMap(
        configuration.periodModifiers,
        new Set(TimeManager.PERIODS),
        "period modifiers",
      );
      validateAdjustmentMap(
        configuration.weekdayModifiers,
        new Set(TimeManager.WEEKDAYS),
        "weekday modifiers",
      );
      validateFactorMap(
        configuration.personalityModifiers,
        traitIds,
        rules.personalityScale,
        "personality",
      );
      validateFactorMap(
        configuration.relationshipModifiers,
        metricIds,
        rules.relationshipScale,
        "relationship",
      );

      const conditions = configuration.conditions ?? [];
      if (!Array.isArray(conditions)) {
        throw new Error(`NPC "${npcId}" has invalid presence conditions.`);
      }
      for (const condition of conditions) {
        if (
          !isRecord(condition) ||
          !["storyFlag", "npcFlag"].includes(condition.type) ||
          typeof condition.flagId !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(condition.flagId) ||
          typeof condition.equals !== "boolean" ||
          (condition.chanceAdjustment !== undefined &&
            (!Number.isFinite(condition.chanceAdjustment) ||
              condition.chanceAdjustment < -100 ||
              condition.chanceAdjustment > 100)) ||
          (condition.presence !== undefined &&
            !["guaranteed", "forbidden"].includes(condition.presence)) ||
          (condition.interactionAvailability !== undefined &&
            !statusIds.has(condition.interactionAvailability))
        ) {
          throw new Error(`NPC "${npcId}" has an invalid presence condition.`);
        }
      }
    }
  }

  validateNpcNumericMap(values, allowedIds, label, scale = { minimum: 0, maximum: 100 }) {
    if (!isRecord(values)) {
      throw new Error(`The ${label} must be an object.`);
    }
    for (const [id, value] of Object.entries(values)) {
      if (
        (allowedIds && !allowedIds.has(id)) ||
        (allowedIds === null && !/^[a-z][a-z0-9_]*$/.test(id)) ||
        !Number.isFinite(value) ||
        value < scale.minimum ||
        value > scale.maximum
      ) {
        throw new Error(`The ${label} contain an invalid value for "${id}".`);
      }
    }
  }

  validateIdCollection(name, entries) {
    if (!Array.isArray(entries)) {
      throw new Error(`The ${name} content must be an array.`);
    }

    const ids = new Set();
    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.id !== "string" ||
        entry.id.length === 0 ||
        ids.has(entry.id)
      ) {
        throw new Error(`The ${name} content contains a missing or duplicate ID.`);
      }
      ids.add(entry.id);
    }
  }

  validateTimeConfiguration(configuration) {
    if (
      !Number.isInteger(configuration.periodDurationMinutes) ||
      configuration.periodDurationMinutes <= 0 ||
      !Number.isInteger(configuration.travelDurationMinutes) ||
      configuration.travelDurationMinutes < 0
    ) {
      throw new Error("The time configuration contains invalid values.");
    }
  }

  validateD100Rules(rules) {
    const {
      minimumTarget,
      maximumTarget,
      criticalSuccessMaximum,
      criticalFailureMinimum,
    } = rules;
    if (
      !Number.isInteger(minimumTarget) ||
      minimumTarget < 1 ||
      minimumTarget > 100 ||
      !Number.isInteger(maximumTarget) ||
      maximumTarget < 1 ||
      maximumTarget > 100 ||
      minimumTarget > maximumTarget ||
      !Number.isInteger(criticalSuccessMaximum) ||
      criticalSuccessMaximum < 1 ||
      criticalSuccessMaximum > 100 ||
      !Number.isInteger(criticalFailureMinimum) ||
      criticalFailureMinimum < 1 ||
      criticalFailureMinimum > 100 ||
      criticalSuccessMaximum >= criticalFailureMinimum
    ) {
      throw new Error("The D100 configuration contains invalid values.");
    }
  }

  validateActivityReferences(activities) {
    const locationIds = new Set(
      this.getCollection("locations").map((location) => location.id),
    );
    const sceneIds = new Set(
      this.getCollection("scenes").map((scene) => scene.id),
    );
    const validSubActivities = [];
    const subActivityErrors = [];
    const validId = (value) =>
      typeof value === "string" && /^[a-z][a-z0-9_]*$/.test(value);
    const validateActivityText = (definition, label) => {
      if (
        !validId(definition?.id) ||
        typeof definition.name !== "string" ||
        !definition.name.trim() ||
        typeof definition.description !== "string" ||
        !definition.description.trim()
      ) {
        throw new Error(`${label} "${definition?.id ?? "unknown"}" has invalid required metadata.`);
      }
    };
    const validateOptionalScene = (definition, label) => {
      if (
        definition.sceneId !== undefined &&
        (typeof definition.sceneId !== "string" || !sceneIds.has(definition.sceneId))
      ) {
        throw new Error(
          `${label} "${definition.id}" references unknown scene "${definition.sceneId}".`,
        );
      }
    };
    const validateOptionalImage = (definition, label) => {
      if (
        definition.image !== undefined &&
        (typeof definition.image !== "string" ||
          (!isEmbeddedImageDataUrl(definition.image) && !definition.image.startsWith("assets/activities/")) ||
          definition.image.includes("..") ||
          definition.image.includes("\\") ||
          (!isEmbeddedImageDataUrl(definition.image) && !/\.(svg|png|jpe?g|webp)$/i.test(definition.image)))
      ) {
        throw new Error(`${label} "${definition.id}" has an invalid image path.`);
      }
    };

    for (const subActivity of activities.subActivities) {
      try {
        validateActivityText(subActivity, "Sub-activity");
        if (
          (subActivity.durationMinutes !== undefined &&
            (!Number.isInteger(subActivity.durationMinutes) ||
              subActivity.durationMinutes < 0)) ||
          (subActivity.moneyCost !== undefined &&
            (!Number.isFinite(subActivity.moneyCost) || subActivity.moneyCost < 0)) ||
          (subActivity.moneyReward !== undefined &&
            (!Number.isFinite(subActivity.moneyReward) || subActivity.moneyReward < 0))
        ) {
          throw new Error(`Sub-activity "${subActivity.id}" has invalid duration or money values.`);
        }

        this.validateAvailability(subActivity.availability, subActivity.id);
        this.validateRequirements(subActivity.requirements ?? {}, subActivity.id);
        validateOptionalScene(subActivity, "Sub-activity");
        validateOptionalImage(subActivity, "Sub-activity");
        if (!Array.isArray(subActivity.effects)) {
          throw new Error(`Sub-activity "${subActivity.id}" effects must be an array.`);
        }
        for (const effect of subActivity.effects) {
          EffectManager.validateDefinition(
            effect,
            this.getRelationshipMetricIds(),
            this.getCollection("influences"),
          );
        }
        this.validateEffectReferences(
          subActivity.effects,
          `Sub-activity "${subActivity.id}"`,
        );
        validSubActivities.push(subActivity);
      } catch (error) {
        subActivityErrors.push({
          contentId: subActivity?.id ?? null,
          source: subActivity?.source ?? null,
          message: error.message,
        });
      }
    }

    const validSubActivityIds = new Set(
      validSubActivities.map((entry) => entry.id),
    );
    const mainActivityErrors = [];
    const validMainActivities = [];

    for (const activity of activities.mainActivities) {
      try {
        validateActivityText(activity, "Main activity");
        if (
          (activity.type !== undefined && activity.type !== "pass_time") ||
          (activity.locationId !== null && !locationIds.has(activity.locationId)) ||
          !Array.isArray(activity.subActivityIds) ||
          new Set(activity.subActivityIds).size !== activity.subActivityIds.length ||
          activity.subActivityIds.some((id) => !validId(id))
        ) {
          throw new Error(`Main activity "${activity.id}" has invalid content or references.`);
        }
        if (
          activity.type === "pass_time" &&
          (activity.locationId !== null || activity.subActivityIds.length > 0)
        ) {
          throw new Error(
            `Pass Time activity "${activity.id}" cannot have a location or sub-activities.`,
          );
        }
        this.validateAvailability(activity.availability, activity.id);
        for (const subActivityId of activity.subActivityIds) {
          if (!validSubActivityIds.has(subActivityId)) {
            throw new Error(
              `Main activity "${activity.id}" references unknown or invalid sub-activity "${subActivityId}".`,
            );
          }
        }
        this.validateRequirements(activity.requirements ?? {}, activity.id);
        validMainActivities.push(activity);
      } catch (error) {
        mainActivityErrors.push({
          contentId: activity?.id ?? null,
          source: activity?.source ?? null,
          message: error.message,
        });
      }
    }

    return {
      activities: {
        mainActivities: validMainActivities,
        subActivities: validSubActivities,
      },
      mainActivityErrors,
      subActivityErrors,
    };
  }

  validateAvailability(availability, ownerId) {
    if (availability === undefined) {
      return;
    }
    const dimensions = {
      days: TimeManager.WEEKDAYS,
      periods: TimeManager.PERIODS,
    };
    if (
      !isRecord(availability) ||
      Object.keys(availability).some(
        (key) => !Object.hasOwn(dimensions, key),
      )
    ) {
      throw new Error(`Activity "${ownerId}" has invalid availability.`);
    }

    for (const [dimension, allowedValues] of Object.entries(dimensions)) {
      const configuredValues = availability[dimension];
      if (configuredValues === undefined) {
        continue;
      }
      if (
        !Array.isArray(configuredValues) ||
        configuredValues.length === 0 ||
        (configuredValues.includes("*") && configuredValues.length !== 1) ||
        configuredValues.some(
          (value) => value !== "*" && !allowedValues.includes(value),
        )
      ) {
        throw new Error(
          `Activity "${ownerId}" has invalid ${dimension} availability.`,
        );
      }
    }
  }

  validateRequirements(requirements, ownerId) {
    const supportedRequirements = new Set([
      "minimumMoney",
      "requiredFlags",
      "requiredItems",
    ]);

    for (const [key, value] of Object.entries(requirements)) {
      if (!supportedRequirements.has(key)) {
        throw new Error(
          `Content "${ownerId}" uses unsupported requirement "${key}".`,
        );
      }
      if (
        key === "minimumMoney" &&
        (!Number.isFinite(value) || value < 0)
      ) {
        throw new Error(
          `Content "${ownerId}" has an invalid ${key} requirement.`,
        );
      }
      if (
        (key === "requiredFlags" || key === "requiredItems") &&
        (!Array.isArray(value) ||
          value.some((entry) => typeof entry !== "string"))
      ) {
        throw new Error(
          `Content "${ownerId}" has an invalid ${key} requirement.`,
        );
      }
    }
  }

  registerCollection(name, entries) {
    if (typeof name !== "string" || name.length === 0) {
      throw new Error("A content collection name is required.");
    }

    this.collections.set(name, entries);
  }

  getCollection(name) {
    if (!this.collections.has(name)) {
      throw new Error(`Unknown content collection: ${name}`);
    }

    return this.collections.get(name);
  }

  getById(collectionName, id) {
    const entries = this.getCollection(collectionName);
    if (!Array.isArray(entries)) {
      throw new Error(`Content collection "${collectionName}" is not an ID list.`);
    }

    const entry = entries.find((item) => item.id === id);
    if (!entry) {
      throw new Error(`Unknown content ID "${id}" in "${collectionName}".`);
    }

    return entry;
  }
}
