import crypto from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

const DEFAULT_TIMEOUT_MS = 20000;
const HEARTBEAT_INTERVAL_MS = 20000;
const RELAY_RECONNECT_MS = 3000;

function safeTokenEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Localhost WebSocket bridge between the MCP server and the Chrome Extension.
 * Supports automatic relay-client fallback if another MCP server instance
 * already holds the localhost port.
 */
export class ChromeBridge {
  constructor({ port, token, host = "127.0.0.1" }) {
    this.port = port;
    this.token = token;
    this.host = host;

    this.mode = null; // "server" | "relay-client"
    this.wss = null;
    this.extensionSocket = null;
    this.extensionInfo = null;
    this.relaySocket = null;
    this.relayClients = new Set();

    this.pending = new Map(); // id -> { resolve, reject, timer, originSocket }
    this.heartbeatTimer = null;
    this.relayReconnectTimer = null;
    this.closed = false;
  }

  async start() {
    this.closed = false;
    try {
      await this._startServer();
    } catch (err) {
      if (err && err.code === "EADDRINUSE") {
        console.error(
          `[bridge] Port ${this.port} already in use; attaching as relay client to existing bridge.`
        );
        this._startRelayClient();
      } else {
        throw err;
      }
    }
  }

  _startServer() {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: this.host, port: this.port });

      const onError = (err) => {
        wss.removeListener("listening", onListening);
        reject(err);
      };

      const onListening = () => {
        wss.removeListener("error", onError);
        this.wss = wss;
        this.mode = "server";
        console.error(`[bridge] WebSocket server listening on ws://${this.host}:${this.port}`);

        wss.on("connection", (ws) => this._handleIncomingConnection(ws));
        wss.on("error", (err) => {
          console.error(`[bridge] WebSocket server error: ${err.message}`);
        });

        this.heartbeatTimer = setInterval(() => {
          if (this.extensionSocket && this.extensionSocket.readyState === WebSocket.OPEN) {
            this._sendJson(this.extensionSocket, { type: "ping", ts: Date.now() });
          }
        }, HEARTBEAT_INTERVAL_MS);
        this.heartbeatTimer.unref?.();

        resolve();
      };

      wss.once("error", onError);
      wss.once("listening", onListening);
    });
  }

  _handleIncomingConnection(ws) {
    let authenticated = false;
    let role = null;

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        ws.close(4001, "Authentication timeout");
      }
    }, 5000);
    authTimer.unref?.();

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }

      if (!authenticated) {
        if (msg.type === "hello" && safeTokenEqual(msg.token, this.token)) {
          authenticated = true;
          clearTimeout(authTimer);
          role = msg.role === "mcp-client" ? "mcp-client" : "extension";

          if (role === "extension") {
            if (this.extensionSocket && this.extensionSocket !== ws) {
              try {
                this.extensionSocket.close(4000, "Replaced by newer extension connection");
              } catch {}
            }
            this.extensionSocket = ws;
            this.extensionInfo = msg.info || {};
            console.error(
              `[bridge] Chrome extension connected (v${this.extensionInfo.extensionVersion || "?"})`
            );
            this._sendJson(ws, { type: "welcome", role: "extension" });
          } else {
            this.relayClients.add(ws);
            this._sendJson(ws, { type: "welcome", role: "mcp-client" });
          }
        } else {
          this._sendJson(ws, { type: "auth_error", error: "Invalid bridge token" });
          ws.close(4003, "Invalid token");
        }
        return;
      }

      if (msg.type === "pong") {
        return;
      }

      if (role === "extension" && msg.type === "response" && msg.id) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);

        if (entry.originSocket) {
          if (entry.originSocket.readyState === WebSocket.OPEN) {
            this._sendJson(entry.originSocket, msg);
          }
        } else if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          entry.reject(new Error(msg.error || "Chrome extension returned an error"));
        }
        return;
      }

      if (role === "mcp-client" && msg.type === "request" && msg.id) {
        this._forwardFromRelayClient(ws, msg);
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      if (this.extensionSocket === ws) {
        this.extensionSocket = null;
        this.extensionInfo = null;
        console.error("[bridge] Chrome extension disconnected");
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          if (entry.originSocket) {
            this._sendJson(entry.originSocket, {
              type: "response",
              id,
              ok: false,
              error: "Chrome extension disconnected during request",
            });
          } else {
            entry.reject(new Error("Chrome extension disconnected during request"));
          }
          this.pending.delete(id);
        }
      }
      this.relayClients.delete(ws);
    });
  }

  _forwardFromRelayClient(clientWs, msg) {
    if (!this.extensionSocket || this.extensionSocket.readyState !== WebSocket.OPEN) {
      this._sendJson(clientWs, {
        type: "response",
        id: msg.id,
        ok: false,
        error: "Chrome extension is not connected. Open Chrome and ensure the Antigravity Bridge extension is enabled.",
      });
      return;
    }

    const timer = setTimeout(() => {
      this.pending.delete(msg.id);
      if (clientWs.readyState === WebSocket.OPEN) {
        this._sendJson(clientWs, {
          type: "response",
          id: msg.id,
          ok: false,
          error: `Request '${msg.action}' timed out`,
        });
      }
    }, msg.timeoutMs || DEFAULT_TIMEOUT_MS);
    timer.unref?.();

    this.pending.set(msg.id, { originSocket: clientWs, timer });
    this._sendJson(this.extensionSocket, {
      type: "request",
      id: msg.id,
      action: msg.action,
      params: msg.params || {},
    });
  }

  _startRelayClient() {
    this.mode = "relay-client";
    if (this.closed) return;

    const ws = new WebSocket(`ws://${this.host}:${this.port}`);
    this.relaySocket = ws;

    ws.on("open", () => {
      this._sendJson(ws, { type: "hello", role: "mcp-client", token: this.token });
    });

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      if (msg.type === "response" && msg.id) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          entry.reject(new Error(msg.error || "Chrome extension returned an error"));
        }
      }
    });

    ws.on("close", () => {
      if (this.closed) return;
      this.relaySocket = null;
      this.relayReconnectTimer = setTimeout(() => this._startRelayClient(), RELAY_RECONNECT_MS);
      this.relayReconnectTimer.unref?.();
    });

    ws.on("error", () => {
      // handled by close
    });
  }

  isExtensionConnected() {
    if (this.mode === "server") {
      return Boolean(this.extensionSocket && this.extensionSocket.readyState === WebSocket.OPEN);
    }
    return Boolean(this.relaySocket && this.relaySocket.readyState === WebSocket.OPEN);
  }

  async sendCommand(action, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const id = crypto.randomUUID();

    if (this.mode === "server") {
      if (!this.extensionSocket || this.extensionSocket.readyState !== WebSocket.OPEN) {
        throw new Error(
          `Chrome extension is not connected to ws://${this.host}:${this.port}. ` +
            "Open Google Chrome, load the 'Antigravity Chrome Bridge' extension, and verify the token & switch are enabled."
        );
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Chrome command '${action}' timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();

        this.pending.set(id, { resolve, reject, timer });
        this._sendJson(this.extensionSocket, {
          type: "request",
          id,
          action,
          params,
        });
      });
    }

    if (this.mode === "relay-client") {
      if (!this.relaySocket || this.relaySocket.readyState !== WebSocket.OPEN) {
        throw new Error(`Not connected to local Chrome bridge relay on ws://${this.host}:${this.port}`);
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Chrome command '${action}' timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();

        this.pending.set(id, { resolve, reject, timer });
        this._sendJson(this.relaySocket, {
          type: "request",
          id,
          action,
          params,
          timeoutMs,
        });
      });
    }

    throw new Error("ChromeBridge has not been started");
  }

  _sendJson(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  async close() {
    this.closed = true;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.relayReconnectTimer) clearTimeout(this.relayReconnectTimer);

    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject?.(new Error("Bridge closed"));
      this.pending.delete(id);
    }

    if (this.relaySocket) {
      this.relaySocket.close();
      this.relaySocket = null;
    }

    if (this.wss) {
      await new Promise((resolve) => this.wss.close(() => resolve()));
      this.wss = null;
    }
  }
}
