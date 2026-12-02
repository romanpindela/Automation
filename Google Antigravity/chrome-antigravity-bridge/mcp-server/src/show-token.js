import { loadConfig } from "./config.js";

const cfg = loadConfig();
console.log("Chrome Antigravity Bridge Configuration");
console.log("---------------------------------------");
console.log(`Config file : ${cfg.configFile}`);
console.log(`WS Port     : ${cfg.port}`);
console.log(`Auth Token  : ${cfg.token}`);
