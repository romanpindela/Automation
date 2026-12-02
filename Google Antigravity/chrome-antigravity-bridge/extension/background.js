const DEFAULT_SETTINGS = {
  enabled: true,
  allowScripting: true,
  port: 9229,
  token: "",
};

const MAX_LOG_ENTRIES = 25;
const KEEPALIVE_ALARM = "antigravity_bridge_keepalive";

let socket = null;
let connectionState = "disconnected"; // disconnected | connecting | connected | auth_error | disabled
let lastError = "";
let reconnectTimer = null;
let settings = { ...DEFAULT_SETTINGS };

// ==================== SETTINGS & LOGGING ====================

async function loadSettings() {
  const stored = await chrome.storage.local.get(["settings"]);
  settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
  return settings;
}

async function saveSettings(partial) {
  settings = { ...settings, ...partial };
  await chrome.storage.local.set({ settings });
  return settings;
}

async function appendLog(entry) {
  const { logs = [] } = await chrome.storage.local.get(["logs"]);
  const next = [
    {
      ts: new Date().toISOString(),
      ...entry,
    },
    ...logs,
  ].slice(0, MAX_LOG_ENTRIES);
  await chrome.storage.local.set({ logs: next });
}

function updateBadge() {
  const map = {
    connected: { text: "ON", color: "#16a34a" },
    connecting: { text: "...", color: "#d97706" },
    auth_error: { text: "ERR", color: "#dc2626" },
    disabled: { text: "OFF", color: "#64748b" },
    disconnected: { text: "", color: "#64748b" },
  };
  const cfg = map[connectionState] || map.disconnected;
  chrome.action.setBadgeText({ text: cfg.text });
  chrome.action.setBadgeBackgroundColor({ color: cfg.color });
}

function setConnectionState(state, error = "") {
  connectionState = state;
  lastError = error;
  updateBadge();
}

// ==================== WEBSOCKET CLIENT ====================

function scheduleReconnect(delayMs = 4000) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (!settings.enabled || !settings.token) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delayMs);
}

function disconnectWebSocket(reason = "Manual disconnect") {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    try {
      socket.onclose = null;
      socket.onerror = null;
      socket.close(1000, reason);
    } catch {}
    socket = null;
  }
}

async function connectWebSocket() {
  await loadSettings();

  if (!settings.enabled) {
    disconnectWebSocket("Disabled by user");
    setConnectionState("disabled");
    return;
  }

  if (!settings.token || settings.token.trim().length < 8) {
    disconnectWebSocket("Missing token");
    setConnectionState("disconnected", "Ustaw token z serwera MCP");
    return;
  }

  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  setConnectionState("connecting");
  const url = `ws://127.0.0.1:${settings.port || 9229}`;

  try {
    const ws = new WebSocket(url);
    socket = ws;

    ws.onopen = () => {
      const manifest = chrome.runtime.getManifest();
      ws.send(
        JSON.stringify({
          type: "hello",
          role: "extension",
          token: settings.token.trim(),
          info: {
            extensionName: manifest.name,
            extensionVersion: manifest.version,
          },
        })
      );
    };

    ws.onmessage = async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === "welcome") {
        setConnectionState("connected");
        return;
      }

      if (msg.type === "auth_error") {
        setConnectionState("auth_error", msg.error || "Nieprawidłowy token");
        return;
      }

      if (msg.type === "ping") {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        }
        return;
      }

      if (msg.type === "request" && msg.id && msg.action) {
        await handleBridgeRequest(ws, msg);
      }
    };

    ws.onerror = () => {
      // onclose will handle state and reconnect
    };

    ws.onclose = (ev) => {
      if (socket === ws) {
        socket = null;
      }
      if (!settings.enabled) {
        setConnectionState("disabled");
        return;
      }
      if (ev.code === 4003) {
        setConnectionState("auth_error", "Odrzucono token (4003)");
        return;
      }
      setConnectionState("disconnected", "Serwer MCP nie jest dostępny (czekam...)");
      scheduleReconnect(4000);
    };
  } catch (err) {
    setConnectionState("disconnected", err.message);
    scheduleReconnect(5000);
  }
}

