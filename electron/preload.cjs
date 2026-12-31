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
    media: Object.freeze({
      import: (packId, mediaType, folderId) => ipcRenderer.invoke("media:import", packId, mediaType, folderId),
      list: (packId = null, includeBase = false) => ipcRenderer.invoke("media:list", packId, includeBase),
      listFolders: (packId) => ipcRenderer.invoke("media:list-folders", packId),
      references: (relativePath, packId, definitions) => ipcRenderer.invoke("media:references", relativePath, packId, definitions),
      delete: (relativePath, packId) => ipcRenderer.invoke("media:delete", relativePath, packId),
      reveal: (relativePath, packId = null) => ipcRenderer.invoke("media:reveal", relativePath, packId),
    }),
    packs: Object.freeze({
      list: () => ipcRenderer.invoke("packs:list"),
      create: (manifest) => ipcRenderer.invoke("packs:create", manifest),
      saveManifest: (packDirectory, manifest) =>
        ipcRenderer.invoke("packs:save-manifest", packDirectory, manifest),
      saveContent: (packDirectory, contentType, definition) =>
        ipcRenderer.invoke("packs:save-content", packDirectory, contentType, definition),
      selectContentImage: () => ipcRenderer.invoke("packs:select-content-image"),
      selectNpcPortrait: () => ipcRenderer.invoke("packs:select-content-image"),
      deleteContent: (packDirectory, contentType, contentId) =>
        ipcRenderer.invoke("packs:delete-content", packDirectory, contentType, contentId),
      delete: (packDirectory) => ipcRenderer.invoke("packs:delete", packDirectory),
      export: (packDirectory) => ipcRenderer.invoke("packs:export", packDirectory),
      import: () => ipcRenderer.invoke("packs:import"),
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
      listBaseOverrides: () => ipcRenderer.invoke("packs:list-base-overrides"),
      saveBaseOverride: (contentType, definition) => ipcRenderer.invoke("packs:save-base-override", contentType, definition),
      deleteBaseOverride: (contentType, contentId) => ipcRenderer.invoke("packs:delete-base-override", contentType, contentId),
    }),
    version: () => ipcRenderer.invoke("app:version"),
  })
);