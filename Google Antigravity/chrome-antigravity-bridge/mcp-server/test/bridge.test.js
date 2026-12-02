import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { ChromeBridge } from "../src/bridge.js";

const TEST_PORT = 19229;
const TEST_TOKEN = "test-secret-token-1234567890";

test("ChromeBridge authenticates extension, executes commands, and relays secondary clients", async () => {
  const primary = new ChromeBridge({ port: TEST_PORT, token: TEST_TOKEN });
  await primary.start();
  assert.equal(primary.mode, "server");

  // 1. Reject invalid token
  const badWs = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
  const closeCode = await new Promise((resolve) => {
    badWs.on("open", () => {
      badWs.send(JSON.stringify({ type: "hello", role: "extension", token: "wrong-token" }));
    });
    badWs.on("close", (code) => resolve(code));
  });
  assert.equal(closeCode, 4003);

  // 2. Connect simulated Chrome extension with valid token
  const extWs = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
  await new Promise((resolve, reject) => {
    extWs.on("open", () => {
      extWs.send(
        JSON.stringify({
          type: "hello",
          role: "extension",
          token: TEST_TOKEN,
          info: { extensionVersion: "1.0.0" },
        })
      );
    });
    extWs.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type === "welcome") {
        resolve();
      } else if (msg.type === "request") {
        extWs.send(
          JSON.stringify({
            type: "response",
            id: msg.id,
            ok: true,
            result: { echoedAction: msg.action, domain: msg.params.domain || null },
          })
        );
      }
    });
    extWs.on("error", reject);
  });

  assert.equal(primary.isExtensionConnected(), true);

  // 3. Send command via primary
  const res1 = await primary.sendCommand("bookmarks.search", { domain: "facebook.com" });
  assert.deepEqual(res1, { echoedAction: "bookmarks.search", domain: "facebook.com" });

  // 4. Start secondary bridge on same port -> should attach as relay-client
  const secondary = new ChromeBridge({ port: TEST_PORT, token: TEST_TOKEN });
  await secondary.start();
  assert.equal(secondary.mode, "relay-client");

  // Wait briefly for relay handshake
  await new Promise((r) => setTimeout(r, 150));
  const res2 = await secondary.sendCommand("bookmarks.delete", { domain: "facebook.com" });
  assert.deepEqual(res2, { echoedAction: "bookmarks.delete", domain: "facebook.com" });

  extWs.close();
  await secondary.close();
  await primary.close();
});
