
import { app, BrowserWindow } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { ipcMain } from "electron";
import {
  readdir,
  readFile,
  writeFile,
  mkdir,
  rename,
  unlink,
  rm,
  lstat,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));

const projectRoot = join(__dirname, "..");

const userDataPath = app.isPackaged
  ? join(
    process.env.PORTABLE_EXECUTABLE_DIR || dirname(process.execPath),
    "userData"
  )
  : join(projectRoot, "userData");

mkdirSync(userDataPath, { recursive: true });
app.setPath("userData", userDataPath);


let mainWindow = null;

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: "deny",
  }));

  if (app.isPackaged) {
    await mainWindow.loadFile(join(__dirname, "../dist/index.html"));
  } else {
    await mainWindow.loadURL("http://localhost:5173");
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

const savesPath = join(userDataPath, "saves");

const userDataDirectories = [
  savesPath,
  join(userDataPath, "content", "custom"),
  join(userDataPath, "content", "overrides"),
  join(userDataPath, "packs"),
  join(userDataPath, "assets"),
  join(userDataPath, "backups"),
];

async function initializeUserDataStorage() {
  await Promise.all(
    userDataDirectories.map((directory) =>
      mkdir(directory, { recursive: true })
    )
  );
}

const settingsPath = join(userDataPath, "settings.json");

const packsPath = join(userDataPath, "packs");

const packContentTypes = Object.freeze({
  location: { directory: "locations" },
  npc: { directory: "npcs" },
  scene: { directory: "scenes" },
  mainActivity: { directory: join("activities", "main") },
  subActivity: { directory: join("activities", "sub") },
  quest: { directory: "quests" },
});

function validatePackDirectory(packDirectory) {
  if (typeof packDirectory !== "string" || !/^[a-zA-Z0-9_-]+$/.test(packDirectory)) {
    throw new Error("Invalid pack directory.");
  }
  return join(packsPath, packDirectory);
}

function validatePackManifest(manifest) {
  if (
    !manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
    typeof manifest.id !== "string" || !/^[a-z][a-z0-9_]*$/.test(manifest.id) ||
    !["name", "author", "version"].every((field) =>
      typeof manifest[field] === "string" && manifest[field].trim()
    ) ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    (manifest.minimumGameVersion !== undefined &&
      (typeof manifest.minimumGameVersion !== "string" ||
        !/^\d+\.\d+\.\d+$/.test(manifest.minimumGameVersion)))
  ) {
    throw new Error("Invalid pack manifest.");
  }
}

async function getExistingPack(packDirectory) {
  const directoryPath = validatePackDirectory(packDirectory);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(directoryPath, "manifest.json"), "utf-8"));
  } catch {
    throw new Error("Pack does not exist or has an invalid manifest.");
  }
  validatePackManifest(manifest);
  return { directoryPath, manifest };
}

async function writeJsonAtomically(targetPath, value) {
  const temporaryPath = join(dirname(targetPath), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, JSON.stringify(value, null, 2), "utf-8");
    await rename(temporaryPath, targetPath);
  } catch (error) {
    try { await unlink(temporaryPath); } catch { /* Ignore cleanup errors. */ }
    throw error;
  }
}

async function createPack(manifest) {
  validatePackManifest(manifest);
  const directoryPath = validatePackDirectory(manifest.id);
  await mkdir(directoryPath, { recursive: false });
  try {
    for (const relativeDirectory of [
      "locations", "npcs", "scenes", join("activities", "main"),
      join("activities", "sub"), "quests", "assets",
    ]) {
      await mkdir(join(directoryPath, relativeDirectory), { recursive: true });
    }
    await writeJsonAtomically(join(directoryPath, "manifest.json"), manifest);
    return { directory: manifest.id, manifest };
  } catch (error) {
    await rm(directoryPath, { recursive: true, force: true });
    throw error;
  }
}

async function savePackManifest(packDirectory, manifest) {
  const { directoryPath, manifest: currentManifest } = await getExistingPack(packDirectory);
  validatePackManifest(manifest);
  if (manifest.id !== currentManifest.id) {
    throw new Error("A pack ID cannot be changed after creation.");
  }
  await writeJsonAtomically(join(directoryPath, "manifest.json"), manifest);
  return manifest;
}

