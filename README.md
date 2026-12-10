# Automation & Workflow Engineering

A collection of professional automation scripts, self-hosted container deployments, AI agent bridges, and cloud workflow integrations designed to streamline infrastructure provisioning, Google Workspace operations, AI-assisted project workflows, and e-commerce listing tasks across **n8n**, **Google Apps Script**, **Google Antigravity**, **Gemini CLI**, and **Windows PowerShell**.

---

## 📋 Table of Contents (All Projects & Scripts)

Sorted alphabetically by project or script name.

| Script / Project Name | Description | Problem Solved | Category Tag | Permissions |
| :--- | :--- | :--- | :--- | :--- |
| [AI-Ready Project Template](AI-Ready%20Project%20Template/README.md) | Standardized 6-zone workspace template (`AGENTS.md`, `PROJECT_CONTEXT.md`, rules, prompts, skills, workflows) for AI-assisted projects. | Eliminates ad-hoc folder layouts and context drift by enforcing read-only input zones and structured AI handoff state. | AI Workflows | User |
| [chrome-antigravity-bridge](Google%20Antigravity/chrome-antigravity-bridge/README.md) | Local Chrome Manifest V3 extension + Node.js MCP server bridging Google Antigravity to native Chrome APIs (bookmarks, tabs, groups, history, downloads). | Gives AI agents direct, token-authenticated control over native Chrome browser state beyond standard page scraping. | Google Antigravity | User |
| [deploy-n8n-on-windows-docker-desktop](n8n/deploy-n8n-on-windows-docker-desktop/README.md) | Provisions WSL2, installs Docker Desktop via `winget` to a custom SSD path, and deploys self-hosted n8n with the official AI Assistant Sandbox Stack. | Eliminates multi-step WSL2, Docker Desktop, Compose, mTLS secrets, and SearXNG setup when standing up local n8n stacks. | n8n / Docker | Admin |
| [Gmail AI Triage](Google%20Apps%20Script/Gmail%20AI%20Triage/README.md) | Scheduled 2x daily Inbox Zero Gmail classifier powered by Gemini API that auto-archives messages and sends a 3-tier HTML summary digest. | Prevents inbox overload by automatically categorizing daily emails into actionable tiers with quick open/reply links. | Google Apps Script | Google Account |
| [Google Calendar Notifications Cleaner](Google%20Apps%20Script/Google%20Calendar%20Notifications%20Cleaner/README.md) | Priority-queued Calendar API v3 utility that strips event reminders (`email` / `popup`) and resets calendar default reminders with dry-run preview. | Eliminates notification spam across recurring calendar series while safely handling Apps Script's 6-minute runtime limit. | Google Apps Script | Google Account |
| [Install-GeminiCliEnvironment](Gemini/Install-GeminiCliEnvironment/README.md) | Installs Node.js LTS, refreshes `PATH`, deploys `@google/gemini-cli` globally, and configures PowerShell profile environment credentials. | Standardizes first-time Google Gemini CLI workstation provisioning on Windows in one automated run. | Gemini CLI | Admin |
| [Market Raport](Google%20Apps%20Script/Market%20Raport/README.md) | Tracks real-time crypto, equity, forex, commodity, and treasury yield quotes via public APIs, archives history in Google Sheets, and emails HTML digests. | Automates daily multi-asset financial market monitoring without manual spreadsheet updates. | Google Apps Script | Google Account |
| [Migawka wydarzeń](Google%20Apps%20Script/Migawka%20wydarze%C5%84/README.md) | AI-powered regional and global event/news aggregator integrating Google Sheets, Google Sites publishing, and Gmail newsletter subscriptions. | Automates curating, summarizing, and distributing weekly event newsletters from multiple curated sources. | Google Apps Script | Google Account |
| [project-migration-backup](Google%20Antigravity/project-migration-backup/README.md) | Interactive Antigravity skill and PowerShell 5.1 script packaging a project with full Antigravity session context and `HANDOFF_CONTEXT.md` into a `.zip`. | Simplifies migrating active projects and AI agent conversation state cleanly between workstations. | Google Antigravity | User |
| [Rejestr badań okresowych](Google%20Apps%20Script/Rejestr%20bada%C5%84%20okresowych/README.md) | Monitors employee/personal periodic medical checkup expiration dates in Google Sheets and synchronizes upcoming reminders to Google Calendar. | Prevents missed mandatory medical examination deadlines through automated Calendar alerts. | Google Apps Script | Google Account |
| [Rejestr Płatności i przelewów](Google%20Apps%20Script/Rejestr%20P%C5%82atno%C5%9Bci%20i%20przelew%C3%B3w/README.md) | Parses incoming invoice/payment emails, logs bank transfer metadata into Google Sheets, and schedules payment due dates in Google Calendar. | Eliminates manual invoice tracking and missed bill payment dates by linking Gmail, Sheets, and Calendar. | Google Apps Script | Google Account |
| [Vinted-Automation](Vinted-Automation/README.md) | Modular anti-bot-safe Vinted listing suite combining metadata generation (`catalog.json`/`csv`), persistent Chrome automation, and a Tampermonkey Copilot overlay. | Accelerates repetitive e-commerce product listing with 1-click form autofill and automated folder archiving. | E-Commerce Automation | User |

