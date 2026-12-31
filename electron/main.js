
import { app, BrowserWindow, dialog, protocol, shell } from "electron";
import { basename, dirname, extname, join } from "node:path";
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
import { inflateRawSync } from "node:zlib";

protocol.registerSchemesAsPrivileged([{ scheme: "across-asset", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const __dirname = dirname(fileURLToPath(import.meta.url));

const projectRoot = join(__dirname, "..");
const userDataPath = app.isPackaged
  ? join(process.env.PORTABLE_EXECUTABLE_DIR || dirname(process.execPath), "userData")
  : join(projectRoot, "userData");
const savesPath = join(userDataPath, "saves");
const packsPath = join(userDataPath, "packs");

const baseAssetsPath = join(projectRoot, app.isPackaged ? "dist" : "public", "assets");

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



const userDataDirectories = [
  savesPath,
  join(userDataPath, "content", "custom"),
  join(userDataPath, "content", "overrides"),
  packsPath,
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
const baseOverridesPath = join(userDataPath, "content", "overrides");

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

async function listBaseOverrides() {
  const result = {};
  for (const [contentType, configuration] of Object.entries(packContentTypes)) {
    const directoryPath = join(baseOverridesPath, configuration.directory);
    let entries = [];
    try { entries = await readdir(directoryPath, { withFileTypes: true }); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    result[contentType] = (await Promise.all(entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json")).map(async (entry) => {
      try {
        const definition = JSON.parse(await readFile(join(directoryPath, entry.name), "utf-8"));
        return definition && typeof definition === "object" && !Array.isArray(definition) && typeof definition.id === "string" ? definition : null;
      } catch { return null; }
    }))).filter(Boolean);
  }
  return result;
}

async function saveBaseOverride(contentType, definition) {
  const configuration = packContentTypes[contentType];
  if (!configuration) throw new Error("Unsupported base-game content type.");
  if (!definition || typeof definition !== "object" || Array.isArray(definition) || typeof definition.id !== "string" || !/^[a-z][a-z0-9_]*$/.test(definition.id)) throw new Error("Invalid base-game content definition.");
  const directoryPath = join(baseOverridesPath, configuration.directory);
  await mkdir(directoryPath, { recursive: true });
  const stored = { ...definition };
  delete stored.source;
  await writeJsonAtomically(join(directoryPath, stored.id + ".json"), stored);
  return stored;
}

async function deleteBaseOverride(contentType, contentId) {
  const configuration = packContentTypes[contentType];
  if (!configuration) throw new Error("Unsupported base-game content type.");
  if (typeof contentId !== "string" || !/^[a-z][a-z0-9_]*$/.test(contentId)) throw new Error("Invalid content ID.");
  try { await unlink(join(baseOverridesPath, configuration.directory, contentId + ".json")); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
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


const MEDIA_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg", ".mp4", ".webm"]);
const MEDIA_MIME_TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm",
};

function validateAssetFilename(filename) {
  if (typeof filename !== "string" || filename !== basename(filename) ||
      /[<>:"/|?*]/.test(filename) || filename.includes("\\") ||
      [...filename].some((character) => character.charCodeAt(0) < 32) ||
      !MEDIA_EXTENSIONS.has(extname(filename).toLowerCase())) {
    throw new Error("Invalid media filename.");
  }
  return filename;
}

async function collectMediaFiles(directory, relative = "", packId = null) {
  let entries = [];
  try { entries = await readdir(join(directory, relative), { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const assets = [];
  for (const entry of entries) {
    const child = relative ? join(relative, entry.name) : entry.name;
    const target = join(directory, child);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      assets.push(...await collectMediaFiles(directory, child, packId));
    } else if (entry.isFile() && MEDIA_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      const filename = validateAssetFilename(entry.name);
      const stats = await lstat(target);
      const relativeUrlPath = child.split("\\").join("/");
      const assetPath = packId ? "assets/packs/" + packId + "/" + relativeUrlPath : "assets/" + relativeUrlPath;
      assets.push({
        filename, relativePath: relativeUrlPath, path: assetPath, packId,
        url: packId ? "across-asset://pack/" + packId + "/" + relativeUrlPath.split("/").map(encodeURIComponent).join("/") : "/" + assetPath,
        mediaType: [".mp4", ".webm"].includes(extname(filename).toLowerCase()) ? "video" : "image",
        size: stats.size, readOnly: !packId,
      });
    }
  }
  return assets;
}

async function getPackMediaDirectory(packId) {
  if (typeof packId !== "string" || !/^[a-z][a-z0-9_]*$/.test(packId)) throw new Error("A valid pack ID is required to add media.");
  const { directoryPath } = await getExistingPack(packId);
  const target = join(directoryPath, "assets");
  await mkdir(target, { recursive: true });
  return target;
}

function validateMediaFolder(type, folderId) {
  if (!["scenes", "characters", "locations", "activities", "portraits"].includes(type)) throw new Error("Choose a valid media type.");
  if (folderId !== undefined && folderId !== null && folderId !== "") {
    if (!["scenes", "characters", "locations", "activities"].includes(type)) throw new Error("Only content media can use an ID subfolder.");
    if (typeof folderId !== "string" || !/^[a-z][a-z0-9_-]*$/.test(folderId)) throw new Error("The subfolder ID must use lowercase letters, numbers, underscores or hyphens.");
  }
  return folderId ? [type, folderId] : [type];
}

function validateMediaRelativePath(relativePath) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.includes("\\") || relativePath.startsWith("/") || /^[a-z]:/i.test(relativePath)) throw new Error("Invalid media path.");
  const parts = relativePath.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part !== basename(part) || /[<>:"|?*]/.test(part))) throw new Error("Invalid media path.");
  validateAssetFilename(parts[parts.length - 1]);
  return parts;
}

async function importMediaAsset(packId, mediaType, folderId = "") {
  const root = await getPackMediaDirectory(packId);
  const folderParts = validateMediaFolder(mediaType, folderId);
  const folder = join(root, ...folderParts);
  await mkdir(folder, { recursive: true });
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Add media to content pack",
    properties: ["openFile"],
    filters: [{ name: "Media files", extensions: ["png", "jpg", "jpeg", "webp", "svg", "mp4", "webm"] }],
  });
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
  const sourcePath = result.filePaths[0];
  const extension = extname(sourcePath).toLowerCase();
  if (!MEDIA_EXTENSIONS.has(extension)) throw new Error("Unsupported media format.");
  const data = await readFile(sourcePath);
  const maximumSize = extension === ".mp4" || extension === ".webm" ? 100 * 1024 * 1024 : 8 * 1024 * 1024;
  if (!data.length || data.length > maximumSize) throw new Error("The selected media exceeds the allowed file size.");
  const originalName = basename(sourcePath);
  const stem = originalName.slice(0, -extension.length);
  let filename = originalName, suffix = 1;
  while (true) {
    try { await lstat(join(folder, filename)); filename = stem + " (" + suffix++ + ")" + extension; }
    catch (error) { if (error.code !== "ENOENT") throw error; break; }
  }
  await writeFile(join(folder, filename), data, { flag: "wx" });
  const relativePath = [...folderParts, filename].join("/");
  return { canceled: false, filename, relativePath, path: "assets/packs/" + packId + "/" + relativePath, url: "across-asset://pack/" + packId + "/" + relativePath.split("/").map(encodeURIComponent).join("/") };
}

async function listMediaAssets(packId = null, includeBase = false) {
  const baseAssets = includeBase || !packId ? await collectMediaFiles(baseAssetsPath) : [];
  if (packId === "base_game") return baseAssets.sort((a,b) => a.path.localeCompare(b.path));
  if (packId) {
    const { directoryPath } = await getExistingPack(packId);
    return [...baseAssets, ...await collectMediaFiles(join(directoryPath, "assets"), "", packId)].sort((a,b) => a.path.localeCompare(b.path));
  }
  let directories = [];
  try { directories = await readdir(packsPath, { withFileTypes: true }); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const assets = [...baseAssets];
  for (const entry of directories) {
    if (!entry.isDirectory() || !/^[a-z][a-z0-9_]*$/.test(entry.name)) continue;
    try {
      const { directoryPath } = await getExistingPack(entry.name);
      assets.push(...await collectMediaFiles(join(directoryPath, "assets"), "", entry.name));
    } catch { /* Skip invalid or incomplete packs in the global library. */ }
  }
  return assets.sort((a,b) => a.path.localeCompare(b.path));
}

async function listMediaFolders(packId) {
  if (!packId || packId === "base_game") return [];
  const { directoryPath } = await getExistingPack(packId);
  const assetsDirectory = join(directoryPath, "assets");
  const mediaTypes = ["scenes", "characters", "locations", "activities"];
  const folders = [];
  for (const type of mediaTypes) {
    let entries = [];
    try { entries = await readdir(join(assetsDirectory, type), { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !/^[a-z][a-z0-9_-]*$/.test(entry.name)) continue;
      folders.push({ type, id: entry.name });
    }
  }
  return folders.sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
}

function normalizeMediaReference(value) {
  if (typeof value !== "string") return null;
  let normalized = value.trim().replaceAll("\\", "/").split(/[?#]/, 1)[0];
  if (!normalized) return null;
  if (normalized.startsWith("across-asset://pack/")) {
    const match = normalized.match(/^across-asset:\/\/pack\/([^/]+)\/(.*)$/i);
    if (!match) return null;
    try {
      normalized = "assets/packs/" + match[1] + "/" + match[2].split("/").map((part) => decodeURIComponent(part)).join("/");
    } catch { return null; }
  } else {
    normalized = normalized.replace(/^\.\//, "").replace(/^\/+/, "");
  }
  return normalized;
}

function collectStringValues(value, result = []) {
  if (typeof value === "string") result.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => collectStringValues(entry, result));
  else if (value && typeof value === "object") Object.values(value).forEach((entry) => collectStringValues(entry, result));
  return result;
}

async function listMediaReferences(relativePath, packId, definitions = {}) {
  const parts = validateMediaRelativePath(relativePath);
  if (packId && (typeof packId !== "string" || !/^[a-z][a-z0-9_]*$/.test(packId))) throw new Error("Invalid media pack ID.");
  const assetPath = packId
    ? "assets/packs/" + packId + "/" + parts.join("/")
    : "assets/" + parts.join("/");
  const candidates = new Set([assetPath, "/" + assetPath]);
  if (packId) candidates.add("across-asset://pack/" + packId + "/" + parts.map(encodeURIComponent).join("/"));

  const categories = [
    ["locations", "Location"],
    ["npcs", "Character"],
    ["scenes", "Scene"],
    ["mainActivities", "Main activity"],
    ["subActivities", "Sub-activity"],
    ["quests", "Quest"],
  ];
  const references = [];
  for (const [collection, label] of categories) {
    for (const definition of Array.isArray(definitions?.[collection]) ? definitions[collection] : []) {
      if (!definition || typeof definition !== "object") continue;
      const values = collectStringValues(definition).map(normalizeMediaReference);
      if (!values.some((value) => value && candidates.has(value))) continue;
      references.push({
        type: label,
        id: typeof definition.id === "string" ? definition.id : "unknown",
        name: typeof definition.name === "string" && definition.name.trim()
          ? definition.name
          : typeof definition.title === "string" && definition.title.trim()
            ? definition.title
            : definition.id || "Unnamed content",
        packId: definition.source?.packId || "unknown",
      });
    }
  }
  return references.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

async function deleteMediaAsset(relativePath, packId) {
  const parts = validateMediaRelativePath(relativePath);
  await unlink(join(await getPackMediaDirectory(packId), ...parts));
  return true;
}

async function revealMediaAsset(relativePath, packId = null) {
  const parts = validateMediaRelativePath(relativePath);
  let target;
  if (packId) target = join(await getPackMediaDirectory(packId), ...parts);
  else target = join(baseAssetsPath, ...parts);
  await lstat(target);
  shell.showItemInFolder(target);
  return true;
}

async function selectContentImage() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose an image",
    properties: ["openFile"],
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
  const filePath = result.filePaths[0];
  const mimeType = ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" })[extname(filePath).toLowerCase()];
  if (!mimeType) throw new Error("Choose a PNG, JPG or WEBP image.");
  const image = await readFile(filePath);
  if (!image.length || image.length > 8 * 1024 * 1024) throw new Error("Images must be smaller than 8 MB.");
  const isPng = image.length >= 8 && image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const isJpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  const isWebp = image.length >= 12 && image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP";
  if ((mimeType === "image/png" && !isPng) || (mimeType === "image/jpeg" && !isJpeg) || (mimeType === "image/webp" && !isWebp)) {
    throw new Error("The selected file is not a valid image of the chosen format.");
  }
  return { canceled: false, fileName: basename(filePath), dataUrl: "data:" + mimeType + ";base64," + image.toString("base64") };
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


const ZIP_MAX_ENTRIES = 5000;
const ZIP_MAX_UNCOMPRESSED_SIZE = 100 * 1024 * 1024;

function calculateCrc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function collectPackFiles(directoryPath, relativePath = "") {
  const files = [];
  const entries = await readdir(join(directoryPath, relativePath), { withFileTypes: true });
  for (const entry of entries) {
    const childPath = relativePath ? join(relativePath, entry.name) : entry.name;
    if (entry.isSymbolicLink()) throw new Error("Packs cannot contain symbolic links.");
    if (entry.isDirectory()) {
      files.push(...await collectPackFiles(directoryPath, childPath));
    } else if (entry.isFile()) {
      files.push({ path: childPath.split("\\").join("/"), data: await readFile(join(directoryPath, childPath)) });
    }
  }
  return files;
}

function createZipArchive(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const data = file.data;
    const crc = calculateCrc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localData.length, 16);
  return Buffer.concat([localData, centralDirectory, end]);
}

function extractZipEntries(archive) {
  const minEnd = Math.max(0, archive.length - 65557);
  let endOffset = -1;
  for (let i = archive.length - 22; i >= minEnd; i--) {
    if (archive.readUInt32LE(i) === 0x06054b50) {
      endOffset = i;
      break;
    }
  }
  if (endOffset < 0) throw new Error("Invalid ZIP archive.");
  const entryCount = archive.readUInt16LE(endOffset + 10);
  const centralSize = archive.readUInt32LE(endOffset + 12);
  const centralOffset = archive.readUInt32LE(endOffset + 16);
  if (entryCount > ZIP_MAX_ENTRIES || centralOffset + centralSize > endOffset) {
    throw new Error("ZIP archive is too large or invalid.");
  }

  const entries = [];
  const seenPaths = new Set();
  let cursor = centralOffset;
  let totalSize = 0;
  const centralEnd = centralOffset + centralSize;
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > centralEnd || archive.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid ZIP directory.");
    }
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const crc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const externalAttributes = archive.readUInt32LE(cursor + 38);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const recordEnd = nameStart + nameLength + extraLength + commentLength;
    if (!nameLength || recordEnd > centralEnd) throw new Error("Invalid ZIP directory entry.");
    const name = archive.subarray(nameStart, nameStart + nameLength).toString("utf8");
    cursor = recordEnd;

    if ((flags & 1) || ![0, 8].includes(method) ||
        compressedSize === 0xffffffff || uncompressedSize === 0xffffffff ||
        localOffset === 0xffffffff || ((externalAttributes >>> 16) & 0xf000) === 0xa000) {
      throw new Error("Unsupported or unsafe ZIP entry.");
    }
    const normalized = name.replace(/\\/g, "/");
    const isDirectory = normalized.endsWith("/");
    const parts = normalized.split("/").filter(Boolean);
    if (!parts.length || normalized.startsWith("/") ||
        parts.some((part) => part === "." || part === ".." || part.includes(":")) ||
        normalized.includes("\\0")) {
      throw new Error("ZIP contains an unsafe file path.");
    }
    if (!isDirectory) {
      const normalizedPath = parts.join("/");
      if (seenPaths.has(normalizedPath)) throw new Error("ZIP contains duplicate file paths.");
      seenPaths.add(normalizedPath);
    }
    totalSize += uncompressedSize;
    if (totalSize > ZIP_MAX_UNCOMPRESSED_SIZE) throw new Error("ZIP exceeds the 100 MB extraction limit.");

    if (!isDirectory) {
      if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new Error("Invalid ZIP file entry.");
      }
      const localFlags = archive.readUInt16LE(localOffset + 6);
      const localMethod = archive.readUInt16LE(localOffset + 8);
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const localNameStart = localOffset + 30;
      const dataStart = localNameStart + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataStart > centralOffset || dataEnd > centralOffset) throw new Error("Truncated or overlapping ZIP file entry.");
      const localName = archive.subarray(localNameStart, localNameStart + localNameLength).toString("utf8").replace(/\\/g, "/");
      if (localName !== normalized || localMethod !== method || (localFlags & 1)) {
        throw new Error("ZIP local and central file headers do not match.");
      }
      const compressed = archive.subarray(dataStart, dataEnd);
      let data;
      if (method === 0) data = Buffer.from(compressed);
      else data = inflateRawSync(compressed, { maxOutputLength: ZIP_MAX_UNCOMPRESSED_SIZE });
      if (data.length !== uncompressedSize || calculateCrc32(data) !== crc) {
        throw new Error("ZIP file integrity check failed.");
      }
      entries.push({ path: parts.join("/"), data });
    }
  }
  if (cursor !== centralEnd) throw new Error("Invalid ZIP directory size.");
  return entries;
}

async function exportPack(packDirectory) {
  const { directoryPath, manifest } = await getExistingPack(packDirectory);
  const files = await collectPackFiles(directoryPath);
  if (files.length > ZIP_MAX_ENTRIES) {
    throw new Error(`This pack contains more than ${ZIP_MAX_ENTRIES} files and cannot be exported.`);
  }
  const totalSize = files.reduce((total, file) => total + file.data.length, 0);
  if (totalSize > ZIP_MAX_UNCOMPRESSED_SIZE) {
    throw new Error("This pack exceeds the 100 MB export limit.");
  }
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "Export content pack",
    defaultPath: `${manifest.id}-${manifest.version}.zip`,
    filters: [{ name: "ZIP archive", extensions: ["zip"] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  const archive = createZipArchive(files.map((file) => ({
    path: `${manifest.id}/${file.path}`,
    data: file.data,
  })));
  await writeFile(result.filePath, archive);
  return { canceled: false, filePath: result.filePath };
}

async function importPack() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Import content pack",
    properties: ["openFile"],
    filters: [{ name: "ZIP archive", extensions: ["zip"] }],
  });
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
  const archive = await readFile(result.filePaths[0]);
  const entries = extractZipEntries(archive);
  if (!entries.length) throw new Error("The ZIP archive contains no pack files.");

  const roots = new Set(entries.map((entry) => entry.path.split("/")[0]));
  if (roots.size !== 1) throw new Error("The ZIP must contain exactly one content pack folder.");
  const rootName = [...roots][0];
  if (!/^[a-z][a-z0-9_]*$/.test(rootName)) throw new Error("Invalid pack folder name.");

  const temporaryDirectory = join(packsPath, `.import-${randomUUID()}`);
  const extractedDirectory = join(temporaryDirectory, rootName);
  await mkdir(extractedDirectory, { recursive: true });
  try {
    for (const entry of entries) {
      const relativePath = entry.path.split("/").slice(1);
      if (!relativePath.length || !relativePath.every((part) => /^[^<>:"|?*\u0000-\u001f]+$/u.test(part) && part !== "." && part !== "..")) {
        throw new Error("ZIP contains an invalid pack file path.");
      }
      const targetPath = join(extractedDirectory, ...relativePath);
      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, entry.data, { flag: "wx" });
    }
    const manifest = JSON.parse(await readFile(join(extractedDirectory, "manifest.json"), "utf8"));
    validatePackManifest(manifest);
    if (manifest.id !== rootName) throw new Error("Pack folder and manifest IDs do not match.");
    const destination = validatePackDirectory(manifest.id);
    try {
      await lstat(destination);
      throw new Error(`A pack with ID "${manifest.id}" is already installed.`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await rename(extractedDirectory, destination);
    return { canceled: false, manifest };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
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
ipcMain.handle("packs:select-content-image", async () => selectContentImage());
ipcMain.handle("media:import", async (_event, packId, mediaType, folderId) => importMediaAsset(packId, mediaType, folderId));
ipcMain.handle("media:list", async (_event, packId, includeBase) => listMediaAssets(packId, includeBase));
ipcMain.handle("media:list-folders", async (_event, packId) => listMediaFolders(packId));
ipcMain.handle("media:references", async (_event, relativePath, packId, definitions) => listMediaReferences(relativePath, packId, definitions));
ipcMain.handle("media:delete", async (_event, filename, packId) => deleteMediaAsset(filename, packId));
ipcMain.handle("media:reveal", async (_event, filename, packId) => revealMediaAsset(filename, packId));

ipcMain.handle("packs:select-npc-portrait", async () => selectContentImage());
ipcMain.handle("packs:delete-content", async (_event, packDirectory, contentType, contentId) =>
  deletePackContent(packDirectory, contentType, contentId)
);
ipcMain.handle("packs:delete", async (_event, packDirectory) =>
  deletePack(packDirectory)
);
ipcMain.handle("packs:export", async (_event, packDirectory) =>
  exportPack(packDirectory)
);
ipcMain.handle("packs:import", async () => importPack());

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
ipcMain.handle("packs:list-base-overrides", () => listBaseOverrides());
ipcMain.handle("packs:save-base-override", (_event, contentType, definition) => saveBaseOverride(contentType, definition));
ipcMain.handle("packs:delete-base-override", (_event, contentType, contentId) => deleteBaseOverride(contentType, contentId));

ipcMain.handle("app:version", () => app.getVersion());

app.whenReady().then(async () => {
  protocol.handle("across-asset", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "pack") return new Response("Not found", { status: 404 });
      const [packId, ...parts] = url.pathname.slice(1).split("/");
      if (!/^[a-z][a-z0-9_]*$/.test(packId || "") || !parts.length) return new Response("Not found", { status: 404 });
      const { directoryPath } = await getExistingPack(packId);
      const decoded = parts.map((part) => decodeURIComponent(part));
      if (decoded.some((part) => !part || part === "." || part === ".." || part.includes(String.fromCharCode(92)) || /[<>:"|?*]/.test(part))) return new Response("Not found", { status: 404 });
      const target = join(directoryPath, "assets", ...decoded);
      const data = await readFile(target);
      const extension = extname(target).toLowerCase();
      if (!MEDIA_EXTENSIONS.has(extension)) return new Response("Not found", { status: 404 });
      return new Response(data, { headers: { "content-type": MEDIA_MIME_TYPES[extension], "cache-control": "no-store" } });
    } catch { return new Response("Not found", { status: 404 }); }
  });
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
