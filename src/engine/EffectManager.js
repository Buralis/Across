const STAT_LIMITS = {
  mood: () => 100,
  hygiene: () => 100,
};

const ATTRIBUTE_IDS = new Set([
  "strength",
  "endurance",
  "intelligence",
  "perception",
  "charisma",
  "self_control",
]);
const STAT_IDS = new Set(Object.keys(STAT_LIMITS));
const RELATIONSHIP_METRICS = new Set([
  "trust",
  "affinity",
  "respect",
  "attraction",
]);
const MODIFIER_TYPES = new Set([
  "stat_modifier",
  "attribute_modifier",
  "skill_modifier",
  "relationship_modifier",
]);
const STACKING_MODES = new Set(["stack", "refresh", "replace", "ignore"]);
const EFFECT_TYPES = new Set([
  "influence",
  "stat",
  "stat_modifier",
  "money",
  "item",
  "attribute",
  "attribute_modifier",
  "skill",
  "skill_modifier",
  "story_flag",
  "remove_story_flag",
  "game_variable",
  "relationship",
  "relationship_modifier",
]);

class EffectApplicationError extends Error { }

function defaultDuration(effectType) {
  return {
    type:
      MODIFIER_TYPES.has(effectType) || effectType === "influence"
        ? "permanent"
        : "instant",
  };
}

function targetKey(target) {
  if (typeof target === "string") {
    return target;
  }

  return `${target.characterId}:${target.metric}`;
}

