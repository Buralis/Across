function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class PortraitManager {
  constructor({ contentRegistry }) {
    if (!contentRegistry) {
      throw new Error("PortraitManager requires content.");
    }
    this.contentRegistry = contentRegistry;
  }

  matches(definition, appearance) {
    if (
      definition.appearanceProfile &&
      definition.appearanceProfile !== appearance.profileId
    ) {
      return false;
    }
    if (
      Object.entries(definition.characteristics ?? {}).some(
        ([key, value]) => appearance.characteristics?.[key] !== value,
      )
    ) {
      return false;
    }
    return Object.entries(definition.flags ?? {}).every(
      ([key, value]) => appearance.flags?.[key] === value,
    );
  }

  select(appearance) {
    if (
      !isRecord(appearance) ||
      typeof appearance.profileId !== "string" ||
      !isRecord(appearance.characteristics) ||
      !isRecord(appearance.flags)
    ) {
      throw new Error("A valid appearance profile is required for portrait selection.");
    }
    const definitions = this.contentRegistry.getCollection("portraits");
    const selected = definitions
      .filter(
        (definition) =>
          !definition.fallback &&
          typeof definition.image === "string" &&
          this.matches(definition, appearance),
      )
      .sort(
        (left, right) =>
          right.priority - left.priority || left.id.localeCompare(right.id),
      )[0];
    return (
      selected ??
      definitions.find((definition) => definition.fallback) ?? {
        id: "portrait_placeholder",
        image: null,
        fallback: true,
      }
    );
  }
}
