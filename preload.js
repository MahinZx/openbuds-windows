const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("earDesktop", {
  platform: "windows-electron",
  version: "1.0.0",
  isDesktop: true
});