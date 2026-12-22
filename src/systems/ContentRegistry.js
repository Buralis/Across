import worldData from "../data/world.json" with { type: "json" };
import timeConfiguration from "../data/time.json" with { type: "json" };
import locations from "../data/locations.json" with { type: "json" };
import activities from "../data/activities.json" with { type: "json" };
import scenes from "../data/scenes.json" with { type: "json" };
import d100Rules from "../data/d100Rules.json" with { type: "json" };
import npcDefinitions from "../data/npcs.json" with { type: "json" };
import relationshipRules from "../data/relationshipRules.json" with { type: "json" };
import presenceRules from "../data/presenceRules.json" with { type: "json" };
import dialogueDefinitions from "../data/dialogues.json" with { type: "json" };
import questCategories from "../data/questCategories.json" with { type: "json" };
import questDefinitions from "../data/quests.json" with { type: "json" };
import influenceDefinitions from "../data/influences.json" with { type: "json" };
import portraitDefinitions from "../data/portraits.json" with { type: "json" };
import { ConditionEvaluator } from "./ConditionEvaluator.js";
import { EffectManager } from "../engine/EffectManager.js";
import { TimeManager } from "../engine/TimeManager.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class ContentRegistry {
  constructor() {
    this.collections = new Map();
  }

  validateScenes(sceneEntries) {
    this.validateIdCollection("scenes", sceneEntries);
    const sceneById = new Map(
      sceneEntries.map((scene) => [scene.id, scene]),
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
      if (
        !Array.isArray(scene.blocks) ||
        scene.blocks.length === 0 ||
        (scene.unavailableChoiceBehavior !== undefined &&
          !["hide", "disable"].includes(
            scene.unavailableChoiceBehavior,
          ))
      ) {
        throw new Error(`Scene "${scene.id}" has invalid scene metadata.`);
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
          if (block.action === "hide") {
            continue;
          }

          if (
            !["image", "video"].includes(block.mediaType) ||
            !this.isLocalSceneAssetPath(block.src)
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
              typeof block.autoplay !== "boolean")
          ) {
            throw new Error(
              `Media block "${block.id}" in scene "${scene.id}" has invalid options.`,
            );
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
              choice.text.length === 0 ||
              (!choice.check && !choice.destination)
            ) {
              throw new Error(
                `Choice block "${block.id}" has an invalid or duplicate choice.`,
              );
            }
            choiceIds.add(choice.id);
            if (choice.destination) {
              destinations.push(choice.destination);
            }
            if (choice.check) {
              this.validateCheckDefinition(choice.check, choice.id);
              destinations.push(
                choice.check.successNext,
                choice.check.failureNext,
              );
            }
            this.validateChoiceRequirements(
              choice.requirements ?? [],
              conditionEvaluator,
              choice.id,
            );
            this.validateSceneEffects(choice.effects ?? [], choice.id);
          }
        }

        if (block.type === "condition") {
          conditionEvaluator.validate(block.condition);
          destinations.push(block.trueNext, block.falseNext);
        }

        if (block.type === "check") {
          this.validateCheckDefinition(block.check, block.id);
          destinations.push(
            block.check.successNext,
            block.check.failureNext,
          );
          if (block.prompt !== undefined && typeof block.prompt !== "string") {
            throw new Error(`Check block "${block.id}" has invalid prompt text.`);
          }
        }

        if (block.type === "effect") {
          this.validateSceneEffects(block.effects ?? [], block.id);
        }

        if (
          block.type === "end" &&
          block.text !== undefined &&
          typeof block.text !== "string"
        ) {
          throw new Error(`End block "${block.id}" has invalid text.`);
        }

        if (block.type === "jump") {
          destinations.push(block.destination);
        }

        if (block.next !== undefined && block.next !== null) {
          destinations.push(block.next);
        }
      }

      for (const destination of destinations) {
        this.validateSceneDestination(scene, destination, sceneById);
      }
    }
  }

  validateChoiceRequirements(requirements, conditionEvaluator, choiceId) {
    if (!Array.isArray(requirements)) {
      throw new Error(`Choice "${choiceId}" requirements must be an array.`);
    }
    for (const requirement of requirements) {
      conditionEvaluator.validate(requirement);
    }
  }

  validateSceneEffects(effects, choiceId) {
    if (!Array.isArray(effects)) {
      throw new Error(`Choice "${choiceId}" effects must be an array.`);
    }

    for (const effect of effects) {
      if (effect?.type === "sceneVariable") {
        if (
          typeof effect.key !== "string" ||
          effect.key.length === 0 ||
          !["boolean", "string", "number"].includes(typeof effect.value) ||
          (typeof effect.value === "number" &&
            !Number.isFinite(effect.value))
        ) {
          throw new Error(`Choice "${choiceId}" contains an invalid scene variable.`);
        }
      } else {
        EffectManager.validateDefinition(
          effect,
          this.getRelationshipMetricIds(),
          this.collections.get("influences") ?? influenceDefinitions,
        );
      }
    }
  }

  getRelationshipMetricIds() {
    const rules = this.collections.get("relationshipRules") ?? relationshipRules;
    return new Set(rules.metrics.map((metric) => metric.id));
  }

  validateCheckDefinition(check, choiceId) {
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
      throw new Error(`Choice "${choiceId}" has an invalid D100 check.`);
    }
  }

  validateSceneDestination(sourceScene, destination, sceneById) {
    if (
      !destination ||
      typeof destination !== "object" ||
      Array.isArray(destination) ||
      (destination.sceneId !== undefined &&
        typeof destination.sceneId !== "string") ||
      (destination.blockId !== undefined &&
        typeof destination.blockId !== "string") ||
      (destination.sceneId === undefined &&
        destination.blockId === undefined)
    ) {
      throw new Error(
        `Scene "${sourceScene.id}" contains an invalid navigation destination.`,
      );
    }

    const targetSceneId = destination.sceneId ?? sourceScene.id;
    const targetScene = sceneById.get(targetSceneId);
    if (!targetScene) {
      throw new Error(
        `Scene "${sourceScene.id}" points to unknown scene "${targetSceneId}".`,
      );
    }

    const targetBlockId =
      destination.blockId ?? targetScene.startBlockId ?? targetScene.blocks[0].id;
    if (!targetScene.blocks.some((block) => block.id === targetBlockId)) {
      throw new Error(
        `Scene "${sourceScene.id}" points to unknown block "${targetBlockId}" in scene "${targetSceneId}".`,
      );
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

  async load({ additionalNpcs = [], additionalDialogues = [] } = {}) {
    this.registerCollection("world", worldData);
    this.registerCollection("time", timeConfiguration);
    this.registerCollection("locations", locations);
    this.registerCollection("activities", activities);
    this.registerCollection("scenes", scenes);
    this.registerCollection("d100Rules", d100Rules);
    this.registerCollection("relationshipRules", relationshipRules);
    this.registerCollection("presenceRules", presenceRules);
    this.registerCollection("questCategories", questCategories);
    this.registerCollection("influences", influenceDefinitions);
    this.registerCollection("portraits", portraitDefinitions);

    this.validateIdCollection("locations", this.getCollection("locations"));
    this.validateIdCollection(
      "main activities",
      this.getCollection("activities").mainActivities,
    );
    this.validateIdCollection(
      "sub-activities",
      this.getCollection("activities").subActivities,
    );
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
    const npcValidation = this.validateNpcDefinitions([
      ...npcDefinitions,
      ...additionalNpcs,
    ]);
    this.registerCollection("npcs", npcValidation.definitions);
    this.registerCollection("npcContentErrors", npcValidation.errors);
    const dialogueValidation = this.validateDialogueDefinitions(
      [...dialogueDefinitions, ...additionalDialogues],
      npcValidation.definitions,
      this.getCollection("scenes"),
    );
    this.registerCollection("dialogues", dialogueValidation.definitions);
    this.registerCollection("dialogueContentErrors", dialogueValidation.errors);
    this.registerCollection(
      "quests",
      this.validateQuestDefinitions(
        questDefinitions,
        npcValidation.definitions,
        dialogueValidation.definitions,
      ),
    );
    this.registerCollection("scenes", [
      ...this.getCollection("scenes"),
      ...dialogueValidation.definitions.map((dialogue) =>
        this.toDialogueScene(dialogue),
      ),
    ]);
    this.validateScenes(this.getCollection("scenes"));
    this.validateActivityReferences(this.getCollection("activities"));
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
          message: error.message,
        });
      }
    }

    return { definitions: validDefinitions, errors };
  }

  validateDialogueDefinitions(definitions, npcs, scenes) {
    if (!Array.isArray(definitions)) {
      return {
        definitions: [],
        errors: [{ dialogueId: null, message: "Dialogue content must be an array." }],
      };
    }

    const npcIds = new Set(npcs.map((npc) => npc.id));
    const sceneIds = new Set(scenes.map((scene) => scene.id));
    const dialogueIds = new Set();
    const validDefinitions = [];
    const errors = [];
    const evaluator = new ConditionEvaluator();
    const supportedNodeTypes = new Set([
      "text",
      "choice",
      "condition",
      "check",
      "effect",
      "jump",
      "end",
    ]);

    for (const dialogue of definitions) {
      const dialogueId =
        typeof dialogue?.id === "string" ? dialogue.id : null;
      try {
        if (
          !isRecord(dialogue) ||
          typeof dialogue.id !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(dialogue.id) ||
          dialogueIds.has(dialogue.id) ||
          (dialogue.npcId !== "*" && !npcIds.has(dialogue.npcId)) ||
          (dialogue.title !== undefined &&
            (typeof dialogue.title !== "string" || !dialogue.title.trim())) ||
          (dialogue.repeatable !== undefined &&
            typeof dialogue.repeatable !== "boolean") ||
          !Array.isArray(dialogue.nodes) ||
          dialogue.nodes.length === 0 ||
          (dialogue.initialVariables !== undefined &&
            (!isRecord(dialogue.initialVariables) ||
              Object.entries(dialogue.initialVariables).some(
                ([key, value]) =>
                  !/^[a-z][a-z0-9_]*$/.test(key) ||
                  !["string", "number", "boolean"].includes(typeof value) ||
                  (typeof value === "number" && !Number.isFinite(value)),
              ))) ||
          (dialogue.availableWhen !== undefined &&
            !Array.isArray(dialogue.availableWhen))
        ) {
          throw new Error("Dialogue metadata is incomplete or invalid.");
        }
        dialogueIds.add(dialogue.id);
        const sceneId = this.getDialogueSceneId(dialogue.id);
        if (sceneIds.has(sceneId)) {
          throw new Error(`Dialogue "${dialogue.id}" conflicts with scene "${sceneId}".`);
        }

        for (const condition of dialogue.availableWhen ?? []) {
          evaluator.validate(condition);
        }

        const nodeIds = new Set();
        for (const node of dialogue.nodes) {
          if (
            !isRecord(node) ||
            typeof node.id !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(node.id) ||
            nodeIds.has(node.id) ||
            !supportedNodeTypes.has(node.type)
          ) {
            throw new Error(`Dialogue "${dialogue.id}" has an invalid or duplicate node.`);
          }
          nodeIds.add(node.id);
        }
        if (!nodeIds.has(dialogue.startNodeId)) {
          throw new Error(`Dialogue "${dialogue.id}" has an unknown starting node.`);
        }

        const destinations = [];
        for (const node of dialogue.nodes) {
          if (node.type === "text") {
            if (
              typeof node.text !== "string" ||
              (node.speaker !== undefined &&
                !["npc", "player", "narrator"].includes(node.speaker)) ||
              (node.next !== undefined &&
                node.next !== null &&
                typeof node.next !== "string") ||
              (node.expression !== undefined &&
                (typeof node.expression !== "string" ||
                  node.expression.trim().length === 0))
            ) {
              throw new Error(`Dialogue node "${node.id}" has invalid text content.`);
            }
            if (node.next) destinations.push(node.next);
          } else if (node.type === "choice") {
            if (!Array.isArray(node.choices) || node.choices.length === 0) {
              throw new Error(`Dialogue choice node "${node.id}" requires responses.`);
            }
            const choiceIds = new Set();
            for (const choice of node.choices) {
              if (
                !isRecord(choice) ||
                typeof choice.id !== "string" ||
                !/^[a-z][a-z0-9_]*$/.test(choice.id) ||
                choiceIds.has(choice.id) ||
                typeof choice.text !== "string" ||
                !choice.text.trim() ||
                (choice.destination !== undefined &&
                  typeof choice.destination !== "string") ||
                (choice.destination === undefined && !choice.check) ||
                (choice.destination !== undefined && choice.check !== undefined) ||
                (choice.once !== undefined && typeof choice.once !== "boolean") ||
                (choice.responseText !== undefined &&
                  typeof choice.responseText !== "string")
              ) {
                throw new Error(`Dialogue node "${node.id}" has an invalid response.`);
              }
              choiceIds.add(choice.id);
              this.validateChoiceRequirements(
                choice.requirements ?? [],
                evaluator,
                choice.id,
              );
              const relationshipEffects = this.validateDialogueRelationships(
                dialogue.npcId,
                choice.relationshipChanges ?? {},
                choice.id,
              );
              if (
                dialogue.npcId === "*" &&
                Object.keys(choice.relationshipChanges ?? {}).length > 0
              ) {
                throw new Error(
                  `Generic dialogue response "${choice.id}" cannot change an NPC relationship.`,
                );
              }
              this.validateSceneEffects(
                [
                  ...(Array.isArray(choice.effects) ? choice.effects : []),
                  ...relationshipEffects,
                ],
                choice.id,
              );
              if (
                choice.effects !== undefined &&
                !Array.isArray(choice.effects)
              ) {
                throw new Error(`Dialogue response "${choice.id}" effects must be an array.`);
              }
              if (choice.check) {
                this.validateDialogueCheck(choice.check, choice.id);
                destinations.push(
                  choice.check.successNext,
                  choice.check.failureNext,
                );
              } else {
                destinations.push(choice.destination);
              }
            }
          } else if (node.type === "condition") {
            evaluator.validate(node.condition);
            destinations.push(node.trueNext, node.falseNext);
          } else if (node.type === "check") {
            if (
              node.prompt !== undefined &&
              typeof node.prompt !== "string"
            ) {
              throw new Error(`Dialogue check node "${node.id}" has invalid prompt text.`);
            }
            this.validateDialogueCheck(node.check, node.id);
            destinations.push(
              node.check.successNext,
              node.check.failureNext,
            );
          } else if (node.type === "effect") {
            this.validateSceneEffects(node.effects ?? [], node.id);
            if (
              node.next !== undefined &&
              node.next !== null &&
              typeof node.next !== "string"
            ) {
              throw new Error(`Dialogue effect node "${node.id}" has an invalid destination.`);
            }
            if (node.next) destinations.push(node.next);
          } else if (node.type === "jump") {
            if (typeof node.destination !== "string") {
              throw new Error(`Dialogue jump node "${node.id}" requires a destination.`);
            }
            destinations.push(node.destination);
          } else if (
            node.type === "end" &&
            node.text !== undefined &&
            typeof node.text !== "string"
          ) {
            throw new Error(`Dialogue ending node "${node.id}" has invalid text.`);
          }
        }

        for (const destination of destinations) {
          if (typeof destination !== "string" || !nodeIds.has(destination)) {
            throw new Error(
              `Dialogue "${dialogue.id}" points to an unknown node "${destination}".`,
            );
          }
        }
        validDefinitions.push(dialogue);
        sceneIds.add(sceneId);
      } catch (error) {
        errors.push({ dialogueId, message: error.message });
      }
    }

    return { definitions: validDefinitions, errors };
  }

  validateDialogueCheck(check, ownerId) {
    if (
      !isRecord(check) ||
      typeof check.successNext !== "string" ||
      typeof check.failureNext !== "string"
    ) {
      throw new Error(`Dialogue check "${ownerId}" has invalid branches.`);
    }
    this.validateCheckDefinition(
      {
        ...check,
        successNext: { blockId: check.successNext },
        failureNext: { blockId: check.failureNext },
      },
      ownerId,
    );
  }

  validateDialogueRelationships(npcId, changes, ownerId) {
    if (!isRecord(changes)) {
      throw new Error(`Dialogue response "${ownerId}" has invalid relationship changes.`);
    }

    const metricIds = this.getRelationshipMetricIds();
    const effects = [];
    for (const [metric, value] of Object.entries(changes)) {
      if (!metricIds.has(metric) || !Number.isFinite(value)) {
        throw new Error(
          `Dialogue response "${ownerId}" has an invalid relationship change for "${metric}".`,
        );
      }
      if (value !== 0) {
        effects.push({
          type: "relationship",
          target: { characterId: npcId, metric },
          value,
        });
      }
    }
    return effects;
  }

  validateQuestDefinitions(definitions, npcs, dialogues) {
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
    const dialogueIds = new Set(dialogues.map((dialogue) => dialogue.id));
    const evaluator = new ConditionEvaluator();
    const questIds = new Set();
    const validDefinitions = [];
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
          effect.type === "relationship" &&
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
      for (const [path, value] of Object.entries(match)) {
        validatePayloadPath(path, label);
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
      if (questId && questIds.has(questId)) {
        throw new Error(`Quest content contains duplicate ID "${questId}".`);
      }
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
        (definition.tags !== undefined && !Array.isArray(definition.tags))
      ) {
        throw new Error(`Quest "${questId}" has invalid trigger or tag lists.`);
      }
      questIds.add(questId);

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
            typeof stage.nextStageId !== "string")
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
        for (const branch of stage.branches ?? []) {
          if (
            !isRecord(branch) ||
            typeof branch.id !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(branch.id) ||
            typeof branch.nextStageId !== "string"
          ) {
            throw new Error(`Stage "${stage.id}" has an invalid branch.`);
          }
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
          } else if (trigger?.type === "dialogue") {
            const dialogue = dialogues.find(
              (entry) => entry.id === trigger.dialogueId,
            );
            if (
              !dialogue ||
              !npcIds.has(trigger.npcId) ||
              (dialogue.npcId !== trigger.npcId &&
                dialogue.npcId !== "*")
            ) {
              throw new Error(`Stage "${stage.id}" references an unknown dialogue or NPC.`);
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
      if (
        (definition.tags ?? []).some(
          (tag) => typeof tag !== "string" || !tag.trim(),
        )
      ) {
        throw new Error(`Quest "${questId}" has invalid tags.`);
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
    }
    for (const definition of validDefinitions) {
      for (const stage of definition.stages) {
        if (
          (stage.unlockQuestIds ?? []).some(
            (questId) => !questIds.has(questId),
          )
        ) {
          throw new Error(
            `Stage "${stage.id}" unlocks an unknown quest.`,
          );
        }
      }
    }
    return validDefinitions;
  }

  getDialogueSceneId(dialogueId) {
    return `dialogue_scene_${dialogueId}`;
  }

  toDialogueScene(dialogue) {
    return {
      id: this.getDialogueSceneId(dialogue.id),
      title: dialogue.title ?? dialogue.id,
      startBlockId: dialogue.startNodeId,
      blocks: dialogue.nodes.map((node) => {
        if (node.type === "text") {
          return {
            id: node.id,
            type: "text",
            content: node.text,
            speaker: node.speaker ?? "npc",
            ...(node.next !== undefined
              ? { next: node.next === null ? null : { blockId: node.next } }
              : {}),
          };
        }
        if (node.type === "choice") {
          return {
            id: node.id,
            type: "choice",
            choices: node.choices.map((choice) => {
              const relationshipEffects = this.validateDialogueRelationships(
                dialogue.npcId,
                choice.relationshipChanges ?? {},
                choice.id,
              );
              const requirements = [...(choice.requirements ?? [])];
              if (choice.once) {
                requirements.push({
                  path: `dialogue.flags.${dialogue.id}.${node.id}.${choice.id}`,
                  operator: "ne",
                  value: true,
                });
              }
              return {
                id: choice.id,
                text: choice.text,
                ...(choice.responseText
                  ? { responseText: choice.responseText }
                  : {}),
                ...(choice.destination
                  ? { destination: { blockId: choice.destination } }
                  : {}),
                ...(choice.check
                  ? {
                    check: {
                      ...choice.check,
                      successNext: {
                        blockId: choice.check.successNext,
                      },
                      failureNext: {
                        blockId: choice.check.failureNext,
                      },
                    },
                  }
                  : {}),
                requirements,
                effects: [...(choice.effects ?? []), ...relationshipEffects],
                once: choice.once ?? false,
                effectSource: {
                  type: "dialogue",
                  dialogueId: dialogue.id,
                  npcId: dialogue.npcId,
                  nodeId: node.id,
                  choiceId: choice.id,
                },
              };
            }),
          };
        }
        if (node.type === "condition") {
          return {
            id: node.id,
            type: "condition",
            condition: node.condition,
            trueNext: { blockId: node.trueNext },
            falseNext: { blockId: node.falseNext },
          };
        }
        if (node.type === "check") {
          return {
            id: node.id,
            type: "check",
            prompt: node.prompt ?? "Make the check to continue.",
            check: {
              ...node.check,
              successNext: { blockId: node.check.successNext },
              failureNext: { blockId: node.check.failureNext },
            },
          };
        }
        if (node.type === "effect") {
          return {
            id: node.id,
            type: "effect",
            effects: node.effects ?? [],
            effectSource: {
              type: "dialogue",
              dialogueId: dialogue.id,
              npcId: dialogue.npcId,
              nodeId: node.id,
            },
            ...(node.next !== undefined
              ? { next: node.next === null ? null : { blockId: node.next } }
              : {}),
          };
        }
        if (node.type === "jump") {
          return {
            id: node.id,
            type: "jump",
            destination: { blockId: node.destination },
          };
        }
        return {
          id: node.id,
          type: "end",
          ...(node.text !== undefined ? { text: node.text } : {}),
        };
      }),
    };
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
      !Array.isArray(definition.tags) ||
      definition.tags.some((tag) => typeof tag !== "string" || !tag.trim()) ||
      (definition.initialEmploymentStatus !== undefined &&
        (typeof definition.initialEmploymentStatus !== "string" ||
          !definition.initialEmploymentStatus.trim())) ||
      (definition.initiallyKnown !== undefined &&
        typeof definition.initiallyKnown !== "boolean")
    ) {
      throw new Error(`NPC "${definition.id}" has invalid availability, tags, or visibility.`);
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
    const subActivityIds = new Set(
      activities.subActivities.map((subActivity) => subActivity.id),
    );
    const sceneIds = new Set(
      this.getCollection("scenes").map((scene) => scene.id),
    );

    for (const activity of activities.mainActivities) {
      if (
        typeof activity.name !== "string" ||
        typeof activity.description !== "string" ||
        (activity.locationId !== null && !locationIds.has(activity.locationId)) ||
        !Array.isArray(activity.subActivityIds)
      ) {
        throw new Error(`Main activity "${activity.id}" has invalid content.`);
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
        if (!subActivityIds.has(subActivityId)) {
          throw new Error(
            `Main activity "${activity.id}" references unknown sub-activity "${subActivityId}".`,
          );
        }
      }

      this.validateRequirements(activity.requirements ?? {}, activity.id);
    }

    for (const subActivity of activities.subActivities) {
      if (
        typeof subActivity.name !== "string" ||
        typeof subActivity.description !== "string" ||
        (subActivity.durationMinutes !== undefined &&
          (!Number.isInteger(subActivity.durationMinutes) ||
            subActivity.durationMinutes < 0))
      ) {
        throw new Error(
          `Sub-activity "${subActivity.id}" has invalid content.`,
        );
      }

      this.validateAvailability(subActivity.availability, subActivity.id);

      for (const field of [
        "moneyCost",
        "moneyReward",
      ]) {
        if (
          subActivity[field] !== undefined &&
          (!Number.isFinite(subActivity[field]) || subActivity[field] < 0)
        ) {
          throw new Error(
            `Sub-activity "${subActivity.id}" has an invalid ${field}.`,
          );
        }
      }

      this.validateRequirements(subActivity.requirements ?? {}, subActivity.id);
      if (
        subActivity.sceneId !== undefined &&
        !sceneIds.has(subActivity.sceneId)
      ) {
        throw new Error(
          `Sub-activity "${subActivity.id}" references unknown scene "${subActivity.sceneId}".`,
        );
      }
      if (!Array.isArray(subActivity.effects)) {
        throw new Error(
          `Sub-activity "${subActivity.id}" effects must be an array.`,
        );
      }
      for (const effect of subActivity.effects) {
        EffectManager.validateDefinition(
          effect,
          this.getRelationshipMetricIds(),
          this.getCollection("influences"),
        );
      }
    }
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