function formatValue(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function signedValue(value) {
  return value > 0 ? `+${formatValue(value)}` : formatValue(value);
}

function displayName(value) {
  return value
    .split(/[_\s]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function isExpiredAt(effect, time) {
  if (!effect.expiresAt) {
    return false;
  }
  return (
    time.day > effect.expiresAt.day ||
    (time.day === effect.expiresAt.day &&
      time.periodIndex >= effect.expiresAt.periodIndex)
  );
}

export class EffectManager {
  constructor({
    getGameState,
    applyState,
    getTime,
    events = null,
    relationshipScale = { minimum: 0, maximum: 100 },
    relationshipMetrics = [...RELATIONSHIP_METRICS],
    getInfluenceDefinitions = () => [],
  }) {
    if (
      typeof getGameState !== "function" ||
      typeof applyState !== "function" ||
      typeof getTime !== "function" ||
      typeof getInfluenceDefinitions !== "function"
    ) {
      throw new Error("EffectManager requires state and time interfaces.");
    }

    this.getGameState = getGameState;
    this.applyState = applyState;
    this.getTime = getTime;
    this.events = events;
    this.getInfluenceDefinitions = getInfluenceDefinitions;
    this.setRelationshipScale(relationshipScale);
    this.setRelationshipMetrics(relationshipMetrics);
  }

  setRelationshipScale(scale) {
    if (
      !scale ||
      !Number.isFinite(scale.minimum) ||
      !Number.isFinite(scale.maximum) ||
      scale.minimum >= scale.maximum
    ) {
      throw new Error("EffectManager requires valid relationship scale limits.");
    }
    this.relationshipScale = structuredClone(scale);
  }

  setRelationshipMetrics(metrics) {
    if (
      !Array.isArray(metrics) ||
      metrics.length === 0 ||
      metrics.some(
        (metric) =>
          typeof metric !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(metric),
      ) ||
      new Set(metrics).size !== metrics.length
    ) {
      throw new Error("EffectManager requires valid relationship metric IDs.");
    }
    this.relationshipMetrics = new Set(metrics);
  }

  static validateDefinition(
    effect,
    relationshipMetrics = RELATIONSHIP_METRICS,
    influenceDefinitions = [],
  ) {
    if (!effect || typeof effect !== "object" || Array.isArray(effect)) {
      throw new Error("An effect must be an object.");
    }
    if (!EFFECT_TYPES.has(effect.type)) {
      throw new Error(`Unsupported effect type: ${effect.type}`);
    }
    if (
      effect.stacking !== undefined &&
      (!MODIFIER_TYPES.has(effect.type) ||
        !STACKING_MODES.has(effect.stacking))
    ) {
      throw new Error(`Unsupported effect stacking mode: ${effect.stacking}`);
    }
    if (
      effect.stackingKey !== undefined &&
      (!MODIFIER_TYPES.has(effect.type) ||
        typeof effect.stackingKey !== "string" ||
        effect.stackingKey.length === 0)
    ) {
      throw new Error("An effect stacking key must be a non-empty string.");
    }

    const duration = effect.duration ?? defaultDuration(effect.type);
    if (
      !duration ||
      !["instant", "temporary", "permanent"].includes(duration.type)
    ) {
      throw new Error("An effect has an invalid duration type.");
    }
    if (
      duration.type === "temporary" &&
      (!Number.isInteger(duration.days) || duration.days <= 0)
    ) {
      throw new Error("Temporary effects require a positive whole number of days.");
    }

    if (MODIFIER_TYPES.has(effect.type)) {
      if (!["temporary", "permanent"].includes(duration.type)) {
        throw new Error(
          `${effect.type} effects must be temporary or permanent.`,
        );
      }
      if (!Number.isFinite(effect.value)) {
        throw new Error(`${effect.type} effects require a finite value.`);
      }
    } else if (duration.type === "temporary" && effect.type !== "influence") {
      throw new Error(
        `${effect.type} does not support a temporary duration.`,
      );
    }

    switch (effect.type) {
      case "influence": {
        const definition = influenceDefinitions.find(
          (entry) => entry.id === effect.target,
        );
        const operation = effect.operation ?? "add";
        if (
          !definition ||
          !["add", "set"].includes(operation) ||
          !Number.isFinite(effect.value) ||
          (operation === "add" && effect.value === 0) ||
          (operation === "set" &&
            (effect.value < 0 || effect.value > definition.maximumIntensity))
        ) {
          throw new Error("Influence effects require a supported influence, operation, and value.");
        }
        break;
      }
      case "stat":
        if (!STAT_IDS.has(effect.target) || !Number.isFinite(effect.value)) {
          throw new Error("Stat effects require a supported target and value.");
        }
        break;
      case "stat_modifier":
        if (!STAT_IDS.has(effect.target)) {
          throw new Error("Stat modifiers require a supported target.");
        }
        break;
      case "money":
        if (effect.target !== "money" || !Number.isFinite(effect.value)) {
          throw new Error("Money effects require target 'money' and a value.");
        }
        break;
      case "item":
        if (
          typeof effect.target !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(effect.target) ||
          !Number.isInteger(effect.value) ||
          effect.value === 0
        ) {
          throw new Error("Item effects require an item ID and a non-zero whole-number value.");
        }
        break;
      case "attribute":
      case "attribute_modifier":
        if (
          !ATTRIBUTE_IDS.has(effect.target) ||
          !Number.isFinite(effect.value)
        ) {
          throw new Error(
            `${effect.type} effects require a core attribute target and value.`,
          );
        }
        break;
      case "skill":
      case "skill_modifier":
        if (
          typeof effect.target !== "string" ||
          !/^[a-z][a-z0-9_]*$/.test(effect.target) ||
          !Number.isFinite(effect.value)
        ) {
          throw new Error(`${effect.type} effects require a skill target and value.`);
        }
        break;
      case "story_flag":
        if (
          typeof effect.target !== "string" ||
          effect.target.length === 0 ||
          typeof effect.value !== "boolean"
        ) {
          throw new Error("Story flag effects require a target and boolean value.");
        }
        break;
      case "remove_story_flag":
        if (typeof effect.target !== "string" || effect.target.length === 0) {
          throw new Error("Story flag removal requires a target.");
        }
        break;
      case "game_variable":
        if (
          typeof effect.target !== "string" ||
          effect.target.length === 0 ||
          !Number.isFinite(effect.value) ||
          !["add", "set"].includes(effect.operation ?? "add")
        ) {
          throw new Error("Game variable effects require a target, value, and operation.");
        }
        break;
      case "relationship":
      case "relationship_modifier":
        if (
          !effect.target ||
          typeof effect.target.characterId !== "string" ||
          effect.target.characterId.length === 0 ||
          !relationshipMetrics.has(effect.target.metric) ||
          !Number.isFinite(effect.value)
        ) {
          throw new Error(
            `${effect.type} effects require a character and relationship metric.`,
          );
        }
        break;
      default:
        throw new Error(`Unsupported effect type: ${effect.type}`);
    }

    return {
      ...effect,
      duration: structuredClone(duration),
      ...(MODIFIER_TYPES.has(effect.type)
        ? { stacking: effect.stacking ?? "stack" }
        : {}),
      ...(effect.type === "game_variable"
        ? { operation: effect.operation ?? "add" }
        : {}),
      ...(effect.type === "influence"
        ? { operation: effect.operation ?? "add" }
        : {}),
    };
  }

  apply(effects, { source = null } = {}) {
    if (!Array.isArray(effects)) {
      throw new Error("Effects must be provided as an array.");
    }
    const influenceDefinitions = effects.some(
      (effect) => effect?.type === "influence",
    )
      ? this.getInfluenceDefinitions()
      : [];

    const normalized = effects.map((effect) =>
      EffectManager.validateDefinition(
        effect,
        this.relationshipMetrics,
        influenceDefinitions,
      ),
    );
    // Apply to an isolated snapshot: a later effect can fail, and the live
    // game state must remain untouched until the whole batch succeeds.
    const nextState = structuredClone(this.getGameState());
    nextState.activeEffects ??= [];
    nextState.nextEffectSequence ??= 1;
    nextState.gameVariables ??= {};
    nextState.relationshipBases ??= {};
    nextState.relationships ??= {};
    nextState.relationshipHistory ??= [];
    nextState.inventory ??= {};
    nextState.influences ??= {};
    nextState.nextInfluenceSequence ??= 1;
    const applied = [];
    const ignored = [];
    const notifications = [];
    const time = this.getTime();

    try {
      for (const effect of normalized) {
        const relationshipTarget = this.getRelationshipTarget(effect);
        const previousValue = relationshipTarget
          ? this.getRelationshipValue(nextState, relationshipTarget)
          : null;
        const application = this.applyOne(
          nextState,
          effect,
          source,
          time,
          influenceDefinitions,
        );
        if (application.ignored) {
          ignored.push(application.ignored);
        }
        if (application.applied) {
          const appliedEntry = application.applied;
          if (relationshipTarget) {
            const value = this.getRelationshipValue(
              nextState,
              relationshipTarget,
            );
            this.recordRelationshipChange(
              nextState,
              effect,
              source,
              time,
              previousValue,
              value,
              "applied",
            );
            appliedEntry.relationshipChange =
              value === previousValue
                ? null
                : {
                  previous: previousValue,
                  value,
                  delta: value - previousValue,
                };
          }
          applied.push(appliedEntry);
        }
        if (application.notification) {
          notifications.push(application.notification);
        }
      }
    } catch (error) {
      if (error instanceof EffectApplicationError) {
        return {
          success: false,
          message: error.message,
          applied: [],
          ignored: [],
          notifications: [],
        };
      }
      throw error;
    }

    if (applied.length > 0) {
      this.recalculateEffectiveValues(nextState);
      this.commit(nextState);
    }

    for (const entry of applied) {
      this.events?.emit("effect:applied", entry);
    }
    for (const entry of ignored) {
      this.events?.emit("effect:ignored", entry);
    }

    return { success: true, applied, ignored, notifications };
  }

  applyOne(state, effect, source, time, influenceDefinitions) {
    if (effect.type === "influence") {
      return this.applyInfluence(
        state,
        effect,
        source,
        time,
        influenceDefinitions,
      );
    }

    if (MODIFIER_TYPES.has(effect.type)) {
      return this.applyModifier(state, effect, source, time);
    }

    if (effect.type === "money") {
      const money = state.money + effect.value;
      if (!Number.isFinite(money) || money < 0) {
        throw new EffectApplicationError(
          "This effect would reduce money below zero.",
        );
      }
      state.money = money;
    } else if (effect.type === "item") {
      const count = (state.inventory[effect.target] ?? 0) + effect.value;
      if (!Number.isInteger(count) || count < 0) {
        throw new EffectApplicationError(
          `Item "${effect.target}" cannot be reduced below zero.`,
        );
      }
      state.inventory[effect.target] = count;
    } else if (effect.type === "stat") {
      this.requirePlayer(state);
      const previousValue = state.player[effect.target];
      const modifiers = state.activeEffects
        .filter(
          (entry) =>
            entry.type === "stat_modifier" && entry.target === effect.target,
        )
        .reduce((total, entry) => total + entry.value, 0);
      const limit = STAT_LIMITS[effect.target](state.player);
      const effective = Math.min(
        limit,
        Math.max(0, previousValue + effect.value),
      );
      state.player.baseStats[effect.target] = effective - modifiers;
      effect = { ...effect, value: effective - previousValue };
    } else if (effect.type === "attribute") {
      this.requirePlayer(state);
      const previousValue = state.player.baseAttributes[effect.target];
      const nextValue = Math.min(10, Math.max(0, previousValue + effect.value));
      state.player.baseAttributes[effect.target] = nextValue;
      effect = { ...effect, value: nextValue - previousValue };
    } else if (effect.type === "skill") {
      this.requirePlayer(state);
      const nextValue =
        (state.player.baseSkills[effect.target] ?? 0) + effect.value;
      if (nextValue < 0) {
        throw new EffectApplicationError(
          `Skill "${effect.target}" cannot fall below zero.`,
        );
      }
      state.player.baseSkills[effect.target] = nextValue;
    } else if (effect.type === "story_flag") {
      state.storyFlags[effect.target] = effect.value;
    } else if (effect.type === "remove_story_flag") {
      delete state.storyFlags[effect.target];
    } else if (effect.type === "game_variable") {
      const currentValue = state.gameVariables[effect.target] ?? 0;
      const nextValue =
        effect.operation === "set"
          ? effect.value
          : currentValue + effect.value;
      if (!Number.isFinite(nextValue)) {
        throw new EffectApplicationError(
          `Game variable "${effect.target}" must remain numeric.`,
        );
      }
      state.gameVariables[effect.target] = nextValue;
    } else if (effect.type === "relationship") {
      this.applyRelationshipBase(state, effect);
    }

    const notification = this.describeEffect(
      effect,
      influenceDefinitions,
    );
    return {
      applied: {
        effect: structuredClone(effect),
        instanceId: null,
        source: source ? structuredClone(source) : null,
        notification,
      },
      notification,
    };
  }

  applyInfluence(state, effect, source, time, influenceDefinitions) {
    const definition = influenceDefinitions.find(
      (entry) => entry.id === effect.target,
    );
    const current = state.influences[effect.target];
    const previousIntensity = current?.intensity ?? 0;
    const intensity =
      effect.operation === "set"
        ? effect.value
        : Math.min(
          definition.maximumIntensity,
          Math.max(0, previousIntensity + effect.value),
        );
    if (intensity === previousIntensity) {
      return {
        ignored: {
          effect: structuredClone(effect),
          notification: `${definition.name} did not change.`,
        },
      };
    }

    if (intensity <= definition.activeThreshold) {
      delete state.influences[effect.target];
    } else {
      const expiresAt =
        effect.duration.type === "temporary"
          ? {
            day: time.day + effect.duration.days,
            periodIndex: time.periodIndex,
          }
          : null;
      state.influences[effect.target] = {
        id: current?.id ?? `influence_${state.nextInfluenceSequence}`,
        influenceId: effect.target,
        intensity,
        startedAt: current?.startedAt ?? this.getTimeMarker(time),
        expiresAt,
        source: source ? structuredClone(source) : null,
      };
      if (!current) state.nextInfluenceSequence += 1;
    }

    const notification = this.describeEffect(
      effect,
      influenceDefinitions,
    );
    return {
      applied: {
        effect: structuredClone(effect),
        instanceId: state.influences[effect.target]?.id ?? current?.id ?? null,
        source: source ? structuredClone(source) : null,
        notification,
      },
      notification,
    };
  }

  applyModifier(state, effect, source, time) {
    this.requireTarget(state, effect);
    const group =
      `${effect.type}:${targetKey(effect.target)}:${effect.stackingKey ?? "default"}`;
    const existing = state.activeEffects.filter(
      (entry) => entry.stackingGroup === group,
    );

    if (effect.stacking === "ignore" && existing.length > 0) {
      const notification = `${this.getEffectLabel(effect)} effect already active; new effect ignored.`;
      return {
        ignored: { effect: structuredClone(effect), notification },
        notification,
      };
    }

    const startedAt = this.getTimeMarker(time);
    const expiresAt =
      effect.duration.type === "temporary"
        ? {
          day: time.day + effect.duration.days,
          periodIndex: time.periodIndex,
        }
        : null;

    let record;
    if (effect.stacking === "refresh" && existing.length > 0) {
      record = existing[existing.length - 1];
      Object.assign(record, {
        value: effect.value,
        duration: structuredClone(effect.duration),
        startedAt,
        expiresAt,
        source: source ? structuredClone(source) : null,
      });
    } else {
      if (effect.stacking === "replace") {
        state.activeEffects = state.activeEffects.filter(
          (entry) => entry.stackingGroup !== group,
        );
      }
      record = {
        id: `effect_${state.nextEffectSequence}`,
        type: effect.type,
        target: structuredClone(effect.target),
        value: effect.value,
        duration: structuredClone(effect.duration),
        stacking: effect.stacking,
        stackingKey: effect.stackingKey ?? "default",
        stackingGroup: group,
        source: source ? structuredClone(source) : null,
        startedAt,
        expiresAt,
      };
      state.nextEffectSequence += 1;
      state.activeEffects.push(record);
    }

    const notification = this.describeEffect(effect);
    return {
      applied: {
        effect: structuredClone(effect),
        instanceId: record.id,
        source: record.source,
        notification,
      },
      notification,
    };
  }

  requirePlayer(state) {
    if (!state.player) {
      throw new EffectApplicationError(
        "Character effects require a created player.",
      );
    }
    state.player.baseStats ??= {
      mood: state.player.mood,
      hygiene: state.player.hygiene,
    };
    state.player.baseAttributes ??= { ...state.player.attributes };
    state.player.baseSkills ??= { ...(state.player.skills ?? {}) };
  }

  requireTarget(state, effect) {
    if (MODIFIER_TYPES.has(effect.type) && effect.type !== "relationship_modifier") {
      this.requirePlayer(state);
    }
    if (
      effect.type === "attribute_modifier" &&
      !Number.isFinite(state.player.baseAttributes[effect.target])
    ) {
      throw new EffectApplicationError(
        `Unknown attribute modifier target: ${effect.target}`,
      );
    }
    if (
      effect.type === "stat_modifier" &&
      !Number.isFinite(state.player.baseStats[effect.target])
    ) {
      throw new EffectApplicationError(
        `Unknown stat modifier target: ${effect.target}`,
      );
    }
    if (
      effect.type === "skill_modifier" &&
      !Number.isFinite(state.player.baseSkills[effect.target] ?? 0)
    ) {
      throw new EffectApplicationError(
        `Unknown skill modifier target: ${effect.target}`,
      );
    }
    if (effect.type === "relationship_modifier") {
      this.ensureRelationshipBase(state, effect.target.characterId);
    }
  }

  applyRelationshipBase(state, effect) {
    this.ensureRelationshipBase(state, effect.target.characterId);
    const current =
      state.relationshipBases[effect.target.characterId][effect.target.metric];
    state.relationshipBases[effect.target.characterId][effect.target.metric] =
      this.clampRelationship(current + effect.value);
  }

  ensureRelationshipBase(state, characterId) {
    const currentBase = state.relationshipBases[characterId] ?? {};
    const currentValues = state.relationships[characterId] ?? {};
    const base = { ...currentValues, ...currentBase };
    for (const metric of this.relationshipMetrics) {
      base[metric] ??= this.relationshipScale.minimum;
    }
    state.relationshipBases[characterId] = base;
  }

  recalculateEffectiveValues(state) {
    for (const [characterId, relationship] of Object.entries(
      state.relationships,
    )) {
      state.relationshipBases[characterId] ??= structuredClone(relationship);
      this.ensureRelationshipBase(state, characterId);
    }
    for (const effect of state.activeEffects) {
      if (effect.type === "relationship_modifier") {
        this.ensureRelationshipBase(state, effect.target.characterId);
      }
    }

    const player = state.player;
    if (player) {
      const attributeModifiers = {};
      const skillModifiers = {};
      const statModifiers = Object.fromEntries(
        [...STAT_IDS].map((stat) => [stat, 0]),
      );

      for (const effect of state.activeEffects) {
        if (effect.type === "attribute_modifier") {
          attributeModifiers[effect.target] ??= [];
          attributeModifiers[effect.target].push(effect.value);
        } else if (effect.type === "skill_modifier") {
          skillModifiers[effect.target] =
            (skillModifiers[effect.target] ?? 0) + effect.value;
        } else if (effect.type === "stat_modifier") {
          statModifiers[effect.target] += effect.value;
        }
      }

      player.attributes = { ...player.baseAttributes };

      for (const [attribute, modifiers] of Object.entries(attributeModifiers)) {
        for (const modifier of modifiers) {
          player.attributes[attribute] = Math.min(
            10,
            Math.max(0, player.attributes[attribute] + modifier),
          );
        }
      }

      player.skills = { ...player.baseSkills };

      for (const [skill, modifier] of Object.entries(skillModifiers)) {
        player.skills[skill] = (player.skills[skill] ?? 0) + modifier;
      }

      for (const stat of STAT_IDS) {
        const maximum = STAT_LIMITS[stat](player);

        player[stat] = Math.min(
          maximum,
          Math.max(0, player.baseStats[stat] + statModifiers[stat]),
        );
      }
    }

    const effectiveRelationships = structuredClone(state.relationshipBases);
    for (const effect of state.activeEffects) {
      if (effect.type !== "relationship_modifier") {
        continue;
      }
      const { characterId, metric } = effect.target;
      effectiveRelationships[characterId] ??= {};
      effectiveRelationships[characterId][metric] =
        (effectiveRelationships[characterId][metric] ?? 0) + effect.value;
    }
    for (const relationship of Object.values(effectiveRelationships)) {
      for (const [metric, value] of Object.entries(relationship)) {
        relationship[metric] = this.clampRelationship(value);
      }
    }
    state.relationships = effectiveRelationships;
  }

  clampRelationship(value) {
    return Math.min(
      this.relationshipScale.maximum,
      Math.max(this.relationshipScale.minimum, value),
    );
  }

  getRelationshipTarget(effect) {
    return effect.type === "relationship" ||
      effect.type === "relationship_modifier"
      ? effect.target
      : null;
  }

  getRelationshipValue(state, target) {
    this.ensureRelationshipBase(state, target.characterId);
    const base =
      state.relationshipBases[target.characterId][target.metric] ??
      this.relationshipScale.minimum;
    const modifier = state.activeEffects
      .filter(
        (effect) =>
          effect.type === "relationship_modifier" &&
          effect.target.characterId === target.characterId &&
          effect.target.metric === target.metric,
      )
      .reduce((total, effect) => total + effect.value, 0);
    return this.clampRelationship(base + modifier);
  }

  recordRelationshipChange(
    state,
    effect,
    source,
    time,
    previousValue,
    value,
    action,
  ) {
    if (previousValue === value) {
      return;
    }
    state.relationshipHistory ??= [];
    state.relationshipHistory.push({
      npcId: effect.target.characterId,
      type: "value",
      metric: effect.target.metric,
      action,
      previousValue,
      value,
      delta: value - previousValue,
      effectType: effect.type,
      source: source ? structuredClone(source) : null,
      day: time.day,
      periodIndex: time.periodIndex,
    });
  }

  recordModifierRemoval(state, effects, time, action) {
    for (const effect of effects) {
      const target = this.getRelationshipTarget(effect);
      if (!target || effect.type !== "relationship_modifier") {
        continue;
      }
      const previousValue = this.getRelationshipValue(state, target);
      state.activeEffects = state.activeEffects.filter(
        (entry) => entry.id !== effect.id,
      );
      this.recalculateEffectiveValues(state);
      const value = this.getRelationshipValue(state, target);
      this.recordRelationshipChange(
        state,
        effect,
        effect.source,
        time,
        previousValue,
        value,
        action,
      );
    }
  }

  getTimeMarker(time) {
    return {
      day: time.day,
      periodIndex: time.periodIndex,
      periodName: time.periodName,
      date: { ...time.date },
    };
  }

  remove(effectId) {
    const state = this.getGameState();
    const effect = state.activeEffects.find((entry) => entry.id === effectId);
    if (!effect) {
      return {
        success: false,
        message: `No active effect exists with ID "${effectId}".`,
      };
    }

    const time = this.getTime();
    if (effect.type === "relationship_modifier") {
      this.recordModifierRemoval(state, [effect], time, "removed");
    } else {
      state.activeEffects = state.activeEffects.filter(
        (entry) => entry.id !== effectId,
      );
    }
    this.recalculateEffectiveValues(state);
    this.commit(state);
    const notification = `${this.getEffectLabel(effect)} modifier removed.`;
    this.events?.emit("effect:removed", {
      effect: structuredClone(effect),
      notification,
    });
    return { success: true, effect: structuredClone(effect), notification };
  }

  expire() {
    const state = this.getGameState();
    const time = this.getTime();
    const expired = state.activeEffects.filter((effect) =>
      isExpiredAt(effect, time),
    );
    const expiredInfluences = Object.values(state.influences ?? {}).filter(
      (influence) => isExpiredAt(influence, time),
    );
    if (expired.length === 0 && expiredInfluences.length === 0) {
      return { success: true, expired: [], notifications: [] };
    }

    const relationshipModifiers = expired.filter(
      (effect) => effect.type === "relationship_modifier",
    );
    this.recordModifierRemoval(state, relationshipModifiers, time, "expired");
    state.activeEffects = state.activeEffects.filter(
      (effect) => !isExpiredAt(effect, time),
    );
    for (const influence of expiredInfluences) {
      delete state.influences[influence.influenceId];
    }
    this.recalculateEffectiveValues(state);
    this.commit(state);
    const expiredEntries = [
      ...expired,
      ...expiredInfluences.map((influence) => ({
        ...influence,
        type: "influence",
        target: influence.influenceId,
      })),
    ];
    const notifications = expiredEntries.map((effect) => {
      const notification =
        effect.type === "influence"
          ? `${this.getEffectLabel(effect)} ended.`
          : `${this.getEffectLabel(effect)} modifier expired.`;
      this.events?.emit("effect:expired", {
        effect: structuredClone(effect),
        notification,
      });
      return notification;
    });
    return { success: true, expired: expiredEntries, notifications };
  }

  commit(state) {
    this.applyState({
      player: state.player,
      money: state.money,
      inventory: state.inventory ?? {},
      influences: state.influences ?? {},
      nextInfluenceSequence: state.nextInfluenceSequence ?? 1,
      storyFlags: state.storyFlags,
      gameVariables: state.gameVariables,
      relationshipBases: state.relationshipBases,
      relationships: state.relationships,
      npcStates: state.npcStates ?? {},
      relationshipStatuses: state.relationshipStatuses ?? {},
      relationshipHistory: state.relationshipHistory ?? [],
      activeEffects: state.activeEffects,
      nextEffectSequence: state.nextEffectSequence,
    });
  }

  getEffectLabel(effect, influenceDefinitions = null) {
    if (effect.type === "influence") {
      return (
        (influenceDefinitions ?? this.getInfluenceDefinitions()).find(
          (entry) => entry.id === effect.target,
        )?.name ?? displayName(effect.target)
      );
    }
    if (typeof effect.target === "string") {
      return displayName(effect.target);
    }
    return `${displayName(effect.target.metric)} relationship`;
  }

  describeEffect(effect, influenceDefinitions = null) {
    if (effect.type === "influence") {
      const label = this.getEffectLabel(effect, influenceDefinitions);
      return effect.value > 0
        ? `${label} increased.`
        : effect.value < 0
          ? `${label} eased.`
          : `${label} changed.`;
    }
    const numericValue = Number.isFinite(effect.value) ? effect.value : 0;
    const value = formatValue(numericValue);
    const signed = signedValue(numericValue);

    if (effect.type === "money") {
      return `${signed} Money.`;
    }
    if (effect.type === "item") {
      return `${effect.value > 0 ? "Added" : "Removed"} ${Math.abs(effect.value)} ${displayName(effect.target)}${Math.abs(effect.value) === 1 ? "" : "s"}.`;
    }
    if (effect.type === "stat") {
      return `${signed} ${this.getEffectLabel(effect)}.`;
    }
    if (effect.type === "attribute") {
      return `${this.getEffectLabel(effect)} increased by ${signed}.`;
    }
    if (effect.type === "skill") {
      return `${displayName(effect.target)} skill changed by ${signed}.`;
    }
    if (effect.type === "story_flag") {
      return `Story flag set: ${effect.target}.`;
    }
    if (effect.type === "remove_story_flag") {
      return `Story flag removed: ${effect.target}.`;
    }
    if (effect.type === "game_variable") {
      return `Game variable ${effect.target} ${effect.operation === "set" ? "set to" : "changed by"} ${value}.`;
    }
    if (effect.type === "relationship") {
      return `${displayName(effect.target.metric)} changed by ${signed}.`;
    }

    const duration =
      effect.duration.type === "temporary"
        ? ` for ${effect.duration.days} ${effect.duration.days === 1 ? "day" : "days"}`
        : " permanently";
    return `${this.getEffectLabel(effect)} modifier changed by ${signed}${duration}.`;
  }
}
