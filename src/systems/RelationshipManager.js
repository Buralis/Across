function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class RelationshipManager {
  constructor({
    npcManager,
    getGameState,
    applyEffects,
    updateStatuses,
    rules,
    events = null,
  }) {
    if (
      !npcManager ||
      typeof getGameState !== "function" ||
      typeof applyEffects !== "function" ||
      typeof updateStatuses !== "function" ||
      !rules
    ) {
      throw new Error("RelationshipManager requires NPC, state, and effect interfaces.");
    }

    this.npcManager = npcManager;
    this.getGameState = getGameState;
    this.applyEffects = applyEffects;
    this.updateStatuses = updateStatuses;
    this.rules = structuredClone(rules);
    this.events = events;
    this.metricIds = new Set(rules.metrics.map((metric) => metric.id));
    this.statusById = new Map(
      rules.statuses.map((status) => [status.id, status.label]),
    );
  }

  getValues(npcId) {
    const initialized = this.npcManager.ensureState(npcId);
    if (!initialized.success) {
      return null;
    }
    const values = this.getGameState().relationships?.[npcId] ?? {};
    return Object.fromEntries(
      this.rules.metrics.map(({ id }) => [
        id,
        Number.isFinite(values[id])
          ? values[id]
          : this.rules.relationshipScale.minimum,
      ]),
    );
  }

  getStatuses(npcId) {
    const initialized = this.npcManager.ensureState(npcId);
    if (!initialized.success) {
      return null;
    }
    return [...(this.getGameState().relationshipStatuses?.[npcId] ?? [])];
  }

  getStatusLabels(npcId) {
    const statuses = this.getStatuses(npcId);
    if (!statuses) {
      return null;
    }
    return statuses.map((id) => this.statusById.get(id) ?? id);
  }

  getHistory(npcId) {
    const initialized = this.npcManager.ensureState(npcId);
    if (!initialized.success) {
      return null;
    }
    return structuredClone(
      (this.getGameState().relationshipHistory ?? []).filter(
        (entry) => entry.npcId === npcId,
      ),
    );
  }

  getQualitativeFeedback(npcId, change) {
    if (!Number.isFinite(change)) {
      throw new Error("Relationship feedback requires an actual numeric change.");
    }
    const feedback = this.rules.feedback;
    if (!feedback || Math.abs(change) < feedback.minimumChange || change === 0) {
      return null;
    }
    const definition = this.npcManager.getDefinition(npcId);
    if (!definition) return null;
    const template = change > 0 ? feedback.positive : feedback.negative;
    return template.replaceAll(
      "{name}",
      `${definition.firstName} ${definition.lastName}`,
    );
  }

  modify(npcId, changes, source = null) {
    if (!this.npcManager.ensureState(npcId).success) {
      return { success: false, message: `Unknown NPC "${npcId}".` };
    }
    if (!isRecord(changes) || Object.keys(changes).length === 0) {
      return {
        success: false,
        message: "Relationship changes must be a non-empty object.",
      };
    }

    const effects = [];
    for (const [metric, value] of Object.entries(changes)) {
      if (!this.metricIds.has(metric) || !Number.isFinite(value)) {
        return {
          success: false,
          message: `Invalid relationship change for "${metric}".`,
        };
      }
      if (value !== 0) {
        effects.push({
          type: "relationship",
          target: { characterId: npcId, metric },
          value,
        });
      }
    }

    if (effects.length === 0) {
      return { success: true, applied: [], ignored: [], notifications: [] };
    }
    return this.applyEffects(effects, source);
  }

  setStatuses(npcId, statuses, source = null) {
    if (!this.npcManager.ensureState(npcId).success) {
      return { success: false, message: `Unknown NPC "${npcId}".` };
    }
    if (
      !Array.isArray(statuses) ||
      statuses.some((status) => !this.statusById.has(status)) ||
      new Set(statuses).size !== statuses.length
    ) {
      return {
        success: false,
        message: "Relationship statuses must be unique supported status IDs.",
      };
    }

    const previous = [
      ...(this.getGameState().relationshipStatuses?.[npcId] ?? []),
    ];
    if (previous.length === statuses.length && previous.every((id, index) => id === statuses[index])) {
      return { success: true, changed: false, statuses: previous };
    }
    const next = [...statuses];
    this.updateStatuses(npcId, next, {
      npcId,
      type: "status",
      action: "set",
      previous,
      current: next,
      source: source ? structuredClone(source) : null,
    });
    this.events?.emit("relationship:status-changed", {
      npcId,
      previous,
      statuses: next,
      source: source ? structuredClone(source) : null,
    });
    return { success: true, changed: true, statuses: next };
  }

  addStatus(npcId, statusId, source = null) {
    const current = this.getStatuses(npcId);
    if (!current) {
      return { success: false, message: `Unknown NPC "${npcId}".` };
    }
    if (!this.statusById.has(statusId)) {
      return { success: false, message: `Unknown relationship status "${statusId}".` };
    }
    if (current.includes(statusId)) {
      return { success: true, changed: false, statuses: current };
    }
    return this.setStatuses(npcId, [...current, statusId], source);
  }

  removeStatus(npcId, statusId, source = null) {
    const current = this.getStatuses(npcId);
    if (!current) {
      return { success: false, message: `Unknown NPC "${npcId}".` };
    }
    if (!current.includes(statusId)) {
      return { success: true, changed: false, statuses: current };
    }
    return this.setStatuses(
      npcId,
      current.filter((id) => id !== statusId),
      source,
    );
  }
}
