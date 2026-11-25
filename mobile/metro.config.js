const { getDefaultConfig } = require("expo/metro-config");
const { execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, "bin", "txt"])];
const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
  (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk"));
const sdkAdb = sdkRoot && path.join(sdkRoot, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
const adb = sdkAdb && existsSync(sdkAdb) ? sdkAdb : "adb";
const deviceArgs = process.env.ANDROID_SERIAL ? ["-s", process.env.ANDROID_SERIAL] : ["-d"];
const execute = promisify(execFile);
let pendingSample;
let validUntil = 0;

async function readMemory() {
  // Read the USB device only. Never launch, restart, or install an app.
  const { stdout } = await execute(adb, [
    ...deviceArgs, "shell", "dumpsys", "meminfo", "host.exp.exponent",
  ], { timeout: 5000, windowsHide: true, maxBuffer: 256 * 1024 });
  const java = stdout.match(/^\s*Dalvik Heap\s+(.+)$/m);
  const total = stdout.match(/TOTAL PSS:\s+(\d+)/);
  if (!java || !total) throw new Error("Expo Go memory information unavailable");
  // Dalvik Heap: PSS, private dirty/clean, swap, RSS, heap size, ALLOC, free (KiB).
  const allocatedKiB = Number(java[1].trim().split(/\s+/)[6]);
  if (!Number.isFinite(allocatedKiB)) throw new Error("Unexpected meminfo format");
  return { javaUsedMiB: allocatedKiB / 1024, totalPssMiB: Number(total[1]) / 1024 };
}

config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  if (req.url?.split("?")[0] !== "/_dev/android-memory") return middleware(req, res, next);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET");
    return res.end(JSON.stringify({ error: "GET required" }));
  }
  // Share one measurement across concurrent polls; never block the bundler.
  if (!pendingSample || Date.now() >= validUntil) {
    validUntil = Infinity;
    pendingSample = readMemory().finally(() => { validUntil = Date.now() + 2000; });
  }
  pendingSample.then((sample) => {
    res.end(JSON.stringify(sample));
  }).catch(() => {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: "USB Android / Expo Go unavailable" }));
  });
};

module.exports = config;
