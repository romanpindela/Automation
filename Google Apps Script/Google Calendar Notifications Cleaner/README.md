# Google Calendar Notifications Cleaner — Bulk-Remove Notifications Across All Google Calendars (Google Apps Script + Calendar API v3)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Google Calendar API](https://img.shields.io/badge/Google%20Calendar%20API-v3-34A853.svg)](https://developers.google.com/calendar/api)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)

A cloud-native Google Apps Script utility running directly inside your own Google account that bulk-removes notifications (**both email and popup/"Notification" alerts**) from all recurring events and upcoming single events across all your Google Calendars in **~20–30 seconds**, while simultaneously **resetting default calendar reminders to none** (`defaultReminders: []`) so newly created timed events no longer receive unwanted alerts.

---

## Problem Statement

After years of using multiple Google Calendars (primary, shared family, work, imported `.ics` feeds, and third-party integrations such as Todoist, Copilot, or Outlook), it is very easy to end up with:

1. **Daily inbox clutter in Gmail from Google Calendar emails**, paired with constant unwanted phone/desktop popup (`Notification`) alerts.
2. **Dozens or hundreds of recurring series** (birthdays, holidays, medical checkups, kids' activities, bills) with hardcoded per-event reminder rules (`overrides`) — changing a calendar's default notification settings in the web UI **does not remove** reminders already saved on existing events.
3. **No native "Remove all notifications" bulk action in the Google Calendar UI** — manually opening, editing, and saving 80+ recurring series takes hours and makes it easy to miss modified exception instances or multi-year events (e.g., every 2 or 5 years).
4. **Simple scripts hitting Apps Script's 6-minute execution limit**, because they spend the entire runtime updating thousands of past single events from previous years before ever reaching active recurring series.

**Solution:** This script uses the official **Google Calendar API v3** (`singleEvents: false` + prioritized execution queues) to solve all four problems in a single run — with zero local software to install and without sharing your calendar data with any third party.

---

## What the Script Does in Detail

The script executes in two structured phases with strict prioritization and built-in safety guards:

### Phase 1: Reset Default Reminders on All Calendars (`CalendarList.patch`)
* Iterates through **every calendar** on your Google Calendar list — including shared calendars and read-only / imported calendars (such as external ICS feeds).
* In default mode (`REMOVE_MODE: 'ALL'`), sets **`defaultReminders: []`** (no default notifications) on every calendar. In `'EMAIL_ONLY'` mode, strips only `email` entries while preserving `popup` defaults.
* Newly created timed events — as well as existing timed events inheriting calendar defaults (`useDefault: true`) — immediately stop triggering alerts.
* Optionally (`CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS: true`), also disables calendar activity emails (*Other notifications*: New events, Changed events, Cancelled events, Event responses).

### Phase 2: Clean Events via 3 Priority Queues (`Events.list` + `Events.patch`)
For every calendar where you have write permissions (`owner` or `writer`), the script lists events with `singleEvents: false` (returning recurring series definitions directly regardless of whether they repeat weekly, yearly, or every 5 years) and classifies events needing cleanup into **3 priority stages**:

1. **STAGE 1 (Highest Priority) — All Recurring Events:**
   * recurring master series (`recurrence`),
   * modified exception instances (`recurringEventId`).
2. **STAGE 2 — All Upcoming Single Events:**
   * non-recurring events ending **today or in the future** (`end >= today`).
3. **STAGE 3 (Disabled by Default: `CLEAN_PAST_SINGLE_EVENTS: false`) — Past Single Events:**
   * historical, already-finished single events before today — skipped by default because they will never fire another notification and cleaning thousands of archived entries wastes Apps Script's 6-minute execution budget.

For every matched event, the script sends a targeted `Calendar.Events.patch` request:
* sets `{ reminders: { useDefault: false, overrides: [] } }` (in `'ALL'` mode) or keeps only non-email reminders (in `'EMAIL_ONLY'` mode),
* passes **`sendUpdates: 'none'`** — Google Calendar **never sends update emails** to any guests or calendar members.

### Safety, Privacy & Reliability Mechanisms
* **100% Safe on Shared Calendars (e.g., Family or Team Calendars):** In the Google Calendar API, `reminders` and `defaultReminders` are **strictly private to the authenticated user**. Removing notifications on your account **does not alter or delete** anyone else's notifications on the same shared calendar.
* **Dedicated Dry-Run Preview (`previewCalendarNotifications`):** Separate entry-point function that performs a full scan and logs every planned calendar and event update without writing a single change.
* **6-Minute Execution Limit Guard (`4.5 min`):** If a calendar contains thousands of items to update (e.g., when historical cleanup is enabled), the script stops gracefully at 4.5 minutes and logs a resume notice. Already-cleaned events are automatically skipped, making re-runs **100% idempotent**.
* **Automatic Rate-Limit Retry:** Retries up to 3 times with backoff on `403 / 429 / Rate Limit` API responses.

---

## Available Functions & Configuration (`CONFIG`)

### Entry-Point Functions (Apps Script Toolbar Dropdown)

| Function | Behavior |
|---|---|
| **`previewCalendarNotifications`** | **Step 1 — Safe Dry-Run Preview.** Scans all calendars and logs the exact counts and titles of calendars/events that would be updated. **Makes zero changes.** |
| **`removeAllCalendarNotifications`** | **Step 2 — Live Cleanup.** Applies all changes according to the `CONFIG` settings. |

### Configuration Options at the Top of [`Google-Calendar-Notifications-Cleaner.js`](Google-Calendar-Notifications-Cleaner.js)

| `CONFIG` Option | Default | Description |
|---|---|---|
| `REMOVE_MODE` | `'ALL'` | `'ALL'` = removes **all** notifications (`email` + `popup`/Notification).<br>`'EMAIL_ONLY'` = removes **only** `email` reminders (preserves `popup`). |
| `CLEAR_ALL_CALENDAR_DEFAULTS` | `true` | `true` = clears default reminders (`defaultReminders`) on all calendars (including `reader` / imported calendars). |
| `CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS` | `false` | `true` = also disables activity emails (*New / Changed / Cancelled events*, *Event responses*). |
| `ONLY_RECURRING_EVENTS` | `false` | `false` = cleans both recurring **and** single events.<br>`true` = cleans **only** recurring events. |
| `CLEAN_PAST_SINGLE_EVENTS` | `false` | `false` = skips already-finished single events before today (fast execution).<br>`true` = also cleans historical single events. |
| `FORCE_DETACH_USE_DEFAULT` | `false` | `false` = skips redundant writes on timed `useDefault: true` events when calendar defaults are already cleared (all-day `useDefault: true` events are always detached).<br>`true` = explicitly writes `useDefault: false, overrides: []` on every `useDefault: true` event. |

---

## Getting Started: Setting Up a New Google Apps Script Project (Step-by-Step)

No local installation or CLI tooling is required — everything runs directly in your browser under your Google account (takes **~2–3 minutes**).

### Step 1: Create a New Google Apps Script Project
1. Go to **[script.google.com](https://script.google.com/)** and verify in the top-right corner that you are signed into the **correct Google account** (the one owning your calendars).
2. Click the blue **`+ New project`** button in the top-left corner.
3. Click **`Untitled project`** at the top, rename it to **`Google Calendar Notifications Cleaner`**, and click **Rename**.

### Step 2: Paste the Script Code
1. In the editor, you will see `Code.gs` containing an empty `function myFunction() {}`.
2. Select all (`Ctrl + A`) and **delete** the placeholder code.
3. Open [`Google-Calendar-Notifications-Cleaner.js`](Google-Calendar-Notifications-Cleaner.js) from this repository, copy its full contents, and paste it into `Code.gs`.
4. Save the project with **`Ctrl + S`** (or click the Save icon in the toolbar).

### Step 3: Enable the Google Calendar API (v3) Service — Required!
This script requires the Advanced **Google Calendar API v3** service because the basic built-in `CalendarApp` service cannot clear `defaultReminders` or patch reminders with `sendUpdates: 'none'`. Use **either** method below (Method A is the fastest):

* **Method A (via Editor UI — Recommended):**
  1. In the left sidebar, locate **Services** and click the **`+`** icon next to it.
  2. Scroll down and select **Google Calendar API**.
  3. Confirm that **Version** is `v3` and **Identifier** is exactly **`Calendar`** (capital `C`).
  4. Click **Add**. `Calendar` will now appear under **Services** in the left sidebar.
* **Method B (via `appsscript.json` Manifest):**
  1. In the left sidebar, open **⚙️ Project Settings** and enable **Show "appsscript.json" manifest file in editor**.
  2. Return to the **Editor** (`</>`), open `appsscript.json`, replace its contents with [`appsscript.json`](appsscript.json) from this repository, and save (`Ctrl + S`).

### Step 4: Review `CONFIG` Options (Optional)
At the top of `Code.gs`, adjust `const CONFIG = { ... }` if needed:
* Out of the box, the script removes **all notifications** (`email` + `popup`/Notification) from all recurring series and upcoming single events, and sets **no default notifications** on every calendar.
* To strip **email notifications only** (keeping `popup` alerts), set `REMOVE_MODE: 'EMAIL_ONLY'`.
* To also turn off calendar activity emails (*New/Changed/Cancelled events*), set `CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS: true`.
* Press **`Ctrl + S`** after any edit.

### Step 5: First Run — Safe Preview (`previewCalendarNotifications`) & Authorization
1. In the top toolbar (next to *Run* / *Debug*), open the function selector dropdown and choose **`previewCalendarNotifications`**.
2. Click **▶ Run**.
3. **On your first run, Google will ask you to authorize your own script:**
   * Click **Review permissions**.
   * Choose your Google account.
   * You will see **"Google hasn't verified this app"** — this is completely expected for private scripts you create in your own account.
   * Click **Advanced** in the bottom-left corner, then click **Go to Google Calendar Notifications Cleaner (unsafe)**.
   * Click **Allow** to grant your script access to your Google Calendars.
4. The **Execution log** panel at the bottom will display:
   * every calendar whose `defaultReminders` will be cleared,
   * queue counts (`STAGE 1` recurring vs. `STAGE 2` upcoming single),
   * the full list of events prefixed with `[DRY-RUN]` (nothing has been modified yet).

### Step 6: Execute the Cleanup (`removeAllCalendarNotifications`)
1. Once the preview looks good, switch the function selector in the top toolbar from `previewCalendarNotifications` to **`removeAllCalendarNotifications`**.
2. Click **▶ Run**.
3. Wait **~15–40 seconds** until the Execution log prints the final summary (`KONIEC (ZAPISANO)`).
4. *(If the log reports reaching the 4.5-minute safety limit — e.g., when cleaning thousands of historical single events — simply click **▶ Run** again; already-cleaned items are skipped automatically).*
5. Refresh your **Google Calendar** browser tab (`F5`) and inspect any previously noisy event to confirm all notifications are gone.

### Step 7: One-Time Manual Check for NEW All-Day Events (Google API Limitation)
The Google Calendar web UI maintains two separate default reminder sections per calendar:
* **Event notifications** (timed events) → **100% cleared by this script**.
* **All-day event notifications** → Google **does not expose** this setting in any public API.

All **existing** all-day events (recurring and upcoming single) are already cleaned by this script. To ensure **future newly created** all-day events also start with zero notifications, do this quick one-time check in the web UI:
1. Open [calendar.google.com](https://calendar.google.com/) → click **⚙️ Settings**.
2. In the left sidebar under **Settings for my calendars**, select each of your calendars (especially your primary and shared calendars).
3. Under **All-day event notifications**, click **`×`** next to any remaining rows.

---

## Troubleshooting

| Issue / Error Message | Cause & Fix |
|---|---|
| `Brak włączonej usługi Google Calendar API!` or `ReferenceError: Calendar is not defined` | The Advanced Calendar service was not added. Complete **Step 3** (*Services `+` → Google Calendar API → Identifier `Calendar` → Add*). |
| Some events still show notifications after running | Check two things: (1) make sure you ran **`removeAllCalendarNotifications`** rather than `previewCalendarNotifications` (`DRY-RUN`), and (2) check the Execution log for the 4.5-minute timeout notice — if shown, click **Run** once more to finish the remaining items. |
| Browser still shows old notifications despite `PATCH` logs | Hard-refresh the Google Calendar tab (`F5` / `Ctrl + R`) — the web UI aggressively caches open event popups. |
| Will this delete notifications for my spouse/colleagues on a shared calendar? | **No.** In the Google Calendar API, `reminders` and `defaultReminders` are private per authenticated user. |

---

## Author & Version

* **Author:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Version:** 2.0.0
* **License:** MIT
