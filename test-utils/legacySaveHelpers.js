const CORE_ATTRIBUTES = [
  "strength",
  "endurance",
  "intelligence",
  "perception",
  "charisma",
  "self_control",
];

export function convertSaveToLegacyAttributeScale(record) {
  for (const field of ["attributes", "baseAttributes"]) {
    const values = record.gameState.player[field];
    if (!values) continue;
    for (const id of CORE_ATTRIBUTES) {
      if (Number.isFinite(values[id])) values[id] *= 10;
    }
  }
  for (const effect of record.gameState.activeEffects ?? []) {
    if (
      effect.type === "attribute_modifier" &&
      CORE_ATTRIBUTES.includes(effect.target)
    ) {
      effect.value *= 10;
    }
  }
  return record;
}
