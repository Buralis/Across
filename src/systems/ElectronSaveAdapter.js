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
            filenames.map(async (filename) => ({
                slotId: filename.replace(/\.json$/, ""),
                serialized: JSON.stringify(await this.api.load(filename)),
            })),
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