async function savePackContent(packDirectory, contentType, definition) {
  const { directoryPath } = await getExistingPack(packDirectory);
  const typeConfiguration = packContentTypes[contentType];
  if (!typeConfiguration) throw new Error("Unsupported pack content type.");
  if (
    !definition || typeof definition !== "object" || Array.isArray(definition) ||
    typeof definition.id !== "string" || !/^[a-z][a-z0-9_]*$/.test(definition.id)
  ) {
    throw new Error("Invalid content definition.");
  }
  const contentDirectory = join(directoryPath, typeConfiguration.directory);
  await mkdir(contentDirectory, { recursive: true });
  const filename = `${definition.id}.json`;
  const storedDefinition = { ...definition };
  delete storedDefinition.source;
  await writeJsonAtomically(join(contentDirectory, filename), storedDefinition);
  return { filename, definition: storedDefinition };
}

async function deletePack(packDirectory) {
  const directoryPath = validatePackDirectory(packDirectory);
  let stats;
  try {
    stats = await lstat(directoryPath);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("Content pack does not exist.");
    throw error;
  }
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new Error("Invalid content pack directory.");
  }
  await rm(directoryPath, { recursive: true, force: false });
  return true;
}

async function deletePackContent(packDirectory, contentType, contentId) {
  const { directoryPath } = await getExistingPack(packDirectory);
  const typeConfiguration = packContentTypes[contentType];
  if (!typeConfiguration) throw new Error("Unsupported pack content type.");
  if (typeof contentId !== "string" || !/^[a-z][a-z0-9_]*$/.test(contentId)) {
    throw new Error("Invalid content ID.");
  }
  await unlink(join(directoryPath, typeConfiguration.directory, `${contentId}.json`));
  return true;
}

async function listPackJsonFiles(packDirectory, relativeDirectory, propertyName, label) {
  if (
    typeof packDirectory !== "string" ||
    !/^[a-zA-Z0-9_-]+$/.test(packDirectory)
  ) {
    throw new Error("Invalid pack directory.");
  }

  const directoryPath = join(packsPath, packDirectory, relativeDirectory);
  let entries;

  try {
    entries = await readdir(directoryPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map(async (entry) => {
        try {
          const content = await readFile(join(directoryPath, entry.name), "utf-8");
          return {
            filename: entry.name,
            [propertyName]: JSON.parse(content),
            error: null,
          };
        } catch {
          return {
            filename: entry.name,
            [propertyName]: null,
            error: `Invalid ${label} JSON file.`,
          };
        }
      })
  );
}


async function loadSettings() {
  try {
    const content = await readFile(settingsPath, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      return {};
    }

    throw error;
  }
}

async function saveSettings(settings) {
  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings)
  ) {
    throw new Error("Invalid settings data.");
  }

  const temporaryPath = join(
    userDataPath,
    `.settings.${randomUUID()}.tmp`
  );

  try {
    await writeFile(
      temporaryPath,
      JSON.stringify(settings, null, 2),
      "utf-8"
    );

    await rename(temporaryPath, settingsPath);
    return true;
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch {
      // Ignore cleanup errors.
    }

    throw error;
  }
}

ipcMain.handle("settings:load", async () => {
  return loadSettings();
});

ipcMain.handle("settings:save", async (_event, settings) => {
  return saveSettings(settings);
});

async function initializeSaveStorage() {
  await mkdir(savesPath, { recursive: true });
}

ipcMain.handle("saves:list", async () => {
  await initializeSaveStorage();

  const files = await readdir(savesPath);

  return files
    .filter((file) => file.endsWith(".json"))
    .sort()
    .reverse();
});

ipcMain.handle("saves:load", async (_event, filename) => {
  if (
    typeof filename !== "string" ||
    !/^[a-zA-Z0-9_-]+\.json$/.test(filename)
  ) {
    throw new Error("Invalid save filename.");
  }

  await initializeSaveStorage();

  const content = await readFile(join(savesPath, filename), "utf-8");
  return JSON.parse(content);
});

ipcMain.handle("saves:write", async (_event, filename, data) => {
  if (
    typeof filename !== "string" ||
    !/^[a-zA-Z0-9_-]+\.json$/.test(filename)
  ) {
    throw new Error("Invalid save filename.");
  }

  if (data === undefined) {
    throw new Error("Missing save data.");
  }

  await initializeSaveStorage();

  const targetPath = join(savesPath, filename);
  const temporaryPath = join(
    savesPath,
    `.${filename}.${randomUUID()}.tmp`
  );

  try {
    await writeFile(
      temporaryPath,
      JSON.stringify(data, null, 2),
      "utf-8"
    );

    await rename(temporaryPath, targetPath);

    return true;
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch {
      // Ignore cleanup errors.
    }

    throw error;
  }
});

