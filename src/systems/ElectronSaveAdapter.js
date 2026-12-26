export class ElectronSaveAdapter {
    constructor({ api = globalThis.window?.across?.saves } = {}) {
        if (
            !api ||
            typeof api.list !== "function" ||
            typeof api.load !== "function" ||
            typeof api.write !== "function" ||
            typeof api.delete !== "function"
        ) {
            throw new Error("Electron save storage is unavailable.");
        }

        this.api = api;
    }

    async entries() {
        const filenames = await this.api.list();

        return Promise.all(
            filenames
                .filter((filename) => typeof filename === "string" && filename.endsWith(".json"))
                .map(async (filename) => {
                    const slotId = filename.slice(0, -5);

                    if (!/^[a-zA-Z0-9_-]+$/.test(slotId)) {
                        return {
                            slotId,
                            serialized: null,
                            readError: "Invalid save filename.",
                        };
                    }

                    try {
                        return {
                            slotId,
                            serialized: JSON.stringify(await this.api.load(filename)),
                        };
                    } catch (error) {
                        return {
                            slotId,
                            serialized: null,
                            readError: error.message || "Unable to read save file.",
                        };
                    }
                }),
        );
    }

    async read(slotId) {
        try {
            const record = await this.api.load(`${slotId}.json`);
            return JSON.stringify(record);
        } catch (error) {
            if (error.message?.includes("ENOENT")) {
                return null;
            }

            throw error;
        }
    }

    async write(slotId, serialized) {
        await this.api.write(`${slotId}.json`, JSON.parse(serialized));
    }

    async delete(slotId) {
        try {
            await this.api.delete(`${slotId}.json`);
            return true;
        } catch (error) {
            if (error.message?.includes("ENOENT")) {
                return false;
            }
            throw error;
        }
    }
}