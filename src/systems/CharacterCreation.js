export class CharacterCreation {
  static ATTRIBUTE_IDS = [
    "strength",
    "endurance",
    "intelligence",
    "perception",
    "charisma",
    "self_control",
  ];

  static ATTRIBUTE_NAMES = {
    strength: "Strength",
    endurance: "Endurance",
    intelligence: "Intelligence",
    perception: "Perception",
    charisma: "Charisma",
    self_control: "Self-Control",
  };

  static BASE_VALUE = 5;
  static BONUS_POINTS = 3;
  static MIN_VALUE = 0;
  static MAX_VALUE = 10;

  get ATTRIBUTE_IDS() {
    return [...CharacterCreation.ATTRIBUTE_IDS];
  }

  get ATTRIBUTE_NAMES() {
    return { ...CharacterCreation.ATTRIBUTE_NAMES };
  }

  createDraft() {
    return {
      firstName: "",
      lastName: "",
      attributes: Object.fromEntries(
        CharacterCreation.ATTRIBUTE_IDS.map((attributeId) => [
          attributeId,
          CharacterCreation.BASE_VALUE,
        ]),
      ),
    };
  }

  adjustAttribute(draft, attributeId, change) {
    if (!CharacterCreation.ATTRIBUTE_IDS.includes(attributeId)) {
      throw new Error(`Unknown attribute: ${attributeId}`);
    }
    if (!Number.isInteger(change)) {
      throw new Error("Attribute adjustments must be whole numbers.");
    }

    const nextDraft = structuredClone(draft);
    const nextValue = nextDraft.attributes[attributeId] + change;

    if (
      !Number.isInteger(nextValue) ||
      nextValue < CharacterCreation.MIN_VALUE ||
      nextValue > CharacterCreation.MAX_VALUE
    ) {
      return nextDraft;
    }

    const distributedPoints =
      this.getDistributedPoints(nextDraft);

    if (change > 0 && distributedPoints > CharacterCreation.BONUS_POINTS) {
      return nextDraft;
    }

    nextDraft.attributes[attributeId] = nextValue;
    return nextDraft;
  }

  getDistributedPoints(draft) {
    return CharacterCreation.ATTRIBUTE_IDS.reduce(
      (total, attributeId) =>
        total +
          (draft.attributes?.[attributeId] ?? Number.NaN) -
        CharacterCreation.BASE_VALUE,
      0,
    );
  }

  getRemainingPoints(draft) {
    return (
      CharacterCreation.BONUS_POINTS - this.getDistributedPoints(draft)
    );
  }

  validate(draft) {
    const errors = [];
    const firstName = draft.firstName?.trim() ?? "";
    const lastName = draft.lastName?.trim() ?? "";

    if (!firstName) {
      errors.push("First name is required.");
    }
    if (!lastName) {
      errors.push("Last name is required.");
    }

    for (const attributeId of CharacterCreation.ATTRIBUTE_IDS) {
      const value = draft.attributes?.[attributeId];
      if (!Number.isInteger(value)) {
        errors.push(
          `${CharacterCreation.ATTRIBUTE_NAMES[attributeId]} must be a whole number.`,
        );
      } else if (
        value < CharacterCreation.MIN_VALUE ||
        value > CharacterCreation.MAX_VALUE
      ) {
        errors.push(
          `${CharacterCreation.ATTRIBUTE_NAMES[attributeId]} must be between ${CharacterCreation.MIN_VALUE} and ${CharacterCreation.MAX_VALUE}.`,
        );
      }
    }

    const distributedPoints = this.getDistributedPoints(draft);
    if (distributedPoints !== CharacterCreation.BONUS_POINTS) {
      errors.push(
        `Exactly ${CharacterCreation.BONUS_POINTS} bonus points must be distributed.`,
      );
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  createPlayer(draft) {
    const validation = this.validate(draft);
    if (!validation.isValid) {
      const error = new Error("Character creation is invalid.");
      error.validationErrors = validation.errors;
      throw error;
    }

    return {
      firstName: draft.firstName.trim(),
      lastName: draft.lastName.trim(),
      attributes: Object.fromEntries(
        CharacterCreation.ATTRIBUTE_IDS.map((attributeId) => [
          attributeId,
          draft.attributes[attributeId],
        ]),
      ),
      skills: {},
      traits: [],
      conditions: [],
      appearance: {
        original: {
          body: "body_00",
          haircut: "haircut_03",
          outfit: "outfit_01",
        },
        temporary: null,
      },
    };
  }
}
