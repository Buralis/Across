
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const PORTRAIT_ROOT = "assets/portraits";

export function getActiveAppearance(appearance) {
  if (!isRecord(appearance) || !isRecord(appearance.original)) {
    throw new Error("A valid original appearance is required.");
  }

  return {
    ...appearance.original,
    ...(appearance.temporary ?? {}),
  };
}

export class PortraitManager {
  constructor({ contentRegistry }) {
    if (!contentRegistry) {
      throw new Error("PortraitManager requires content.");
    }

    this.contentRegistry = contentRegistry;
  }

  validateAppearance(appearance) {
    if (
      !isRecord(appearance) ||
      !isRecord(appearance.original) ||
      (appearance.temporary !== null &&
        !isRecord(appearance.temporary))
    ) {
      throw new Error("Invalid player appearance.");
    }

    const fields = ["body", "haircut", "outfit"];

    for (const section of [
      appearance.original,
      appearance.temporary,
    ]) {
      if (section === null) continue;

      for (const field of fields) {
        if (
          section[field] !== undefined &&
          (typeof section[field] !== "string" ||
            !/^[a-z][a-z0-9_]*$/.test(section[field]))
        ) {
          throw new Error(`Invalid appearance field: ${field}.`);
        }
      }
    }

    if (
      typeof appearance.original.body !== "string" ||
      typeof appearance.original.haircut !== "string" ||
      typeof appearance.original.outfit !== "string"
    ) {
      throw new Error("Original appearance is incomplete.");
    }
  }

  select(appearance) {
    this.validateAppearance(appearance);

    const active = getActiveAppearance(appearance);

    const layers = [
      {
        id: "body",
        image: `${PORTRAIT_ROOT}/body/${active.body}/base.png`,
        zIndex: 1,
      },
      {
        id: "outfit",
        image: `${PORTRAIT_ROOT}/body/${active.body}/${active.outfit}.png`,
        zIndex: 2,
      },
      {
        id: "haircut",
        image: `${PORTRAIT_ROOT}/haircuts/${active.haircut}.png`,
        zIndex: 3,
      },
    ];

    return {
      id: "player_paperdoll",
      layers,
      appearance: active,
      fallback: false,
    };
  }
}
