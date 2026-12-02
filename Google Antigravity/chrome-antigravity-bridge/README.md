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

---

## Instrukcja instalacji i uruchomienia

### Krok 1: Instalacja zależności serwera MCP

```powershell
cd "C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge\mcp-server"
npm install
npm test
```

### Krok 2: Wygenerowanie i odczyt tokena autoryzacyjnego

Token jest generowany automatycznie przy pierwszym uruchomieniu i zapisywany bezpiecznie poza repozytorium w `%USERPROFILE%\.chrome-antigravity-bridge\config.json`:

```powershell
cd "C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge\mcp-server"
npm run show-token
```

Skopiuj wyświetlony **Auth Token** — będzie potrzebny w kolejnym kroku.

### Krok 3: Instalacja i konfiguracja rozszerzenia w Google Chrome

![Konfiguracja rozszerzenia Antigravity Chrome Bridge w Chrome](assets/Configuration_chrome_plugin.jpg)

1. Otwórz w Chrome stronę `chrome://extensions/` i włącz **Developer mode / Tryb programisty** *(oznaczenie **1** na zrzucie)*.
2. Kliknij **Load unpacked / Załaduj rozpakowane** *(oznaczenie **2**)* i wskaż folder:
   ```
   C:\Dane\rpindela\GitHub\Automation\Google Antigravity\chrome-antigravity-bridge\extension
   ```
3. Przypnij ikonę **AG (Antigravity Chrome Bridge)** do paska narzędzi Chrome, kliknij ją, wklej **Token autoryzacyjny** z Kroku 2 *(oznaczenie **3**)* i kliknij **Zapisz i połącz**.

Po poprawnym połączeniu kropka statusu zmieni kolor na zielony (**Połączono z Antigravity MCP**), a na ikonie wtyczki pojawi się znacznik **ON**:

![Aktywna ikona rozszerzenia Antigravity Chrome Bridge na pasku Chrome](assets/Chrome-Antigravity-bridge-extension.png)

### Krok 4: Rejestracja serwera MCP w Antigravity

Dodaj poniższy wpis do pliku konfiguracyjnego MCP (`C:\Users\<TWOJ_UZYTKOWNIK>\.gemini\config\mcp_config.json`):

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
- W popupie wtyczki dostępny jest główny wyłącznik **ON/OFF**, osobny przełącznik dla **skryptów na stronach** oraz dziennik **ostatnich 25 wykonanych poleceń**.
- Masowe usuwanie zakładek (`bookmarks_delete`) i historii (`history_delete`) działa domyślnie w trybie podglądu (`dry_run: true`), chroniąc przed przypadkowym skasowaniem danych.
