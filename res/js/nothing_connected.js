var SPPsocket = null;
var sppPort = null;

if (typeof window !== "undefined") {
    window.SPPsocket = null;
}

let operationID = 0;
let operationList = {};

function getMainControlPath(base) {
    const routes = {
        "B181": "./MainControl/MainControl_one.html",
        "B157": "./MainControl/MainControl_sticks.html",
        "B155": "./MainControl/MainControl_two.html",
        "B163": "./MainControl/MainControl_corsola.html",
        "B171": "./MainControl/MainControl_twos.html",
        "B172": "./MainControl/MainControl_espeon.html",
        "B168": "./MainControl/MainControl_donphan.html",
        "B174": "./MainControl/MainControl_flaaffy.html",
        "B162": "./MainControl/MainControl_cleffa.html"
    };

    return routes[base] || null;
}

async function switchViewFromModelID(model, sku = "") {
    const base = typeof model === "string" ? model : model?.base;

    if (typeof model === "object" && model !== null) {
        localStorage.setItem("model", JSON.stringify(model));
    } else {
        localStorage.setItem("model", JSON.stringify({ base }));
    }

    localStorage.setItem("sku", sku || "");

    console.log("Switching view from model ID " + base);

    const targetPage = getMainControlPath(base);

    if (!targetPage) {
        const btn = document.getElementById("scan_button-c");
        if (btn) btn.innerText = "Incompatible Device";
        return;
    }

    window.location.href = targetPage;
}

async function loadDevicePage(device) {
    console.log("Loading device page for " + device);
    connectDeviceFromList(device);
}

async function scanNewDevices() {
    const deviceContainer = document.getElementById("device_container");
    const scanButton = document.getElementById("scan_button");

    if (deviceContainer) {
        deviceContainer.innerHTML =
            '<img src="../assets/loading.svg" alt="loading_animation" class="h-[80px] w-[80px] m-auto" id="loading_animation" />';
    }

    if (scanButton) {
        scanButton.style.display = "none";
    }

    const FASTPAIR_UUID = "df21fe2c-2515-4fdb-8886-f12c4d67927c";

    try {
        sppPort = await navigator.serial.requestPort({
            allowedBluetoothServiceClassIds: [FASTPAIR_UUID],
            filters: [{ bluetoothServiceClassId: FASTPAIR_UUID }]
        });
    } catch (error) {
        console.error("Connection failed", error);
        if (deviceContainer) {
            deviceContainer.innerHTML = '<div class="device-info"><p>Device not selected</p></div>';
        }
        setTimeout(function () {
            window.location.reload();
        }, 3000);
        return;
    }

    if (sppPort) {
        console.log("connected to a Bluetooth Serial Port Profile port", sppPort.getInfo());
        await sppPort.open({ baudRate: 9600 });

        const reader = sppPort.readable.getReader();

        while (true) {
            const { value, done } = await reader.read();

            if (done) {
                reader.releaseLock();
                break;
            }

            if (!value || value.length === 0) continue;

            let string = "";
            for (let i = 0; i < value.length; i++) {
                string += (value[i] < 16 ? "0" : "") + value[i].toString(16);
            }

            console.log(string);

            if (value.length > 1) {
                reader.releaseLock();
                await sppPort.close();

                const modelID = string.substring(8, 14).toUpperCase();
                console.log(modelID);

                await switchViewFromModelID(modelID, "");
                break;
            }
        }
    }

    setTimeout(function () {
        window.location.reload();
    }, 3000);
}

function getCommand(header) {
    console.log("header " + header);
    let commandBytes = new Uint8Array(header.slice(3, 5));
    console.log("commandBytes: " + commandBytes);
    let commandInt = new Uint16Array(commandBytes.buffer)[0];
    console.log("commandInt: " + commandInt);
    return commandInt;
}

function readFirmwareFromData(hexstring) {
    let firmwareVersion = "";
    let hexArray = new Uint8Array(
        hexstring.match(/.{1,2}/g).map(byte => parseInt(byte, 16))
    );
    let size = hexArray[5];
    for (let i = 0; i < size; i++) {
        firmwareVersion += String.fromCharCode(hexArray[8 + i]);
    }
    return firmwareVersion;
}

function crc16(buffer) {
    let crc = 0xFFFF;
    for (let i = 0; i < buffer.length; i++) {
        crc ^= buffer[i];
        for (let j = 0; j < 8; j++) {
            crc = (crc & 1) ? ((crc >> 1) ^ 0xA001) : (crc >> 1);
        }
    }
    return crc;
}

