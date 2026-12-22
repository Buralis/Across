const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
  "across",
  Object.freeze({
    saves: Object.freeze({
      list: () => ipcRenderer.invoke("saves:list"),
      load: (filename) => ipcRenderer.invoke("saves:load", filename),
      write: (filename, data) =>
        ipcRenderer.invoke("saves:write", filename, data),
      delete: (filename) => ipcRenderer.invoke("saves:delete", filename),
    }),
    settings: Object.freeze({
      load: () => ipcRenderer.invoke("settings:load"),
      save: (settings) => ipcRenderer.invoke("settings:save", settings),
    }),
    packs: Object.freeze({
      list: () => ipcRenderer.invoke("packs:list"),
      listNpcs: (packDirectory) =>
        ipcRenderer.invoke("packs:list-npcs", packDirectory),
      listDialogues: (packDirectory) =>
        ipcRenderer.invoke("packs:list-dialogues", packDirectory),
    }),
    version: () => ipcRenderer.invoke("app:version"),
  })
);