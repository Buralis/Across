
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
    this.npcs = [];
    this.dialogues = [];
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
          } else if (!isVersionCompatible(gameVersion, minimumGameVersion)) {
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

    this.npcs = [];
    this.dialogues = [];

    const validPacks = this.packs.filter((pack) => pack.valid);
    const npcEntries = [];
    const dialogueEntries = [];

    await Promise.all(
      validPacks.map(async (pack) => {
        try {
          pack.npcFiles = await this.storage.listNpcs(pack.directory);

          for (const file of pack.npcFiles) {
            const npc = file.npc;

            if (
              file.error ||
              !npc ||
              typeof npc !== "object" ||
              Array.isArray(npc) ||
              typeof npc.id !== "string" ||
              !/^[a-z][a-z0-9_]*$/.test(npc.id) ||
              !["firstName", "lastName", "gender", "occupation", "description"]
                .every((field) =>
                  typeof npc[field] === "string" && npc[field].trim()
                ) ||
              !Number.isInteger(npc.age) ||
              npc.age < 1
            ) {
              pack.errors.push(
                `NPC file "${file.filename}": Invalid or incomplete NPC definition.`
              );
              continue;
            }

            npcEntries.push({
              npc,
              pack,
              filename: file.filename,
            });
          }
        } catch (error) {
          pack.npcFiles = [];
          pack.errors.push(`Unable to load NPC files: ${error.message}`);
        }

        try {
          pack.dialogueFiles = await this.storage.listDialogues(pack.directory);

          for (const file of pack.dialogueFiles) {
            if (file.error) {
              pack.errors.push(
                `Dialogue file "${file.filename}": ${file.error}`
              );
              continue;
            }

            const dialogue = file.dialogue;

            if (
              !dialogue ||
              typeof dialogue !== "object" ||
              Array.isArray(dialogue) ||
              typeof dialogue.id !== "string" ||
              !dialogue.id.trim()
            ) {
              pack.errors.push(
                `Dialogue file "${file.filename}": Invalid dialogue definition.`
              );
              continue;
            }

            dialogueEntries.push({
              ...dialogue,
              source: {
                packId: pack.manifest.id,
                packName: pack.manifest.name,
                filename: file.filename,
              },
            });
          }
        } catch (error) {
          pack.errors.push(`Dialogue loading failed: ${error.message}`);
        }
      })
    );

    const dialogueIds = new Map();

    for (const dialogue of dialogueEntries) {
      const entries = dialogueIds.get(dialogue.id) || [];
      entries.push(dialogue);
      dialogueIds.set(dialogue.id, entries);
    }

    for (const [dialogueId, entries] of dialogueIds) {
      if (entries.length > 1) {
        for (const dialogue of entries) {
          const pack = this.packs.find(
            (item) => item.manifest?.id === dialogue.source.packId
          );

          pack?.errors.push(`Duplicate dialogue ID "${dialogueId}".`);
        }
      } else {
        this.dialogues.push(entries[0]);
      }
    }

    const npcIds = new Map();

    for (const entry of npcEntries) {
      const entries = npcIds.get(entry.npc.id) || [];
      entries.push(entry);
      npcIds.set(entry.npc.id, entries);
    }

    for (const entries of npcIds.values()) {
      if (entries.length > 1) {
        for (const entry of entries) {
          entry.pack.errors.push(
            `NPC "${entry.npc.id}" has a duplicate ID.`
          );
        }
        continue;
      }

      const { npc, pack, filename } = entries[0];

      this.npcs.push({
        ...npc,
        source: {
          packId: pack.manifest.id,
          packName: pack.manifest.name,
          filename,
        },
      });
    }

    const npcsById = new Map();

    for (const npc of this.npcs) {
      const matchingNpcs = npcsById.get(npc.id) || [];
      matchingNpcs.push(npc);
      npcsById.set(npc.id, matchingNpcs);
    }

    const duplicateNpcIds = new Set();

    for (const [npcId, matchingNpcs] of npcsById) {
      if (matchingNpcs.length > 1) {
        duplicateNpcIds.add(npcId);

        for (const npc of matchingNpcs) {
          const pack = this.packs.find(
            (entry) => entry.manifest?.id === npc.source.packId
          );

          pack?.errors.push(`Duplicate NPC ID: "${npcId}".`);
        }
      }
    }

    this.npcs = this.npcs.filter(
      (npc) => !duplicateNpcIds.has(npc.id)
    );

    return this.getPacks();
  }


  addNpcValidationErrors(validationErrors) {
    for (const error of validationErrors) {
      const npc = this.npcs.find(
        (entry) => entry.id === error.npcId
      );

      if (!npc) continue;

      const pack = this.packs.find(
        (entry) => entry.manifest?.id === npc.source.packId
      );

      if (pack) {
        pack.errors.push(
          `NPC "${npc.id}": ${error.message}`
        );
      }
    }
  }

  getPacks() {
    return this.packs.map((pack) => ({
      ...pack,
      errors: [...pack.errors],
    }));
  }

  getNpcs() {
    return this.npcs.map((npc) => ({
      ...npc,
      source: { ...npc.source },
    }));
  }

  getDialogues() {
    return this.dialogues.map((dialogue) => ({
      ...dialogue,
      source: { ...dialogue.source },
    }));
  }

  addDialogueValidationErrors(validationErrors) {
    for (const error of validationErrors) {
      const dialogue = this.dialogues.find(
        (item) => item.id === error.dialogueId
      );

      if (!dialogue) continue;

      const pack = this.packs.find(
        (item) => item.manifest?.id === dialogue.source.packId
      );

      pack?.errors.push(`Dialogue "${dialogue.id}": ${error.message}`);
    }
  }
}
