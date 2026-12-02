# Antigravity Chrome Bridge (Tryb Rozszerzony)

## Cel działania

**Antigravity Chrome Bridge** to lokalny mostek (rozszerzenie Google Chrome Manifest V3 + serwer MCP w Node.js), który umożliwia bezpośrednie sterowanie Twoją codzienną przeglądarką Chrome z poziomu czatu **Google Antigravity**.

W przeciwieństwie do standardowych narzędzi przeglądarkowych (takich jak Playwright czy Chrome DevTools), które operują wyłącznie na zawartości stron WWW, ten dodatek daje agentowi AI bezpieczny, lokalny dostęp do **natywnych API przeglądarki Chrome**:
- **Zakładki (`chrome.bookmarks`)** — przeglądanie, wyszukiwanie, tworzenie, przenoszenie i masowe usuwanie zakładek (np. z *Paska zakładek* dla konkretnej domeny, jak `facebook.com`).
- **Karty, grupy kart i okna (`chrome.tabs`, `chrome.tabGroups`, `chrome.windows`)** — listowanie, otwieranie, zamykanie duplikatów, grupowanie kart kolorami i nazwami, przełączanie kart.
- **Historia (`chrome.history`)** — przeszukiwanie i selektywne usuwanie wpisów historii.
- **Pobieranie (`chrome.downloads`)** — podgląd pobranych plików i inicjowanie pobierania.
- **Odczyt i skrypty na stronach (`chrome.scripting`)** — odczyt treści aktywnej/wybranej karty oraz uruchamianie skryptów JS (można włączyć lub wyłączyć osobnym przełącznikiem w popupie).

## Architektura

```
Antigravity (Klient MCP)
   │  stdio (JSON-RPC)
   ▼
mcp-server/src/index.js  ──► lokalny WebSocket ws://127.0.0.1:9229 (autoryzacja tokenem)
   │
   ▼
extension/ (Chrome MV3 Service Worker + Popup UI)
   └── chrome.bookmarks / tabs / tabGroups / windows / history / downloads / scripting
```

---

## Wymagania

- **Google Chrome** (wersja z obsługą Manifest V3)
- **Node.js 20+** (testowane na Node.js v24)
- **Google Antigravity** z obsługą serwerów MCP
- **Windows PowerShell 5.1+** lub **PowerShell 7+** (dla skryptów pomocniczych w `scripts/`)

---

## Szybki start (automatyczny skrypt PowerShell)

Jeśli dopiero pobrałeś repozytorium, uruchom jeden skrypt w folderze `chrome-antigravity-bridge`:

```powershell
cd "C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge"
.\scripts\Manage-McpServer.ps1 -Action Setup
```

Skrypt automatycznie:
1. Zainstaluje zależności serwera MCP (`npm install`) i uruchomi testy (`npm test`).
2. Wygeneruje (lub odczyta istniejący) 48-znakowy **Auth Token** w `%USERPROFILE%\.chrome-antigravity-bridge\config.json` i **skopiuj go do schowka Windows**.
3. Doda wpis `chrome-antigravity-bridge` do konfiguracji Antigravity (`%USERPROFILE%\.gemini\config\mcp_config.json`) z poprawną ścieżką z miejsca, w którym pobrałeś projekt.

![Automatyczna konfiguracja serwera MCP skryptem Manage-McpServer.ps1 -Action Setup](assets/setup_mpc_server.jpg)

Następnie przejdź od razu do **Kroku 3** (załadowanie wtyczki w Chrome i wklejenie tokena `Ctrl+V`).

---

## Instrukcja instalacji i uruchomienia (krok po kroku)

### Krok 1: Instalacja zależności serwera MCP

```powershell
cd "C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge\mcp-server"
npm install
npm test
```

### Krok 2: Wygenerowanie lub podgląd tokena autoryzacyjnego

Token jest przechowywany lokalnie **poza repozytorium** w `%USERPROFILE%\.chrome-antigravity-bridge\config.json`. Aby go wygenerować (przy pierwszym uruchomieniu) lub wyświetlić istniejący i automatycznie skopiować do schowka:

```powershell
.\scripts\Get-BridgeToken.ps1
```

![Odczyt i kopiowanie lokalnego tokena autoryzacyjnego skryptem Get-BridgeToken.ps1](assets/getting_lokal_token.jpg)

Dodatkowe opcje skryptu `Get-BridgeToken.ps1`:
- `.\scripts\Get-BridgeToken.ps1 -Regenerate` — generuje nowy losowy token (po zmianie zrestartuj serwer MCP i wklej nowy token w Chrome).
- `.\scripts\Get-BridgeToken.ps1 -Port 9230` — zmienia port lokalnego serwera WebSocket (domyślnie `9229`).
- `.\scripts\Get-BridgeToken.ps1 -NoCopy` — wyświetla token bez kopiowania do schowka.

*(Alternatywnie bez PowerShella: `cd mcp-server && npm run show-token`.)*

### Krok 3: Instalacja i konfiguracja rozszerzenia w Google Chrome

![Konfiguracja rozszerzenia Antigravity Chrome Bridge w Chrome](assets/Configuration_chrome_plugin.jpg)

1. Otwórz w Chrome stronę `chrome://extensions/` i włącz **Developer mode / Tryb programisty** *(oznaczenie **1** na zrzucie)*.
2. Kliknij **Load unpacked / Załaduj rozpakowane** *(oznaczenie **2**)* i wskaż folder:
   ```
   C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge\extension
   ```