async function handleBridgeRequest(ws, msg) {
  const { id, action, params = {} } = msg;

  if (!settings.enabled) {
    sendResponse(ws, id, false, null, "Sterowanie przez Antigravity jest wyłączone w popupie wtyczki.");
    return;
  }

  try {
    const result = await dispatchAction(action, params);
    await appendLog({ action, ok: true, summary: summarizeAction(action, params, result) });
    sendResponse(ws, id, true, result);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await appendLog({ action, ok: false, summary: errMsg });
    sendResponse(ws, id, false, null, errMsg);
  }
}

function sendResponse(ws, id, ok, result, error) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(ok ? { type: "response", id, ok: true, result } : { type: "response", id, ok: false, error }));
  }
}

function summarizeAction(action, params, result) {
  if (action === "bookmarks.delete") {
    return `${result.dry_run ? "[DRY RUN] " : ""}${result.matched_count} zakładek`;
  }
  if (action === "bookmarks.search") {
    return `Znaleziono ${result.count}`;
  }
  if (action === "tabs.close") {
    return `${result.dry_run ? "[DRY RUN] " : ""}${result.count} kart`;
  }
  if (action === "tabs.list") {
    return `${result.count} kart`;
  }
  if (params.domain) return `domain=${params.domain}`;
  if (params.url) return params.url;
  return "OK";
}

// ==================== HELPERS ====================