function send(command, payload = [], operation = "") {
    if (!SPPsocket || !SPPsocket.writable) {
        console.log("[serial] cannot send, no writable socket");
        return;
    }

    let header = [0x55, 0x60, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00];
    operationID++;
    header[7] = operationID;

    let commandBytes = new Uint8Array(new Uint16Array([command]).buffer);
    header[3] = commandBytes[0];
    header[4] = commandBytes[1];

    let payloadLength = payload.length;
    header[5] = payloadLength;
    header.push(...payload);

    let byteArray = new Uint8Array(header);
    let crc = crc16(byteArray);
    byteArray = [...byteArray, crc & 0xff, crc >> 8];

    if (operation !== "") {
        operationList[operationID] = operation;
    }

    console.log(
        "sending " + byteArray.map(byte => byte.toString(16).padStart(2, "0")).join("")
    );

    var tempSock = SPPsocket.writable.getWriter();
    byteArray = new Uint8Array(byteArray).buffer;

    tempSock.write(byteArray);
    tempSock.releaseLock();
}

async function requestSerialNumber() {
    send(0xc006);
}

async function requestFirmwareEarOne() {
    send(49218);
}

function hexStringToUint8Array(hexString) {
    if (hexString.length % 2 !== 0) {
        throw new Error("Invalid hex string");
    }

    const uint8Array = new Uint8Array(hexString.length / 2);
    for (let i = 0; i < hexString.length; i += 2) {
        uint8Array[i / 2] = parseInt(hexString.substr(i, 2), 16);
    }
    return uint8Array;
}

function getSerialNumber(hexPayload) {
    const payload = hexStringToUint8Array(hexPayload);
    const configurations = [];
    const lines = new TextDecoder().decode(payload.subarray(7)).split("\n");

    lines.forEach(line => {
        const parts = line.split(",");
        if (parts.length === 3) {
            const device = parseInt(parts[0], 10);
            const type = parseInt(parts[1], 10);
            const value = parts[2];

            if (!isNaN(device) && !isNaN(type) && value) {
                configurations.push({ device, type, value });
            }
        }
    });

    const serialConfigs = configurations.filter(
        config => config.type === 4 && config.value.length > 0
    );

    return serialConfigs.length > 0 ? serialConfigs[0].value : null;
}

function processSerial(serial) {
    if (serial === null) {
        requestFirmwareEarOne();
        return;
    }

    let headSerial = serial.substring(0, 2);
    let SKU = "";

    if (serial === "12345678901234567") {
        let modelEarOne = getModelFromSKU("01");
        switchViewFromModelID(modelEarOne, "01");
        return;
    }

    if (headSerial === "MA") {
        let year = serial.substring(6, 8);
        if (year === "22" || year === "23") {
            SKU = "14";
        } else if (year === "24") {
            SKU = "11200005";
        }
    } else if (headSerial === "SH") {
        SKU = serial.substring(4, 6);
    } else if (headSerial === "13") {
        SKU = serial.substring(4, 6);
    } else {
        return;
    }

    let model = getModelFromSKU(SKU);
    console.log(model);

    if (model && model.leftImg === "") {
        return;
    }

    switchViewFromModelID(model, SKU);
}

async function scanNewDevicesSerial() {
    const SPP_UUID = "aeac4a03-dff5-498f-843a-34487cf133eb";

    try {
        sppPort = await navigator.serial.requestPort({
            allowedBluetoothServiceClassIds: [SPP_UUID],
            filters: [{ bluetoothServiceClassId: SPP_UUID }]
        });
    } catch (error) {
        console.error("Connection failed", error);
        setTimeout(function () {
            window.location.reload();
        }, 3000);
        return;
    }

    if (sppPort) {
        console.log("connected to a Bluetooth Serial Port Profile port", sppPort.getInfo());

        await sppPort.open({ baudRate: 9600 });
        SPPsocket = sppPort;
        if (typeof window !== "undefined") {
            window.SPPsocket = sppPort;
        }

        const reader = sppPort.readable.getReader();
        requestSerialNumber();

        while (true) {
            const { value, done } = await reader.read();

            if (done) {
                reader.releaseLock();
                break;
            }

            if (!value || value.length === 0) continue;

            let string = "";
            for (let i = 0; i < value.length; i++) {
                string += (value[i] < 16 ? "0" : "") + value[i].toString(16);
            }

            let rawData = new Uint8Array(value.buffer);

            if (rawData[0] !== 85 || rawData.length < 10) {
                continue;
            }

            let header = rawData.slice(0, 6);
            let command = getCommand(header);
            console.log(command);
            console.log(string);

            if (command === 16390) {
                let serialNum = getSerialNumber(
                    rawData.reduce(
                        (acc, byte) => acc + byte.toString(16).padStart(2, "0"),
                        ""
                    )
                );
                console.log(serialNum);
                processSerial(serialNum);
            }

            if (command === 16450) {
                let firmwareVersion = readFirmwareFromData(string);
                let firmwareArray = firmwareVersion.split(".");
                if (firmwareArray[1] === "6700") {
                    let modelEarOne = getModelFromSKU("01");
                    switchViewFromModelID(modelEarOne, "01");
                }
            }
        }
    }

    setTimeout(function () {
        window.location.reload();
    }, 3000);
}