3. Przypnij ikonę **AG (Antigravity Chrome Bridge)** do paska narzędzi Chrome, kliknij ją, wklej **Token autoryzacyjny** z Kroku 2 (`Ctrl+V`, *oznaczenie **3***) i kliknij **Zapisz i połącz**.

Po poprawnym połączeniu kropka statusu zmieni kolor na zielony (**Połączono z Antigravity MCP**), a na ikonie wtyczki pojawi się znacznik **ON**:

![Aktywna ikona rozszerzenia Antigravity Chrome Bridge na pasku Chrome](assets/Chrome-Antigravity-bridge-extension.png)

### Krok 4: Rejestracja serwera MCP w Antigravity

Jeśli nie używałeś `-Action Setup`, dodaj ręcznie wpis do `%USERPROFILE%\.gemini\config\mcp_config.json`:

```json
{
  "mcpServers": {
    "chrome-antigravity-bridge": {
      "command": "node",
      "args": [
        "C:\\Dane\\rpindela\\GitHub\\Automation\\Google Antigravity\\chrome-antigravity-bridge\\mcp-server\\src\\index.js"
      ]
    }
  }
}
```

Po zapisaniu konfiguracji odśwież listę serwerów w **Additional Options (...) → MCP Servers** lub otwórz nową rozmowę w Antigravity.

---

## Zarządzanie i restartowanie serwera MCP

W normalnej pracy **nie trzeba uruchamiać serwera ręcznie** — Antigravity samo uruchamia proces `node src/index.js` po `stdio` zgodnie z `mcp_config.json`.

Jeśli jednak zmienisz token (`-Regenerate`), przeniesiesz folder projektu, zaktualizujesz kod serwera albo połączenie się zawiesi, użyj skryptu `scripts\Manage-McpServer.ps1`:

| Polecenie | Działanie |
| --- | --- |
| `.\scripts\Manage-McpServer.ps1 -Action Status` | Sprawdza plik tokena, wpis w `mcp_config.json`, działające procesy `node.exe` oraz czy port `127.0.0.1:9229` nasłuchuje. |
| `.\scripts\Manage-McpServer.ps1 -Action Setup` | Pełna automatyczna konfiguracja (npm install + testy + token + rejestracja w `mcp_config.json`). |
| `.\scripts\Manage-McpServer.ps1 -Action Restart` | Zatrzymuje stare/zawieszone procesy MCP, aby Antigravity po kliknięciu **MCP Servers → Refresh** (lub otwarciu nowej rozmowy) uruchomiło świeżą instancję. |
| `.\scripts\Manage-McpServer.ps1 -Action Restart -Standalone` | Zatrzymuje stare procesy i uruchamia serwer ręcznie w nowym oknie (tryb diagnostyczny). |
| `.\scripts\Manage-McpServer.ps1 -Action Stop` | Zatrzymuje wszystkie uruchomione instancje serwera MCP. |
| `.\scripts\Manage-McpServer.ps1 -Action Start` | Uruchamia serwer MCP ręcznie w osobnym oknie do testów. |

---

## Dostępne narzędzia MCP (tryb rozszerzony)

| Kategoria | Narzędzia |
| --- | --- |
| **Status** | `chrome_status` |
| **Zakładki** | `bookmarks_get_tree`, `bookmarks_search`, `bookmarks_create`, `bookmarks_update`, `bookmarks_move`, `bookmarks_delete` *(domyślnie `dry_run: true`)* |
| **Karty i okna** | `tabs_list`, `tabs_open`, `tabs_close` *(w tym `duplicates_only`)*, `tabs_activate`, `tabs_update`, `tabs_group`, `windows_list` |
| **Historia** | `history_search`, `history_delete` *(domyślnie `dry_run: true`)* |
| **Pobieranie** | `downloads_list`, `downloads_start` |
| **Strony (Extended)** | `tab_get_content`, `tab_execute_script` |

## Przykładowe polecenia w Antigravity

- *„Pokaż wszystkie zakładki z paska zakładek prowadzące do facebook.com, a potem je usuń”*
- *„Zamknij wszystkie duplikaty otwartych kart w Chrome”*
- *„Zgrupuj wszystkie otwarte karty z github.com w niebieską grupę o nazwie GitHub”*
- *„Przeszukaj historię z ostatnich 48 godzin pod kątem frazy 'faktura'”*
- *„Odczytaj treść aktywnej karty w Chrome i streść ją w 5 punktach”*

### Przykładowe działanie

![Przykładowe wyszukiwanie zakładek z paska zakładek w Antigravity](assets/sample_run.jpg)

## Bezpieczeństwo

- Mostek WebSocket nasłuchuje **wyłącznie lokalnie** na `127.0.0.1` (brak dostępu z sieci).
- Połączenie wymaga 48-znakowego losowego tokena porównywanego w czasie stałym (`crypto.timingSafeEqual`).
- Token jest zapisywany wyłącznie w katalogu profilu użytkownika (`%USERPROFILE%\.chrome-antigravity-bridge\config.json`), nigdy w repozytorium Git.
- W popupie wtyczki dostępny jest główny wyłącznik **ON/OFF**, osobny przełącznik dla **skryptów na stronach** oraz dziennik **ostatnich 25 wykonanych poleceń**.
- Masowe usuwanie zakładek (`bookmarks_delete`) i historii (`history_delete`) działa domyślnie w trybie podglądu (`dry_run: true`), chroniąc przed przypadkowym skasowaniem danych.