function normalizeDomain(domain) {
  return String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

function urlMatchesDomain(urlStr, domain) {
  if (!urlStr || !domain) return false;
  const target = normalizeDomain(domain);
  try {
    const hostname = new URL(urlStr).hostname.toLowerCase();
    return hostname === target || hostname.endsWith("." + target);
  } catch {
    return urlStr.toLowerCase().includes(target);
  }
}

function getBookmarksBarNode(tree) {
  const root = tree[0];
  if (!root || !root.children) return null;
  // In Chrome, Bookmarks Bar is typically id === "1" (or folderType === "bookmarks-bar" in newer Chrome)
  return (
    root.children.find((n) => n.folderType === "bookmarks-bar") ||
    root.children.find((n) => n.id === "1") ||
    root.children[0] ||
    null
  );
}

function flattenBookmarks(nodes, currentPath = [], out = []) {
  for (const node of nodes || []) {
    const isFolder = !node.url;
    const nodePath = [...currentPath, node.title || "(root)"];
    out.push({
      id: node.id,
      parentId: node.parentId,
      title: node.title || "",
      url: node.url || null,
      isFolder,
      dateAdded: node.dateAdded || null,
      folderPath: currentPath.join(" / "),
    });
    if (node.children) {
      flattenBookmarks(node.children, nodePath, out);
    }
  }
  return out;
}

function pruneTreeDepth(node, maxDepth, depth = 0) {
  const copy = {
    id: node.id,
    title: node.title,
    ...(node.url ? { url: node.url } : {}),
    ...(node.parentId ? { parentId: node.parentId } : {}),
  };
  if (node.children) {
    if (maxDepth && depth >= maxDepth) {
      copy.childCount = node.children.length;
    } else {
      copy.children = node.children.map((c) => pruneTreeDepth(c, maxDepth, depth + 1));
    }
  }
  return copy;
}

async function resolveTargetTab(tabId) {
  if (typeof tabId === "number") {
    return await chrome.tabs.get(tabId);
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab) {
    throw new Error("No active tab found.");
  }
  return activeTab;
}

// ==================== ACTION DISPATCHER ====================

async function dispatchAction(action, params) {
  switch (action) {
    // ---- STATUS ----
    case "status.get": {
      const [windows, tabs] = await Promise.all([
        chrome.windows.getAll({ populate: false }),
        chrome.tabs.query({}),
      ]);
      return {
        connected: true,
        extensionVersion: chrome.runtime.getManifest().version,
        enabled: settings.enabled,
        allowScripting: settings.allowScripting,
        windowsCount: windows.length,
        tabsCount: tabs.length,
      };
    }

    // ---- BOOKMARKS ----
    case "bookmarks.getTree": {
      let roots;
      if (params.folder_id) {
        roots = await chrome.bookmarks.getSubTree(String(params.folder_id));
      } else {
        const tree = await chrome.bookmarks.getTree();
        if (params.bookmarks_bar_only) {
          const bar = getBookmarksBarNode(tree);
          roots = bar ? [bar] : [];
        } else {
          roots = tree;
        }
      }
      return {
        tree: roots.map((n) => pruneTreeDepth(n, params.max_depth)),
      };
    }

    case "bookmarks.search": {
      let roots;
      if (params.folder_id) {
        roots = await chrome.bookmarks.getSubTree(String(params.folder_id));
      } else {
        const tree = await chrome.bookmarks.getTree();
        if (params.bookmarks_bar_only) {
          const bar = getBookmarksBarNode(tree);
          roots = bar ? [bar] : [];
        } else {
          roots = tree;
        }
      }

      let items = flattenBookmarks(roots);
      if (!params.include_folders) {
        items = items.filter((item) => !item.isFolder);
      }
      if (params.folder_name) {
        const fn = params.folder_name.toLowerCase();
        items = items.filter((item) => item.folderPath.toLowerCase().includes(fn));
      }
      if (params.domain) {
        items = items.filter((item) => urlMatchesDomain(item.url, params.domain));
      }
      if (params.url_contains) {
        const sub = params.url_contains.toLowerCase();
        items = items.filter((item) => (item.url || "").toLowerCase().includes(sub));
      }
      if (params.title_contains) {
        const sub = params.title_contains.toLowerCase();
        items = items.filter((item) => item.title.toLowerCase().includes(sub));
      }
      if (params.query) {
        const q = params.query.toLowerCase();
        items = items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) || (item.url || "").toLowerCase().includes(q)
        );
      }

      return {
        count: items.length,
        bookmarks: items,
      };
    }

    case "bookmarks.create": {
      let parentId = params.parent_id;
      if (!parentId && params.bookmarks_bar) {
        const tree = await chrome.bookmarks.getTree();
        const bar = getBookmarksBarNode(tree);
        if (bar) parentId = bar.id;
      }
      const created = await chrome.bookmarks.create({
        parentId,
        title: params.title,
        url: params.url,
        index: params.index,
      });
      return { created };
    }

    case "bookmarks.update": {
      const changes = {};
      if (params.title !== undefined) changes.title = params.title;
      if (params.url !== undefined) changes.url = params.url;
      const updated = await chrome.bookmarks.update(String(params.id), changes);
      return { updated };
    }

    case "bookmarks.move": {
      const dest = {};
      if (params.parent_id !== undefined) dest.parentId = String(params.parent_id);
      if (params.index !== undefined) dest.index = params.index;
      const moved = await chrome.bookmarks.move(String(params.id), dest);
      return { moved };
    }

    case "bookmarks.delete": {
      const dryRun = params.dry_run !== false; // default true
      let targets = [];

      if (Array.isArray(params.ids) && params.ids.length > 0) {
        for (const id of params.ids) {
          try {
            const nodes = await chrome.bookmarks.get(String(id));
            if (nodes[0]) {
              targets.push({
                id: nodes[0].id,
                title: nodes[0].title,
                url: nodes[0].url || null,
                isFolder: !nodes[0].url,
                parentId: nodes[0].parentId,
              });
            }
          } catch {
            // ignore missing ID
          }
        }
      } else if (params.domain || params.url_contains || params.title_contains) {
        const searchRes = await dispatchAction("bookmarks.search", {
          domain: params.domain,
          url_contains: params.url_contains,
          title_contains: params.title_contains,
          bookmarks_bar_only: params.bookmarks_bar_only,
          folder_id: params.folder_id,
          include_folders: false,
        });
        targets = searchRes.bookmarks;
      } else {
        throw new Error(
          "Provide either 'ids' or at least one filter ('domain', 'url_contains', 'title_contains') to delete bookmarks."
        );
      }

      if (dryRun) {
        return {
          dry_run: true,
          matched_count: targets.length,
          would_delete: targets,
          hint: "Call bookmarks_delete again with dry_run=false to permanently delete these bookmarks.",
        };
      }

      const deleted = [];
      const errors = [];
      for (const item of targets) {
        try {
          if (item.isFolder) {
            if (!params.remove_tree) {
              throw new Error(`Node ${item.id} is a folder; set remove_tree=true to delete it.`);
            }
            await chrome.bookmarks.removeTree(item.id);
          } else {
            await chrome.bookmarks.remove(item.id);
          }
          deleted.push(item);
        } catch (err) {
          errors.push({ id: item.id, title: item.title, error: err.message });
        }
      }

      return {
        dry_run: false,
        matched_count: targets.length,
        deleted_count: deleted.length,
        deleted,
        errors,
      };
    }

    // ---- TABS & WINDOWS ----
    case "tabs.list": {
      const queryInfo = {};
      if (params.window_id !== undefined) queryInfo.windowId = params.window_id;
      if (params.active !== undefined) queryInfo.active = params.active;
      if (params.pinned !== undefined) queryInfo.pinned = params.pinned;
      if (params.group_id !== undefined) queryInfo.groupId = params.group_id;

      let tabs = await chrome.tabs.query(queryInfo);
      if (params.domain) {
        tabs = tabs.filter((t) => urlMatchesDomain(t.url, params.domain));
      }
      if (params.url_contains) {
        const sub = params.url_contains.toLowerCase();
        tabs = tabs.filter((t) => (t.url || "").toLowerCase().includes(sub));
      }
      if (params.title_contains) {
        const sub = params.title_contains.toLowerCase();
        tabs = tabs.filter((t) => (t.title || "").toLowerCase().includes(sub));
      }

      return {
        count: tabs.length,
        tabs: tabs.map((t) => ({
          id: t.id,
          windowId: t.windowId,
          index: t.index,
          title: t.title,
          url: t.url,
          active: t.active,
          pinned: t.pinned,
          muted: Boolean(t.mutedInfo?.muted),
          groupId: t.groupId,
          status: t.status,
        })),
      };
    }

    case "tabs.open": {
      const urls = [];
      if (params.url) urls.push(params.url);
      if (Array.isArray(params.urls)) urls.push(...params.urls);
      if (urls.length === 0) {
        throw new Error("Provide 'url' or 'urls'.");
      }

      const opened = [];
      for (let i = 0; i < urls.length; i++) {
        const tab = await chrome.tabs.create({
          url: urls[i],
          active: i === urls.length - 1 ? params.active !== false : false,
          pinned: Boolean(params.pinned),
          ...(params.window_id !== undefined ? { windowId: params.window_id } : {}),
        });
        opened.push({ id: tab.id, windowId: tab.windowId, url: tab.pendingUrl || tab.url });
      }
      return { opened };
    }

    case "tabs.close": {
      const dryRun = Boolean(params.dry_run);
      const includePinned = Boolean(params.include_pinned);
      let toClose = [];

      if (Array.isArray(params.tab_ids) && params.tab_ids.length > 0) {
        const all = await chrome.tabs.query({});
        const idSet = new Set(params.tab_ids);
        toClose = all.filter((t) => idSet.has(t.id));
      } else if (params.duplicates_only) {
        const all = await chrome.tabs.query({});
        // Prefer keeping active tabs first
        const sorted = [...all].sort((a, b) => Number(b.active) - Number(a.active) || a.id - b.id);
        const seen = new Set();
        for (const t of sorted) {
          if (!t.url) continue;
          if (seen.has(t.url)) {
            if (includePinned || !t.pinned) {
              toClose.push(t);
            }
          } else {
            seen.add(t.url);
          }
        }
      } else if (params.domain || params.url_contains) {
        const all = await chrome.tabs.query({});
        toClose = all.filter((t) => {
          if (!includePinned && t.pinned) return false;
          if (params.domain && !urlMatchesDomain(t.url, params.domain)) return false;
          if (params.url_contains && !(t.url || "").toLowerCase().includes(params.url_contains.toLowerCase())) {
            return false;
          }
          return true;
        });
      } else {
        throw new Error("Provide 'tab_ids', 'duplicates_only=true', 'domain', or 'url_contains'.");
      }

      const summary = toClose.map((t) => ({ id: t.id, title: t.title, url: t.url, pinned: t.pinned }));
      if (!dryRun && toClose.length > 0) {
        await chrome.tabs.remove(toClose.map((t) => t.id));
      }

      return {
        dry_run: dryRun,
        count: summary.length,
        tabs: summary,
      };
    }

    case "tabs.activate": {
      const tab = await chrome.tabs.update(params.tab_id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return { activated: { id: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url } };
    }

    case "tabs.update": {
      const updateProps = {};
      if (params.url !== undefined) updateProps.url = params.url;
      if (params.pinned !== undefined) updateProps.pinned = params.pinned;
      if (params.muted !== undefined) updateProps.muted = params.muted;

      let tab;
      if (Object.keys(updateProps).length > 0) {
        tab = await chrome.tabs.update(params.tab_id, updateProps);
      } else {
        tab = await chrome.tabs.get(params.tab_id);
      }
      if (params.reload) {
        await chrome.tabs.reload(params.tab_id, { bypassCache: Boolean(params.bypass_cache) });
      }
      return {
        tab: {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          pinned: tab.pinned,
          muted: Boolean(tab.mutedInfo?.muted),
        },
      };
    }

    case "tabs.group": {
      if (params.ungroup) {
        await chrome.tabs.ungroup(params.tab_ids);
        return { ungrouped: params.tab_ids };
      }
      const groupOptions = { tabIds: params.tab_ids };
      if (params.group_id !== undefined) groupOptions.groupId = params.group_id;
      const groupId = await chrome.tabs.group(groupOptions);

      const props = {};
      if (params.title !== undefined) props.title = params.title;
      if (params.color !== undefined) props.color = params.color;
      if (params.collapsed !== undefined) props.collapsed = params.collapsed;
      if (Object.keys(props).length > 0) {
        await chrome.tabGroups.update(groupId, props);
      }
      const group = await chrome.tabGroups.get(groupId);
      return { group };
    }

    case "windows.list": {
      const windows = await chrome.windows.getAll({ populate: true });
      return {
        count: windows.length,
        windows: windows.map((w) => ({
          id: w.id,
          focused: w.focused,
          incognito: w.incognito,
          type: w.type,
          state: w.state,
          tabCount: w.tabs?.length || 0,
        })),
      };
    }

    // ---- HISTORY ----
    case "history.search": {
      const startTime = Date.now() - (params.hours_ago || 168) * 3600 * 1000;
      let items = await chrome.history.search({
        text: params.text || "",
        startTime,
        maxResults: params.max_results || 50,
      });
      if (params.domain) {
        items = items.filter((item) => urlMatchesDomain(item.url, params.domain));
      }
      return {
        count: items.length,
        items: items.map((i) => ({
          id: i.id,
          url: i.url,
          title: i.title,
          visitCount: i.visitCount,
          lastVisitTime: i.lastVisitTime ? new Date(i.lastVisitTime).toISOString() : null,
        })),
      };
    }

    case "history.delete": {
      const dryRun = params.dry_run !== false;
      let urlsToDelete = [];

      if (Array.isArray(params.urls) && params.urls.length > 0) {
        urlsToDelete = [...new Set(params.urls)];
      } else if (params.domain || params.url_contains) {
        const startTime = Date.now() - (params.hours_ago || 720) * 3600 * 1000;
        const items = await chrome.history.search({
          text: params.domain || params.url_contains || "",
          startTime,
          maxResults: 1000,
        });
        const filtered = items.filter((item) => {
          if (params.domain && !urlMatchesDomain(item.url, params.domain)) return false;
          if (params.url_contains && !(item.url || "").toLowerCase().includes(params.url_contains.toLowerCase())) {
            return false;
          }
          return true;
        });
        urlsToDelete = [...new Set(filtered.map((i) => i.url).filter(Boolean))];
      } else {
        throw new Error("Provide 'urls', 'domain', or 'url_contains'.");
      }

      if (dryRun) {
        return {
          dry_run: true,
          matched_count: urlsToDelete.length,
          would_delete_sample: urlsToDelete.slice(0, 50),
          hint: "Call history_delete with dry_run=false to delete these history entries.",
        };
      }

      for (const url of urlsToDelete) {
        await chrome.history.deleteUrl({ url });
      }
      return {
        dry_run: false,
        deleted_count: urlsToDelete.length,
      };
    }

    // ---- DOWNLOADS ----
    case "downloads.list": {
      const query = {
        orderBy: ["-startTime"],
        limit: params.limit || 25,
      };
      if (params.query) query.query = [params.query];
      if (params.state) query.state = params.state;

      const items = await chrome.downloads.search(query);
      return {
        count: items.length,
        downloads: items.map((d) => ({
          id: d.id,
          filename: d.filename,
          url: d.url,
          state: d.state,
          fileSize: d.fileSize,
          bytesReceived: d.bytesReceived,
          startTime: d.startTime,
          mime: d.mime,
        })),
      };
    }

    case "downloads.start": {
      const downloadId = await chrome.downloads.download({
        url: params.url,
        ...(params.filename ? { filename: params.filename } : {}),
        saveAs: Boolean(params.save_as),
      });
      return { downloadId, url: params.url };
    }

    // ---- SCRIPTING (EXTENDED) ----
    case "scripting.getContent": {
      if (!settings.allowScripting) {
        throw new Error("Page scripting is disabled in the Antigravity Chrome Bridge popup.");
      }
      const tab = await resolveTargetTab(params.tab_id);
      if (!tab.url || /^(chrome|chrome-extension|edge|about):/i.test(tab.url)) {
        throw new Error(`Cannot read content from restricted browser page: ${tab.url}`);
      }

      const maxChars = params.max_chars || 15000;
      const includeLinks = Boolean(params.include_links);

      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "ISOLATED",
        args: [maxChars, includeLinks],
        func: (limit, withLinks) => {
          const text = (document.body?.innerText || "").slice(0, limit);
          const payload = {
            title: document.title,
            url: location.href,
            textLength: (document.body?.innerText || "").length,
            truncated: (document.body?.innerText || "").length > limit,
            text,
          };
          if (withLinks) {
            payload.links = Array.from(document.querySelectorAll("a[href]"))
              .slice(0, 200)
              .map((a) => ({
                text: (a.innerText || a.textContent || "").trim().slice(0, 120),
                href: a.href,
              }));
          }
          return payload;
        },
      });

      return { tabId: tab.id, content: results[0]?.result };
    }

    case "scripting.execute": {
      if (!settings.allowScripting) {
        throw new Error("Page scripting is disabled in the Antigravity Chrome Bridge popup.");
      }
      const tab = await resolveTargetTab(params.tab_id);
      if (!tab.url || /^(chrome|chrome-extension|edge|about):/i.test(tab.url)) {
        throw new Error(`Cannot execute script on restricted browser page: ${tab.url}`);
      }

      const world = params.world === "MAIN" ? "MAIN" : "ISOLATED";
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world,
        args: [params.code],
        func: async (code) => {
          const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
          const fn = new AsyncFunction(code);
          const value = await fn();
          return value === undefined ? null : value;
        },
      });

      return { tabId: tab.id, world, result: results[0]?.result };
    }

    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

