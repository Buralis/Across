const DEFAULT_RULES = {
  minimumTarget: 5,
  maximumTarget: 95,
  criticalSuccessMaximum: 5,
  criticalFailureMinimum: 96,
};
const ATTRIBUTE_IDS = new Set([
  "strength",
  "endurance",
  "intelligence",
  "perception",
  "charisma",
  "self_control",
]);

export class DiceManager {
  constructor({
    getGameState,
    random = Math.random,
    rules = DEFAULT_RULES,
    events = null,
    getInfluenceDefinitions = () => [],
  }) {
    if (
      typeof getGameState !== "function" ||
      typeof random !== "function" ||
      typeof getInfluenceDefinitions !== "function"
    ) {
      throw new Error("DiceManager requires game state and random providers.");
    }

    this.getGameState = getGameState;
    this.random = random;
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.events = events;
    this.getInfluenceDefinitions = getInfluenceDefinitions;
    this.validateRules();
  }

  validateRules() {
    const {
      minimumTarget,
      maximumTarget,
      criticalSuccessMaximum,
      criticalFailureMinimum,
    } = this.rules;

    if (
      !Number.isInteger(minimumTarget) ||
      !Number.isInteger(maximumTarget) ||
      minimumTarget < 1 ||
      minimumTarget > 100 ||
      maximumTarget < 1 ||
      maximumTarget > 100 ||
      minimumTarget > maximumTarget ||
      !Number.isInteger(criticalSuccessMaximum) ||
      !Number.isInteger(criticalFailureMinimum) ||
      criticalSuccessMaximum < 1 ||
      criticalSuccessMaximum > 100 ||
      criticalFailureMinimum < 1 ||
      criticalFailureMinimum > 100 ||
      criticalSuccessMaximum >= criticalFailureMinimum
    ) {
      throw new Error("DiceManager has invalid D100 rules.");
    }
  }

  resolve({
    attributeId,
    skillId = null,
    skillBonus,
    modifiers = [],
    difficulty = 0,
    context = null,
    explanation = null,
  }) {
    const state = this.getGameState();
    const rawAttribute = state.player?.attributes?.[attributeId];
    if (
      typeof attributeId !== "string" ||
      !Number.isFinite(rawAttribute) ||
      (ATTRIBUTE_IDS.has(attributeId) &&
        (rawAttribute < 0 || rawAttribute > 10))
    ) {
      throw new Error(`Unknown check attribute: ${attributeId}`);
    }
    const attribute = ATTRIBUTE_IDS.has(attributeId)
      ? rawAttribute * 10
      : rawAttribute;
    if (
      skillId !== null &&
      (typeof skillId !== "string" || skillId.length === 0)
    ) {
      throw new Error("A check skill ID must be a non-empty string.");
    }
    if (!Number.isFinite(difficulty)) {
      throw new Error("Check difficulty must be a finite number.");
    }
    if (
      context !== null &&
      (typeof context !== "string" || !/^[a-z][a-z0-9_]*$/.test(context))
    ) {
      throw new Error("A check context must be a valid ID or null.");
    }
    if (
      skillBonus !== undefined &&
      !Number.isFinite(skillBonus)
    ) {
      throw new Error("A check skill bonus must be a finite number.");
    }
    if (
      !Array.isArray(modifiers) ||
      modifiers.some(
        (modifier) =>
          !modifier ||
          typeof modifier.id !== "string" ||
          !Number.isFinite(modifier.value),
      )
    ) {
      throw new Error("Check modifiers require an ID and finite value.");
    }
    if (explanation !== null && typeof explanation !== "string") {
      throw new Error("A check explanation must be a string or null.");
    }

    const effectiveSkillBonus =
      skillBonus ??
      (skillId ? state.player.skills?.[skillId] ?? 0 : 0);
    const activeEffects = state.activeEffects ?? [];
    const attributeEffects = activeEffects
      .filter(
        (effect) =>
          effect.type === "attribute_modifier" &&
          effect.target === attributeId,
      )
      .map(({ id, value, duration, expiresAt }) => ({
        id,
        value,
        duration,
        expiresAt,
      }));
    const skillEffects = skillId
      ? activeEffects
          .filter(
            (effect) =>
              effect.type === "skill_modifier" && effect.target === skillId,
          )
          .map(({ id, value, duration, expiresAt }) => ({
            id,
            value,
            duration,
            expiresAt,
          }))
      : [];
    const influenceModifiers = this.getInfluenceDefinitions().flatMap(
      (definition) => {
        const influence = state.influences?.[definition.id];
        if (!influence) return [];
        return definition.checkModifiers
          .filter((rule) => {
            const contexts = rule.contexts ?? [];
            const attributeIds = rule.attributeIds ?? [];
            const skillIds = rule.skillIds ?? [];
            const matchesContext =
              contexts.length === 0 || contexts.includes(context);
            const hasTarget =
              attributeIds.length > 0 || skillIds.length > 0;
            const matchesTarget =
              !hasTarget ||
              attributeIds.includes(attributeId) ||
              (skillId !== null && skillIds.includes(skillId));
            return matchesContext && matchesTarget;
          })
          .map((rule) => ({
            id: `influence_${definition.id}`,
            value: rule.valuePerIntensity * influence.intensity,
            label: definition.name,
          }));
      },
    );
    const allModifiers = [...modifiers, ...influenceModifiers];
    const contextualModifier = modifiers.reduce(
      (total, modifier) => total + modifier.value,
      0,
    ) + influenceModifiers.reduce((total, modifier) => total + modifier.value, 0);
    const uncappedTarget =
      attribute + effectiveSkillBonus + contextualModifier - difficulty;
    const target = Math.min(
      this.rules.maximumTarget,
      Math.max(this.rules.minimumTarget, uncappedTarget),
    );

    const randomValue = this.random();
    if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue >= 1) {
      throw new Error("The D100 random source must return a value in [0, 1).");
    }
    const roll = Math.floor(randomValue * 100) + 1;
    const success = roll <= target;
    let outcome = success ? "success" : "failure";

    if (success && roll <= this.rules.criticalSuccessMaximum) {
      outcome = "critical_success";
    } else if (!success && roll >= this.rules.criticalFailureMinimum) {
      outcome = "critical_failure";
    }

    const result = {
      roll,
      target,
      outcome,
      success,
      modifiers: {
        attribute: {
          id: attributeId,
          base: ATTRIBUTE_IDS.has(attributeId)
            ? (state.player.baseAttributes?.[attributeId] ?? rawAttribute) * 10
            : state.player.baseAttributes?.[attributeId] ?? attribute,
          effects: attributeEffects,
          effective: attribute,
        },
        skill: {
          id: skillId,
          base: skillId
            ? state.player.baseSkills?.[skillId] ?? 0
            : 0,
          effects: skillEffects,
          effective: effectiveSkillBonus,
        },
        contextual: structuredClone(allModifiers),
        total: effectiveSkillBonus + contextualModifier,
        difficulty,
        uncappedTarget,
      },
      explanation,
      context,
    };

    this.events?.emit("check:resolved", result);
    return result;
  }
}
