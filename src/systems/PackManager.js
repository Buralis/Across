import packageJson from "../../package.json";

const GAME_VERSION = packageJson.version;

function isVersionCompatible(minimumVersion, currentVersion) {
    const parseVersion = (version) => {
        if (!/^\d+\.\d+\.\d+$/.test(version)) {
            return null;
        }

        return version.split(".").map(Number);
    };

    const minimum = parseVersion(minimumVersion);
    const current = parseVersion(currentVersion);

    if (!minimum || !current) {
        return false;
    }

    for (let i = 0; i < 3; i++) {
        if (current[i] > minimum[i]) return true;
        if (current[i] < minimum[i]) return false;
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
        const discovered = await this.storage.list();

        this.packs = discovered.map((pack) => {
            const errors = [];

            if (!pack.manifest || typeof pack.manifest !== "object" || Array.isArray(pack.manifest)) {
                errors.push(pack.error || "Invalid manifest.");
            } else {
                if (
                    typeof minimumGameVersion === "string" &&
                    !isVersionCompatible(minimumGameVersion, GAME_VERSION)
                ) {
                    errors.push(
                        `Requires game version ${minimumGameVersion} or newer.`
                    );
                }
                const { id, name, author, version, minimumGameVersion } = pack.manifest;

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

                if (
                    minimumGameVersion !== undefined &&
                    typeof minimumGameVersion !== "string"
                ) {
                    errors.push("Invalid field: minimumGameVersion");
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