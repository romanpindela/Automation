import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { ChromeBridge } from "./bridge.js";
import { registerChromeTools } from "./tools.js";

async function main() {
  const config = loadConfig();
  const bridge = new ChromeBridge({
    port: config.port,
    token: config.token,
  });

  await bridge.start();

  const server = new McpServer({
    name: "chrome-antigravity-bridge",
    version: "1.0.0",
  });

  registerChromeTools(server, bridge, config);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[mcp] chrome-antigravity-bridge MCP server ready on stdio");

  const shutdown = async () => {
    await bridge.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[mcp] Fatal startup error:", err);
  process.exit(1);
});
