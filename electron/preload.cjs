const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("across", Object.freeze({}));