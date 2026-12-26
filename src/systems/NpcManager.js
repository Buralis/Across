import { TimeManager } from "../engine/TimeManager.js";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidNumericMap(values, idPattern = null) {
  return (
    isRecord(values) &&
    Object.entries(values).every(
      ([id, value]) =>
        (!idPattern || idPattern.test(id)) && Number.isFinite(value) && value >= 0 && value <= 100,
    )
  );
}

function isValidExpiry(expiresAt) {
  return (
    expiresAt === null ||
    (isRecord(expiresAt) &&
      Number.isInteger(expiresAt.day) &&
      expiresAt.day >= 1 &&
      Number.isInteger(expiresAt.periodIndex) &&
      expiresAt.periodIndex >= 0 &&
      expiresAt.periodIndex < TimeManager.PERIODS.length)
  );
}

export class NpcManager {
  constructor({
    contentRegistry,
    getGameState,
    updateNpcRuntimeStates,
    updateGameState,
    events = null,
  }) {
    if (
      !contentRegistry ||
      typeof getGameState !== "function" ||
      typeof updateNpcRuntimeStates !== "function" ||
      typeof updateGameState !== "function"
    ) {
      throw new Error("NpcManager requires content and runtime state interfaces.");
    }

    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.updateNpcRuntimeStates = updateNpcRuntimeStates;
    this.updateGameState = updateGameState;
    this.events = events;
  }

  getDefinition(npcId) {
    const definition = this.contentRegistry
      .getCollection("npcs")
      .find((entry) => entry.id === npcId);
    return definition ? structuredClone(definition) : null;
  }

  getDefinitions() {
    return structuredClone(this.contentRegistry.getCollection("npcs"));
  }

  getRuntimeState(npcId) {
    const state = this.getGameState().npcStates?.[npcId];
    return state ? structuredClone(state) : null;
  }

  getKnownNpcs() {
    const state = this.getGameState();
    return this.contentRegistry
      .getCollection("npcs")
      .filter((definition) => state.npcStates?.[definition.id]?.known === true)
      .map((definition) => ({
        definition: structuredClone(definition),
        runtime: structuredClone(state.npcStates[definition.id]),
      }));
  }

  getPersonalityTraits(npcId) {
    const definition = this.getDefinition(npcId);
    return definition?.personality ?? null;
  }
  ensureState(npcId) {
    const exists = this.contentRegistry
      .getCollection("npcs")
      .some((definition) => definition.id === npcId);

    if (!exists) {
      return { success: false, message: `Unknown NPC "${npcId}".` };
    }

    const current = this.getGameState();
    if (
      current.npcStates?.[npcId] &&
      current.relationshipBases?.[npcId] &&
      current.relationships?.[npcId] &&
      Array.isArray(current.relationshipStatuses?.[npcId])
    ) {
      return {
        success: true,
        changed: false,
        runtime: structuredClone(current.npcStates[npcId]),
      };
    }

    const reconciled = this.reconcileSnapshot(current);
    this.updateGameState(reconciled);
    this.events?.emit("npc:state-initialized", {
      npcId,
      runtime: structuredClone(reconciled.npcStates[npcId]),
    });
    return {
      success: true,
      changed: true,
      runtime: structuredClone(reconciled.npcStates[npcId]),
    };
  }

  createRuntimeState(definition) {
    return {
      known: definition.initiallyKnown ?? true,
      currentLocationId: null,
      currentAvailability: null,
      mood: null,
      health: null,
      employmentStatus:
        definition.initialEmploymentStatus ??
        (definition.workplaceId ? "employed" : "unknown"),
      attributes: structuredClone(definition.initialAttributes ?? {}),
      skills: structuredClone(definition.initialSkills ?? {}),
      flags: {},
      variables: {},
      presenceOverride: null,
      interactionAvailabilityOverride: null,
    };
  }

  reconcileSnapshot(snapshot) {
    const next = structuredClone(snapshot);
    next.npcStates ??= {};
    next.relationships ??= {};
    next.relationshipBases ??= {};
    next.relationshipStatuses ??= {};
    next.relationshipHistory ??= [];

    const npcDefinitions = this.contentRegistry.getCollection("npcs");
    const knownNpcIds = new Set(npcDefinitions.map(({ id }) => id));

    // Remove runtime data owned by content that is no longer installed. Keeping
    // these keys would make otherwise healthy saves fail reference validation.
    for (const field of [
      "npcStates",
      "relationships",
      "relationshipBases",
      "relationshipStatuses",
    ]) {
      for (const npcId of Object.keys(next[field])) {
        if (!knownNpcIds.has(npcId)) delete next[field][npcId];
      }
    }
    next.relationshipHistory = next.relationshipHistory.filter((entry) =>
      knownNpcIds.has(entry?.npcId),
    );

    const knownLocationIds = new Set(
      this.contentRegistry.getCollection("locations").map(({ id }) => id),
    );
    for (const runtime of Object.values(next.npcStates)) {
      if (
        runtime.currentLocationId !== null &&
        !knownLocationIds.has(runtime.currentLocationId)
      ) {
        runtime.currentLocationId = null;
      }
    }

    const relationshipRules =
      this.contentRegistry.getCollection("relationshipRules");
    const minimum = relationshipRules.relationshipScale.minimum;

    for (const definition of npcDefinitions) {
      const { id } = definition;
      next.npcStates[id] ??= this.createRuntimeState(definition);
      next.relationshipBases[id] ??= {};
      next.relationships[id] ??= {};

      for (const { id: metricId } of relationshipRules.metrics) {
        const initialValue = definition.initialRelationships?.[metricId] ?? minimum;
        if (!Number.isFinite(next.relationshipBases[id][metricId])) {
          next.relationshipBases[id][metricId] = initialValue;
        }
        if (!Number.isFinite(next.relationships[id][metricId])) {
          next.relationships[id][metricId] =
            next.relationshipBases[id][metricId];
        }
      }

      if (!Array.isArray(next.relationshipStatuses[id])) {
        next.relationshipStatuses[id] = [
          ...(definition.initialStatuses ?? []),
        ];
      }
    }

    return next;
  }