---

## 🚀 Key Features

* **Self-Hosted Workflow Infrastructure:** Automated WSL2, Docker Desktop, and n8n + AI Assistant Sandbox provisioning with persistent volumes and random mTLS/API secrets.
* **Google Workspace Cloud Automations:** Production Google Apps Script solutions connecting Gmail, Google Calendar, Google Sheets, Google Sites, and Gemini API.
* **AI Agent & Developer Productivity:** Native Chrome MCP bridge (`chrome-antigravity-bridge`), Gemini CLI installer, Antigravity session migration backups, and a reusable AI-ready project template.
* **Admin-Friendly Standards:** Consistent documentation in every project folder, language-independent SID elevation (`S-1-5-32-544`) for PowerShell scripts, and structured logging to `C:\Logs`.

## 🛠️ Prerequisites

* **OS / Shell:** Windows 10 / 11 / Windows Server with PowerShell 5.1+ or PowerShell 7+
* **Platform Dependencies (per project):**
  * **n8n Stack:** Windows 10/11 with WSL2 support and `winget`
  * **Chrome Bridge / Gemini CLI:** Node.js 20+ (LTS) and Google Chrome (Manifest V3)
  * **Google Apps Script:** Google Account with access to [script.google.com](https://script.google.com) (and Gemini API key where required)
* **Execution Policy:** Must allow local script execution for PowerShell tools:
  ```powershell
  Set-ExecutionPolicy RemoteSigned -Scope CurrentUser
  ```

## 📦 Getting Started

1. **Clone the repository:**
   ```bash
   git clone https://github.com/romanpindela/Automation.git
   cd Automation
   ```

2. **Unblock downloaded PowerShell scripts if needed:**
   ```powershell
   Get-ChildItem -Path . -Filter *.ps1 -Recurse | Unblock-File
   ```

---

## ⚙️ Featured Scripts & Tools

### [deploy-n8n-on-windows-docker-desktop](n8n/deploy-n8n-on-windows-docker-desktop/README.md)
* **Script:** [`deploy-n8n-on-windows-docker-desktop.ps1`](n8n/deploy-n8n-on-windows-docker-desktop/deploy-n8n-on-windows-docker-desktop.ps1)
* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **Description:** End-to-end PowerShell installer that provisions WSL2, installs Docker Desktop via `winget` to a custom SSD directory, and deploys n8n together with the official AI Assistant Sandbox Stack (`sandbox-api`, `sandbox-runner-1`, `runners`, `searxng`).
* **Quick Example:**
  ```powershell
  .\n8n\deploy-n8n-on-windows-docker-desktop\deploy-n8n-on-windows-docker-desktop.ps1 -Deploy -OpenBrowser
  ```

### [chrome-antigravity-bridge](Google%20Antigravity/chrome-antigravity-bridge/README.md)
* **Script:** [`Manage-McpServer.ps1`](Google%20Antigravity/chrome-antigravity-bridge/scripts/Manage-McpServer.ps1)
* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **Description:** Chrome Manifest V3 extension and Node.js MCP server exposing native Chrome APIs (bookmarks, tabs, tab groups, history, downloads, scripting) directly to Google Antigravity over a token-authenticated local WebSocket.
* **Quick Example:**
  ```powershell
  & ".\Google Antigravity\chrome-antigravity-bridge\scripts\Manage-McpServer.ps1" -Action Setup
  ```

### [Install-GeminiCliEnvironment](Gemini/Install-GeminiCliEnvironment/README.md)
* **Script:** [`Install-GeminiCliEnvironment.ps1`](Gemini/Install-GeminiCliEnvironment/Install-GeminiCliEnvironment.ps1)
* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **Description:** Automated Windows environment provisioner for `@google/gemini-cli` handling UAC elevation, Node.js LTS installation, PATH refresh, global npm installation, and API key profile setup.
* **Quick Example:**
  ```powershell
  .\Gemini\Install-GeminiCliEnvironment\Install-GeminiCliEnvironment.ps1 -Help
  ```

### [Gmail AI Triage](Google%20Apps%20Script/Gmail%20AI%20Triage/README.md)
* **Script:** [`Gmail-AI-Triage.js`](Google%20Apps%20Script/Gmail%20AI%20Triage/Gmail-AI-Triage.js)
* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **Description:** Google Apps Script automation using Gemini API to classify incoming Gmail messages twice daily, auto-archive processed threads for Inbox Zero, and deliver a structured 3-tier HTML digest.

### [Vinted-Automation](Vinted-Automation/README.md)
* **Script:** [`Start-VintedCopilotServer.ps1`](Vinted-Automation/Start-VintedCopilotServer.ps1) & [`VintedCopilot.user.js`](Vinted-Automation/VintedCopilot.user.js)
* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **Description:** Anti-bot-safe Vinted listing suite combining automated SEO metadata catalog generation (`Generate-VintedMetadata.ps1`), persistent Chrome workflows, and a local Copilot REST API + Tampermonkey overlay.
