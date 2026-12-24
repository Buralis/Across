import { TimeManager } from "../engine/TimeManager.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOverrideActive(override, time) {
  if (!override?.expiresAt) {
    return Boolean(override);
  }
  const { day, periodIndex } = override.expiresAt;
  return (
    time.day < day ||
    (time.day === day && time.periodIndex < periodIndex)
  );
}

export class NPCPresenceManager {
  constructor({
    contentRegistry,
    getGameState,
    getRelationshipValues,
    npcManager,
    random = Math.random,
  }) {
    if (
      !contentRegistry ||
      typeof getGameState !== "function" ||
      typeof getRelationshipValues !== "function" ||
      !npcManager ||
      typeof random !== "function"
    ) {
      throw new Error("NPCPresenceManager requires content, state, and random interfaces.");
    }

    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.getRelationshipValues = getRelationshipValues;
    this.npcManager = npcManager;
    this.random = random;
  }

  getDefinitions() {
    return this.contentRegistry.getCollection("npcs");
  }

  getPresenceConfiguration(npcId, locationId) {
    return this.getDefinitions()
      .find((definition) => definition.id === npcId)
      ?.presence?.locations?.[locationId] ?? null;
  }

  matchesConditions(conditions, runtime, state) {
    return conditions.filter((condition) => {
      const currentValue =
        condition.type === "npcFlag"
          ? runtime.flags?.[condition.flagId]
          : state.storyFlags?.[condition.flagId];
      return currentValue === condition.equals;
    });
  }

  calculatePresence(npcId, definition, configuration, state, time) {
    const runtime = state.npcStates?.[npcId] ?? {};
    const runtimeOverride = runtime.presenceOverride;
    if (isOverrideActive(runtimeOverride, time) && runtimeOverride.status === "forbidden") {
      return { chance: 0, guaranteed: false, forbidden: true };
    }
    if (configuration.forbidden) {
      return { chance: 0, guaranteed: false, forbidden: true };
    }

    const matchedConditions = this.matchesConditions(
      configuration.conditions ?? [],
      runtime,
      state,
    );
    if (matchedConditions.some((condition) => condition.presence === "forbidden")) {
      return { chance: 0, guaranteed: false, forbidden: true };
    }

    const guaranteed =
      (isOverrideActive(runtimeOverride, time) &&
        runtimeOverride.status === "guaranteed") ||
      configuration.guaranteed === true ||
      matchedConditions.some((condition) => condition.presence === "guaranteed");
    const relationshipValues = this.getRelationshipValues(npcId) ?? {};
    let adjustment =
      configuration.periodModifiers?.[time.periodName] ?? 0;
    adjustment += configuration.weekdayModifiers?.[time.weekdayName] ?? 0;

    for (const [traitId, modifier] of Object.entries(
      configuration.personalityModifiers ?? {},
    )) {
      const traitValue = definition?.personality?.[traitId];
      if (Number.isFinite(traitValue)) {
        adjustment +=
          (traitValue - (modifier.reference ?? 50)) * modifier.factor;
      }
    }
    for (const [metricId, modifier] of Object.entries(
      configuration.relationshipModifiers ?? {},
    )) {
      const metricValue = relationshipValues[metricId];
      if (Number.isFinite(metricValue)) {
        adjustment +=
          (metricValue - (modifier.reference ?? 0)) * modifier.factor;
      }
    }
    for (const condition of matchedConditions) {
      adjustment += condition.chanceAdjustment ?? 0;
    }

    const maximumAdjustment =
      this.contentRegistry.getCollection("presenceRules")
        .maximumContextualAdjustment;
    adjustment = Math.max(
      -maximumAdjustment,
      Math.min(maximumAdjustment, adjustment),
    );
    return {
      chance: Math.max(0, Math.min(100, configuration.baseChance + adjustment)),
      guaranteed,
      forbidden: false,
    };
  }

  getInteractionAvailability(npcId, configuration, state, time) {
    const runtime = state.npcStates?.[npcId] ?? {};
    const override = runtime.interactionAvailabilityOverride;
    if (isOverrideActive(override, time)) {
      return override.status;
    }

    const matchedConditions = this.matchesConditions(
      configuration.conditions ?? [],
      runtime,
      state,
    );
    for (let index = matchedConditions.length - 1; index >= 0; index -= 1) {
      const status = matchedConditions[index].interactionAvailability;
      if (status !== undefined) {
        return status;
      }
    }

    return configuration.interactionAvailability ?? "available";
  }

  canInteract(npcId) {
    const presence = this.getActivityPresence();
    const entry = presence?.npcs.find((npc) => npc.npcId === npcId);

    if (!entry || !presence.locationId) {
      return { available: false, reason: "This person is not here." };
    }

    const state = this.getGameState();
    const configuration = this.getPresenceConfiguration(
      npcId,
      presence.locationId,
    );

    const availability = this.getInteractionAvailability(
      npcId,
      configuration ?? {},
      state,
      state.time,
    );

    return availability === "available"
      ? { available: true, reason: "" }
      : {
        available: false,
        reason:
          availability === "busy"
            ? "This person is busy right now."
            : availability === "unknown"
              ? "This person's availability is unknown."
              : "This person is not available for conversation right now.",
      };
  }

