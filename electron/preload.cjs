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
      listLocations: (packDirectory) =>
        ipcRenderer.invoke("packs:list-locations", packDirectory),
      listNpcs: (packDirectory) =>
        ipcRenderer.invoke("packs:list-npcs", packDirectory),
      listScenes: (packDirectory) =>
        ipcRenderer.invoke("packs:list-scenes", packDirectory),
      listMainActivities: (packDirectory) =>
        ipcRenderer.invoke("packs:list-main-activities", packDirectory),
      listSubActivities: (packDirectory) =>
        ipcRenderer.invoke("packs:list-sub-activities", packDirectory),
      listQuests: (packDirectory) =>
        ipcRenderer.invoke("packs:list-quests", packDirectory),
    }),
    version: () => ipcRenderer.invoke("app:version"),
  })
);