ipcMain.handle("saves:delete", async (_event, filename) => {
  if (
    typeof filename !== "string" ||
    !/^[a-zA-Z0-9_-]+\.json$/.test(filename)
  ) {
    throw new Error("Invalid save filename.");
  }

  await initializeSaveStorage();

  await unlink(join(savesPath, filename));

  return true;
});


ipcMain.handle("packs:create", async (_event, manifest) => {
  await initializeUserDataStorage();
  return createPack(manifest);
});
ipcMain.handle("packs:save-manifest", async (_event, packDirectory, manifest) =>
  savePackManifest(packDirectory, manifest)
);
ipcMain.handle("packs:save-content", async (_event, packDirectory, contentType, definition) =>
  savePackContent(packDirectory, contentType, definition)
);
ipcMain.handle("packs:delete-content", async (_event, packDirectory, contentType, contentId) =>
  deletePackContent(packDirectory, contentType, contentId)
);
ipcMain.handle("packs:delete", async (_event, packDirectory) =>
  deletePack(packDirectory)
);

ipcMain.handle("packs:list", async () => {
  const entries = await readdir(packsPath, { withFileTypes: true });

  const directories = entries.filter((entry) => entry.isDirectory());

  return Promise.all(
    directories.map(async (entry) => {
      try {
        const manifestPath = join(
          packsPath,
          entry.name,
          "manifest.json"
        );

        const content = await readFile(manifestPath, "utf-8");
        const manifest = JSON.parse(content);

        return {
          directory: entry.name,
          manifest,
          error: null,
        };
      } catch (error) {
        return {
          directory: entry.name,
          manifest: null,
          error:
            error.code === "ENOENT"
              ? "Missing manifest.json"
              : "Invalid manifest.json",
        };
      }
    })
  );
});

ipcMain.handle("packs:list-locations", (_event, packDirectory) =>
  listPackJsonFiles(packDirectory, "locations", "location", "location")
);

ipcMain.handle("packs:list-npcs", async (_event, packDirectory) => {
  if (
    typeof packDirectory !== "string" ||
    !/^[a-zA-Z0-9_-]+$/.test(packDirectory)
  ) {
    throw new Error("Invalid pack directory.");
  }

  const npcsPath = join(packsPath, packDirectory, "npcs");

  let entries;

  try {
    entries = await readdir(npcsPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }

    throw error;
  }

  const files = entries.filter(
    (entry) => entry.isFile() && entry.name.endsWith(".json")
  );

  return Promise.all(
    files.map(async (entry) => {
      try {
        const content = await readFile(
          join(npcsPath, entry.name),
          "utf-8"
        );

        return {
          filename: entry.name,
          npc: JSON.parse(content),
          error: null,
        };
      } catch {
        return {
          filename: entry.name,
          npc: null,
          error: "Invalid NPC JSON file.",
        };
      }
    })
  );
});

ipcMain.handle("packs:list-scenes", async (_event, packDirectory) => {
  if (
    typeof packDirectory !== "string" ||
    !/^[a-zA-Z0-9_-]+$/.test(packDirectory)
  ) {
    throw new Error("Invalid pack directory.");
  }

  const scenesPath = join(packsPath, packDirectory, "scenes");

  let entries;

  try {
    entries = await readdir(scenesPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const files = entries.filter(
    (entry) => entry.isFile() && entry.name.endsWith(".json")
  );

  return Promise.all(
    files.map(async (entry) => {
      try {
        const content = await readFile(
          join(scenesPath, entry.name),
          "utf-8"
        );

        return {
          filename: entry.name,
          scene: JSON.parse(content),
          error: null,
        };
      } catch {
        return {
          filename: entry.name,
          scene: null,
          error: "Invalid scene JSON file.",
        };
      }
    })
  );
});


ipcMain.handle("packs:list-main-activities", (_event, packDirectory) =>
  listPackJsonFiles(packDirectory, join("activities", "main"), "activity", "main activity")
);

ipcMain.handle("packs:list-sub-activities", (_event, packDirectory) =>
  listPackJsonFiles(packDirectory, join("activities", "sub"), "activity", "sub-activity")
);

ipcMain.handle("packs:list-quests", (_event, packDirectory) =>
  listPackJsonFiles(packDirectory, "quests", "quest", "quest")
);

ipcMain.handle("app:version", () => app.getVersion());

app.whenReady().then(async () => {
  await initializeUserDataStorage();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
