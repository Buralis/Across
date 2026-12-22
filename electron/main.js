
import { app, BrowserWindow } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { ipcMain } from "electron";
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";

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

  await writeFile(
    join(savesPath, filename),
    JSON.stringify(data, null, 2),
    "utf-8"
  );

  return true;
});

ipcMain.handle("saves:delete", async (_event, filename) => {
  if (
    typeof filename !== "string" ||
    !/^[a-zA-Z0-9_-]+\.json$/.test(filename)
  ) {
    throw new Error("Invalid save filename.");
  }

  await initializeSaveStorage();

  const { unlink } = await import("node:fs/promises");
  await unlink(join(savesPath, filename));

  return true;
});

app.whenReady().then(async () => {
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
