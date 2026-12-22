
function parseVersion(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    return null;
  }

  return version.split(".").map(Number);
}

function isVersionCompatible(gameVersion, minimumGameVersion) {
  const game = parseVersion(gameVersion);
  const minimum = parseVersion(minimumGameVersion);

  if (!game || !minimum) {
    return false;
  }

  for (let i = 0; i < 3; i++) {
    if (game[i] > minimum[i]) return true;
    if (game[i] < minimum[i]) return false;
  }

  return true;
}

export class PackManager {
  constructor({ storage }) {
    if (!storage) {
      throw new Error("Pack storage is required.");
    }

    this.storage = storage;
    this.packs = [];
  }

  async discoverPacks() {
    const [discovered, gameVersion] = await Promise.all([
      this.storage.list(),
      this.storage.getGameVersion(),
    ]);

    this.packs = discovered.map((pack) => {
      const errors = [];

      if (
        !pack.manifest ||
        typeof pack.manifest !== "object" ||
        Array.isArray(pack.manifest)
      ) {
        errors.push(pack.error || "Invalid manifest.");
      } else {
        const { id, name, author, version, minimumGameVersion } =
          pack.manifest;

        for (const [field, value] of Object.entries({
          id,
          name,
          author,
          version,
        })) {
          if (typeof value !== "string" || !value.trim()) {
            errors.push(`Missing or invalid field: ${field}`);
          }
        }

        if (minimumGameVersion !== undefined) {
          if (!parseVersion(minimumGameVersion)) {
            errors.push("Invalid field: minimumGameVersion");
          } else if (
            !isVersionCompatible(gameVersion, minimumGameVersion)
          ) {
            errors.push(
              `Requires Across ${minimumGameVersion} or newer. Current version: ${gameVersion}.`
            );
          }
        }
      }

      return {
        ...pack,
        valid: errors.length === 0,
        errors,
      };
    });

    const packsById = new Map();

    for (const pack of this.packs) {
      if (!pack.valid) continue;

      const id = pack.manifest.id;
      const matchingPacks = packsById.get(id) || [];

      matchingPacks.push(pack);
      packsById.set(id, matchingPacks);
    }

    for (const matchingPacks of packsById.values()) {
      if (matchingPacks.length > 1) {
        for (const pack of matchingPacks) {
          pack.valid = false;
          pack.errors.push("Duplicate pack ID.");
        }
      }
    }

    return this.getPacks();
  }

  getPacks() {
    return this.packs.map((pack) => ({
      ...pack,
      errors: [...pack.errors],
    }));
  }
}