  generateActivityPresence(activity, time) {
    const locationId = activity.locationId ?? null;
    const state = this.getGameState();
    const entries = [];

    if (locationId) {
      for (const definition of this.getDefinitions()) {
        const configuration =
          definition.presence?.locations?.[locationId] ?? null;
        if (!configuration) {
          continue;
        }
        const result = this.calculatePresence(
          definition.id,
          definition,
          configuration,
          state,
          time,
        );
        if (result.forbidden) {
          continue;
        }
        const roll = result.guaranteed ? null : this.random();
        if (
          roll !== null &&
          (typeof roll !== "number" || !Number.isFinite(roll) || roll < 0 || roll >= 1)
        ) {
          throw new Error("The NPC presence random source must return a value in [0, 1).");
        }
        if (result.guaranteed || roll * 100 < result.chance) {
          entries.push({
            npcId: definition.id,
            interactionAvailability: this.getInteractionAvailability(
              definition.id,
              configuration,
              state,
              time,
            ),
            activityLabel: configuration.activityLabel ?? null,
          });
        }
      }
    }

    return {
      mainActivityId: activity.id,
      locationId,
      generatedAt: {
        day: time.day,
        periodIndex: time.periodIndex,
      },
      npcs: entries,
    };
  }

  getActivityPresence() {
    const presence = this.getGameState().activityPresence;
    return presence ? structuredClone(presence) : null;
  }

  getPresenceEntries() {
    return this.getGameState().activityPresence?.npcs ?? [];
  }

  getPresentNpcIds() {
    return this.getPresenceEntries().map((entry) => entry.npcId);
  }

  getEffectiveInteractionAvailability(npcId) {
    const presence = this.getActivityPresence();
    if (!presence?.locationId) {
      return null;
    }

    const isPresent = presence.npcs.some((entry) => entry.npcId === npcId);
    if (!isPresent) {
      return null;
    }

    const state = this.getGameState();
    const configuration =
      this.getPresenceConfiguration(npcId, presence.locationId) ?? {};

    return this.getInteractionAvailability(
      npcId,
      configuration,
      state,
      state.time,
    );
  }

  getAvailableNpcIds() {
    return this.getPresenceEntries()
      .filter(
        (entry) =>
          this.getEffectiveInteractionAvailability(entry.npcId) === "available",
      )
      .map((entry) => entry.npcId);
  }

  getUnavailableNpcIds() {
    return this.getPresenceEntries()
      .filter((entry) =>
        ["busy", "unavailable"].includes(
          this.getEffectiveInteractionAvailability(entry.npcId),
        ),
      )
      .map((entry) => entry.npcId);
  }

  getUnknownNpcIds() {
    const definitionsById = new Set(
      this.getDefinitions().map((definition) => definition.id),
    );
    const state = this.getGameState();

    return (state.activityPresence?.npcs ?? [])
      .filter(
        (entry) =>
          !definitionsById.has(entry.npcId) ||
          state.npcStates?.[entry.npcId]?.known !== true,
      )
      .map((entry) => entry.npcId);
  }

  getUnknownNpcIdAtSlot(slot) {
    if (!Number.isInteger(slot) || slot < 0) {
      return null;
    }
    return this.getUnknownNpcIds()[slot] ?? null;
  }

  getNpcInteractionAvailability(npcId) {
    return this.getEffectiveInteractionAvailability(npcId);
  }

  isNpcPresent(npcId) {
    return this.getPresentNpcIds().includes(npcId);
  }

  getCurrentPresenceView() {
    const state = this.getGameState();
    const presence = state.activityPresence
      ? structuredClone(state.activityPresence)
      : null;

    if (!presence) {
      return null;
    }

    const definitionsById = new Map(
      this.getDefinitions().map((definition) => [definition.id, definition]),
    );
    const knownNpcs = [];
    const unknownNpcSlots = [];

    for (const entry of presence.npcs) {
      const definition = definitionsById.get(entry.npcId);
      if (!definition || state.npcStates?.[entry.npcId]?.known !== true) {
        unknownNpcSlots.push(unknownNpcSlots.length);
        continue;
      }
      knownNpcs.push({
        id: entry.npcId,
        firstName: definition.firstName,
        lastName: definition.lastName,
        occupation: definition.occupation,
        description: definition.description,
        portrait: definition.portraits?.card ?? null,
        interactionAvailability: this.getInteractionAvailability(
          entry.npcId,
          definition.presence?.locations?.[presence.locationId] ?? {},
          state,
          state.time,
        ),
        activityLabel: entry.activityLabel,
      });
    }
    return {
      knownNpcs,
      unknownNpcCount: unknownNpcSlots.length,
      unknownPresenceSlots: unknownNpcSlots,
    };
  }

  setPresenceOverride(npcId, status, expiresAt = null) {
    if (!["guaranteed", "forbidden"].includes(status)) {
      return { success: false, message: "Presence override must be guaranteed or forbidden." };
    }
    const validation = this.validateExpiry(expiresAt);
    if (!validation.success) {
      return validation;
    }
    return this.npcManager.updateRuntimeState(npcId, {
      presenceOverride: { status, expiresAt },
    });
  }

  setInteractionAvailabilityOverride(npcId, status, expiresAt = null) {
    const statuses = this.contentRegistry.getCollection("presenceRules")
      .interactionStatuses;
    if (!statuses.includes(status)) {
      return { success: false, message: `Unknown NPC interaction status "${status}".` };
    }
    const validation = this.validateExpiry(expiresAt);
    if (!validation.success) {
      return validation;
    }
    return this.npcManager.updateRuntimeState(npcId, {
      interactionAvailabilityOverride: { status, expiresAt },
    });
  }

  validateExpiry(expiresAt) {
    if (
      expiresAt !== null &&
      (!isRecord(expiresAt) ||
        !Number.isInteger(expiresAt.day) ||
        expiresAt.day < 1 ||
        !Number.isInteger(expiresAt.periodIndex) ||
        expiresAt.periodIndex < 0 ||
        expiresAt.periodIndex >= TimeManager.PERIODS.length)
    ) {
      return {
        success: false,
        message: "NPC presence overrides require a valid in-game expiry time.",
      };
    }
    return { success: true };
  }
}