// ==================== POPUP MESSAGING & LIFECYCLE ====================

chrome.runtime.onMessage.addListener((msg, _sender, sendResponseAsync) => {
  (async () => {
    if (msg.type === "get_state") {
      await loadSettings();
      const { logs = [] } = await chrome.storage.local.get(["logs"]);
      sendResponseAsync({
        connectionState,
        lastError,
        settings,
        logs,
      });
      return;
    }

    if (msg.type === "save_settings") {
      await saveSettings(msg.settings || {});
      disconnectWebSocket("Settings updated");
      await connectWebSocket();
      sendResponseAsync({ ok: true, connectionState, lastError, settings });
      return;
    }

    if (msg.type === "reconnect") {
      disconnectWebSocket("Manual reconnect");
      await connectWebSocket();
      sendResponseAsync({ ok: true, connectionState, lastError });
      return;
    }

    if (msg.type === "clear_logs") {
      await chrome.storage.local.set({ logs: [] });
      sendResponseAsync({ ok: true });
      return;
    }
  })();

  return true;
});

chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    if (settings.enabled && (!socket || socket.readyState !== WebSocket.OPEN)) {
      connectWebSocket();
    }
  }
});

chrome.runtime.onInstalled.addListener(() => {
  connectWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  connectWebSocket();
});

// Initial connect when service worker wakes up
connectWebSocket();
