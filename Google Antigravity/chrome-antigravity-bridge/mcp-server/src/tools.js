import { z } from "zod";

function okResult(data) {
  return {
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errResult(err) {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `Error: ${err instanceof Error ? err.message : String(err)}`,
      },
    ],
  };
}

/**
 * Registers all extended Chrome control tools on the MCP server.
 */
export function registerChromeTools(server, bridge, config) {
  const run = async (action, params = {}, timeoutMs) => {
    try {
      const result = await bridge.sendCommand(action, params, timeoutMs);
      return okResult(result);
    } catch (err) {
      return errResult(err);
    }
  };

  // ==================== STATUS ====================
  server.tool(
    "chrome_status",
    "Check connection status of the Chrome Antigravity Bridge extension, active settings, and open windows/tabs summary.",
    {},
    async () => {
      if (!bridge.isExtensionConnected()) {
        return okResult({
          connected: false,
          bridgeMode: bridge.mode,
          wsUrl: `ws://127.0.0.1:${config.port}`,
          hint: "Open Chrome, ensure 'Antigravity Chrome Bridge' extension is loaded, enabled, and configured with the matching token.",
        });
      }
      return run("status.get");
    }
  );

  // ==================== BOOKMARKS ====================
  server.tool(
    "bookmarks_get_tree",
    "Get the Chrome bookmarks tree (or a specific folder subtree such as the Bookmarks Bar / Pasek zakładek).",
    {
      folder_id: z
        .string()
        .optional()
        .describe("Optional bookmark folder ID (e.g., '1' is usually Bookmarks Bar, '2' is Other Bookmarks). Omit for full tree."),
      bookmarks_bar_only: z
        .boolean()
        .optional()
        .describe("If true, returns only the Bookmarks Bar (Pasek zakładek) subtree."),
      max_depth: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Optional max folder nesting depth to return."),
    },
    async (params) => run("bookmarks.getTree", params)
  );

  server.tool(
    "bookmarks_search",
    "Search Chrome bookmarks by domain, URL substring, title substring, or general query, optionally scoped to the Bookmarks Bar or a specific folder.",
    {
      query: z.string().optional().describe("Free-text query matched against title and URL."),
      domain: z
        .string()
        .optional()
        .describe("Filter by hostname/domain (e.g. 'facebook.com' matches facebook.com and subdomains like www.facebook.com, m.facebook.com)."),
      url_contains: z.string().optional().describe("Case-insensitive substring that must appear in the bookmark URL."),
      title_contains: z.string().optional().describe("Case-insensitive substring that must appear in the bookmark title."),
      bookmarks_bar_only: z
        .boolean()
        .optional()
        .describe("If true, search only inside the Bookmarks Bar (Pasek zakładek) and its subfolders."),
      folder_id: z.string().optional().describe("Restrict search to a specific folder ID and its subfolders."),
      folder_name: z
        .string()
        .optional()
        .describe("Restrict search to folders whose title matches this text (case-insensitive)."),
      include_folders: z.boolean().optional().default(false).describe("Include folder nodes in results (default false)."),
    },
    async (params) => run("bookmarks.search", params)
  );

  server.tool(
    "bookmarks_create",
    "Create a new Chrome bookmark or bookmark folder.",
    {
      title: z.string().min(1).describe("Title of the bookmark or folder."),
      url: z
        .string()
        .optional()
        .describe("URL for the bookmark. Omit to create a folder."),
      parent_id: z
        .string()
        .optional()
        .describe("Parent folder ID. Omit or use bookmarks_bar=true to place in the Bookmarks Bar."),
      bookmarks_bar: z
        .boolean()
        .optional()
        .describe("If true and parent_id is omitted, places the bookmark/folder directly on the Bookmarks Bar."),
      index: z.number().int().min(0).optional().describe("Optional 0-based position inside the parent folder."),
    },
    async (params) => run("bookmarks.create", params)
  );

  server.tool(
    "bookmarks_update",
    "Update the title and/or URL of an existing Chrome bookmark.",
    {
      id: z.string().min(1).describe("Bookmark ID to update."),
      title: z.string().optional().describe("New title."),
      url: z.string().optional().describe("New URL (for bookmarks, not folders)."),
    },
    async (params) => run("bookmarks.update", params)
  );

  server.tool(
    "bookmarks_move",
    "Move a Chrome bookmark or folder to another folder and/or position.",
    {
      id: z.string().min(1).describe("Bookmark or folder ID to move."),
      parent_id: z.string().optional().describe("Destination parent folder ID."),
      index: z.number().int().min(0).optional().describe("Destination 0-based index."),
    },
    async (params) => run("bookmarks.move", params)
  );

  server.tool(
    "bookmarks_delete",
    "Delete Chrome bookmarks by explicit IDs or by filter (e.g., domain='facebook.com' with bookmarks_bar_only=true). Defaults to dry_run=true for safety; set dry_run=false to actually delete.",
    {
      ids: z.array(z.string()).optional().describe("Explicit list of bookmark IDs to delete."),
      domain: z
        .string()
        .optional()
        .describe("Delete bookmarks matching this domain (e.g. 'facebook.com')."),
      url_contains: z.string().optional().describe("Delete bookmarks whose URL contains this substring."),
      title_contains: z.string().optional().describe("Delete bookmarks whose title contains this substring."),
      bookmarks_bar_only: z
        .boolean()
        .optional()
        .describe("Restrict filter-based deletion to the Bookmarks Bar (Pasek zakładek)."),
      folder_id: z.string().optional().describe("Restrict filter-based deletion to a specific folder ID."),
      remove_tree: z
        .boolean()
        .optional()
        .default(false)
        .describe("Required to delete non-empty folders when passing folder IDs."),
      dry_run: z
        .boolean()
        .optional()
        .default(true)
        .describe("When true (default), only previews matching bookmarks without deleting them. Set false to execute deletion."),
    },
    async (params) => run("bookmarks.delete", params)
  );

  // ==================== TABS, GROUPS & WINDOWS ====================
  server.tool(
    "tabs_list",
    "List open Chrome tabs with optional filtering by window, domain, URL, title, active, pinned, or group.",
    {
      window_id: z.number().int().optional().describe("Filter by Chrome window ID."),
      active: z.boolean().optional().describe("Filter by active tab."),
      pinned: z.boolean().optional().describe("Filter by pinned state."),
      domain: z.string().optional().describe("Filter by hostname/domain (e.g. 'github.com')."),
      url_contains: z.string().optional().describe("Filter by substring in URL."),
      title_contains: z.string().optional().describe("Filter by substring in title."),
      group_id: z.number().int().optional().describe("Filter by tab group ID."),
    },
    async (params) => run("tabs.list", params)
  );

  server.tool(
    "tabs_open",
    "Open one or more URLs in new Chrome tabs.",
    {
      url: z.string().optional().describe("Single URL to open."),
      urls: z.array(z.string()).optional().describe("Multiple URLs to open."),
      active: z.boolean().optional().default(true).describe("Whether to focus the newly opened tab."),
      pinned: z.boolean().optional().default(false).describe("Whether to pin the tab."),
      window_id: z.number().int().optional().describe("Target Chrome window ID."),
    },
    async (params) => run("tabs.open", params)
  );

  server.tool(
    "tabs_close",
    "Close Chrome tabs by IDs, by domain/URL filter, or close duplicate tabs. Supports dry_run preview.",
    {
      tab_ids: z.array(z.number().int()).optional().describe("Explicit tab IDs to close."),
      domain: z.string().optional().describe("Close all tabs matching this domain."),
      url_contains: z.string().optional().describe("Close all tabs whose URL contains this substring."),
      duplicates_only: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, closes duplicate tabs (keeps the first/active instance of each URL)."),
      include_pinned: z
        .boolean()
        .optional()
        .default(false)
        .describe("Whether filter/duplicate closing is allowed to close pinned tabs (default false)."),
      dry_run: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, previews which tabs would be closed without closing them."),
    },
    async (params) => run("tabs.close", params)
  );

  server.tool(
    "tabs_activate",
    "Switch to (focus) a specific Chrome tab and bring its window to the front.",
    {
      tab_id: z.number().int().describe("Tab ID to activate."),
    },
    async (params) => run("tabs.activate", params)
  );

  server.tool(
    "tabs_update",
    "Update a Chrome tab's URL, pinned state, muted state, or reload it.",
    {
      tab_id: z.number().int().describe("Tab ID to update."),
      url: z.string().optional().describe("Navigate the tab to this URL."),
      pinned: z.boolean().optional().describe("Pin or unpin the tab."),
      muted: z.boolean().optional().describe("Mute or unmute the tab."),
      reload: z.boolean().optional().describe("Reload the tab."),
      bypass_cache: z.boolean().optional().describe("When reload=true, bypass browser cache."),
    },
    async (params) => run("tabs.update", params)
  );

  server.tool(
    "tabs_group",
    "Group Chrome tabs into a named, colored Tab Group, or ungroup tabs.",
    {
      tab_ids: z.array(z.number().int()).min(1).describe("Tab IDs to group or ungroup."),
      ungroup: z.boolean().optional().default(false).describe("If true, removes tabs from their group."),
      title: z.string().optional().describe("Group title."),
      color: z
        .enum(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"])
        .optional()
        .describe("Tab group color."),
      collapsed: z.boolean().optional().describe("Whether to collapse the group."),
      group_id: z.number().int().optional().describe("Add tabs to an existing group ID."),
    },
    async (params) => run("tabs.group", params)
  );

  server.tool(
    "windows_list",
    "List all open Chrome browser windows with their state, dimensions, and tab counts.",
    {},
    async () => run("windows.list")
  );

  // ==================== HISTORY ====================
  server.tool(
    "history_search",
    "Search Chrome browsing history by text, domain, and time window.",
    {
      text: z.string().optional().default("").describe("Search text matched against page title and URL."),
      domain: z.string().optional().describe("Optional domain filter (e.g. 'youtube.com')."),
      hours_ago: z
        .number()
        .positive()
        .optional()
        .default(168)
        .describe("How many hours back to search (default 168 = 7 days)."),
      max_results: z.number().int().min(1).max(500).optional().default(50).describe("Max items to return."),
    },
    async (params) => run("history.search", params)
  );

  server.tool(
    "history_delete",
    "Delete specific URLs or domain-matching entries from Chrome browsing history. Defaults to dry_run=true.",
    {
      urls: z.array(z.string()).optional().describe("Exact URLs to delete from history."),
      domain: z.string().optional().describe("Delete history entries matching this domain."),
      url_contains: z.string().optional().describe("Delete history entries whose URL contains this substring."),
      hours_ago: z
        .number()
        .positive()
        .optional()
        .default(720)
        .describe("Time window in hours when searching by domain/url_contains (default 720 = 30 days)."),
      dry_run: z
        .boolean()
        .optional()
        .default(true)
        .describe("When true (default), previews matching history entries without deleting."),
    },
    async (params) => run("history.delete", params)
  );

  // ==================== DOWNLOADS ====================
  server.tool(
    "downloads_list",
    "List recent Chrome downloads with filename, URL, state, size, and timestamp.",
    {
      query: z.string().optional().describe("Filter downloads by filename or URL text."),
      state: z.enum(["in_progress", "interrupted", "complete"]).optional().describe("Filter by download state."),
      limit: z.number().int().min(1).max(100).optional().default(25).describe("Max results to return."),
    },
    async (params) => run("downloads.list", params)
  );

  server.tool(
    "downloads_start",
    "Start downloading a file via Chrome's download manager.",
    {
      url: z.string().url().describe("URL to download."),
      filename: z
        .string()
        .optional()
        .describe("Optional relative filename inside Chrome's Downloads folder."),
      save_as: z.boolean().optional().default(false).describe("Prompt user with Save As dialog."),
    },
    async (params) => run("downloads.start", params)
  );

  // ==================== PAGE CONTENT & SCRIPTING (EXTENDED) ====================
  server.tool(
    "tab_get_content",
    "Extract readable content (title, URL, visible text, and/or links) from an open Chrome tab.",
    {
      tab_id: z
        .number()
        .int()
        .optional()
        .describe("Target tab ID. Omit to read the currently active tab."),
      include_links: z.boolean().optional().default(false).describe("Also extract hyperlinks from the page."),
      max_chars: z
        .number()
        .int()
        .min(500)
        .max(100000)
        .optional()
        .default(15000)
        .describe("Maximum number of text characters to return."),
    },
    async (params) => run("scripting.getContent", params)
  );

  server.tool(
    "tab_execute_script",
    "Execute a JavaScript snippet inside an open Chrome tab (extended mode) and return its JSON-serializable result. Requires 'Allow Page Scripting' to be enabled in the extension popup.",
    {
      tab_id: z
        .number()
        .int()
        .optional()
        .describe("Target tab ID. Omit to run in the currently active tab."),
      code: z
        .string()
        .min(1)
        .describe(
          "JavaScript body to execute inside an async function. Use 'return ...' to return a value (e.g. 'return document.title;')."
        ),
      world: z
        .enum(["ISOLATED", "MAIN"])
        .optional()
        .default("ISOLATED")
        .describe("Execution world: ISOLATED (default, safer) or MAIN (access page window globals)."),
    },
    async (params) => run("scripting.execute", params)
  );
}
