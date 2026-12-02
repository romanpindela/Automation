import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 9229;
export const CONFIG_DIR = path.join(os.homedir(), ".chrome-antigravity-bridge");
export const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

/**
 * Loads bridge configuration from env vars and ~/.chrome-antigravity-bridge/config.json.
 * Auto-generates a secure random token on first run.
 */
export function loadConfig() {
  let fileConfig = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    } catch {
      fileConfig = {};
    }
  }

  let updated = false;
  if (!fileConfig.token || typeof fileConfig.token !== "string" || fileConfig.token.length < 16) {
    fileConfig.token = crypto.randomBytes(24).toString("hex");
    updated = true;
  }
  if (!fileConfig.port || typeof fileConfig.port !== "number") {
    fileConfig.port = DEFAULT_PORT;
    updated = true;
  }

  if (updated) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(fileConfig, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  const port = Number(process.env.CHROME_BRIDGE_PORT || fileConfig.port || DEFAULT_PORT);
  const token = process.env.CHROME_BRIDGE_TOKEN || fileConfig.token;

  return {
    port,
    token,
    configFile: CONFIG_FILE,
  };
}
