const { app, BrowserWindow, Menu, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

app.commandLine.appendSwitch("enable-features", "WebSerial,WebHID");
app.setName("OpenBuds Windows");

let mainWindow = null;

const savedPortFile = path.join(app.getPath("userData"), "last-serial-port.json");

function loadSavedPortPreference() {
  try {
    if (!fs.existsSync(savedPortFile)) return null;
    return JSON.parse(fs.readFileSync(savedPortFile, "utf8"));
  } catch (error) {
    console.log("[serial] could not load saved port:", error);
    return null;
  }
}

function savePortPreference(port) {
  try {
    const data = {
      displayName: port.displayName || "",
      portName: port.portName || "",
      vendorId: port.vendorId || null,
      productId: port.productId || null
    };
    fs.writeFileSync(savedPortFile, JSON.stringify(data, null, 2), "utf8");
    console.log("[serial] saved preferred port:", data);
  } catch (error) {
    console.log("[serial] could not save port:", error);
  }
}

function normalizeText(value) {
  return (value || "").toString().trim().toLowerCase();
}

function isLikelyEarbudPort(port) {
  const displayName = normalizeText(port.displayName);
  const portName = normalizeText(port.portName);
  const combined = `${displayName} ${portName}`;
  const keywords = ["nothing", "cmf", "buds", "ear"];
  return keywords.some((keyword) => combined.includes(keyword));
}

function isSavedPortMatch(port, saved) {
  if (!saved) return false;

  const displayName = normalizeText(port.displayName);
  const portName = normalizeText(port.portName);

  const savedDisplayName = normalizeText(saved.displayName);
  const savedPortName = normalizeText(saved.portName);

  const displayMatches = savedDisplayName && displayName && displayName === savedDisplayName;
  const portNameMatches = savedPortName && portName && portName === savedPortName;

  const vendorMatches =
    saved.vendorId != null &&
    port.vendorId != null &&
    Number(saved.vendorId) === Number(port.vendorId);

  const productMatches =
    saved.productId != null &&
    port.productId != null &&
    Number(saved.productId) === Number(port.productId);

  if (displayMatches && portNameMatches) return true;
  if (portNameMatches) return true;
  if (displayMatches) return true;
  if (vendorMatches && productMatches) return true;

  return false;
}

function pickBestPort(portList) {
  if (!portList || portList.length === 0) return null;

  const saved = loadSavedPortPreference();

  if (saved) {
    const savedMatch = portList.find((port) => isSavedPortMatch(port, saved));
    if (savedMatch) {
      console.log("[serial] using saved preferred device:", savedMatch);
      return savedMatch;
    }
  }

  const likelyEarbudPort = portList.find((port) => isLikelyEarbudPort(port));
  if (likelyEarbudPort) {
    console.log("[serial] using likely earbud device:", likelyEarbudPort);
    return likelyEarbudPort;
  }

  if (portList.length === 1) {
    console.log("[serial] using only available device:", portList[0]);
    return portList[0];
  }

  console.log("[serial] no saved or keyword match, using first available device:", portList[0]);
  return portList[0];
}

function loadHomePage(reason = "") {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  console.log("[app] loading home page:", reason);

  mainWindow.webContents
    .loadFile(path.join(__dirname, "res", "index.html"))
    .catch((error) => console.log("[app] failed to load home page:", error));
}

function createWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    autoHideMenuBar: true,
    backgroundColor: "#101010",
    icon: path.join(__dirname, "res", "icons", "256x256.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: true,
      webSecurity: true
    }
  });

  mainWindow.setTitle("OpenBuds Windows");

  const ses = mainWindow.webContents.session;

  ses.setPermissionCheckHandler((_webContents, permission) => {
    return permission === "serial" || permission === "hid" || permission === "bluetooth";
  });

  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType === "serial") return true;
    if (details.deviceType === "hid") return true;
    return false;
  });

  ses.on("select-serial-port", (event, portList, _webContents, callback) => {
    event.preventDefault();

    if (!portList || portList.length === 0) {
      dialog.showMessageBoxSync(mainWindow, {
        type: "warning",
        title: "No devices found",
        message:
          "No compatible serial or Bluetooth device was found.\n\n" +
          "Make sure your earbuds are paired in Windows Bluetooth settings and the case is open."
      });
      callback("");
      return;
    }

    const selectedPort = pickBestPort(portList);

    if (selectedPort) {
      savePortPreference(selectedPort);
      callback(selectedPort.portId);
      return;
    }

    callback("");
  });

  ses.on("serial-port-added", (_event, port) => {
    console.log("[serial] added:", port);
  });

  ses.on("serial-port-removed", (_event, port) => {
    console.log("[serial] removed:", port);

    const saved = loadSavedPortPreference();
    if (isSavedPortMatch(port, saved) || isLikelyEarbudPort(port)) {
      setTimeout(() => {
        loadHomePage("serial-port-removed");
      }, 150);
    }
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.log("[app] did-fail-load:", { errorCode, errorDescription, validatedURL });

    if (validatedURL && validatedURL.includes("MainControl")) {
      setTimeout(() => {
        loadHomePage("did-fail-load");
      }, 150);
    }
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.log("[app] render-process-gone:", details);
    setTimeout(() => {
      loadHomePage("render-process-gone");
    }, 150);
  });

  loadHomePage("startup");

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});