  updateRuntimeState(npcId, updates) {
    const initialized = this.ensureState(npcId);

    if (!initialized.success) {
      return {
        success: false,
        message: `No runtime state exists for NPC "${npcId}".`,
      };
    }

    const current = initialized.runtime;

    if (!isRecord(updates) || Object.keys(updates).length === 0) {
      return {
        success: false,
        message: "NPC runtime updates must be a non-empty object.",
      };
    }

    const next = { ...current };

    for (const [field, value] of Object.entries(updates)) {
      if (field === "known") {
        if (typeof value !== "boolean") {
          return { success: false, message: "NPC known state must be boolean." };
        }
        next.known = value;
      } else if (field === "currentLocationId") {
        const locationExists =
          value === null ||
          (typeof value === "string" &&
            this.contentRegistry
              .getCollection("locations")
              .some((location) => location.id === value));

        if (!locationExists) {
          return {
            success: false,
            message: "NPC location must reference a known location.",
          };
        }

        next.currentLocationId = value;
      } else if (field === "currentAvailability") {
        if (value !== null && typeof value !== "boolean") {
          return { success: false, message: "NPC availability must be boolean or unknown." };
        }
        next.currentAvailability = value;
      } else if (field === "mood" || field === "health") {
        if (
          value !== null &&
          (!Number.isFinite(value) ||
            value < 0 ||
            value > 100)
        ) {
          return { success: false, message: `NPC ${field} is outside its valid range.` };
        }
        next[field] = value;
      } else if (field === "employmentStatus") {
        if (typeof value !== "string" || !value.trim()) {
          return { success: false, message: "NPC employment status must be text." };
        }
        next.employmentStatus = value;
      } else if (field === "attributes") {
        if (!isValidNumericMap(value, /^(strength|endurance|intelligence|perception|charisma|self_control)$/)) {
          return { success: false, message: "NPC attributes contain invalid values." };
        }
        next.attributes = { ...current.attributes, ...value };
      } else if (field === "skills") {
        if (!isValidNumericMap(value, /^[a-z][a-z0-9_]*$/)) {
          return { success: false, message: "NPC skills contain invalid values." };
        }
        next.skills = { ...current.skills, ...value };
      } else if (field === "flags") {
        if (!isRecord(value) || Object.values(value).some((flag) => typeof flag !== "boolean")) {
          return { success: false, message: "NPC flags must contain boolean values." };
        }
        next.flags = { ...current.flags, ...value };
      } else if (field === "variables") {
        if (!isRecord(value) || Object.values(value).some((variable) => !Number.isFinite(variable))) {
          return { success: false, message: "NPC variables must contain numeric values." };
        }
        next.variables = { ...current.variables, ...value };
      } else if (field === "presenceOverride") {
        if (
          value !== null &&
          (!isRecord(value) ||
            !["guaranteed", "forbidden"].includes(value.status) ||
            !isValidExpiry(value.expiresAt))
        ) {
          return { success: false, message: "NPC presence override is invalid." };
        }
        next.presenceOverride = value ? structuredClone(value) : null;
      } else if (field === "interactionAvailabilityOverride") {
        const statuses = this.contentRegistry.getCollection("presenceRules")
          .interactionStatuses;
        if (
          value !== null &&
          (!isRecord(value) ||
            !statuses.includes(value.status) ||
            !isValidExpiry(value.expiresAt))
        ) {
          return {
            success: false,
            message: "NPC interaction availability override is invalid.",
          };
        }
        next.interactionAvailabilityOverride = value
          ? structuredClone(value)
          : null;
      } else {
        return { success: false, message: `Unsupported NPC runtime field "${field}".` };
      }
    }

    const npcStates = structuredClone(this.getGameState().npcStates);
    npcStates[npcId] = next;
    this.updateNpcRuntimeStates(npcStates);
    this.events?.emit("npc:state-updated", {
      npcId,
      runtime: structuredClone(next),
    });
    return { success: true, runtime: structuredClone(next) };
  }
}
