/**
 * ============================================================================
 * Gmail AI Triage — Inbox Zero + kompaktowy raport tabelaryczny AI (Gemini API)
 * ============================================================================
 *
 * Opis:
 *   Skrypt Google Apps Script wykorzystujący Google Gemini API (Interactions API)
 *   do automatycznego porządkowania skrzynki Gmail codziennie o godz.
 *   08:15 oraz 15:00 (strefa Europe/Warsaw).
 *
 *   Zasada działania (v4.3 — sekcje tematyczne, cicha archiwizacja, 1-klik akcje):
 *     1. Skanuje wyłącznie nieobsłużone wątki (bez etykiety `AI-Triage/*`)
 *        oraz wątki z NOWĄ odpowiedzią od nadawcy — od daty startu raportu
 *        (`START_DATE`: przy 1. uruchomieniu zapisuje dzisiejszą datę, więc na start
 *        NIE wyłapuje wczorajszych i starszych nieoznaczonych maili).
 *     2. Pomija adresy i domeny z czarnej listy (hybryda: Arkusz Google + 1-klik
 *        z raportu Web App + opcjonalna stała lista w kodzie).
 *     3. Gemini AI klasyfikuje każdą wiadomość do konkretnej sekcji raportu
 *        (puste sekcje są ukrywane) oraz proponuje gotową odpowiedź:
 *        - ISTOTNE (prawa ramka jasno niebieska):
 *            • Istotne / Ada i Maja
 *            • Istotne / Elektrimont Sp. z o.o. (@elektrimont.pl)
 *            • Istotne / Finanse
 *            • Istotne / LinkedIn — wiadomości bezpośrednie
 *            • Istotne / Pozostałe
 *        - BIEŻĄCE (prawa ramka jasno beżowa):
 *            • Bieżące / Kalendarz
 *            • Bieżące / Zakupy (sklepy internetowe: Allegro, Amazon, Temu,
 *              AliExpress, zamówienia, faktury/rachunki/reklamacje za zakupy)
 *            • Bieżące / Kurier (przesyłki: InPost, DPD, GLS, DHL, Allegro One,
 *              Orlen Paczka, statusy „w drodze”, kody odbioru)
 *            • Bieżące / Pozostałe
 *        - DO WIADOMOŚCI (prawa ramka bardzo jasno szara):
 *            • Do wiadomości — tylko zmiany polityk/regulaminów warte uwagi
 *        - CICHA ARCHIWIZACJA (niewidoczne w raporcie):
 *            • Powiadomienia LinkedIn o postach/artykułach -> etykieta `LinkedIn` + archiwum
 *            • Pozostały szum (promocje, marketing, reszta regulaminów) -> archiwum
 *     4. Wysyła lekki, zbity, tabelaryczny raport HTML:
 *        - kliknięcie w tytuł przechodzi do maila,
 *        - ikona ↗ otwiera maila w nowym oknie,
 *        - ikona ↩ otwiera nowe okno odpowiedzi z gotową propozycją AI,
 *        - ikona ⊘ automatycznie dodaje adres nadawcy do czarnej listy w Google Sheets.
 *
 * Bezpieczeństwo:
 *   - Klucz `GEMINI_API_KEY` przechowywany wyłącznie w Script Properties.
 *   - `store: false` w Gemini Interactions API (brak zapisu treści maili w Google).
 *   - Automatyczny retry + fallback modeli przy HTTP 503 / 429:
 *     gemini-3.5-flash-lite -> gemini-3.8-flash -> gemini-3.1-flash-lite.
 *   - Fail-safe: w razie awarii API wątek NIE dostaje etykiety i zostaje w Odebranych.
 *
 * Autor:    Roman Pindela (roman.pindela@gmail.com)
 * Wersja:   4.3.0
 * Licencja: MIT
 */

// ============================================================================
// KONFIGURACJA UŻYTKOWNIKA
// ============================================================================

const CONFIG = {
  // Lista modeli Gemini API w kolejności priorytetu (automatyczny fallback przy HTTP 503 / 429)
  GEMINI_MODELS: [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite'
  ],
  GEMINI_API_URL: 'https://generativelanguage.googleapis.com/v1beta/interactions',
  GEMINI_API_REVISION: '2026-05-20',
  RETRY_ATTEMPTS_PER_MODEL: 2,
  RETRY_BASE_DELAY_MS: 2000,
  REQUEST_TIMEOUT_SECONDS: 45,
  CLASSIFICATION_BUDGET_MS: 270000,
  MAX_RESUMES: 5,

  // Harmonogram codziennego uruchamiania (strefa Europe/Warsaw): 08:15 i 15:00
  SCHEDULE_TIMES: [
    { hour: 8, minute: 15 },
    { hour: 15, minute: 0 }
  ],
  TIMEZONE: 'Europe/Warsaw',

  // Adres odbiorcy raportu (puste '' = aktualny właściciel konta Gmail)
  SUMMARY_RECIPIENT: '',
  SUMMARY_SUBJECT_PREFIX: '[Gmail AI Triage]',

  // Jeśli brak widocznych wiadomości do raportu -> NIE wysyłaj pustego maila
  SEND_EMPTY_SUMMARY: false,

  // Dodatkowe porządki tylko dla wcześniej ocenionych, niezmienionych wątków
  AUTO_ARCHIVE_ALL_INBOX: true,

  // Czy pomijać maile oznaczone gwiazdką przy archiwizacji? (false = archiwizuje wszystkie)
  SKIP_STARRED: false,

  // Czy oznaczać zarchiwizowane wiadomości jako przeczytane? (false = zachowuje stan)
  MARK_ARCHIVED_AS_READ: false,

  // Data startu raportu w formacie 'YYYY-MM-DD' (strefa TIMEZONE).
  // Puste '' = przy pierwszym uruchomieniu automatycznie zapisze dzisiejszą datę (00:00),
  // dzięki czemu na start NIE wyłapie wczorajszych i starszych nieoznaczonych maili,
  // a od jutra automatycznie złapie również nieobsłużone maile z poprzedniego wieczora.
  START_DATE: '',

  // Maksymalne okno wstecz (w dniach) podczas szukania nieobsłużonych wątków bez etykiety AI-Triage/*
  MAX_LOOKBACK_DAYS: 7,

  // Czy ponownie pokazać wątek z etykietą AI-Triage/*, jeśli pojawiła się w nim NOWA odpowiedź?
  REPROCESS_ON_NEW_REPLY: true,

  // Czy utrzymywać w Inbox tylko 1 aktywny raport [Gmail AI Triage]?
  // Jeśli poprzedni raport nadal leży w Inbox (niezarchiwizowany), jego nieobsłużone pozycje
  // zostaną scalone z nowymi w 1 zbiorczy raport, a stary mail raportu zostanie zarchiwizowany.
  // Jeśli zarchiwizowałeś poprzedni raport -> uznajemy, że jest ogarnięty (bez przenoszenia).
  ROLLING_ACTIVE_REPORT: true,

  // Limity pojedynczego uruchomienia
  MAX_THREADS_PER_RUN: 50,      // Maks. liczba nieobsłużonych wątków do oceny w 1 przebiegu
  MAX_SCAN_THREADS: 250,        // Maks. liczba wątków skanowanych z wyszukiwarki Gmail
  BATCH_SIZE: 8,                // Ile maili wysyłać w 1 zapytaniu do Gemini
  MAX_BODY_CHARS: 900,          // Ile znaków treści maila przekazywać do oceny AI
  PARCEL_BODY_CHARS: 2200,      // Dłuższy fragment dla maili przesyłkowych (kody odbioru, nr paczki, punkt)

  // Moduł śledzenia przesyłek do odbioru (zakładka "Przesyłki" w Google Sheets + widok Web App)
  PARCELS_ENABLED: true,
  PARCELS_SHEET_NAME: 'Przesyłki',

  // Etykiety Gmail poświadczające, że wątek został obsłużony przez triage
  LABELS: {
    PARENT: 'AI-Triage',
    IMPORTANT: 'AI-Triage/Istotne',
    CURRENT: 'AI-Triage/Sprawy-biezace',
    FYI: 'AI-Triage/Do-wiadomosci',
    PARCELS: 'AI-Triage/Przesylki',
    SILENT: 'AI-Triage/Pominiete',
    MANUAL: 'AI-Triage/Recznie',
    DISMISSED: 'AI-Triage/Wykluczone',
    LINKEDIN: 'LinkedIn'
  },

  // Domeny firmowe zawsze kierowane do sekcji "Istotne / Elektrimont Sp. z o.o."
  ELEKTRIMONT_DOMAINS: ['@elektrimont.pl'],

  // Hybrydowa czarna lista: Arkusz Google (Google Sheets) + przyciski 1-klik (Web App)
  BLACKLIST_SHEET_ID: '',
  BLACKLIST_SHEET_NAME: 'Czarna lista',
  BLACKLIST_SPREADSHEET_TITLE: 'Gmail AI Triage — Czarna lista',

  // Opcjonalna stała czarna lista w kodzie (zawsze aktywna, niezależnie od Arkusza Google)
  BLACKLIST_SENDERS: [
    // Przykład: '@stomatologiapark.pl',
    // Przykład: 'powiadomienia@przyklad.pl'
  ],

  // Opcjonalny URL wdrożonej Aplikacji internetowej (Web App) tego skryptu.
  // Po pierwszym otwarciu linku `/exec` skrypt automatycznie zapisuje go w Script Properties.
  WEB_APP_URL: '',

  // Opcjonalny przyjazny, stały adres raportu (np. skrót Rebrandly: 'https://rebrand.ly/gmail-triage').
  // Można wpisać tutaj LUB zapisać przez funkcję `setPublicReportUrl('https://rebrand.ly/...')`.
  // Jeśli ustawiony, główny przycisk w mailu będzie prowadził pod ten czytelny adres.
  PUBLIC_REPORT_URL: '',

  // Opcjonalna lista VIP (pusta = pełna autonomia klasyfikacji AI)
  VIP_SENDERS: [],

  // Opcjonalne dodatkowe wskazówki dla AI
  IMPORTANT_HINTS: []
};

const PROP_KEYS = {
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  PROCESSED_MAP: 'GMAIL_AI_TRIAGE_PROCESSED_V2',
  START_DATE: 'GMAIL_AI_TRIAGE_START_DATE',
  LAST_RUN_TS: 'GMAIL_AI_TRIAGE_LAST_RUN_TS',
  BLACKLIST: 'GMAIL_AI_TRIAGE_BLACKLIST_V1',
  BLACKLIST_SHEET_ID: 'BLACKLIST_SHEET_ID',
  WEB_APP_URL: 'WEB_APP_URL',
  PUBLIC_REPORT_URL: 'PUBLIC_REPORT_URL',
  WEB_APP_TOKEN: 'GMAIL_AI_TRIAGE_WEB_TOKEN',
  LAST_REPORT: 'GMAIL_AI_TRIAGE_LAST_REPORT_V1',
  LAST_RUN_ID: 'GMAIL_AI_TRIAGE_LAST_RUN_ID'
};

// Definicja widocznych sekcji raportu (kolejność wyświetlania; puste sekcje są ukrywane)
const REPORT_SECTIONS = [
  // ISTOTNE — prawa ramka jasno niebieska
  { key: 'IMPORTANT_ADA_MAJA', group: 'IMPORTANT', title: 'Istotne / Ada i Maja', palette: 'blue' },
  { key: 'IMPORTANT_ELEKTRIMONT', group: 'IMPORTANT', title: 'Istotne / Elektrimont Sp. z o.o.', palette: 'blue' },
  { key: 'IMPORTANT_FINANCE', group: 'IMPORTANT', title: 'Istotne / Finanse', palette: 'blue' },
  { key: 'IMPORTANT_LINKEDIN_DM', group: 'IMPORTANT', title: 'Istotne / LinkedIn — wiadomości', palette: 'blue' },
  { key: 'IMPORTANT_OTHER', group: 'IMPORTANT', title: 'Istotne / Pozostałe', palette: 'blue' },

  // BIEŻĄCE — prawa ramka jasno beżowa
  { key: 'CURRENT_CALENDAR', group: 'CURRENT', title: 'Bieżące / Kalendarz', palette: 'beige' },
  { key: 'CURRENT_COURIER', group: 'CURRENT', title: 'Bieżące / Kurier', palette: 'beige' },

  // DO WIADOMOŚCI (3. część) — prawa ramka bardzo jasno szara
  { key: 'CURRENT_SHOPPING', group: 'FYI', title: 'Do wiadomości / Zakupy', palette: 'gray' },
  { key: 'FYI_WORTH_KNOWING', group: 'FYI', title: 'Do wiadomości / Regulaminy i zmiany', palette: 'gray' },
  { key: 'CURRENT_OTHER', group: 'FYI', title: 'Do wiadomości / Pozostałe', palette: 'gray' }
];

// Kategorie przesyłek do odbioru (kolejność wyświetlania w Web App i w Arkuszu Google)
const PARCEL_CATEGORIES = [
  { key: 'PACZKOMAT_INPOST', title: 'Paczkomat InPost Borsucza 12', badgeBg: '#fef9c3', badgeColor: '#854d0e', border: '#eab308' },
  { key: 'PACZKOMAT_ALLEGRO_ONE', title: 'Paczkomat AllegroOne Zielonogórska', badgeBg: '#dcfce7', badgeColor: '#166534', border: '#22c55e' },
  { key: 'PACZKOMAT_ORLEN', title: 'Paczkomat Orlen', badgeBg: '#fee2e2', badgeColor: '#991b1b', border: '#ef4444' },
  { key: 'KURIER_BORSUCZA', title: 'Kurier Borsucza', badgeBg: '#e0f2fe', badgeColor: '#075985', border: '#0ea5e9' },
  { key: 'ODBIOR_W_SKLEPIE', title: 'Odbiór zamówienia w Sklepie', badgeBg: '#f3e8ff', badgeColor: '#6b21a8', border: '#a855f7' }
];

const SECTION_PALETTES = {
  blue: {
    rightBorder: '#6ba8e5',
    headerBg: '#edf5fd',
    headerBorder: '#dbeafa',
    titleColor: '#1a4d86',
    countBg: '#d8e9fa',
    countColor: '#1a4d86',
    rowBg: '#ffffff',
    rowAltBg: '#f9fcff',
    rowBorder: '#edf2f7',
    tagBg: '#e4f0fc',
    tagColor: '#1a4d86'
  },
  beige: {
    rightBorder: '#cfb78a',
    headerBg: '#f7f2e7',
    headerBorder: '#ebe2cf',
    titleColor: '#6d5227',
    countBg: '#ebe0cb',
    countColor: '#6d5227',
    rowBg: '#ffffff',
    rowAltBg: '#fdfcf8',
    rowBorder: '#f1ece2',
    tagBg: '#f2ead9',
    tagColor: '#6d5227'
  },
  gray: {
    rightBorder: '#cbd5e1',
    headerBg: '#f4f5f7',
    headerBorder: '#e6e8ec',
    titleColor: '#4b5563',
    countBg: '#e5e7eb',
    countColor: '#4b5563',
    rowBg: '#ffffff',
    rowAltBg: '#fafafa',
    rowBorder: '#eef0f3',
    tagBg: '#eef0f3',
    tagColor: '#4b5563'
  }
};

// ============================================================================
// GŁÓWNE FUNKCJE URUCHOMIENIOWE I KONFIGURACYJNE
// ============================================================================

/**
 * Główna funkcja uruchamiana przez wyzwalacze czasowe (08:15 i 15:00).
 */
function runGmailAiTriage() {
  executeTriage_({ dryRun: false });
}

/**
 * BEZPIECZNY TRYB TESTOWY (Dry Run):
 * Klasyfikuje nieobsłużone maile od daty startu i wysyła podgląd raportu HTML,
 * ale NIE archiwizuje, NIE nadaje etykiet i NIE zapisuje stanu.
 */
function testDryRun() {
  executeTriage_({ dryRun: true });
}

/**
 * 1-KLIK KONFIGURACJA ARKUSZA CZARNEJ LISTY (Google Sheets):
 * Tworzy nowy, sformatowany Arkusz Google "Gmail AI Triage — Czarna lista"
 * (lub podłącza istniejący), migruje dotychczasowe wpisy i zapisuje BLACKLIST_SHEET_ID.
 */
function setupBlacklistSheet() {
  const result = ensureBlacklistSheetConnected_({ createIfMissing: true });
  Logger.log('=== Konfiguracja Arkusza Google (Czarna lista) ===');
  Logger.log('Status: %s', result.created ? 'UTWORZONO NOWY ARKUSZ' : 'POŁĄCZONO ISTNIEJĄCY ARKUSZ');
  Logger.log('ID Arkusza (Script Properties -> BLACKLIST_SHEET_ID): %s', result.sheetId);
  Logger.log('Link do Arkusza Google: %s', result.sheetUrl);
  if (result.migratedCount > 0) {
    Logger.log('Przeniesiono wcześniejsze wpisy ze Script Properties: %s', result.migratedCount);
  }
  Logger.log('Aktywnych wpisów na czarnej liście: %s', result.activeCount);
  return result.sheetUrl;
}

/**
 * 1-KLIK KONFIGURACJA ZAKŁADKI „PRZESYŁKI” W ARKUSZU GOOGLE:
 * Tworzy (lub podłącza) zakładkę "Przesyłki" w tym samym Arkuszu Google co czarna lista.
 */
function setupParcelsSheet() {
  const result = ensureParcelsSheetConnected_({ createIfMissing: true });
  Logger.log('=== Konfiguracja zakładki Przesyłki (Google Sheets) ===');
  Logger.log('Status: %s', result.created ? 'UTWORZONO ZAKŁADKĘ' : 'POŁĄCZONO ISTNIEJĄCĄ ZAKŁADKĘ');
  Logger.log('Link do zakładki Przesyłki: %s', result.tabUrl);
  Logger.log('Aktywnych przesyłek do odbioru: %s', result.activeCount);
  return result.tabUrl;
}

/**
 * Ręczne zapisanie adresu wdrożonej aplikacji Web App (`.../exec`) w Script Properties.
 * Przykład: setWebAppUrl('https://script.google.com/macros/s/.../exec')
 */
function setWebAppUrl(url) {
  const clean = String(url || '').trim().split('?')[0].replace(/\/+$/, '');
  if (!/^https:\/\/script\.google\.com\/.*\/exec$/i.test(clean)) {
    throw new Error('Podaj pełny adres wdrożenia Web App kończący się na /exec (https://script.google.com/macros/s/.../exec).');
  }
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.WEB_APP_URL, clean);
  Logger.log('Zapisano WEB_APP_URL: %s — przyciski 1-klik ⊘ są aktywne!', clean);
}

/**
 * Zapisuje opcjonalny przyjazny, stały adres raportu (np. Rebrandly: 'https://rebrand.ly/gmail-triage').
 * Przekaż pusty string '', aby wrócić do bezpośredniego linku Web App.
 */
function setPublicReportUrl(url) {
  const clean = String(url || '').trim();
  const props = PropertiesService.getScriptProperties();
  if (!clean) {
    props.deleteProperty(PROP_KEYS.PUBLIC_REPORT_URL);
    Logger.log('Usunięto PUBLIC_REPORT_URL — raporty będą używać bezpośredniego adresu WEB_APP_URL.');
    return;
  }
  if (!/^https?:\/\/.+/i.test(clean)) {
    throw new Error('Podaj pełny adres URL zaczynający się od https://, np. https://rebrand.ly/gmail-triage');
  }
  props.setProperty(PROP_KEYS.PUBLIC_REPORT_URL, clean);
  Logger.log('Zapisano przyjazny adres raportu (PUBLIC_REPORT_URL): %s', clean);
}

/**
 * Wypisuje w Dzienniku wykonania gotowe, stałe adresy docelowe do wklejenia w Rebrandly.
 * Adres NIE zawiera zmiennego parametru `run=` i ZAWSZE otwiera NAJNOWSZY aktualny raport.
 */
function getPermanentReportUrl() {
  const webAppUrl = getWebAppUrl_();
  if (!webAppUrl) {
    Logger.log('[BRAK] Najpierw wdróż Web App (Wdróż -> Nowe wdrożenie -> Aplikacja internetowa) i zapisz WEB_APP_URL.');
    return '';
  }
  const token = getOrCreateWebAppToken_();
  const ownerOnlyUrl = webAppUrl;
  const tokenizedUrl = buildWebAppLink_(webAppUrl, { token: token });
  Logger.log('=== Stały adres aktualnego raportu (do wklejenia w Rebrandly) ===');
  Logger.log('[ZALECANY — gdy Kto ma dostęp: Tylko ja] %s', ownerOnlyUrl);
  Logger.log('[Z TOKENEM — tylko jeśli Kto ma dostęp: Każdy, trzymaj prywatnie] %s', tokenizedUrl);
  return ownerOnlyUrl;
}

/**
 * Generuje nowy losowy token bezpieczeństwa Web App (unieważnia poprzedni).
 * Przydatne, jeśli stary token został gdzieś wklejony lub udostępniony.
 */
function rotateWebAppToken() {
  const newToken = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.WEB_APP_TOKEN, newToken);
  Logger.log('Wygenerowano nowy token Web App (GMAIL_AI_TRIAGE_WEB_TOKEN). Stare linki z poprzednim tokenem przestaną działać.');
  getPermanentReportUrl();
  return newToken;
}

/**
 * Szybka diagnostyka całej konfiguracji (API key, Arkusz Google, Web App, Rebrandly, data startu, triggery).
 */
function checkSetup() {
  const props = PropertiesService.getScriptProperties();
  const hasApiKey = Boolean((props.getProperty(PROP_KEYS.GEMINI_API_KEY) || '').trim());
  const sheetId = getBlacklistSheetId_();
  const sheetUrl = sheetId ? buildSpreadsheetUrl_(sheetId) : '';
  const webAppUrl = getWebAppUrl_();
  const publicUrl = getPublicReportUrl_();
  const storedStart = (props.getProperty(PROP_KEYS.START_DATE) || '').trim();
  const configStart = normalizeIsoDate_(CONFIG.START_DATE);
  const triggers = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getEventType() === ScriptApp.EventType.CLOCK && t.getHandlerFunction() === 'runGmailAiTriage';
  });

  Logger.log('=== Diagnostyka Gmail AI Triage v4.3 ===');
  Logger.log('[%s] GEMINI_API_KEY: %s', hasApiKey ? 'OK' : 'BRAK', hasApiKey ? 'ustawiony' : 'DODAJ w Ustawienia projektu -> Właściwości skryptu');
  Logger.log(
    '[%s] Arkusz czarnej listy (Google Sheets): %s',
    sheetId ? 'OK' : 'NIEPOŁĄCZONY',
    sheetId ? sheetUrl : 'Uruchom funkcję setupBlacklistSheet() aby utworzyć automatycznie'
  );
  Logger.log(
    '[%s] Stały adres raportu Web App (/exec): %s',
    webAppUrl ? 'OK' : 'NIEPOŁĄCZONY',
    webAppUrl || 'Wdróż jako Aplikacja internetowa i otwórz raz link /exec (lub wpisz WEB_APP_URL)'
  );
  Logger.log(
    '[INFO] Przyjazny alias (PUBLIC_REPORT_URL / Rebrandly): %s',
    publicUrl || '(nieustawiony — opcjonalnie uruchom setPublicReportUrl("https://rebrand.ly/..."))'
  );

  if (sheetId) {
    try {
      const entries = loadSheetBlacklistEntries_();
      const active = entries.filter(function (e) { return e.active; }).length;
      Logger.log('[OK] Odczyt Arkusza Google działa — wpisów razem: %s (aktywnych: %s)', entries.length, active);
    } catch (err) {
      Logger.log('[BŁĄD] Nie udało się otworzyć Arkusza Google (%s): %s', sheetId, err.message);
    }
    if (CONFIG.PARCELS_ENABLED) {
      try {
        const parcelsCtx = ensureParcelsSheetConnected_({ createIfMissing: false });
        if (parcelsCtx) {
          Logger.log('[OK] Zakładka Przesyłki połączona — aktywnych do odbioru: %s (%s)', parcelsCtx.activeCount, parcelsCtx.tabUrl);
        } else {
          Logger.log('[INFO] Zakładka Przesyłki utworzy się automatycznie przy pierwszej przesyłce (lub uruchom setupParcelsSheet()).');
        }
      } catch (err) {
        Logger.log('[BŁĄD] Odczyt zakładki Przesyłki: %s', err.message);
      }
    }
  }

  Logger.log(
    '[INFO] Data startu raportu: %s',
    configStart
      ? configStart + ' (z CONFIG.START_DATE)'
      : storedStart
        ? storedStart + ' (zapisana automatycznie w Script Properties)'
        : 'ustawi się automatycznie na DZISIAJ przy pierwszym uruchomieniu runGmailAiTriage()'
  );
  Logger.log(
    '[%s] Wyzwalacze czasowe (runGmailAiTriage): %s',
    triggers.length === CONFIG.SCHEDULE_TIMES.length ? 'OK' : (triggers.length > 0 ? 'UWAGA' : 'BRAK'),
    triggers.length > 0
      ? triggers.length + ' aktywnych (harmonogram docelowy: ' + formatScheduleTimes_() + ')'
      : 'Uruchom funkcję setupTriggers()'
  );
}

/**
 * Zwraca sformatowany tekst harmonogramu z CONFIG.SCHEDULE_TIMES (np. "08:15, 15:00").
 */
function formatScheduleTimes_() {
  return (CONFIG.SCHEDULE_TIMES || [])
    .map(function (slot) {
      const h = String(slot.hour).padStart(2, '0');
      const m = String(slot.minute || 0).padStart(2, '0');
      return h + ':' + m;
    })
    .join(', ');
}

/**
 * Usuwa WSZYSTKIE inne wyzwalacze czasowe uruchomienia triagu (`runGmailAiTriage`)
 * i pozostawia wyłącznie 2 codzienne wyzwalacze z CONFIG.SCHEDULE_TIMES:
 * 08:15 oraz 15:00 (Europe/Warsaw).
 */
function setupTriggers() {
  const handlerName = 'runGmailAiTriage';
  const existing = ScriptApp.getProjectTriggers();

  let removed = 0;
  existing.forEach(function (trigger) {
    if (
      trigger.getEventType() === ScriptApp.EventType.CLOCK &&
      trigger.getHandlerFunction() === handlerName
    ) {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });

  CONFIG.SCHEDULE_TIMES.forEach(function (slot) {
    ScriptApp.newTrigger(handlerName)
      .timeBased()
      .everyDays(1)
      .atHour(slot.hour)
      .nearMinute(slot.minute || 0)
      .inTimezone(CONFIG.TIMEZONE)
      .create();
  });

  Logger.log(
    'Usunięto poprzednich wyzwalaczy czasowych triagu: %s. Utworzono nowe wyzwalacze dla %s: codziennie o %s (%s).',
    removed,
    handlerName,
    formatScheduleTimes_(),
    CONFIG.TIMEZONE
  );
}

/**
 * Usuwa wszystkie wyzwalacze utworzone przez ten skrypt (wyłącza automat).
 */
function removeTriggers() {
  const existing = ScriptApp.getProjectTriggers();
  let removed = 0;
  existing.forEach(function (trigger) {
    if (['runGmailAiTriage', 'resumeGmailAiTriage'].includes(trigger.getHandlerFunction())) {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  PropertiesService.getUserProperties().deleteProperty('TRIAGE_RESUME');
  Logger.log('Usunięto wyzwalaczy: %s.', removed);
}

/**
 * Ustawia ręcznie datę startu raportu (format 'YYYY-MM-DD').
 */
function setStartDate(dateIso) {
  const clean = normalizeIsoDate_(dateIso);
  if (!clean) {
    throw new Error('Nieprawidłowy format daty. Użyj YYYY-MM-DD, np. setStartDate("2026-12-03").');
  }
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.START_DATE, clean);
  Logger.log('Ustawiono datę startu raportu (GMAIL_AI_TRIAGE_START_DATE): %s', clean);
}

/**
 * Resetuje datę startu raportu na dzisiejszą datę (00:00 wg CONFIG.TIMEZONE).
 */
function resetStartDateToToday() {
  const todayIso = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.START_DATE, todayIso);
  Logger.log('Zresetowano datę startu raportu na DZISIAJ: %s.', todayIso);
}

/**
 * Czyści pamięć ostatnio przetworzonych ID wiadomości (przydatne podczas testów).
 */
function resetProcessedHistory() {
  PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PROCESSED_MAP);
  clearDecisions_(PropertiesService.getUserProperties());
  Logger.log('Wyczyszczono pamięć PROCESSED_MAP i oceny tymczasowe.');
}

// ============================================================================
// LOGIKA GŁÓWNA TRIAGE (SEKCJE TEMATYCZNE + CICHA ARCHIWIZACJA + INBOX ZERO)
// ============================================================================

/**
 * Wewnętrzny silnik wykonujący pełny przebieg analizy.
 * @param {{ dryRun: boolean }} options
 */
function executeTriage_(options) {
  options.startTime = new Date();
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) {
    Logger.log('Triage już trwa, pomijam równoległe uruchomienie.');
    return;
  }
  try {
    if (options.dryRun) {
      runTriagePass_(options);
      return;
    }
    const props = PropertiesService.getUserProperties();
    const pending = JSON.parse(props.getProperty('TRIAGE_RESUME') || '{}');
    if (options.resumeId && options.resumeId !== pending.id) return;
    const attempt = options.resumeId ? pending.attempt : 0;
    clearResumeTrigger_(props);
    // Zapasowy wyzwalacz na wypadek twardego przerwania przez Apps Script.
    if (attempt < CONFIG.MAX_RESUMES) scheduleResume_(props, attempt + 1, 420000);
    const paused = runTriagePass_(options);
    if (paused) {
      if (attempt >= CONFIG.MAX_RESUMES) {
        throw new Error('Wyczerpano wznowienia. Zachowano oceny do kolejnego przebiegu.');
      }
      clearResumeTrigger_(props);
      scheduleResume_(props, attempt + 1, 60000);
      Logger.log('Wznowienie za co najmniej minutę (%s/%s).', attempt + 1, CONFIG.MAX_RESUMES);
    } else {
      clearResumeTrigger_(props);
      clearDecisions_(props);
    }
  } finally {
    lock.releaseLock();
  }
}

function resumeGmailAiTriage(event) {
  if (event && event.triggerUid) executeTriage_({ dryRun: false, resumeId: String(event.triggerUid) });
}

function clearResumeTrigger_(props) {
  props.deleteProperty('TRIAGE_RESUME');
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'resumeGmailAiTriage') ScriptApp.deleteTrigger(trigger);
  });
}

function scheduleResume_(props, attempt, delay) {
  const trigger = ScriptApp.newTrigger('resumeGmailAiTriage').timeBased().after(delay).create();
  props.setProperty('TRIAGE_RESUME', JSON.stringify({ id: String(trigger.getUniqueId()), attempt: attempt }));
}

function clearDecisions_(props, keep) {
  props.getKeys().forEach(function (key) {
    if (key.startsWith('TRIAGE_AI_') && !(keep && keep.has(key))) props.deleteProperty(key);
  });
}

function classifyCandidates_(items, apiKey, deadline, dryRun) {
  const props = dryRun ? null : PropertiesService.getUserProperties();
  const day = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd');
  const keyFor = item => 'TRIAGE_AI_' + day + '_' + item.threadId + '_' + item.lastMessageId;
  if (props) clearDecisions_(props, new Set(items.map(keyFor)));
  const saved = props ? props.getProperties() : {};
  const decisions = {};
  const models = new Set();
  const todo = items.filter(function (item) {
    const raw = saved[keyFor(item)];
    if (!raw) return true;
    const record = JSON.parse(raw);
    decisions[item.threadId] = record.decision;
    models.add(record.model);
    return false;
  });
  Logger.log('Zapisane oceny: %s, do oceny: %s.', items.length - todo.length, todo.length);
  for (let i = 0; i < todo.length; i += CONFIG.BATCH_SIZE) {
    if (Date.now() + 5000 >= deadline) return null;
    const batch = todo.slice(i, i + CONFIG.BATCH_SIZE);
    Logger.log('Gemini: paczka %s/%s.', 1 + i / CONFIG.BATCH_SIZE, Math.ceil(todo.length / CONFIG.BATCH_SIZE));
    const result = classifyBatchWithGemini_(batch, apiKey, deadline);
    const updates = {};
    for (const item of batch) {
      const decision = result.decisions[item.threadId];
      if (!decision) continue;
      decisions[item.threadId] = decision;
      models.add(result.modelUsed);
      updates[keyFor(item)] = JSON.stringify({ decision: decision, model: result.modelUsed });
    }
    if (props && Object.keys(updates).length) props.setProperties(updates);
    Logger.log('Oceniono %s/%s wątków.', Object.keys(decisions).length, items.length);
    if (Object.keys(updates).length !== batch.length) return null;
  }
  return { decisions: decisions, modelUsed: Array.from(models).join(', ') };
}

function archiveClassified_(allEntries, labels, processedMap) {
  // Przed archiwizacją sprawdź, czy wątek nie zmienił się od oceny.
  let archivedCount = 0;
  allEntries.forEach(function (entry) {
    if (entry.skipArchive) {
      return; // Fail-safe przy awarii API — zostaje w Odebranych bez etykiety
    }
    try {
      const thread = entry.item.thread;
      thread.refresh();
      const messages = thread.getMessages();
      if (!messages.length || messages[messages.length - 1].getId() !== entry.item.lastMessageId ||
          hasExcludedTriageLabel_(thread)) return;
      const targetLabel = resolveTriageLabelForSection_(entry.section, labels);
      applyExclusiveTriageLabel_(thread, targetLabel);

      // Powiadomienia LinkedIn o postach/artykułach dostają dodatkowo etykietę `LinkedIn`
      if (entry.section === 'SILENT_LINKEDIN_POST' && labels.linkedin) {
        thread.addLabel(labels.linkedin);
      }

      if (CONFIG.MARK_ARCHIVED_AS_READ) {
        thread.markRead();
      }
      thread.moveToArchive();
      processedMap[entry.item.threadId] = entry.item.lastMessageId;
      archivedCount++;
    } catch (err) {
      Logger.log('Błąd etykietowania/archiwizacji wątku %s: %s', entry.item.threadId, err.message);
    }
  });

  saveProcessedMap_(processedMap);

  // Inbox Zero: archiwizuj tylko znane wersje wątków
  if (CONFIG.AUTO_ARCHIVE_ALL_INBOX) {
    archiveAllInboxThreads_(processedMap);
  }

  return archivedCount;
}

function runTriagePass_(options) {
  const dryRun = Boolean(options && options.dryRun);
  const startTime = options.startTime || new Date();
  const apiKey = getGeminiApiKey_();
  const dateWindow = resolveEffectiveStartWindow_(startTime, dryRun);

  Logger.log(
    '=== Start Gmail AI Triage v4.3 (dryRun=%s, zakres od=%s, dataStartu=%s) ===',
    dryRun,
    dateWindow.effectiveStartIso,
    dateWindow.startDateIso
  );
  if (!getWebAppUrl_()) {
    Logger.log(
      '[UWAGA] Brak WEB_APP_URL — przycisk ⊘ otworzy Arkusz Google zamiast automatycznej blokady 1-klik. ' +
      'Wdróż Web App (Wdróż -> Aplikacja internetowa) i otwórz raz link /exec albo uruchom setWebAppUrl("...").'
    );
  }

  const labels = dryRun ? null : ensureLabelsExist_();
  const processedMap = loadProcessedMap_();
  const lastRunTs = Number(PropertiesService.getScriptProperties().getProperty(PROP_KEYS.LAST_RUN_TS)) || 0;

  // Pobierz wyłącznie nieobsłużone wątki (bez etykiety AI-Triage/* lub z nową odpowiedzią)
  const fetchResult = fetchUnprocessedThreads_(processedMap, dateWindow, dryRun, lastRunTs);
  const candidates = fetchResult.items;
  const skippedBlacklisted = fetchResult.skippedBlacklisted;

  if (!dryRun && fetchResult.processedMapDirty) {
    saveProcessedMap_(processedMap);
  }

  Logger.log(
    'Znaleziono nieobsłużonych wątków do oceny: %s (pominięto z czarnej listy: %s)',
    candidates.length,
    skippedBlacklisted
  );

  if (candidates.length === 0) {
    if (!dryRun) {
      if (CONFIG.AUTO_ARCHIVE_ALL_INBOX) {
        archiveAllInboxThreads_(processedMap);
      }
      PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_RUN_TS, String(startTime.getTime()));
    }
    if (!CONFIG.SEND_EMPTY_SUMMARY) {
      Logger.log('Brak nowych nieobsłużonych maili od %s — raport nie jest wysyłany. Koniec.', dateWindow.effectiveStartIso);
      return;
    }
  }

  // Koszyki na sekcje widoczne + ciche
  const sectionBuckets = {};
  REPORT_SECTIONS.forEach(function (sec) {
    sectionBuckets[sec.key] = [];
  });
  const silentLinkedInItems = [];
  const silentIgnoredItems = [];
  const parcelEventEntries = [];
  const allEntries = [];
  const deadline = startTime.getTime() + CONFIG.CLASSIFICATION_BUDGET_MS;
  const result = classifyCandidates_(candidates, apiKey, deadline, dryRun);
  if (!result || Date.now() >= deadline) {
    Logger.log('Brak kompletu ocen lub koniec czasu. Pomijam raport i archiwizację.');
    return !dryRun;
  }
  const lastUsedModel = result.modelUsed || CONFIG.GEMINI_MODELS[0];
  const decisions = result.decisions;
  candidates.forEach(function (item) {
    const isElektrimont = isElektrimontEmail_(item);
    const isVip = isVipSender_(item.from);
    const decision = decisions[item.threadId];

    let section = normalizeSection_(decision.section);

    // Twarda reguła dla @elektrimont.pl -> zawsze Istotne / Elektrimont Sp. z o.o.
    if (isElektrimont) {
      section = 'IMPORTANT_ELEKTRIMONT';
    } else if (isVip && section.indexOf('IMPORTANT_') !== 0) {
      section = 'IMPORTANT_OTHER';
    }

    const summaryText = (decision.summary || item.subject || '').trim();
    const parcelData = CONFIG.PARCELS_ENABLED ? normalizeParcelDecision_(decision.parcel, item) : null;
    const isParcelHandled = Boolean(parcelData && parcelData.event !== 'NONE');

    if (isParcelHandled) {
      section = 'PARCEL_TRACKED';
    }

    const isSilentSection =
      section === 'SILENT_LINKEDIN_POST' ||
      section === 'SILENT_IGNORE' ||
      section === 'PARCEL_TRACKED';
    const rawAiReply = cleanSuggestedReply_(decision.suggested_reply);
    const finalReply = isSilentSection
      ? ''
      : ensureSuggestedReply_(rawAiReply, section, item, summaryText);

    const entry = {
      item: item,
      section: section,
      actionTag: cleanActionTag_(decision.action_tag),
      summary: summaryText,
      suggestedReply: finalReply,
      replyFromAi: Boolean(rawAiReply),
      parcel: parcelData,
      skipArchive: false
    };

    allEntries.push(entry);

    if (isParcelHandled) {
      parcelEventEntries.push(entry);
    } else if (section === 'SILENT_LINKEDIN_POST') {
      silentLinkedInItems.push(entry);
    } else if (section === 'SILENT_IGNORE') {
      silentIgnoredItems.push(entry);
    } else if (sectionBuckets[section]) {
      sectionBuckets[section].push(entry);
    } else {
      sectionBuckets['CURRENT_OTHER'].push(entry);
    }
  });

  // 2b. Synchronizacja przesyłek do odbioru z zakładką „Przesyłki” w Google Sheets
  const parcelSummary = CONFIG.PARCELS_ENABLED
    ? syncParcelsFromTriageEntries_(parcelEventEntries, { dryRun: dryRun, runDate: startTime })
    : createEmptyParcelSummary_();

  let archivedCount = 0;
  // Policzenie statystyk nowych widocznych sekcji przed ewentualnym scaleniem
  let counts = countReportGroups_(sectionBuckets);

  // Jeśli wszystkie nowe maile trafiły wyłącznie do cichej archiwizacji (i brak zmian w przesyłkach) -> nie wysyłaj raportu
  const hasParcelChanges =
    parcelSummary.added.length > 0 || parcelSummary.removed.length > 0;
  if (counts.visibleTotal === 0 && !hasParcelChanges && !dryRun && !CONFIG.SEND_EMPTY_SUMMARY) {
    archivedCount = archiveClassified_(allEntries, labels, processedMap);
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_RUN_TS, String(startTime.getTime()));
    Logger.log(
      '=== Koniec Gmail AI Triage v4.3: brak nowych pozycji do raportu (LinkedIn posty=%s, pominięte=%s, czarnaLista=%s, zarchiwizowano=%s) ===',
      silentLinkedInItems.length,
      silentIgnoredItems.length,
      skippedBlacklisted,
      archivedCount
    );
    return;
  }

  // Rolling raport (1 aktywny [Gmail AI Triage] w Inbox):
  // Jeśli poprzedni raport nadal leży w Inbox (niezarchiwizowany), scal jego nieobsłużone pozycje z nowymi.
  let activeOldReportThreads = [];
  let carriedOverCount = 0;
  if (!dryRun && CONFIG.ROLLING_ACTIVE_REPORT) {
    activeOldReportThreads = findActiveTriageInboxThreads_();
    if (activeOldReportThreads.length > 0) {
      const newThreadIds = {};
      allEntries.forEach(function (e) {
        if (e && e.item && e.item.threadId) {
          newThreadIds[e.item.threadId] = true;
        }
      });
      carriedOverCount = mergeCarryOverFromActiveReport_(sectionBuckets, newThreadIds, getCombinedBlacklist_());
      if (carriedOverCount > 0) {
        Logger.log('Scalono nieobsłużonych pozycji z poprzedniego raportu w Inbox: %s', carriedOverCount);
      }
    }
  }

  // Sortowanie w każdej kategorii według daty — najnowsze maile zawsze u góry
  REPORT_SECTIONS.forEach(function (sec) {
    const arr = sectionBuckets[sec.key];
    if (arr && arr.length > 1) {
      arr.sort(function (a, b) {
        const ta = a.item && a.item.date ? a.item.date.getTime() : 0;
        const tb = b.item && b.item.date ? b.item.date.getTime() : 0;
        return tb - ta;
      });
    }
  });

  counts = countReportGroups_(sectionBuckets);

  const aiReplyCount = allEntries.filter(function (e) {
    return e.section !== 'SILENT_LINKEDIN_POST' && e.section !== 'SILENT_IGNORE' && e.replyFromAi;
  }).length;

  if (Date.now() >= deadline) return !dryRun;

  // Zapis migawki raportu dla trybu zbiorczego + wysyłka 1 zbiorczego raportu HTML
  const runId = saveReportSnapshot_(sectionBuckets, startTime);

  sendSummaryEmail_({
    runId: runId,
    sectionBuckets: sectionBuckets,
    counts: counts,
    carriedOverCount: carriedOverCount,
    silentLinkedInCount: silentLinkedInItems.length,
    silentIgnoredCount: silentIgnoredItems.length,
    skippedBlacklisted: skippedBlacklisted,
    parcelSummary: parcelSummary,
    effectiveStartIso: dateWindow.effectiveStartIso,
    dryRun: dryRun,
    runDate: startTime,
    modelUsed: lastUsedModel
  });

  if (!dryRun) archivedCount = archiveClassified_(allEntries, labels, processedMap);

  // Zarchiwizuj poprzednie stare maile raportu [Gmail AI Triage], aby w Inbox został TYLKO 1 najnowszy
  if (!dryRun) {
    if (activeOldReportThreads.length > 0) {
      activeOldReportThreads.forEach(function (oldTh) {
        try {
          oldTh.moveToArchive();
        } catch (err) {
          Logger.log('Nie udało się zarchiwizować starego raportu %s: %s', oldTh.getId(), err.message);
        }
      });
      Logger.log('Zarchiwizowano poprzednich raportów [Gmail AI Triage] z Inbox: %s', activeOldReportThreads.length);
    }
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_RUN_TS, String(startTime.getTime()));
  }

  Logger.log(
    '=== Koniec Gmail AI Triage v4.3: istotne=%s, biezace=%s, doWiad=%s (przeniesione=%s), propozycjeOdpAI=%s, linkedinPosty=%s, pominiete=%s, czarnaLista=%s, zarchiwizowano=%s (dryRun=%s) ===',
    counts.important,
    counts.current,
    counts.fyi,
    carriedOverCount,
    aiReplyCount,
    silentLinkedInItems.length,
    silentIgnoredItems.length,
    skippedBlacklisted,
    archivedCount,
    dryRun
  );
}

/**
 * Zwraca aktywne (niezarchiwizowane) produkcyjne wątki raportu [Gmail AI Triage] w Inbox.
 */
function findActiveTriageInboxThreads_() {
  const query = 'in:inbox subject:"' + CONFIG.SUMMARY_SUBJECT_PREFIX + '"';
  const threads = GmailApp.search(query, 0, 15) || [];
  return threads.filter(function (th) {
    const subj = th.getFirstMessageSubject() || '';
    return subj.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0 && subj.indexOf('[TEST]') === -1;
  });
}

/**
 * Archiwizuje aktywne (niezarchiwizowane) produkcyjne maile raportu [Gmail AI Triage] w Inbox,
 * aby po obsłużeniu wszystkich pozycji użytkownik widział pustą skrzynkę odbiorczą (Inbox Zero).
 */
function archiveActiveTriageInboxThreads_() {
  const activeReportThreads = findActiveTriageInboxThreads_();
  let archivedReports = 0;
  activeReportThreads.forEach(function (th) {
    try {
      th.moveToArchive();
      archivedReports++;
    } catch (err) {
      Logger.log('Nie udało się zarchiwizować raportu [Gmail AI Triage] (%s): %s', th.getId(), err.message);
    }
  });
  if (archivedReports > 0) {
    Logger.log('Zarchiwizowano aktywnych raportów [Gmail AI Triage] z Inbox: %s', archivedReports);
  }
  return archivedReports;
}

/**
 * Scala nieobsłużone pozycje z poprzedniego aktywnego raportu do bieżących sekcji,
 * pomijając wątki z nową odpowiedzią, przywrócone ręcznie do Inbox (AI-Triage/Recznie)
 * oraz dodane w międzyczasie na czarną listę.
 */
function mergeCarryOverFromActiveReport_(sectionBuckets, newThreadIds, blacklist) {
  const prev = loadReportSnapshot_('');
  if (!prev || !Array.isArray(prev.items) || prev.items.length === 0) {
    return 0;
  }

  let carried = 0;
  prev.items.forEach(function (it) {
    if (!it || !it.id || newThreadIds[it.id]) {
      return;
    }
    if (it.e && isBlacklistedSender_(it.n + ' <' + it.e + '>', it.e, blacklist)) {
      return;
    }
    try {
      const th = GmailApp.getThreadById(it.id);
      if (!th || th.isInTrash() || hasExcludedTriageLabel_(th)) {
        return; // Usunięty, przywrócony do Inbox lub wykluczony z triage -> nie przenoś
      }
    } catch (e) {
      return;
    }

    const secKey = sectionBuckets[it.sec] ? it.sec : 'CURRENT_OTHER';
    const itemDate = it.ts ? new Date(Number(it.ts)) : new Date(0);
    sectionBuckets[secKey].push({
      item: {
        threadId: it.id,
        subject: it.s || '(brak tematu)',
        senderName: it.n || '',
        senderEmail: it.e || '',
        replyToEmail: it.rt || it.e || '',
        date: itemDate,
        dateShort: it.d || '',
        isNewReply: Boolean(it.nr),
        gmailUrl: 'https://mail.google.com/mail/u/0/#all/' + it.id
      },
      section: secKey,
      actionTag: it.t || '',
      summary: it.u || '',
      suggestedReply: it.r || '',
      replyFromAi: Boolean(it.r),
      carriedOver: true,
      skipArchive: true
    });
    carried++;
  });

  return carried;
}

function resolveTriageLabelForSection_(section, labels) {
  if (section === 'PARCEL_TRACKED' && labels.parcels) return labels.parcels;
  if (section.indexOf('IMPORTANT_') === 0) return labels.important;
  if (section === 'CURRENT_CALENDAR' || section === 'CURRENT_COURIER') return labels.current;
  if (section === 'CURRENT_SHOPPING' || section === 'CURRENT_OTHER' || section === 'FYI_WORTH_KNOWING') {
    return labels.fyi;
  }
  return labels.silent;
}

function countReportGroups_(sectionBuckets) {
  let important = 0;
  let current = 0;
  let fyi = 0;

  REPORT_SECTIONS.forEach(function (sec) {
    const len = (sectionBuckets[sec.key] || []).length;
    if (sec.group === 'IMPORTANT') important += len;
    else if (sec.group === 'CURRENT') current += len;
    else fyi += len;
  });

  return {
    important: important,
    current: current,
    fyi: fyi,
    visibleTotal: important + current + fyi
  };
}

// ============================================================================
// POBIERANIE NIEOBSŁUŻONYCH WIADOMOŚCI (ETYKIETY + DATA STARTU + NOWE ODPOWIEDZI)
// ============================================================================

/**
 * Wyznacza aktywną datę graniczną (YYYY-MM-DD w strefie TIMEZONE):
 * - Przy pierwszym uruchomieniu produkcyjnym zapisuje dzisiejszą datę (`GMAIL_AI_TRIAGE_START_DATE`),
 *   dzięki czemu na start pomija wczorajsze i starsze nieoznaczone maile.
 * - Od kolejnego dnia wyłapuje też nieobsłużone maile z poprzedniego wieczora (do MAX_LOOKBACK_DAYS).
 */
function resolveEffectiveStartWindow_(nowDate, dryRun) {
  const props = PropertiesService.getScriptProperties();
  const todayIso = Utilities.formatDate(nowDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const configStartIso = normalizeIsoDate_(CONFIG.START_DATE);
  let startDateIso = configStartIso || normalizeIsoDate_(props.getProperty(PROP_KEYS.START_DATE));

  if (!startDateIso) {
    startDateIso = todayIso;
    if (!dryRun) {
      props.setProperty(PROP_KEYS.START_DATE, startDateIso);
      Logger.log('Pierwsze uruchomienie — zapisano automatyczną datę startu raportu: %s', startDateIso);
    }
  }

  const lookbackDays = Math.max(1, Number(CONFIG.MAX_LOOKBACK_DAYS) || 7);
  const lookbackDate = new Date(nowDate.getTime() - lookbackDays * 24 * 60 * 60 * 1000);
  const lookbackIso = Utilities.formatDate(lookbackDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const effectiveStartIso = startDateIso > lookbackIso ? startDateIso : lookbackIso;

  const searchAfterDate = shiftIsoDateByDays_(effectiveStartIso, -1);
  const gmailAfterToken = searchAfterDate.replace(/-/g, '/');

  return {
    todayIso: todayIso,
    startDateIso: startDateIso,
    effectiveStartIso: effectiveStartIso,
    gmailAfterToken: gmailAfterToken
  };
}

/**
 * Archiwizuje wyłącznie wątki z etykietą i znaną wersją ostatniej wiadomości.
 */
function archiveAllInboxThreads_(processedMap) {
  const queryParts = ['in:inbox', '-label:"' + CONFIG.LABELS.MANUAL + '"'];
  if (CONFIG.SKIP_STARRED) {
    queryParts.push('-is:starred');
  }

  const inboxThreads = GmailApp.search(queryParts.join(' '), 0, 100);
  let archived = 0;

  inboxThreads.forEach(function (thread) {
    const threadId = thread.getId();
    if (!processedMap[threadId] || hasExcludedTriageLabel_(thread) || !hasTriageLabel_(thread)) {
      return;
    }
    const messages = thread.getMessages();
    if (!messages.length || processedMap[threadId] !== messages[messages.length - 1].getId()) return;
    const subject = thread.getFirstMessageSubject() || '';
    if (subject.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0) {
      return;
    }
    try {
      if (CONFIG.MARK_ARCHIVED_AS_READ) {
        thread.markRead();
      }
      thread.moveToArchive();
      archived++;
    } catch (err) {
      Logger.log('Błąd auto-archiwizacji wątku %s: %s', threadId, err.message);
    }
  });

  if (archived > 0) {
    Logger.log('Automatycznie zarchiwizowano pozostałych wątków z Odebranych: %s', archived);
  }
}

/**
 * Pobiera wyłącznie nieobsłużone wątki od daty startu (bez etykiet AI-Triage/*
 * lub z nową odpowiedzią od nadawcy), z pominięciem czarnej listy.
 */
function fetchUnprocessedThreads_(processedMap, dateWindow, dryRun, lastRunTs) {
  const query = 'after:' + dateWindow.gmailAfterToken + ' -in:trash -in:spam -in:drafts';
  const myEmail = getOwnerEmail_();
  const blacklist = getCombinedBlacklist_();
  const maxCandidates = Math.max(1, Number(CONFIG.MAX_THREADS_PER_RUN) || 50);
  const maxScan = Math.max(maxCandidates, Number(CONFIG.MAX_SCAN_THREADS) || 250);
  const pageSize = 100;

  const results = [];
  let skippedBlacklisted = 0;
  let processedMapDirty = false;
  let scanned = 0;

  for (let start = 0; start < maxScan && results.length < maxCandidates; start += pageSize) {
    const batchLimit = Math.min(pageSize, maxScan - start);
    const threads = GmailApp.search(query, start, batchLimit);
    if (!threads || threads.length === 0) {
      break;
    }

    for (let i = 0; i < threads.length && results.length < maxCandidates; i++) {
      scanned++;
      const thread = threads[i];
      const threadId = thread.getId();
      const subject = thread.getFirstMessageSubject() || '(brak tematu)';

      if (subject.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0) {
        continue;
      }

      // Szybki filtr daty po ostatniej wiadomości wątku PRZED pobraniem wszystkich wiadomości
      const threadLastDate = thread.getLastMessageDate();
      if (threadLastDate) {
        const threadDateIso = Utilities.formatDate(threadLastDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');
        if (threadDateIso < dateWindow.effectiveStartIso) {
          continue;
        }
      }

      const messages = thread.getMessages();
      if (!messages || messages.length === 0) {
        continue;
      }

      const lastMsg = messages[messages.length - 1];
      const lastMessageId = lastMsg.getId();
      const msgDate = lastMsg.getDate();
      const msgDateIso = Utilities.formatDate(msgDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');

      if (msgDateIso < dateWindow.effectiveStartIso) {
        continue;
      }

      // Wątki oznaczone jako "AI-Triage/Recznie" lub "AI-Triage/Wykluczone" są trwale wyłączone z triage
      if (hasExcludedTriageLabel_(thread)) {
        continue;
      }

      const hasLabel = hasTriageLabel_(thread);
      const knownLastId = processedMap[threadId];
      let isNewReply = false;

      if (hasLabel) {
        const hasNewReplyByMap = Boolean(knownLastId && knownLastId !== lastMessageId);
        // Domknięcie dla starych wątków, które wypadły z 200-wpisowej mapy processedMap:
        // jeśli ostatnia wiadomość przyszła PO poprzednim uruchomieniu, to jest to NOWA odpowiedź.
        const hasNewReplyByTime = Boolean(!knownLastId && lastRunTs > 0 && msgDate.getTime() > lastRunTs);
        const hasNewReply = Boolean(CONFIG.REPROCESS_ON_NEW_REPLY && (hasNewReplyByMap || hasNewReplyByTime));
        if (!hasNewReply) {
          if (!dryRun && !knownLastId) {
            processedMap[threadId] = lastMessageId;
            processedMapDirty = true;
          }
          continue;
        }
        isNewReply = true;
      }

      const fromRaw = lastMsg.getFrom() || '';
      const senderInfo = parseSender_(fromRaw);
      const replyToRaw = (typeof lastMsg.getReplyTo === 'function' ? lastMsg.getReplyTo() : '') || '';
      const replyToInfo = parseSender_(replyToRaw || fromRaw);
      const to = lastMsg.getTo() || '';
      const cc = lastMsg.getCc() || '';
      const isDirectToMe = Boolean(myEmail && to.toLowerCase().indexOf(myEmail) !== -1);

      if (myEmail && senderInfo.email.toLowerCase() === myEmail && !isDirectToMe) {
        if (!dryRun && hasLabel && knownLastId !== lastMessageId) {
          processedMap[threadId] = lastMessageId;
          processedMapDirty = true;
        }
        continue;
      }

      if (isBlacklistedSender_(fromRaw, senderInfo.email, blacklist)) {
        skippedBlacklisted++;
        continue;
      }

      const rawBody = lastMsg.getPlainBody() || '';
      const bodyLimit =
        CONFIG.PARCELS_ENABLED && isLikelyParcelEmail_(subject, fromRaw, rawBody)
          ? Math.max(CONFIG.MAX_BODY_CHARS, Number(CONFIG.PARCEL_BODY_CHARS) || 2200)
          : CONFIG.MAX_BODY_CHARS;
      const cleanBody = rawBody
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, bodyLimit);

      const senderDomain = senderInfo.email.indexOf('@') !== -1
        ? '@' + senderInfo.email.split('@')[1].toLowerCase()
        : '';

      results.push({
        thread: thread,
        threadId: threadId,
        lastMessageId: lastMessageId,
        messageCount: messages.length,
        isNewReply: isNewReply,
        subject: subject,
        from: fromRaw,
        senderName: senderInfo.name,
        senderEmail: senderInfo.email,
        replyToEmail: replyToInfo.email || senderInfo.email,
        senderDomain: senderDomain,
        to: to,
        cc: cc,
        isDirectToMe: isDirectToMe,
        date: msgDate,
        dateShort: Utilities.formatDate(msgDate, CONFIG.TIMEZONE, 'dd.MM HH:mm'),
        snippet: cleanBody,
        gmailUrl: 'https://mail.google.com/mail/u/0/#all/' + threadId
      });
    }

    if (threads.length < batchLimit) {
      break;
    }
  }

  Logger.log('Przeskanowano wątków Gmail: %s (zapytanie: %s)', scanned, query);
  return {
    items: results,
    skippedBlacklisted: skippedBlacklisted,
    processedMapDirty: processedMapDirty
  };
}

function hasManualLabel_(thread) {
  const manualName = CONFIG.LABELS.MANUAL;
  if (!manualName) return false;
  const labels = thread.getLabels() || [];
  return labels.some(function (lbl) {
    return lbl.getName() === manualName;
  });
}

function hasExcludedTriageLabel_(thread) {
  const manualName = CONFIG.LABELS.MANUAL;
  const dismissedName = CONFIG.LABELS.DISMISSED;
  const labels = thread.getLabels() || [];
  return labels.some(function (lbl) {
    const n = lbl.getName();
    return (manualName && n === manualName) || (dismissedName && n === dismissedName);
  });
}

function hasTriageLabel_(thread) {
  const labels = thread.getLabels() || [];
  const parent = CONFIG.LABELS.PARENT;
  const prefix = parent + '/';
  return labels.some(function (lbl) {
    const name = lbl.getName();
    return name === parent || name.indexOf(prefix) === 0;
  });
}

function applyExclusiveTriageLabel_(thread, targetLabel) {
  const targetName = targetLabel.getName();
  const prefix = CONFIG.LABELS.PARENT + '/';
  const existing = thread.getLabels() || [];

  existing.forEach(function (lbl) {
    const name = lbl.getName();
    if (name.indexOf(prefix) === 0 && name !== targetName) {
      thread.removeLabel(lbl);
    }
  });

  thread.addLabel(targetLabel);
}

function parseSender_(fromHeader) {
  const raw = (fromHeader || '').trim();
  const angleMatch = raw.match(/^(.*?)<([^>@\s]+@[^>\s]+)>/);
  if (angleMatch) {
    const name = angleMatch[1].replace(/^[\s"']+|[\s"']+$/g, '').trim();
    const email = angleMatch[2].trim();
    return { name: name || email, email: email };
  }
  const emailMatch = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const email = emailMatch ? emailMatch[0] : '';
  const cleanName = email ? raw.replace(email, '').replace(/[<>"]/g, '').trim() : raw;
  return { name: cleanName || email || '(nieznany)', email: email };
}

function isElektrimontEmail_(item) {
  const domains = CONFIG.ELEKTRIMONT_DOMAINS || ['@elektrimont.pl'];
  const haystack = [item.from, item.senderEmail, item.to, item.cc].join(' ').toLowerCase();
  return domains.some(function (dom) {
    const clean = String(dom || '').trim().toLowerCase();
    return clean.length > 1 && haystack.indexOf(clean) !== -1;
  });
}

function isVipSender_(fromHeader) {
  if (!CONFIG.VIP_SENDERS || CONFIG.VIP_SENDERS.length === 0) {
    return false;
  }
  const normalized = (fromHeader || '').toLowerCase();
  return CONFIG.VIP_SENDERS.some(function (entry) {
    const clean = (entry || '').trim().toLowerCase();
    return clean.length > 0 && normalized.indexOf(clean) !== -1;
  });
}

function getOwnerEmail_() {
  return (
    Session.getEffectiveUser().getEmail() ||
    Session.getActiveUser().getEmail() ||
    ''
  ).toLowerCase().trim();
}

// ============================================================================
// INTEGRACJA Z GEMINI API (SEKCJE TEMATYCZNE + GOTOWA PROPOZYCJA ODPOWIEDZI)
// ============================================================================

/**
 * Klasyfikuje paczkę wątków email w jednym wywołaniu Gemini API.
 * Zwraca { decisions: { [threadId]: { section, action_tag, summary, suggested_reply } }, modelUsed: string }.
 */
function classifyBatchWithGemini_(batch, apiKey, deadline) {
  const systemInstruction = buildSystemPrompt_();

  const payloadEmails = batch.map(function (item) {
    return {
      thread_id: item.threadId,
      from: item.from,
      to: item.to,
      cc: item.cc,
      direct_to_user: item.isDirectToMe,
      messages_in_thread: item.messageCount,
      is_new_reply: item.isNewReply,
      date: item.dateShort,
      subject: item.subject,
      body_excerpt: item.snippet
    };
  });

  const userPrompt =
    'Sklasyfikuj poniższe wiadomości email do dokładnej sekcji (`section`), wyciągnij krótki konkret (`action_tag` jeśli istnieje), ' +
    'napisz jedno zwięzłe zdanie podsumowania po polsku (`summary`) oraz OBOWIĄZKOWO przygotuj gotową, uprzejmą propozycję odpowiedzi (`suggested_reply`) ' +
    'dla KAŻDEJ widocznej sekcji (wszystkie IMPORTANT_*, CURRENT_* i FYI_WORTH_KNOWING). Zwróć wyłącznie JSON zgodny ze schematem.\n\n' +
    JSON.stringify(payloadEmails, null, 2);

  const responseSchema = {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            thread_id: {
              type: 'string',
              description: 'Dokładne thread_id z danych wejściowych.'
            },
            section: {
              type: 'string',
              enum: [
                'IMPORTANT_ADA_MAJA',
                'IMPORTANT_ELEKTRIMONT',
                'IMPORTANT_FINANCE',
                'IMPORTANT_LINKEDIN_DM',
                'IMPORTANT_OTHER',
                'CURRENT_CALENDAR',
                'CURRENT_SHOPPING',
                'CURRENT_COURIER',
                'CURRENT_OTHER',
                'FYI_WORTH_KNOWING',
                'SILENT_LINKEDIN_POST',
                'SILENT_IGNORE'
              ],
              description: 'Dokładny kod sekcji raportu lub cichej archiwizacji.'
            },
            action_tag: {
              type: 'string',
              description:
                'Opcjonalny bardzo krótki konkret (maks. 22 znaki), np. "do 14:00", "420 zł", "kod 482910", "10.12 17:00" — lub "" jeśli brak.'
            },
            summary: {
              type: 'string',
              description:
                'Jedno krótkie, konkretne zdanie po polsku (maks. 140 znaków): o co chodzi i czy trzeba coś zrobić.'
            },
            suggested_reply: {
              type: 'string',
              description:
                'WYMAGANA dla wszystkich widocznych sekcji (IMPORTANT_*, CURRENT_*, FYI_WORTH_KNOWING): krótka, naturalna, gotowa odpowiedź (2-4 zdania, maks. 320 znaków) dopasowana do treści i języka maila, zakończona "Pozdrawiam,\\nRoman". Puste "" wolno zwrócić WYŁĄCZNIE dla SILENT_LINKEDIN_POST i SILENT_IGNORE.'
            },
            parcel: {
              type: 'object',
              description:
                'Ekstrakcja statusu przesyłki/odbioru zamówienia. Dla zwykłych maili ustaw event="NONE" i puste stringi.',
              properties: {
                event: {
                  type: 'string',
                  enum: ['NONE', 'READY_TO_PICKUP', 'OUT_FOR_DELIVERY', 'PICKED_UP'],
                  description:
                    'READY_TO_PICKUP = paczka umieszczona w Paczkomacie/automacie/punkcie lub zamówienie gotowe do odbioru w sklepie; OUT_FOR_DELIVERY = przesyłka kurierska z informacją, że kurier dostarczy ją DZISIAJ („w doręczeniu”, „dzisiaj dostarczymy”, „wydano kurierowi”); PICKED_UP = potwierdzenie odbioru lub doręczenia paczki; NONE = brak zdarzenia odbioru/dzisiejszego doręczenia (np. samo nadanie, w drodze, dostawa w innym dniu).'
                },
                category: {
                  type: 'string',
                  enum: [
                    '',
                    'PACZKOMAT_INPOST',
                    'PACZKOMAT_ALLEGRO_ONE',
                    'PACZKOMAT_ORLEN',
                    'KURIER_BORSUCZA',
                    'ODBIOR_W_SKLEPIE'
                  ],
                  description: 'Kategoria odbioru paczki (puste "" dla event="NONE").'
                },
                tracking_number: {
                  type: 'string',
                  description: 'Numer przesyłki (listu przewozowego) lub numer zamówienia do parowania z odbiorem.'
                },
                location: {
                  type: 'string',
                  description: 'Dla KURIER_BORSUCZA wpisz DOKŁADNIE rodzaj kuriera w formacie "Kurier <Przewoźnik>" (np. "Kurier DPD", "Kurier InPost", "Kurier DHL", "Kurier GLS", "Kurier UPS", "Kurier FedEx", "Kurier Pocztex", "Kurier Allegro One"). Dla pozostałych kategorii: dokładna lokalizacja / kod automatu / nazwa punktu lub sklepu (np. "KRK123M, Borsucza 12", "Allegro One Box Zielonogórska", "Empik").'
                },
                pickup_code: {
                  type: 'string',
                  description: 'Kod odbioru / PIN skrytki (np. "482910") lub PIN dla kuriera, lub "" jeśli brak.'
                },
                sender: {
                  type: 'string',
                  description: 'Nazwa nadawcy lub sklepu (np. "Allegro", "x-kom", "Amazon").'
                },
                contents: {
                  type: 'string',
                  description: 'Krótko co jest w paczce / czego dotyczy zamówienie, jeśli wynika z maila (maks. 80 znaków), inaczej "".'
                },
                deadline: {
                  type: 'string',
                  description: 'Termin odbioru z automatu/sklepu (np. "do 27.12 18:00") lub okno godzinowe dzisiejszej dostawy kuriera (np. "dziś 10:00-12:00"), lub "" jeśli brak.'
                }
              },
              required: ['event', 'category', 'tracking_number', 'location', 'pickup_code', 'sender', 'contents', 'deadline']
            }
          },
          required: ['thread_id', 'section', 'action_tag', 'summary', 'suggested_reply', 'parcel']
        }
      }
    },
    required: ['results']
  };

  const validSections = responseSchema.properties.results.items.properties.section.enum;
  const models = CONFIG.GEMINI_MODELS || ['gemini-3.5-flash-lite'];
  const maxAttempts = Math.max(1, CONFIG.RETRY_ATTEMPTS_PER_MODEL || 2);
  const baseDelayMs = CONFIG.RETRY_BASE_DELAY_MS || 2000;
  const retryableCodes = [429, 500, 502, 503, 504];

  for (let m = 0; m < models.length; m++) {
    const modelName = models[m];
    const requestBody = {
      model: modelName,
      system_instruction: systemInstruction,
      input: userPrompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: responseSchema
      }
    };

    const options = {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': apiKey,
        'Api-Revision': CONFIG.GEMINI_API_REVISION
      },
      payload: JSON.stringify(requestBody),
      muteHttpExceptions: true
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const remaining = Math.floor((deadline - Date.now()) / 1000);
        if (remaining < 5) return { decisions: {}, modelUsed: modelName };
        options.timeoutSeconds = Math.min(CONFIG.REQUEST_TIMEOUT_SECONDS, remaining);
        const response = UrlFetchApp.fetch(CONFIG.GEMINI_API_URL, options);
        const statusCode = response.getResponseCode();
        const rawText = response.getContentText();

        if (statusCode >= 200 && statusCode < 300) {
          const parsedApi = JSON.parse(rawText);
          const usage = parsedApi.usage;
          if (usage) {
            Logger.log('Tokeny Gemini [%s]: wejście=%s, wyjście=%s, razem=%s', modelName,
              usage.total_input_tokens ?? '-', usage.total_output_tokens ?? '-', usage.total_tokens ?? '-');
          }
          const modelText = extractTextFromInteractionResponse_(parsedApi);

          if (!modelText) {
            Logger.log('Pusta odpowiedź tekstowa z modelu %s: %s', modelName, rawText.slice(0, 400));
            break;
          }

          const jsonResult = JSON.parse(stripMarkdownCodeFences_(modelText));
          const map = {};
          (jsonResult.results || []).forEach(function (entry) {
            if (entry && batch.some(item => item.threadId === entry.thread_id) &&
                validSections.includes(entry.section) &&
                ['action_tag', 'summary', 'suggested_reply'].every(key => typeof entry[key] === 'string')) {
              map[entry.thread_id] = {
                section: entry.section, action_tag: entry.action_tag.slice(0, 100),
                summary: entry.summary.slice(0, 1000), suggested_reply: entry.suggested_reply.slice(0, 320)
              };
            }
          });

          if (!Object.keys(map).length) break;
          Logger.log('Klasyfikacja OK przez model %s (próba %s/%s).', modelName, attempt, maxAttempts);
          return { decisions: map, modelUsed: modelName };
        }

        if (statusCode === 503) {
          Logger.log('HTTP 503: %s niedostępny. Kolejny model: %s.', modelName, models[m + 1] || 'brak');
          break;
        }
        Logger.log(
          'Błąd Gemini API [%s, próba %s/%s] (HTTP %s): %s',
          modelName,
          attempt,
          maxAttempts,
          statusCode,
          rawText.slice(0, 400)
        );

        const isRetryable = retryableCodes.indexOf(statusCode) !== -1;
        if (!isRetryable) {
          if (statusCode === 404) {
            break;
          }
          return { decisions: {}, modelUsed: modelName };
        }

        if (attempt < maxAttempts) {
          const delay = baseDelayMs * Math.pow(2, attempt - 1);
          Logger.log('Czekam %s ms przed ponowną próbą na modelu %s...', delay, modelName);
          Utilities.sleep(delay);
        } else if (m < models.length - 1) {
          Logger.log('Przełączam na model zapasowy: %s', models[m + 1]);
        }
      } catch (err) {
        Logger.log('Wyjątek przy modelu %s (próba %s/%s): %s', modelName, attempt, maxAttempts, err.message);
        if (attempt < maxAttempts) {
          Utilities.sleep(baseDelayMs * Math.pow(2, attempt - 1));
        }
      }
    }
  }

  return { decisions: {}, modelUsed: models[models.length - 1] };
}

function buildSystemPrompt_() {
  const todayIso = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const lines = [
    'Jesteś precyzyjnym asystentem triage dla skrzynki Gmail (Inbox Zero).',
    'Dzisiejsza data (' + CONFIG.TIMEZONE + '): ' + todayIso + '.',
    'Przypisz każdą wiadomość do dokładnie jednej z poniższych sekcji (`section`):',
    '',
    '=== SEKCJE ISTOTNE (wysoki priorytet) ===',
    '1. `IMPORTANT_ADA_MAJA` — Sprawy dotyczące córek: Ada (Adrianna) i Maja (przedszkole, szkoła, żłobek, nauka, e-Dziennik, zajęcia dodatkowe, zebrania, logopeda/pedagog, opieka/zdrowie dzieci).',
    '2. `IMPORTANT_ELEKTRIMONT` — Wszystkie wiadomości dotyczące firmy Elektrimont Sp. z o.o. (adresy @elektrimont.pl oraz korespondencja służbowa/kontrahenci w sprawach Elektrimont).',
    '3. `IMPORTANT_FINANCE` — Rozliczenia, ZUS, urząd skarbowy, podatki, księgowość, dane do wpłat, numery kont, rachunki i faktury do opłacenia, ważne komunikaty bankowe i alerty bezpieczeństwa (NIE zwykłe paragony ze sklepów i NIE marketing bankowy).',
    '4. `IMPORTANT_LINKEDIN_DM` — WYŁĄCZNIE bezpośrednie wiadomości prywatne (DM, InMail, odpowiedź w rozmowie) od konkretnej osoby na LinkedIn (np. "wysłał(a) Ci wiadomość", "sent you a message", "replied to your message").',
    '5. `IMPORTANT_OTHER` — Inne realnie ważne, pilne lub bezpośrednie wiadomości 1-na-1 wymagające uwagi/decyzji (np. rodzina, lekarz, wyniki badań, urzędy, ważne ustalenia).',
    '',
    '=== SEKCJE BIEŻĄCE (średni priorytet — sprawy na dziś) ===',
    '6. `CURRENT_CALENDAR` — Powiadomienia, zaproszenia, zmiany terminów i przypomnienia z kalendarza (Google Calendar i inne kalendarze).',
    '7. `CURRENT_COURIER` — WYŁĄCZNIE przesyłki wymagające uwagi DZISIAJ (' + todayIso + '):',
    '   • paczka została WYDANA DO DORĘCZENIA dzisiaj (np. „w doręczeniu”, „dzisiaj dostarczymy”, okno godzinowe dzisiejszej dostawy, kontakt/PIN dla kuriera),',
    '   • e-mail bezpośrednio związany z dzisiejszym dostarczeniem przesyłki (np. dzisiejsza próba doręczenia, awizo),',
    '   • paczka została DOSTARCZONA I CZEKA W PUNKCIE ODBIORU / PACZKOMACIE dzisiaj (gotowa do odbioru, kod odbioru).',
    '   UWAGA: NIE wrzucaj tu maili o nadaniu paczki przez sprzedającego, przygotowaniu etykiety, przekazaniu kurierowi, „w drodze / w sortowni” ani o dostawie na inny dzień — te ZAWSZE kieruj do `CURRENT_SHOPPING`!',
    '',
    '=== SEKCJE DO WIADOMOŚCI (3. część raportu) ===',
    '8. `CURRENT_SHOPPING` (wyświetlane jako "Do wiadomości / Zakupy") — Wszystkie e-maile ze sklepów internetowych (Allegro, Amazon, Temu, AliExpress i inne) oraz wszystkie pozostałe statusy dostaw POZA dzisiejszym doręczeniem/odbiorem: przekazanie przesyłki przez sprzedającego kurierowi, nadanie paczki, „w drodze” / sortownia, planowana dostawa w kolejnych dniach, potwierdzenie odbioru, potwierdzenia zamówień/płatności, faktury/paragony zakupowe, zwroty i reklamacje.',
    '9. `CURRENT_OTHER` (wyświetlane jako "Do wiadomości / Pozostałe") — Inne użyteczne sprawy informacyjne (np. rezerwacje, bilety, aktualizacje usług).',
    '10. `FYI_WORTH_KNOWING` (wyświetlane jako "Do wiadomości / Regulaminy i zmiany") — WYŁĄCZNIE istotne zmiany polityk, regulaminów, cenników lub warunków korzystania z ważnych usług, na które naprawdę warto rzucić okiem.',
    '',
    '=== CICHA ARCHIWIZACJA (NIE POKAZUJ W RAPORCIE!) ===',
    '11. `SILENT_LINKEDIN_POST` — Powiadomienia z LinkedIn o nowym poście kogoś, artykule, newsletterze, reakcji/komentarzu, wyświetleniu profilu, sugestiach sieci lub podsumowaniu feedu (wszystko z LinkedIn POZA bezpośrednimi wiadomościami DM).',
    '12. `SILENT_IGNORE` — Cała reszta, której NIE warto pokazywać w raporcie: promocje, rabaty, wyprzedaże, reklamy, masowy marketing, zwykłe newslettery, ankiety, prośby o ocenę zakupu, nieistotne drobne zmiany regulaminów/cookies, powiadomienia social media.',
    '',
    'Zasady pisania pól:',
    '- `summary`: dokładnie 1 krótkie, konkretne zdanie po polsku (maks. 140 znaków), bez powtarzania tematu słowo w słowo.',
    '- `action_tag`: opcjonalnie krótki konkret (maks. 22 znaki) np. "do 14:00", "1 240 zł", "kod 482910", "05.12 17:00" — albo "" jeśli brak.',
    '- `suggested_reply`: OBOWIĄZKOWO NIEPUSTE dla KAŻDEJ widocznej sekcji (`IMPORTANT_*`, `CURRENT_*`, `FYI_WORTH_KNOWING`)! Napisz krótką, naturalną, uprzejmą gotową odpowiedź (2-4 zdania, maks. 320 znaków, w języku maila, z podpisem "Pozdrawiam,\\nRoman") dopasowaną do konkretnej treści maila — np. odpowiedź na pytanie/ustalenie, potwierdzenie odbioru informacji/faktury, pytanie o status zamówienia/reklamacji lub prośba o kontakt przed doręczeniem. Puste "" wolno zwrócić WYŁĄCZNIE dla `SILENT_LINKEDIN_POST` i `SILENT_IGNORE`.',
    '- `parcel`: OBOWIĄZKOWY obiekt dla każdej wiadomości:',
    '  • Jeśli mail dotyczy paczki CZEKAJĄCEJ NA ODBIÓR w Paczkomacie / automacie / punkcie lub zamówienia gotowego do odbioru w sklepie -> `event: "READY_TO_PICKUP"`.',
    '  • Jeśli mail dotyczy przesyłki KURIERSKIEJ z informacją, że kurier dostarczy ją DZISIAJ (np. „dzisiaj dostarczymy”, „w doręczeniu”, „wydano kurierowi do doręczenia”, „kurier w drodze do Ciebie”) -> `event: "OUT_FOR_DELIVERY"`, `category: "KURIER_BORSUCZA"`, a w polu `location` wpisz rodzaj kuriera w formacie `Kurier <Przewoźnik>` (np. `Kurier DPD`, `Kurier InPost`, `Kurier DHL`, `Kurier GLS`, `Kurier UPS`, `Kurier FedEx`, `Kurier Pocztex`, `Kurier Allegro One`). Jeśli podano okno godzinowe dostawy (np. 10:00–12:00), wpisz je w `deadline`.',
    '  • Jeśli mail potwierdza ODEBRANIE lub DORĘCZENIE paczki (np. "Paczka została odebrana", "Odebrałeś przesyłkę", "Przesyłka doręczona") -> `event: "PICKED_UP"`.',
    '  • Dla wszystkich innych maili (w tym samo nadanie paczki, przygotowanie etykiety, „w drodze / w sortowni”, zwykłe zakupy) -> `event: "NONE"` i puste pola.',
    '  • Dobierz dokładnie `category`: `PACZKOMAT_INPOST` (InPost Paczkomat), `PACZKOMAT_ALLEGRO_ONE` (Allegro One Box / Punkt), `PACZKOMAT_ORLEN` (Orlen Paczka), `KURIER_BORSUCZA` (kurier DPD/DHL/GLS/UPS/InPost Kurier/FedEx/Pocztex z doręczeniem na adres), `ODBIOR_W_SKLEPIE` (odbiór osobisty zamówienia w sklepie stacjonarnym).',
    '  • Zawsze wyciągnij jak najdokładniej `tracking_number`, `pickup_code` (kod odbioru/PIN), `location` (punkt/adres), `sender` (nadawca/sklep), `contents` (co jest w paczce jeśli podano) oraz `deadline` (do kiedy odebrać).',
    '',
    'Zwróć wyłącznie poprawny JSON zgodny ze schematem.'
  ];

  if (CONFIG.IMPORTANT_HINTS && CONFIG.IMPORTANT_HINTS.length > 0) {
    lines.splice(
      lines.length - 1,
      0,
      'Dodatkowe wskazówki użytkownika: ' + CONFIG.IMPORTANT_HINTS.join(', ') + '.'
    );
  }

  return lines.join('\n');
}

function normalizeSection_(section) {
  const s = String(section || '').toUpperCase().trim();
  const valid = [
    'IMPORTANT_ADA_MAJA',
    'IMPORTANT_ELEKTRIMONT',
    'IMPORTANT_FINANCE',
    'IMPORTANT_LINKEDIN_DM',
    'IMPORTANT_OTHER',
    'CURRENT_CALENDAR',
    'CURRENT_SHOPPING',
    'CURRENT_COURIER',
    'CURRENT_OTHER',
    'FYI_WORTH_KNOWING',
    'SILENT_LINKEDIN_POST',
    'SILENT_IGNORE'
  ];
  if (valid.indexOf(s) !== -1) return s;
  if (s === 'IMPORTANT') return 'IMPORTANT_OTHER';
  if (s === 'CURRENT' || s === 'WORTH_CHECKING') return 'CURRENT_OTHER';
  if (s === 'OTHER_ARCHIVED' || s === 'OTHER') return 'SILENT_IGNORE';
  return 'CURRENT_OTHER';
}

function cleanActionTag_(tag) {
  const s = String(tag || '').trim();
  return s.length > 26 ? s.slice(0, 25) + '…' : s;
}

function cleanSuggestedReply_(reply) {
  const s = String(reply || '').replace(/\r\n/g, '\n').trim();
  return s.length > 420 ? s.slice(0, 419) + '…' : s;
}

/**
 * Gwarantuje, że każdy widoczny email w raporcie ma gotową propozycję odpowiedzi
 * pod przyciskiem ↩ — jeśli AI zwróciło propozycję, używa jej; w razie pustej odpowiedzi AI
 * tworzy naturalną, uprzejmą odpowiedź zastępczą dopasowaną do sekcji i tematu.
 */
function ensureSuggestedReply_(aiReply, section, item, summary) {
  if (aiReply && aiReply.length >= 10) {
    return aiReply;
  }

  const subj = truncate_(item && item.subject ? item.subject : 'wiadomości', 70);
  if (section === 'IMPORTANT_FINANCE') {
    return 'Dzień dobry,\ndziękuję za przesłanie informacji w sprawie „' + subj + '”. Zapoznałem się i zrealizuję płatność / rozliczenie w terminie.\n\nPozdrawiam,\nRoman';
  }
  if (section === 'IMPORTANT_ADA_MAJA') {
    return 'Dzień dobry,\ndziękuję za wiadomość dotyczącą „' + subj + '”. Zapoznałem się z informacją i potwierdzam.\n\nPozdrawiam,\nRoman';
  }
  if (section === 'CURRENT_SHOPPING') {
    return 'Dzień dobry,\ndziękuję za informację w sprawie zamówienia („' + subj + '”). W razie pytań proszę o kontakt.\n\nPozdrawiam,\nRoman';
  }
  if (section === 'CURRENT_COURIER') {
    return 'Dzień dobry,\ndziękuję za informację o przesyłce („' + subj + '”). Proszę o kontakt telefoniczny przed doręczeniem.\n\nPozdrawiam,\nRoman';
  }
  if (section === 'CURRENT_CALENDAR') {
    return 'Dzień dobry,\npotwierdzam zapoznanie się z terminem wydarzenia „' + subj + '”.\n\nPozdrawiam,\nRoman';
  }
  return 'Dzień dobry,\ndziękuję za wiadomość w sprawie „' + subj + '”. Wrócę z pełną odpowiedzią najszybciej jak to możliwe.\n\nPozdrawiam,\nRoman';
}

function buildComposeReplyUrl_(item, suggestedReply) {
  const replySubject = /^re:/i.test(item.subject) ? item.subject : 'Re: ' + item.subject;
  const toEmail = item.replyToEmail || item.senderEmail || '';
  const parts = ['view=cm', 'fs=1'];
  if (toEmail) {
    parts.push('to=' + encodeURIComponent(toEmail));
  }
  parts.push('su=' + encodeURIComponent(replySubject));
  if (suggestedReply) {
    parts.push('body=' + encodeURIComponent(suggestedReply));
  }
  return 'https://mail.google.com/mail/u/0/?' + parts.join('&');
}

function extractTextFromInteractionResponse_(data) {
  if (!data) return '';

  if (Array.isArray(data.steps)) {
    const texts = [];
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step && step.type === 'model_output' && Array.isArray(step.content)) {
        step.content.forEach(function (part) {
          if (part && part.type === 'text' && typeof part.text === 'string') {
            texts.push(part.text);
          }
        });
        if (texts.length > 0) {
          return texts.join('');
        }
      }
    }
  }

  if (Array.isArray(data.outputs)) {
    const outTexts = [];
    data.outputs.forEach(function (item) {
      if (item && item.type === 'text' && typeof item.text === 'string') {
        outTexts.push(item.text);
      }
    });
    if (outTexts.length > 0) {
      return outTexts.join('');
    }
  }

  return '';
}

function stripMarkdownCodeFences_(text) {
  return (text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

// ============================================================================
// GENEROWANIE ZBITEGO, TABELARYCZNEGO RAPORTU HTML (TYLKO PRAWA RAMKA GRUPY)
// ============================================================================

function sendSummaryEmail_(params) {
  const recipient = CONFIG.SUMMARY_RECIPIENT || getOwnerEmail_();
  const timeStr = Utilities.formatDate(params.runDate, CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm');
  const modeTag = params.dryRun ? ' [TEST]' : '';
  const c = params.counts;

  const parcelSummary = params.parcelSummary || createEmptyParcelSummary_();
  const parcelCountSuffix =
    CONFIG.PARCELS_ENABLED && (parcelSummary.activeCount > 0 || parcelSummary.added.length > 0 || parcelSummary.removed.length > 0)
      ? ' | Przesyłki: ' + parcelSummary.activeCount
      : '';

  const subject =
    CONFIG.SUMMARY_SUBJECT_PREFIX +
    modeTag +
    ' ' +
    timeStr +
    ' | Istotne: ' +
    c.important +
    ' | Bieżące: ' +
    c.current +
    (c.fyi > 0 ? ' | Do wiad.: ' + c.fyi : '') +
    parcelCountSuffix;

  const htmlBody = buildSummaryHtml_(params, timeStr);
  const plainBody = buildSummaryPlainText_(params, timeStr);

  GmailApp.sendEmail(recipient, subject, plainBody, {
    htmlBody: htmlBody,
    name: 'Gmail AI Triage'
  });

  Logger.log('Wysłano raport do %s (temat: %s)', recipient, subject);
}

/**
 * Buduje lekki, zbity, tabelaryczny raport HTML:
 * - Kolorystyka grupy zaznaczona TYLKO prawą ramką (4px) i subtelnym paskiem nagłówka:
 *     • Istotne       -> jasno niebieski
 *     • Bieżące       -> jasno beżowy
 *     • Do wiadomości -> bardzo jasno szary
 * - Puste sekcje nie są wyświetlane.
 * - Tytuł linkuje do maila; ikony akcji: ↗ (nowe okno), ↩ (odpowiedź z gotową propozycją AI), ⊘ (1-klik blokada w Google Sheets).
 */
function buildSummaryHtml_(params, timeStr) {
  const webAppUrl = getWebAppUrl_();
  const webAppToken = webAppUrl ? getOrCreateWebAppToken_() : '';
  const manageBlacklistUrl = webAppUrl
    ? buildWebAppLink_(webAppUrl, { action: 'manage', token: webAppToken })
    : '';
  const sheetId = getBlacklistSheetId_();
  const sheetUrl = sheetId ? buildSpreadsheetUrl_(sheetId) : '';
  const parcelsWebUrl = webAppUrl
    ? buildWebAppLink_(webAppUrl, { action: 'parcels', token: webAppToken })
    : '';
  const parcelSummary = params.parcelSummary || createEmptyParcelSummary_();
  const c = params.counts;

  const dryRunBanner = params.dryRun
    ? '<div style="background:#fdf8eb;border-right:4px solid #d4a74b;border-bottom:1px solid #ecdcb3;color:#6e531f;padding:7px 12px;margin-bottom:10px;font-size:11.5px;">' +
      '<strong>Tryb testowy (Dry Run):</strong> Bez archiwizacji i bez nadawania etykiet.' +
      '</div>'
    : '';

  // Renderuj wyłącznie sekcje zawierające co najmniej 1 wiadomość
  const renderedSections = [];
  REPORT_SECTIONS.forEach(function (sec) {
    const items = params.sectionBuckets[sec.key] || [];
    if (items.length === 0) {
      return; // Puste sekcje ukrywamy
    }
    renderedSections.push(
      renderCompactSectionTable_({
        title: sec.title,
        items: items,
        palette: SECTION_PALETTES[sec.palette] || SECTION_PALETTES.gray,
        webAppUrl: webAppUrl,
        webAppToken: webAppToken,
        sheetUrl: sheetUrl
      })
    );
  });

  const sectionsHtml =
    renderedSections.length > 0
      ? renderedSections.join('')
      : '<div style="padding:14px 12px;font-size:12px;color:#64748b;border-bottom:1px solid #eef2f6;">Brak widocznych wiadomości do wyświetlenia (wszystkie obsłużone w tle).</div>';

  // Dyskretne liczniki cichych operacji w podnagłówku
  const metaParts = [
    escapeHtml_(timeStr),
    'W raporcie: <strong style="color:#1e293b;">' + c.visibleTotal + '</strong>'
  ];
  if (params.carriedOverCount > 0) {
    metaParts.push('Z poprzedniego raportu: ' + params.carriedOverCount);
  }
  if (params.silentLinkedInCount > 0) {
    metaParts.push('LinkedIn (posty → archiwum): ' + params.silentLinkedInCount);
  }
  if (params.silentIgnoredCount > 0) {
    metaParts.push('Ukryty szum: ' + params.silentIgnoredCount);
  }
  if (params.skippedBlacklisted > 0) {
    metaParts.push('Czarna lista: ' + params.skippedBlacklisted);
  }

  // Stały link do aktualnego raportu (priorytet: przyjazny alias PUBLIC_REPORT_URL np. Rebrandly;
  // w przeciwnym razie stały URL Web App bez zmiennego parametru `run=`, zawsze ładujący najnowszy raport)
  const publicReportUrl = getPublicReportUrl_();
  const directLatestReportUrl = webAppUrl
    ? buildWebAppLink_(webAppUrl, { action: 'bulk', token: webAppToken })
    : '';
  const bulkSelectUrl = publicReportUrl || directLatestReportUrl;

  const footerLinks = [];
  if (bulkSelectUrl) {
    footerLinks.push(
      '<a href="' +
        escapeHtml_(bulkSelectUrl) +
        '" target="_blank" rel="noopener noreferrer" ' +
        'style="display:inline-block;background:#edf5fd;color:#1a4d86;border:1px solid #c5ddf6;font-size:11px;font-weight:600;padding:4px 9px;border-radius:5px;text-decoration:none;margin-right:6px;">' +
        '&#9745; Zaznacz zbiorczo (Inbox / Blokada) ↗</a>'
    );
  }
  if (CONFIG.PARCELS_ENABLED && parcelsWebUrl) {
    footerLinks.push(
      '<a href="' +
        escapeHtml_(parcelsWebUrl) +
        '" target="_blank" rel="noopener noreferrer" ' +
        'style="display:inline-block;background:#f7f2e7;color:#6d5227;border:1px solid #e2d4ba;font-size:11px;font-weight:600;padding:4px 9px;border-radius:5px;text-decoration:none;margin-right:6px;">' +
        'Przesyłki do odbioru (' + parcelSummary.activeCount + ') ↗</a>'
    );
  }
  if (sheetUrl) {
    footerLinks.push(
      '<a href="' +
        escapeHtml_(sheetUrl) +
        '" target="_blank" rel="noopener noreferrer" ' +
        'style="display:inline-block;background:#ffffff;color:#334155;border:1px solid #dbe2ea;font-size:11px;font-weight:600;padding:4px 9px;border-radius:5px;text-decoration:none;margin-right:6px;">' +
        'Arkusz czarnej listy (Google Sheets) ↗</a>'
    );
  }
  if (manageBlacklistUrl) {
    footerLinks.push(
      '<a href="' +
        escapeHtml_(manageBlacklistUrl) +
        '" target="_blank" rel="noopener noreferrer" ' +
        'style="display:inline-block;background:#ffffff;color:#334155;border:1px solid #dbe2ea;font-size:11px;font-weight:600;padding:4px 9px;border-radius:5px;text-decoration:none;">' +
        'Panel czarnej listy (Web App) ↗</a>'
    );
  }

  const webAppMissingNotice = !webAppUrl
    ? '<div style="margin-top:8px;padding:7px 10px;background:#fdf8eb;border-right:3px solid #d4a74b;color:#6e531f;font-size:10.5px;">' +
      '<strong>Aktywuj 1-klik blokadę ⊘:</strong> brak zapisanego <code>WEB_APP_URL</code> (obecnie ⊘ otwiera ' +
      (sheetUrl ? 'Arkusz Google' : 'Apps Script') +
      '). Wdróż skrypt jako <strong>Aplikacja internetowa</strong> i kliknij raz link <code>/exec</code> (albo wpisz go w <em>Właściwości skryptu → WEB_APP_URL</em>).' +
      '</div>'
    : '';

  const blacklistFooterHtml =
    (footerLinks.length > 0 ? '<div style="margin-top:8px;">' + footerLinks.join('') + '</div>' : '') +
    webAppMissingNotice;

  // Zwarty podgląd liczbowy aktywnych sekcji (bez pełnej listy maili)
  const activeSectionChips = [];
  REPORT_SECTIONS.forEach(function (sec) {
    const cnt = (params.sectionBuckets[sec.key] || []).length;
    if (cnt === 0) return;
    const pal = SECTION_PALETTES[sec.palette] || SECTION_PALETTES.gray;
    activeSectionChips.push(
      '<span style="display:inline-block;background:' +
        pal.headerBg +
        ';color:' +
        pal.titleColor +
        ';border-right:3px solid ' +
        pal.rightBorder +
        ';font-size:11px;font-weight:600;padding:4px 9px;margin:0 6px 6px 0;border-radius:4px;">' +
        escapeHtml_(sec.title) +
        ': <strong>' +
        cnt +
        '</strong></span>'
    );
  });

  const mainActionCardHtml = bulkSelectUrl
    ? '<div style="padding:22px 18px;text-align:center;">' +
      '<div style="font-size:13px;color:#475569;margin-bottom:14px;line-height:1.5;">' +
      'Przygotowano <strong>' +
      c.visibleTotal +
      '</strong> wiadomości do przeglądu (Istotne: <strong>' +
      c.important +
      '</strong>, Bieżące: <strong>' +
      c.current +
      '</strong>, Do wiadomości: <strong>' +
      c.fyi +
      '</strong>).' +
      '</div>' +
      (activeSectionChips.length > 0
        ? '<div style="margin-bottom:18px;text-align:center;">' + activeSectionChips.join('') + '</div>'
        : '') +
      '<a href="' +
      escapeHtml_(bulkSelectUrl) +
      '" target="_blank" rel="noopener noreferrer" ' +
      'style="display:inline-block;background:#1a4d86;color:#ffffff;font-size:14px;font-weight:600;padding:12px 26px;border-radius:7px;text-decoration:none;letter-spacing:0.1px;">' +
      'Otwórz raport i zarządzaj wiadomościami &#8594;</a>' +
      (publicReportUrl
        ? '<div style="font-size:11px;color:#1a4d86;margin-top:8px;">Stały adres: <strong>' +
          escapeHtml_(publicReportUrl.replace(/^https?:\/\//i, '')) +
          '</strong></div>'
        : '') +
      '<div style="font-size:11px;color:#94a3b8;margin-top:10px;">' +
      'Na stronie raportu możesz zaznaczyć wybrane maile (przywrócić do Inbox / zablokować / nie obsługuj) oraz wysłać gotową odpowiedź AI.' +
      '</div>' +
      '</div>'
    : '<div style="padding:16px;">' +
      '<div style="background:#fdf8eb;border-right:3px solid #d4a74b;color:#6e531f;padding:10px 12px;font-size:12px;border-radius:4px;">' +
      '<strong>Brak skonfigurowanego WEB_APP_URL.</strong> Wdróż skrypt jako Aplikacja internetowa (<code>/exec</code>) i otwórz go raz lub zapisz w Script Properties jako <code>WEB_APP_URL</code>, aby aktywować stronę raportu.' +
      '</div>' +
      '</div>';

  return (
    '<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"></head>' +
    '<body style="margin:0;padding:0;background:#f7f8fa;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">' +
    '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7f8fa;padding:16px 8px;">' +
    '<tr><td align="center">' +
    '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;background:#ffffff;border:1px solid #e6e9ef;border-radius:8px;overflow:hidden;">' +
    // Zwarty nagłówek raportu
    '<tr><td style="padding:14px 18px;border-bottom:1px solid #eaedf2;background:#ffffff;">' +
    '<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td valign="middle">' +
    '<div style="font-size:16px;font-weight:700;color:#0f172a;letter-spacing:-0.1px;">Gmail AI Triage</div>' +
    '<div style="font-size:11px;color:#64748b;margin-top:2px;">' +
    metaParts.join(' &nbsp;·&nbsp; ') +
    '</div>' +
    '</td>' +
    '<td align="right" valign="middle" style="white-space:nowrap;padding-left:10px;">' +
    '<span style="display:inline-block;background:#edf5fd;color:#1a4d86;border-right:3px solid #6ba8e5;font-size:11px;font-weight:600;padding:3px 8px;margin-left:4px;">Istotne: ' +
    c.important +
    '</span>' +
    '<span style="display:inline-block;background:#f7f2e7;color:#6d5227;border-right:3px solid #cfb78a;font-size:11px;font-weight:600;padding:3px 8px;margin-left:4px;">Bieżące: ' +
    c.current +
    '</span>' +
    (c.fyi > 0
      ? '<span style="display:inline-block;background:#f4f5f7;color:#4b5563;border-right:3px solid #cbd5e1;font-size:11px;font-weight:600;padding:3px 8px;margin-left:4px;">Do wiad.: ' +
        c.fyi +
        '</span>'
      : '') +
    '</td>' +
    '</tr></table>' +
    '</td></tr>' +
    // Główna karta z eleganckim przyciskiem do strony zarządzania
    '<tr><td style="padding:10px 14px 6px 14px;background:#ffffff;">' +
    dryRunBanner +
    mainActionCardHtml +
    renderParcelSummaryCardHtml_(parcelSummary, parcelsWebUrl, sheetUrl) +
    '</td></tr>' +
    // Zwarty pasek stopki
    '<tr><td style="padding:10px 18px 12px 18px;background:#fafbfc;border-top:1px solid #eef1f5;font-size:10.5px;color:#64748b;line-height:1.45;">' +
    '<div>Gmail AI Triage v4.3 &nbsp;·&nbsp; Model: <code style="background:#eef2f6;color:#334155;padding:1px 4px;border-radius:3px;font-size:10px;">' +
    escapeHtml_(params.modelUsed || CONFIG.GEMINI_MODELS[0]) +
    '</code> &nbsp;·&nbsp; Zakres od: ' +
    escapeHtml_(params.effectiveStartIso || '') +
    ' &nbsp;·&nbsp; Harmonogram: ' +
    escapeHtml_(formatScheduleTimes_()) +
    '</div>' +
    blacklistFooterHtml +
    '</td></tr>' +
    '</table>' +
    '</td></tr></table>' +
    '</body></html>'
  );
}

/**
 * Renderuje jedną sekcję jako czystą, 2-kolumnową tabelę (95% treść / 5% dyskretne przyciski):
 *   Kolumna 1 (95%):
 *     - linijka 1: Temat wiadomości (klikalny)
 *     - linijka 2: Nadawca i data emaila (+ opcjonalny actionTag)
 *     - linijka 3: Podsumowanie emaila
 *   Kolumna 2 (5%, prawa strona, 3 dyskretne przyciski):
 *     - ↩ Odpowiedz (sugerowana odpowiedź AI)
 *     - ⏎ Przywróć do Inbox i nie obsługuj w triage (obsługa ręczna)
 *     - ⊘ Zablokuj nadawcę (czarna lista Google Sheets)
 */
function renderCompactSectionTable_(cfg) {
  const p = cfg.palette;
  const count = cfg.items.length;

  let html =
    '<div style="border-right:4px solid ' +
    p.rightBorder +
    ';border-bottom:1px solid #e6e9ef;background:#ffffff;margin-bottom:10px;">';

  // Niski, kompaktowy pasek tytułu sekcji
  html +=
    '<div style="background:' +
    p.headerBg +
    ';border-bottom:1px solid ' +
    p.headerBorder +
    ';padding:5px 10px;">' +
    '<span style="font-size:12px;font-weight:700;color:' +
    p.titleColor +
    ';letter-spacing:0.1px;">' +
    escapeHtml_(cfg.title) +
    '</span>' +
    '<span style="display:inline-block;background:' +
    p.countBg +
    ';color:' +
    p.countColor +
    ';font-size:10px;font-weight:700;padding:0px 6px;border-radius:8px;margin-left:6px;">' +
    count +
    '</span>' +
    '</div>';

  // 2-kolumnowa tabela: 95% treść wiadomości + 5% dyskretne przyciski z prawej strony
  html +=
    '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:11.5px;line-height:1.35;">' +
    '<tbody>';

  cfg.items.forEach(function (entry, idx) {
    const it = entry.item;
    const bg = idx % 2 === 1 ? p.rowAltBg : p.rowBg;
    const borderBottom = idx < count - 1 ? 'border-bottom:1px solid ' + p.rowBorder + ';' : '';
    const replyUrl = buildComposeReplyUrl_(it, entry.suggestedReply);
    const hasAiReply = Boolean(entry.suggestedReply);

    const replyBadge = it.isNewReply
      ? '<span style="display:inline-block;background:' +
        p.headerBg +
        ';color:' +
        p.titleColor +
        ';font-size:9px;font-weight:700;padding:0px 4px;border-radius:3px;margin-right:5px;">Nowa odp.</span>'
      : '';

    const actionTagHtml = entry.actionTag
      ? ' &nbsp;·&nbsp; <span style="display:inline-block;background:' +
        p.tagBg +
        ';color:' +
        p.tagColor +
        ';font-size:9.5px;font-weight:600;padding:0px 5px;border-radius:3px;white-space:nowrap;">' +
        escapeHtml_(entry.actionTag) +
        '</span>'
      : '';

    // Pełnowysokościowe, dyskretne przyciski dotykowe (wygodne na telefonie i desktopie)
    const actionLinkBase =
      'display:block;width:44px;padding:10px 0;text-align:center;text-decoration:none;line-height:1;';

    const replyTitle = hasAiReply
      ? 'Odpowiedz z gotową propozycją AI: ' + truncate_(entry.suggestedReply.replace(/\n/g, ' '), 110)
      : 'Odpowiedz w nowym oknie';

    const hasWebApp = Boolean(cfg.webAppUrl);
    const restoreUrl = hasWebApp
      ? buildWebAppLink_(cfg.webAppUrl, {
          action: 'restore_inbox',
          threadId: it.threadId,
          token: cfg.webAppToken
        })
      : it.gmailUrl;

    const restoreTitle = hasWebApp
      ? 'Przywróć do Inbox i wyłącz z triage (do ręcznego zajęcia się)'
      : 'Otwórz wiadomość (wdróż WEB_APP_URL aby przywracać do Inbox 1-klikiem)';

    const isInstantBlockReady = Boolean(hasWebApp && it.senderEmail);
    const blockUrl = isInstantBlockReady
      ? buildWebAppLink_(cfg.webAppUrl, {
          action: 'quick_block',
          email: it.senderEmail,
          domain: it.senderDomain || '',
          sender: it.senderName || '',
          token: cfg.webAppToken
        })
      : cfg.sheetUrl || 'https://script.google.com/';

    const blockTitle = isInstantBlockReady
      ? 'Zablokuj nadawcę (' + it.senderEmail + ') — dodaj do czarnej listy w Google Sheets'
      : cfg.sheetUrl
        ? 'Otwórz Arkusz czarnej listy Google Sheets (zapisz WEB_APP_URL aby ⊘ blokował 1-klikiem)'
        : 'Ustaw WEB_APP_URL i setupBlacklistSheet() w Apps Script aby aktywować blokadę 1-klik';

    html +=
      '<tr style="background:' +
      bg +
      ';' +
      borderBottom +
      '">' +
      // Kolumna 1 (ok. 94%): 1) Temat, 2) Nadawca i data, 3) Podsumowanie
      '<td valign="top" style="padding:8px 10px;">' +
      '<div style="line-height:1.35;">' +
      replyBadge +
      '<a href="' +
      escapeHtml_(it.gmailUrl) +
      '" target="_blank" rel="noopener noreferrer" title="Otwórz wiadomość w Gmail" style="color:#0f172a;font-weight:600;text-decoration:none;font-size:12px;">' +
      escapeHtml_(it.subject) +
      '</a>' +
      '</div>' +
      '<div style="font-size:10.5px;color:#64748b;margin-top:2px;line-height:1.3;">' +
      escapeHtml_(it.senderName) +
      (it.senderEmail && it.senderName.toLowerCase().indexOf(it.senderEmail.toLowerCase()) === -1
        ? ' <span style="color:#94a3b8;">&lt;' + escapeHtml_(it.senderEmail) + '&gt;</span>'
        : '') +
      ' &nbsp;·&nbsp; <span style="color:#94a3b8;">' +
      escapeHtml_(it.dateShort) +
      '</span>' +
      actionTagHtml +
      '</div>' +
      '<div style="font-size:11.5px;color:#475569;margin-top:3px;line-height:1.38;">' +
      escapeHtml_(entry.summary) +
      '</div>' +
      '</td>' +
      // Kolumna 2 (prawa krawędź, pełna wysokość wiersza): 3 duże, dyskretne strefy klikalne
      '<td valign="top" align="right" width="44" style="width:44px;padding:0;border-left:1px solid #eef2f6;background:#fcfdff;">' +
      '<table width="44" cellpadding="0" cellspacing="0" border="0" style="width:44px;height:100%;border-collapse:collapse;">' +
      '<tr><td align="center" valign="middle" style="border-bottom:1px solid #eef2f6;">' +
      '<a href="' +
      escapeHtml_(replyUrl) +
      '" target="_blank" rel="noopener noreferrer" title="' +
      escapeHtml_(replyTitle) +
      '" style="' +
      actionLinkBase +
      'color:#64748b;font-size:15px;font-weight:600;">↩</a>' +
      '</td></tr>' +
      '<tr><td align="center" valign="middle" style="border-bottom:1px solid #eef2f6;">' +
      '<a href="' +
      escapeHtml_(restoreUrl) +
      '" target="_blank" rel="noopener noreferrer" title="' +
      escapeHtml_(restoreTitle) +
      '" style="' +
      actionLinkBase +
      'color:#64748b;font-size:15px;font-weight:600;">&#10515;</a>' +
      '</td></tr>' +
      '<tr><td align="center" valign="middle">' +
      '<a href="' +
      escapeHtml_(blockUrl) +
      '" target="_blank" rel="noopener noreferrer" title="' +
      escapeHtml_(blockTitle) +
      '" style="' +
      actionLinkBase +
      'color:#94a3b8;font-size:15px;font-weight:600;">⊘</a>' +
      '</td></tr>' +
      '</table>' +
      '</td>' +
      '</tr>';
  });

  html += '</tbody></table></div>';
  return html;
}

/**
 * Wersja tekstowa (fallback dla klientów poczty bez HTML).
 */
function buildSummaryPlainText_(params, timeStr) {
  const sheetId = getBlacklistSheetId_();
  const sheetUrl = sheetId ? buildSpreadsheetUrl_(sheetId) : '';
  const webAppUrl = getWebAppUrl_();
  const publicReportUrl = getPublicReportUrl_();
  const c = params.counts;

  const lines = [
    'Gmail AI Triage (' + timeStr + ')',
    params.dryRun ? '[TRYB TESTOWY — BEZ ARCHIWIZACJI I ETYKIETOWANIA]' : '',
    'W raporcie: ' +
      c.visibleTotal +
      ' | Istotne: ' +
      c.important +
      ' | Bieżące: ' +
      c.current +
      ' | Do wiadomości: ' +
      c.fyi +
      (params.silentLinkedInCount > 0 ? ' | LinkedIn posty (archiwum): ' + params.silentLinkedInCount : '') +
      (params.silentIgnoredCount > 0 ? ' | Ukryty szum: ' + params.silentIgnoredCount : '') +
      (params.skippedBlacklisted > 0 ? ' | Czarna lista: ' + params.skippedBlacklisted : ''),
    ''
  ];

  REPORT_SECTIONS.forEach(function (sec) {
    const items = params.sectionBuckets[sec.key] || [];
    if (items.length === 0) return;
    lines.push('=== ' + sec.title.toUpperCase() + ' (' + items.length + ') ===');
    items.forEach(function (entry, idx) {
      lines.push(
        (idx + 1) +
          '. ' +
          entry.item.subject +
          ' (' +
          entry.item.senderName +
          ', ' +
          entry.item.dateShort +
          ') — ' +
          (entry.actionTag ? '[' + entry.actionTag + '] ' : '') +
          entry.summary +
          ' | ' +
          entry.item.gmailUrl
      );
    });
    lines.push('');
  });

  if (CONFIG.PARCELS_ENABLED && params.parcelSummary) {
    const ps = params.parcelSummary;
    if (ps.activeCount > 0 || ps.added.length > 0 || ps.removed.length > 0) {
      lines.push('=== PRZESYŁKI DO ODBIORU (aktywnych: ' + ps.activeCount + ') ===');
      if (ps.added.length > 0) {
        lines.push('Dodano do listy (+' + ps.added.length + '):');
        ps.added.forEach(function (p) {
          const locPart = p.location && p.location.toLowerCase() !== String(p.categoryTitle || '').toLowerCase() ? p.location + ' | ' : '';
          lines.push('  + [' + p.categoryTitle + '] ' + locPart + (p.pickupCode ? 'Kod: ' + p.pickupCode + ' | ' : '') + (p.sender || p.trackingNumber));
        });
      }
      if (ps.removed.length > 0) {
        lines.push('Usunięto / odebrano (-' + ps.removed.length + '):');
        ps.removed.forEach(function (p) {
          lines.push('  - [' + p.categoryTitle + '] ' + (p.sender || p.location || p.trackingNumber));
        });
      }
      if (webAppUrl) {
        lines.push('Lista przesyłek (Web App): ' + buildWebAppLink_(webAppUrl, { action: 'parcels', token: getOrCreateWebAppToken_() }));
      }
      if (ps.tabUrl) {
        lines.push('Arkusz Przesyłki (Google Sheets): ' + ps.tabUrl);
      }
      lines.push('');
    }
  }

  if (publicReportUrl || webAppUrl) lines.push('Aktualny raport (Web App): ' + (publicReportUrl || webAppUrl));
  if (sheetUrl) lines.push('Arkusz czarnej listy (Google Sheets): ' + sheetUrl);

  return lines.filter(function (l) { return l !== null; }).join('\n');
}

// ============================================================================
// FUNKCJE POMOCNICZE (ETYKIETY, STAN, DATY, KLUCZ API, HTML)
// ============================================================================

function getGeminiApiKey_() {
  const key = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.GEMINI_API_KEY);
  if (!key || !key.trim()) {
    throw new Error(
      'Brak klucza GEMINI_API_KEY! Dodaj go w Apps Script: Ustawienia projektu -> Właściwości skryptu -> GEMINI_API_KEY.'
    );
  }
  return key.trim();
}

function ensureLabelsExist_() {
  getOrCreateLabel_(CONFIG.LABELS.PARENT);
  return {
    important: getOrCreateLabel_(CONFIG.LABELS.IMPORTANT),
    current: getOrCreateLabel_(CONFIG.LABELS.CURRENT),
    fyi: getOrCreateLabel_(CONFIG.LABELS.FYI),
    parcels: getOrCreateLabel_(CONFIG.LABELS.PARCELS),
    silent: getOrCreateLabel_(CONFIG.LABELS.SILENT),
    manual: getOrCreateLabel_(CONFIG.LABELS.MANUAL),
    dismissed: getOrCreateLabel_(CONFIG.LABELS.DISMISSED),
    linkedin: getOrCreateLabel_(CONFIG.LABELS.LINKEDIN)
  };
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function loadProcessedMap_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PROCESSED_MAP);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveProcessedMap_(map) {
  const maxEntries = 200;
  const maxBytes = 8500; // Bezpiecznie poniżej limitu 9 KB PropertiesService (9216 B)
  let keys = Object.keys(map || {});

  if (keys.length > maxEntries) {
    keys = keys.slice(keys.length - maxEntries);
  }

  let trimmed = {};
  keys.forEach(function (k) {
    trimmed[k] = map[k];
  });

  let serialized = JSON.stringify(trimmed);
  while (serialized.length > maxBytes && keys.length > 1) {
    // Odrzucaj najstarsze wpisy, aż zmieścimy się w limicie 9 KB
    const dropCount = Math.max(1, Math.ceil(keys.length * 0.1));
    keys = keys.slice(dropCount);
    trimmed = {};
    keys.forEach(function (k) {
      trimmed[k] = map[k];
    });
    serialized = JSON.stringify(trimmed);
  }

  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.PROCESSED_MAP, serialized);
  } catch (err) {
    Logger.log('Ostrzeżenie: nie udało się zapisać PROCESSED_MAP (%s B): %s', serialized.length, err.message);
  }
}

function normalizeIsoDate_(value) {
  const s = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function shiftIsoDateByDays_(isoDate, deltaDays) {
  const parts = isoDate.split('-');
  const utcDate = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + deltaDays));
  const y = utcDate.getUTCFullYear();
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utcDate.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function truncate_(str, maxLen) {
  const chars = Array.from(String(str || ''));
  return chars.length > maxLen ? chars.slice(0, maxLen - 1).join('') + '…' : chars.join('');
}

/**
 * Escapuje HTML i zamienia wszystkie 4-bajtowe znaki Unicode / emoji (pary surogatowe
 * U+10000..U+10FFFF) na bezpieczne encje numeryczne `&#...;`, aby GmailApp.sendEmail
 * nigdy nie zamieniał emoji w tematach (np. z Google Calendar) na znaki "".
 */
function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, function (pair) {
      const cp = ((pair.charCodeAt(0) - 0xD800) << 10) + (pair.charCodeAt(1) - 0xDC00) + 0x10000;
      return '&#' + cp + ';';
    })
    .replace(/[\uD800-\uDFFF]/g, '');
}

// ============================================================================
// HYBRYDOWA CZARNA LISTA (GOOGLE SHEETS + WEB APP 1-KLIK + SCRIPT PROPERTIES)
// ============================================================================

function listBlacklist() {
  const sheetId = getBlacklistSheetId_();
  const entries = loadManagedBlacklistEntries_();
  const staticList = getStaticBlacklist_();
  Logger.log('Źródło główne: %s', sheetId ? 'Arkusz Google (' + buildSpreadsheetUrl_(sheetId) + ')' : 'Script Properties (brak Arkusza)');
  Logger.log('Wpisy zarządzane (%s): %s', entries.length, JSON.stringify(entries));
  Logger.log('Stałe wpisy (CONFIG.BLACKLIST_SENDERS): %s', JSON.stringify(staticList));
}

function addToBlacklist(entry) {
  const res = addBlacklistEntry_(entry, 'Edytor Apps Script');
  Logger.log('addToBlacklist(%s) -> %s', entry, JSON.stringify(res));
}

function removeFromBlacklist(entry) {
  const removed = removeBlacklistEntry_(entry);
  Logger.log(removed ? 'Usunięto z czarnej listy: %s' : 'Nie znaleziono wpisu: %s', entry);
}

/**
 * Normalizuje wpis czarnej listy (adres, domena, URL, wildcard, nagłówek From):
 * - Adres email: `jan@firma.pl`
 * - Domena: `@firma.pl`
 */
function normalizeBlacklistEntry_(value) {
  let s = String(value || '').trim().toLowerCase();
  if (!s) return '';

  const angleMatch = s.match(/<([^>]+)>/);
  if (angleMatch) {
    s = angleMatch[1].trim();
  }

  s = s.replace(/^https?:\/\//, '');
  if (s.indexOf('@') === -1) {
    s = s.split('/')[0];
  }

  s = s.replace(/^\*\./, '');
  s = s.replace(/^www\./, '');
  s = s.replace(/\s+/g, '');

  if (!s || s === '@') return '';

  if (s.charAt(0) !== '@' && s.indexOf('@') !== -1) {
    const parts = s.split('@');
    if (parts.length === 2 && parts[0] && parts[1]) {
      return parts[0] + '@' + parts[1];
    }
    return '';
  }

  const domainOnly = s.charAt(0) === '@' ? s.slice(1) : s;
  const cleanDomain = domainOnly.replace(/^\.+|\.+$/g, '');
  return cleanDomain ? '@' + cleanDomain : '';
}

function detectBlacklistEntryType_(normalizedEntry) {
  if (!normalizedEntry) return 'Domena';
  return normalizedEntry.charAt(0) === '@' ? 'Domena' : 'Adres email';
}

function extractSpreadsheetId_(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const match = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : s;
}

function getBlacklistSheetId_() {
  const propRaw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.BLACKLIST_SHEET_ID);
  return extractSpreadsheetId_(propRaw || CONFIG.BLACKLIST_SHEET_ID || '');
}

function buildSpreadsheetUrl_(sheetId) {
  return sheetId ? 'https://docs.google.com/spreadsheets/d/' + sheetId + '/edit' : '';
}

function ensureBlacklistSheetConnected_(options) {
  const createIfMissing = Boolean(options && options.createIfMissing);
  const props = PropertiesService.getScriptProperties();
  let sheetId = getBlacklistSheetId_();
  let created = false;
  let ss = null;

  if (sheetId) {
    ss = SpreadsheetApp.openById(sheetId);
  } else if (createIfMissing) {
    ss = SpreadsheetApp.create(CONFIG.BLACKLIST_SPREADSHEET_TITLE || 'Gmail AI Triage — Czarna lista');
    sheetId = ss.getId();
    created = true;
    props.setProperty(PROP_KEYS.BLACKLIST_SHEET_ID, sheetId);
  } else {
    return null;
  }

  if (!props.getProperty(PROP_KEYS.BLACKLIST_SHEET_ID) && sheetId) {
    props.setProperty(PROP_KEYS.BLACKLIST_SHEET_ID, sheetId);
  }

  const sheetName = CONFIG.BLACKLIST_SHEET_NAME || 'Czarna lista';
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    const firstSheet = ss.getSheets()[0];
    if (created && firstSheet) {
      firstSheet.setName(sheetName);
      sheet = firstSheet;
    } else {
      sheet = ss.insertSheet(sheetName);
    }
  }

  initializeBlacklistSheetLayout_(sheet);

  let migratedCount = 0;
  const legacyEntries = loadDynamicBlacklistCache_();
  if (legacyEntries.length > 0) {
    const existingKeys = {};
    readSheetRows_(sheet).forEach(function (row) {
      existingKeys[row.value] = true;
    });

    const nowStamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
    legacyEntries.forEach(function (entry) {
      if (!existingKeys[entry]) {
        appendRowToBlacklistSheet_(sheet, entry, true, 'Migracja', nowStamp);
        existingKeys[entry] = true;
        migratedCount++;
      }
    });
  }

  const allEntries = readSheetRows_(sheet);
  const activeValues = allEntries.filter(function (e) { return e.active; }).map(function (e) { return e.value; });
  saveDynamicBlacklistCache_(activeValues);

  return {
    spreadsheet: ss,
    sheet: sheet,
    sheetId: sheetId,
    sheetUrl: buildSpreadsheetUrl_(sheetId),
    created: created,
    migratedCount: migratedCount,
    activeCount: activeValues.length
  };
}

function initializeBlacklistSheetLayout_(sheet) {
  const firstCell = String(sheet.getRange(1, 1).getValue() || '').trim();
  if (firstCell) {
    return;
  }

  const headers = [
    'Wpis (adres lub domena)',
    'Typ',
    'Aktywny',
    'Źródło',
    'Data dodania / Notatka'
  ];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet
    .getRange(1, 1, 1, headers.length)
    .setBackground('#edf5fd')
    .setFontColor('#1a4d86')
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 30);
  sheet.setFrozenRows(1);

  sheet.setColumnWidth(1, 290);
  sheet.setColumnWidth(2, 110);
  sheet.setColumnWidth(3, 90);
  sheet.setColumnWidth(4, 150);
  sheet.setColumnWidth(5, 290);

  sheet
    .getRange(2, 1, 1, 5)
    .setValues([[
      '@przyklad-spam.pl',
      'Domena',
      false,
      'Przykład',
      'Wpisz adres (jan@firma.pl) lub domenę (@firma.pl). Puste lub TRUE = aktywne.'
    ]]);
  sheet.getRange(2, 3).insertCheckboxes();
  sheet.getRange(2, 1, 1, 5).setFontColor('#64748b').setFontStyle('italic');
}

function appendRowToBlacklistSheet_(sheet, normalizedValue, isActive, source, note) {
  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  const typeLabel = detectBlacklistEntryType_(normalizedValue);
  sheet.getRange(nextRow, 1, 1, 5).setValues([[
    normalizedValue,
    typeLabel,
    Boolean(isActive),
    source || 'Web App',
    note || ''
  ]]);
  sheet.getRange(nextRow, 3).insertCheckboxes();
  sheet.getRange(nextRow, 1, 1, 5).setFontColor('#1e293b').setFontStyle('normal');
  return nextRow;
}

function parseSheetActiveFlag_(rawVal) {
  if (rawVal === '' || rawVal === null || rawVal === undefined) {
    return true;
  }
  if (typeof rawVal === 'boolean') {
    return rawVal;
  }
  const s = String(rawVal).trim().toLowerCase();
  if (s === 'false' || s === 'nie' || s === 'no' || s === '0' || s === 'off') {
    return false;
  }
  return true;
}

function readSheetRows_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }

  const values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  const entries = [];

  for (let i = 0; i < values.length; i++) {
    const rawEntry = values[i][0];
    const norm = normalizeBlacklistEntry_(rawEntry);
    if (!norm) continue;

    const source = String(values[i][3] || '').trim();
    const active = parseSheetActiveFlag_(values[i][2]);
    if (norm === '@przyklad-spam.pl' && !active && source === 'Przykład') {
      continue;
    }

    entries.push({
      rowNumber: i + 2,
      value: norm,
      type: String(values[i][1] || '').trim() || detectBlacklistEntryType_(norm),
      active: active,
      source: source || 'Arkusz Google',
      note: String(values[i][4] || '').trim()
    });
  }

  return entries;
}

function loadSheetBlacklistEntries_() {
  const sheetId = getBlacklistSheetId_();
  if (!sheetId) return [];
  const ss = SpreadsheetApp.openById(sheetId);
  const sheetName = CONFIG.BLACKLIST_SHEET_NAME || 'Czarna lista';
  const sheet = ss.getSheetByName(sheetName) || ss.getSheets()[0];
  if (!sheet) return [];
  return readSheetRows_(sheet);
}

function loadManagedBlacklistEntries_() {
  const sheetId = getBlacklistSheetId_();
  if (sheetId) {
    try {
      const sheetEntries = loadSheetBlacklistEntries_();
      const activeOnly = sheetEntries.filter(function (e) { return e.active; }).map(function (e) { return e.value; });
      saveDynamicBlacklistCache_(activeOnly);
      return sheetEntries;
    } catch (err) {
      Logger.log('Ostrzeżenie: nie udało się odczytać Arkusza czarnej listy (%s), używam kopii ze Script Properties.', err.message);
    }
  }

  return loadDynamicBlacklistCache_().map(function (val) {
    return {
      rowNumber: null,
      value: val,
      type: detectBlacklistEntryType_(val),
      active: true,
      source: 'Script Properties',
      note: ''
    };
  });
}

function getStaticBlacklist_() {
  return (CONFIG.BLACKLIST_SENDERS || [])
    .map(normalizeBlacklistEntry_)
    .filter(Boolean);
}

function loadDynamicBlacklistCache_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.BLACKLIST);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(normalizeBlacklistEntry_).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

function saveDynamicBlacklistCache_(list) {
  const unique = [];
  (list || []).forEach(function (item) {
    const norm = normalizeBlacklistEntry_(item);
    if (norm && unique.indexOf(norm) === -1) {
      unique.push(norm);
    }
  });
  unique.sort();
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.BLACKLIST, JSON.stringify(unique));
}

function addBlacklistEntry_(entry, sourceLabel) {
  const norm = normalizeBlacklistEntry_(entry);
  if (!norm) {
    return { status: 'invalid', value: '' };
  }

  const lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    const sheetId = getBlacklistSheetId_();
    const nowStamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');

    if (sheetId) {
      const ctx = ensureBlacklistSheetConnected_({ createIfMissing: false });
      if (ctx && ctx.sheet) {
        const rows = readSheetRows_(ctx.sheet);
        const existing = rows.find(function (r) { return r.value === norm; });

        if (existing) {
          if (!existing.active) {
            ctx.sheet.getRange(existing.rowNumber, 3).setValue(true);
            ctx.sheet.getRange(existing.rowNumber, 5).setValue('Reaktywowano ' + nowStamp);
            syncCacheFromSheet_(ctx.sheet);
            return { status: 'reactivated', value: norm, storage: 'sheet' };
          }
          return { status: 'exists', value: norm, storage: 'sheet' };
        }

        appendRowToBlacklistSheet_(ctx.sheet, norm, true, sourceLabel || 'Web App', nowStamp);
        syncCacheFromSheet_(ctx.sheet);
        return { status: 'added', value: norm, storage: 'sheet' };
      }
    }

    const list = loadDynamicBlacklistCache_();
    if (list.indexOf(norm) !== -1) {
      return { status: 'exists', value: norm, storage: 'properties' };
    }
    list.push(norm);
    saveDynamicBlacklistCache_(list);
    return { status: 'added', value: norm, storage: 'properties' };
  } finally {
    lock.releaseLock();
  }
}

function toggleBlacklistEntry_(entry, targetActive) {
  const norm = normalizeBlacklistEntry_(entry);
  if (!norm) return false;

  const lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    const sheetId = getBlacklistSheetId_();
    if (!sheetId) return false;
    const ctx = ensureBlacklistSheetConnected_({ createIfMissing: false });
    if (!ctx || !ctx.sheet) return false;

    const rows = readSheetRows_(ctx.sheet);
    let updated = false;
    rows.forEach(function (r) {
      if (r.value === norm) {
        ctx.sheet.getRange(r.rowNumber, 3).setValue(Boolean(targetActive));
        updated = true;
      }
    });
    if (updated) {
      syncCacheFromSheet_(ctx.sheet);
    }
    return updated;
  } finally {
    lock.releaseLock();
  }
}

function removeBlacklistEntry_(entry) {
  const norm = normalizeBlacklistEntry_(entry);
  if (!norm) return false;

  const lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    const sheetId = getBlacklistSheetId_();
    if (sheetId) {
      const ctx = ensureBlacklistSheetConnected_({ createIfMissing: false });
      if (ctx && ctx.sheet) {
        const rows = readSheetRows_(ctx.sheet);
        let removed = false;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].value === norm) {
            ctx.sheet.deleteRow(rows[i].rowNumber);
            removed = true;
          }
        }
        if (removed) {
          syncCacheFromSheet_(ctx.sheet);
        }
        return removed;
      }
    }

    const list = loadDynamicBlacklistCache_();
    const idx = list.indexOf(norm);
    if (idx === -1) return false;
    list.splice(idx, 1);
    saveDynamicBlacklistCache_(list);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function syncCacheFromSheet_(sheet) {
  const activeValues = readSheetRows_(sheet)
    .filter(function (e) { return e.active; })
    .map(function (e) { return e.value; });
  saveDynamicBlacklistCache_(activeValues);
}

function getCombinedBlacklist_() {
  const managedActive = loadManagedBlacklistEntries_()
    .filter(function (e) { return e.active; })
    .map(function (e) { return e.value; });
  const merged = getStaticBlacklist_().concat(managedActive);
  const unique = [];
  merged.forEach(function (item) {
    if (item && unique.indexOf(item) === -1) {
      unique.push(item);
    }
  });
  return unique;
}

function isBlacklistedSender_(fromHeader, senderEmail, blacklist) {
  if (!blacklist || blacklist.length === 0) {
    return false;
  }
  const email = (senderEmail || '').toLowerCase().trim();
  const fromLower = (fromHeader || '').toLowerCase();
  const domainPart = email.indexOf('@') !== -1 ? email.split('@')[1] : '';

  return blacklist.some(function (rawRule) {
    const rule = normalizeBlacklistEntry_(rawRule);
    if (!rule) return false;
    if (rule.charAt(0) === '@') {
      const targetDomain = rule.slice(1);
      return domainPart === targetDomain || domainPart.endsWith('.' + targetDomain);
    }
    return email === rule || fromLower.indexOf(rule) !== -1;
  });
}

// ============================================================================
// PANEL WEB APP (doGet) — NATYCHMIASTOWA 1-KLIK BLOKADA + GOOGLE SHEETS
// ============================================================================

/**
 * Punkt wejścia Aplikacji internetowej (Web App):
 *   - `quick_block`: natychmiastowo dodaje adres email do czarnej listy w Google Sheets
 *     (z opcją 1-klik rozszerzenia na całą domenę lub cofnięcia)
 *   - `manage` / `add` / `toggle` / `remove` / `create_sheet`: pełne zarządzanie
 *   - Auto-zapis własnego adresu `/exec` w `WEB_APP_URL` przy pierwszym otwarciu.
 */
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const expectedToken = getOrCreateWebAppToken_();
  const activeEmail = (Session.getActiveUser().getEmail() || '').toLowerCase();
  const ownerEmail = (Session.getEffectiveUser().getEmail() || '').toLowerCase();
  const isOwnerSession = Boolean(activeEmail && ownerEmail && activeEmail === ownerEmail);

  if (!isOwnerSession && params.token !== expectedToken) {
    return createWebAppOutput_(
      'Brak dostępu',
      'Gmail AI Triage — Brak dostępu',
      '<div class="alert alert-err">Nieprawidłowy lub brakujący token dostępu. Otwórz panel za pomocą przycisku w raporcie <strong>Gmail AI Triage</strong> lub zaloguj się na konto właściciela Google.</div>'
    );
  }

  // Automatyczne podpięcie WEB_APP_URL przy pierwszym otwarciu produkcyjnego adresu /exec
  let autoConnectNotice = '';
  const serviceUrl = getDeployedServiceExecUrl_();
  const props = PropertiesService.getScriptProperties();
  if (serviceUrl && !(props.getProperty(PROP_KEYS.WEB_APP_URL) || '').trim()) {
    props.setProperty(PROP_KEYS.WEB_APP_URL, serviceUrl);
    autoConnectNotice =
      '<div class="alert alert-ok">Automatycznie połączono adres Web App (<code>WEB_APP_URL</code>). ' +
      'Przyciski 1-klik <strong>⊘</strong> w kolejnych raportach email są już aktywne!</div>';
  }

  const webAppUrl = getWebAppUrl_() || serviceUrl || '';
  // Domyślny widok gołego adresu /exec = ZAWSZE najnowszy aktualny raport (bulk)
  const action = (params.action || 'bulk').toLowerCase();
  let noticeHtml = autoConnectNotice;

  // PODGLĄD I ZARZĄDZANIE LISTĄ PRZESYŁEK DO ODBIORU (MOBILNY WIDOK WEB APP + GOOGLE SHEETS)
  if (
    action === 'parcels' ||
    action === 'parcel_picked_up' ||
    action === 'parcel_restore' ||
    action === 'parcel_add'
  ) {
    if (action === 'parcel_picked_up' && params.pid) {
      const res = markParcelStatusById_(String(params.pid).trim(), 'Odebrana');
      noticeHtml += res.ok
        ? '<div class="alert alert-ok">Oznaczono jako odebraną: <strong>' +
          escapeHtml_(res.label || params.pid) +
          '</strong>. <a class="link" target="_top" href="' +
          escapeHtml_(buildWebAppLink_(webAppUrl, { action: 'parcel_restore', pid: params.pid, token: expectedToken })) +
          '"><strong>Cofnij</strong></a></div>'
        : '<div class="alert alert-info">Nie znaleziono przesyłki o ID <code>' + escapeHtml_(params.pid) + '</code>.</div>';
    } else if (action === 'parcel_restore' && params.pid) {
      const res = markParcelStatusById_(String(params.pid).trim(), 'Do odbioru');
      noticeHtml += res.ok
        ? '<div class="alert alert-ok">Przywrócono na listę do odbioru: <strong>' + escapeHtml_(res.label || params.pid) + '</strong>.</div>'
        : '<div class="alert alert-info">Nie znaleziono przesyłki o ID <code>' + escapeHtml_(params.pid) + '</code>.</div>';
    } else if (action === 'parcel_add') {
      const addRes = addManualParcelEntry_({
        category: params.category || 'PACZKOMAT_INPOST',
        location: params.location || '',
        pickupCode: params.pickup_code || '',
        sender: params.sender || '',
        contents: params.contents || '',
        trackingNumber: params.tracking || '',
        deadline: params.deadline || ''
      });
      noticeHtml += addRes.ok
        ? '<div class="alert alert-ok">Dodano przesyłkę do listy: <strong>' + escapeHtml_(addRes.label) + '</strong>.</div>'
        : '<div class="alert alert-err">Nie udało się dodać przesyłki: ' + escapeHtml_(addRes.error || 'brak danych') + '</div>';
    }

    return createWebAppOutput_(
      'Przesyłki do odbioru',
      'Gmail AI Triage — Przesyłki do odbioru',
      renderParcelsPageBody_(webAppUrl, expectedToken, noticeHtml)
    );
  }

  // PODGLĄD KONKRETNEGO EMAILA W WEB APP (DZIAŁA NIEZAWODNIE NA TELEFONIE I DESKTOPIE)
  if (action === 'view') {
    const threadId = String(params.tid || params.threadId || '').trim();
    const runId = String(params.run || '').trim();
    const backUrl = buildWebAppLink_(webAppUrl, { action: 'bulk', run: runId || '', token: expectedToken });

    if (!threadId) {
      noticeHtml += '<div class="alert alert-err">Brak identyfikatora wątku do wyświetlenia.</div>';
    } else {
      try {
        const thread = GmailApp.getThreadById(threadId);
        if (!thread) {
          throw new Error('Nie znaleziono wątku w Gmail.');
        }
        const snapshot = loadReportSnapshot_(runId);
        let snapItem = null;
        if (snapshot && Array.isArray(snapshot.items)) {
          for (let i = 0; i < snapshot.items.length; i++) {
            if (snapshot.items[i].id === threadId) {
              snapItem = snapshot.items[i];
              break;
            }
          }
        }
        return createWebAppOutput_(
          thread.getFirstMessageSubject() || 'Podgląd wiadomości',
          'Gmail AI Triage — Podgląd wiadomości',
          renderThreadReaderBody_(webAppUrl, expectedToken, thread, snapItem, backUrl, noticeHtml)
        );
      } catch (err) {
        noticeHtml += '<div class="alert alert-err">Nie udało się otworzyć wiadomości: ' + escapeHtml_(err.message) + '</div>';
      }
    }
  }

  // TRYB ZBIORCZY (CHECKBOXY): PRZYWRACANIE KILKU MAILI DO INBOX LUB BLOKOWANIE NADAWCÓW
  if (action === 'bulk' || action === 'bulk_apply') {
    const runId = String(params.run || '').trim();
    const bulkOp = String(params.op || '').toLowerCase();
    const selectedIds = (e && e.parameters && Array.isArray(e.parameters.tid))
      ? e.parameters.tid.filter(Boolean)
      : (params.tid ? [String(params.tid)] : []);
    let snapshot = loadReportSnapshot_(runId);
    const doneIds = {};

    if (action === 'bulk_apply') {
      if (selectedIds.length === 0) {
        noticeHtml += '<div class="alert alert-info">Nie zaznaczono żadnych wiadomości. Zaznacz co najmniej jedną pozycję na liście.</div>';
      } else if (bulkOp === 'dismiss_triage') {
        const labels = ensureLabelsExist_();
        let dismissed = 0;
        let failed = 0;
        selectedIds.forEach(function (tid) {
          try {
            const thread = GmailApp.getThreadById(tid);
            if (thread) {
              applyExclusiveTriageLabel_(thread, labels.dismissed);
              thread.moveToArchive();
              dismissed++;
            } else {
              failed++;
            }
          } catch (err) {
            Logger.log('Błąd wykluczania wątku %s z triage: %s', tid, err.message);
            failed++;
          }
        });
        snapshot = removeThreadsFromSnapshot_(runId, selectedIds, snapshot);
        const remainingCount = (snapshot && Array.isArray(snapshot.items)) ? snapshot.items.length : 0;
        let archivedReports = 0;
        if (remainingCount === 0) {
          archivedReports = archiveActiveTriageInboxThreads_();
        }
        noticeHtml +=
          '<div class="alert alert-ok">Zarchiwizowano i usunięto z tego oraz kolejnych raportów (etykieta <code>' +
          escapeHtml_(CONFIG.LABELS.DISMISSED) +
          '</code>): <strong>' +
          dismissed +
          '</strong>' +
          (failed > 0 ? ' (błędy: ' + failed + ')' : '') +
          '.' +
          (archivedReports > 0
            ? ' Wszystkie maile z raportu zostały obsłużone — automatycznie zarchiwizowano również mail raportu <strong>' +
              escapeHtml_(CONFIG.SUMMARY_SUBJECT_PREFIX) +
              '</strong> w Inbox (Inbox Zero).'
            : '') +
          '</div>';
      } else if (bulkOp === 'restore_inbox') {
        const labels = ensureLabelsExist_();
        let restored = 0;
        let failed = 0;
        selectedIds.forEach(function (tid) {
          try {
            const thread = GmailApp.getThreadById(tid);
            if (thread) {
              applyExclusiveTriageLabel_(thread, labels.manual);
              thread.moveToInbox();
              thread.markUnread();
              doneIds[tid] = 'restored';
              restored++;
            } else {
              failed++;
            }
          } catch (err) {
            Logger.log('Błąd zbiorczego przywracania wątku %s: %s', tid, err.message);
            failed++;
          }
        });
        noticeHtml +=
          '<div class="alert alert-ok">Przywrócono do <strong>Inbox</strong> i wyłączono z triage (<code>' +
          escapeHtml_(CONFIG.LABELS.MANUAL) +
          '</code>): <strong>' +
          restored +
          '</strong>' +
          (failed > 0 ? ' (błędy: ' + failed + ')' : '') +
          '. &nbsp;<a class="link" target="_blank" rel="noopener noreferrer" href="https://mail.google.com/mail/u/0/#inbox"><strong>Otwórz Inbox ↗</strong></a></div>';
      } else if (bulkOp === 'block_senders') {
        if (!getBlacklistSheetId_()) {
          try {
            ensureBlacklistSheetConnected_({ createIfMissing: true });
          } catch (err) {
            Logger.log('Nie udało się utworzyć Arkusza Google w bulk_apply: %s', err.message);
          }
        }
        const itemMap = {};
        if (snapshot && Array.isArray(snapshot.items)) {
          snapshot.items.forEach(function (it) {
            itemMap[it.id] = it;
          });
        }
        const blockedEmails = {};
        let addedCount = 0;
        selectedIds.forEach(function (tid) {
          const it = itemMap[tid];
          const email = it && it.e ? normalizeBlacklistEntry_(it.e) : '';
          if (email && !blockedEmails[email]) {
            const res = addBlacklistEntry_(email, 'Raport (zbiorczo)');
            blockedEmails[email] = true;
            if (res.status === 'added' || res.status === 'reactivated') {
              addedCount++;
            }
          }
          doneIds[tid] = 'blocked';
        });
        noticeHtml +=
          '<div class="alert alert-ok">Dodano do czarnej listy w Google Sheets: <strong>' +
          addedCount +
          '</strong> (zaznaczonych unikalnych adresów: ' +
          Object.keys(blockedEmails).length +
          ').</div>';
      }
    }

    return createWebAppOutput_(
      'Gmail AI Triage — Aktualny raport',
      'Gmail AI Triage — Aktualny raport',
      renderBulkSelectBody_(webAppUrl, expectedToken, snapshot, runId, noticeHtml, doneIds)
    );
  }

  // PRZYWRÓCENIE WĄTKU DO INBOX I WYŁĄCZENIE Z OBSŁUGI TRIAGE (ETYKIETA AI-Triage/Recznie)
  if (action === 'restore_inbox') {
    const threadId = String(params.threadId || params.threadid || '').trim();
    const manageUrl = buildWebAppLink_(webAppUrl, { action: 'manage', token: expectedToken });

    if (!threadId) {
      noticeHtml += '<div class="alert alert-err">Brak identyfikatora wątku do przywrócenia.</div>';
    } else {
      try {
        const thread = GmailApp.getThreadById(threadId);
        if (!thread) {
          throw new Error('Nie znaleziono wątku w Gmail (być może został usunięty).');
        }
        const labels = ensureLabelsExist_();
        applyExclusiveTriageLabel_(thread, labels.manual);
        thread.moveToInbox();
        thread.markUnread();
        Logger.log('Przywrócono wątek %s do Inbox (etykieta: %s).', threadId, CONFIG.LABELS.MANUAL);

        const subject = thread.getFirstMessageSubject() || '(brak tematu)';
        const inboxUrl = 'https://mail.google.com/mail/u/0/#inbox/' + threadId;
        const undoUrl = buildWebAppLink_(webAppUrl, {
          action: 'undo_restore_inbox',
          threadId: threadId,
          token: expectedToken
        });

        const body =
          noticeHtml +
          '<div class="card">' +
          '<div class="eyebrow">Gmail AI Triage · Obsługa ręczna</div>' +
          '<h2>Przywrócono wiadomość do Inbox</h2>' +
          '<div class="alert alert-ok">Wątek <strong>' +
          escapeHtml_(subject) +
          '</strong> został przeniesiony do <strong>Odebranych (Inbox)</strong>, oznaczony jako nieprzeczytany oraz wyłączony z przyszłego triage (etykieta <code>' +
          escapeHtml_(CONFIG.LABELS.MANUAL) +
          '</code>).</div>' +
          '<div class="btn-row">' +
          '<a class="btn btn-primary" target="_blank" rel="noopener noreferrer" href="' +
          escapeHtml_(inboxUrl) +
          '">Otwórz wiadomość w Inbox ↗</a>' +
          '<a class="btn btn-outline-danger" target="_top" href="' +
          escapeHtml_(undoUrl) +
          '">Cofnij (wróć do archiwum)</a>' +
          '</div>' +
          '<div style="margin-top:16px;"><a class="link" target="_top" href="' +
          escapeHtml_(manageUrl) +
          '">← Panel czarnej listy</a></div>' +
          '</div>';

        return createWebAppOutput_('Przywrócono do Inbox', 'Gmail AI Triage — Przywrócono do Inbox', body);
      } catch (err) {
        noticeHtml +=
          '<div class="alert alert-err">Nie udało się przywrócić wątku do Inbox: ' +
          escapeHtml_(err.message) +
          '</div>';
      }
    }
  }

  // COFNIĘCIE PRZYWRÓCENIA DO INBOX (PONOWNA ARCHIWIZACJA)
  if (action === 'undo_restore_inbox' && params.threadId) {
    const threadId = String(params.threadId || '').trim();
    try {
      const thread = GmailApp.getThreadById(threadId);
      if (thread) {
        const labels = ensureLabelsExist_();
        applyExclusiveTriageLabel_(thread, labels.important);
        thread.moveToArchive();
        noticeHtml +=
          '<div class="alert alert-ok">Cofnięto — wątek <strong>' +
          escapeHtml_(thread.getFirstMessageSubject() || '(brak tematu)') +
          '</strong> wrócił do archiwum.</div>';
      }
    } catch (err) {
      noticeHtml += '<div class="alert alert-err">Nie udało się cofnąć operacji: ' + escapeHtml_(err.message) + '</div>';
    }
  }

  // NATYCHMIASTOWA 1-KLIK BLOKADA ADRESU Z RAPORTU EMAIL -> ZAPIS PROSTO DO GOOGLE SHEETS
  if (action === 'quick_block') {
    const email = normalizeBlacklistEntry_(params.email || '');
    const domain = normalizeBlacklistEntry_(params.domain || '');
    const senderLabel = (params.sender || '').trim();
    const manageUrl = buildWebAppLink_(webAppUrl, { action: 'manage', token: expectedToken });

    if (!email) {
      noticeHtml += '<div class="alert alert-err">Brak prawidłowego adresu email do zablokowania.</div>';
    } else {
      // Jeśli Arkusz Google nie był jeszcze utworzony, utwórz go automatycznie przed zapisem
      if (!getBlacklistSheetId_()) {
        try {
          ensureBlacklistSheetConnected_({ createIfMissing: true });
        } catch (err) {
          Logger.log('Nie udało się automatycznie utworzyć Arkusza Google w quick_block: %s', err.message);
        }
      }
      const addRes = addBlacklistEntry_(email, 'Raport (1-klik)');
      const sheetId = getBlacklistSheetId_();
      const sheetUrl = sheetId ? buildSpreadsheetUrl_(sheetId) : '';
      const storageTxt = addRes.storage === 'sheet' ? ' w <strong>Arkuszu Google</strong>' : '';
      const statusMsg =
        addRes.status === 'added'
          ? 'Automatycznie dodano adres <strong>' + escapeHtml_(addRes.value) + '</strong> do czarnej listy' + storageTxt + '.'
          : addRes.status === 'reactivated'
            ? 'Ponownie włączono adres <strong>' + escapeHtml_(addRes.value) + '</strong> na czarnej liście' + storageTxt + '.'
            : 'Adres <strong>' + escapeHtml_(addRes.value) + '</strong> już znajdował się na aktywnej czarnej liście' + storageTxt + '.';

      const blockDomainUrl = domain
        ? buildWebAppLink_(webAppUrl, { action: 'add', value: domain, src: 'email', token: expectedToken })
        : '';
      const undoUrl = buildWebAppLink_(webAppUrl, { action: 'remove', value: addRes.value, token: expectedToken });

      const body =
        noticeHtml +
        '<div class="card">' +
        '<div class="eyebrow">Gmail AI Triage · Czarna lista</div>' +
        '<h2>Adres dodany do czarnej listy</h2>' +
        '<div class="alert alert-ok">' + statusMsg + ' Od teraz maile od tego nadawcy będą pomijane w raportach.</div>' +
        (senderLabel ? '<p class="muted">Nadawca: <strong>' + escapeHtml_(senderLabel) + '</strong></p>' : '') +
        '<div class="btn-row">' +
        (blockDomainUrl
          ? '<a class="btn btn-primary" target="_top" href="' +
            escapeHtml_(blockDomainUrl) +
            '">Zablokuj też całą domenę: ' +
            escapeHtml_(domain) +
            '</a>'
          : '') +
        '<a class="btn btn-outline-danger" target="_top" href="' +
        escapeHtml_(undoUrl) +
        '">Cofnij (usuń adres)</a>' +
        (sheetUrl
          ? '<a class="btn btn-secondary" target="_blank" rel="noopener noreferrer" href="' +
            escapeHtml_(sheetUrl) +
            '">Otwórz Arkusz Google ↗</a>'
          : '') +
        '</div>' +
        '<div style="margin-top:16px;"><a class="link" target="_top" href="' +
        escapeHtml_(manageUrl) +
        '">← Przejdź do pełnej czarnej listy</a></div>' +
        '</div>';

      return createWebAppOutput_('Zablokowano adres', 'Gmail AI Triage — Zablokowano adres', body);
    }
  }

  // Zgodność wsteczna dla starszych raportów z akcją add_prompt
  if (action === 'add_prompt') {
    const email = normalizeBlacklistEntry_(params.email || '');
    const domain = normalizeBlacklistEntry_(params.domain || '');
    const senderLabel = (params.sender || '').trim();
    const addEmailUrl = buildWebAppLink_(webAppUrl, { action: 'add', value: email, src: 'email', token: expectedToken });
    const addDomainUrl = buildWebAppLink_(webAppUrl, { action: 'add', value: domain, src: 'email', token: expectedToken });
    const manageUrl = buildWebAppLink_(webAppUrl, { action: 'manage', token: expectedToken });

    const body =
      noticeHtml +
      '<div class="card">' +
      '<div class="eyebrow">Gmail AI Triage · Czarna lista</div>' +
      '<h2>Pomiń nadawcę lub domenę w raportach</h2>' +
      (senderLabel ? '<p class="muted">Nadawca: <strong>' + escapeHtml_(senderLabel) + '</strong></p>' : '') +
      '<div class="btn-group">' +
      (domain
        ? '<a class="btn btn-primary" target="_top" href="' +
          escapeHtml_(addDomainUrl) +
          '">Pomiń całą domenę: ' +
          escapeHtml_(domain) +
          '</a>'
        : '') +
      (email
        ? '<a class="btn btn-secondary" target="_top" href="' +
          escapeHtml_(addEmailUrl) +
          '">Pomiń tylko adres: ' +
          escapeHtml_(email) +
          '</a>'
        : '') +
      '</div>' +
      '<div style="margin-top:16px;"><a class="link" target="_top" href="' +
      escapeHtml_(manageUrl) +
      '">← Przejdź do pełnej czarnej listy</a></div>' +
      '</div>';

    return createWebAppOutput_('Dodaj do czarnej listy', 'Gmail AI Triage — Dodaj do czarnej listy', body);
  }

  if (action === 'create_sheet') {
    try {
      const sheetRes = ensureBlacklistSheetConnected_({ createIfMissing: true });
      noticeHtml +=
        '<div class="alert alert-ok">Połączono Arkusz Google: ' +
        '<a class="link" target="_blank" rel="noopener noreferrer" href="' +
        escapeHtml_(sheetRes.sheetUrl) +
        '"><strong>Otwórz Arkusz czarnej listy ↗</strong></a>' +
        (sheetRes.migratedCount > 0 ? ' (przeniesiono wpisów: ' + sheetRes.migratedCount + ')' : '') +
        '</div>';
    } catch (err) {
      noticeHtml +=
        '<div class="alert alert-err">Nie udało się utworzyć Arkusza Google: ' +
        escapeHtml_(err.message) +
        '. Sprawdź uprawnienia w Apps Script i uruchom <code>setupBlacklistSheet()</code>.</div>';
    }
  } else if (action === 'add' && params.value) {
    const sourceLabel = params.src === 'email' ? 'Raport (1-klik)' : 'Panel Web App';
    const addRes = addBlacklistEntry_(params.value, sourceLabel);
    if (addRes.status === 'added') {
      noticeHtml +=
        '<div class="alert alert-ok">Dodano <strong>' +
        escapeHtml_(addRes.value) +
        '</strong> do czarnej listy' +
        (addRes.storage === 'sheet' ? ' (zapisano w Arkuszu Google)' : '') +
        '.</div>';
    } else if (addRes.status === 'reactivated') {
      noticeHtml +=
        '<div class="alert alert-ok">Ponownie włączono wpis <strong>' +
        escapeHtml_(addRes.value) +
        '</strong> na czarnej liście.</div>';
    } else if (addRes.status === 'exists') {
      noticeHtml +=
        '<div class="alert alert-info">Wpis <strong>' +
        escapeHtml_(addRes.value) +
        '</strong> już znajduje się na aktywnej czarnej liście.</div>';
    } else {
      noticeHtml += '<div class="alert alert-err">Podany adres lub domena jest nieprawidłowy.</div>';
    }
  } else if (action === 'toggle' && params.value) {
    const targetActive = String(params.active || '').toLowerCase() === 'true';
    const normalized = normalizeBlacklistEntry_(params.value);
    const ok = toggleBlacklistEntry_(normalized, targetActive);
    noticeHtml += ok
      ? '<div class="alert alert-ok">Zmieniono status <strong>' +
        escapeHtml_(normalized) +
        '</strong> na: <strong>' +
        (targetActive ? 'Aktywny' : 'Wyłączony') +
        '</strong>.</div>'
      : '<div class="alert alert-info">Nie udało się zmienić statusu wpisu <strong>' +
        escapeHtml_(normalized) +
        '</strong>.</div>';
  } else if (action === 'remove' && params.value) {
    const normalized = normalizeBlacklistEntry_(params.value);
    const removed = removeBlacklistEntry_(normalized);
    noticeHtml += removed
      ? '<div class="alert alert-ok">Usunięto <strong>' +
        escapeHtml_(normalized) +
        '</strong> z czarnej listy.</div>'
      : '<div class="alert alert-info">Nie znaleziono wpisu <strong>' +
        escapeHtml_(normalized) +
        '</strong>.</div>';
  }

  return createWebAppOutput_(
    'Czarna lista triage',
    'Gmail AI Triage — Czarna lista',
    renderBlacklistManagerBody_(webAppUrl, expectedToken, noticeHtml)
  );
}

function renderBlacklistManagerBody_(webAppUrl, token, noticeHtml) {
  const entries = loadManagedBlacklistEntries_();
  const staticList = getStaticBlacklist_();
  const sheetId = getBlacklistSheetId_();
  const sheetUrl = sheetId ? buildSpreadsheetUrl_(sheetId) : '';
  const createSheetUrl = buildWebAppLink_(webAppUrl, { action: 'create_sheet', token: token });

  const sheetBanner = sheetUrl
    ? '<div class="sheet-bar">' +
      '<span>Połączono z <strong>Arkusze Google</strong> — zmiany synchronizują się od razu.</span>' +
      '<a class="btn btn-sm btn-secondary" target="_blank" rel="noopener noreferrer" href="' +
      escapeHtml_(sheetUrl) +
      '">Otwórz Arkusz ↗</a>' +
      '</div>'
    : '<div class="sheet-bar sheet-bar-warn">' +
      '<span>Arkusz Google nie jest jeszcze podłączony (wpisy zapisują się w Script Properties).</span>' +
      '<a class="btn btn-sm btn-primary" target="_top" href="' +
      escapeHtml_(createSheetUrl) +
      '">+ Utwórz Arkusz Google</a>' +
      '</div>';

  let rowsHtml = '';
  if (entries.length === 0) {
    rowsHtml =
      '<tr><td colspan="4" class="muted" style="padding:14px 4px;">Brak wpisów na czarnej liście. Dodaj adres lub domenę powyżej albo kliknij <strong>⊘</strong> w raporcie email.</td></tr>';
  } else {
    entries.forEach(function (entry) {
      const removeUrl = buildWebAppLink_(webAppUrl, { action: 'remove', value: entry.value, token: token });
      const toggleUrl = buildWebAppLink_(webAppUrl, {
        action: 'toggle',
        value: entry.value,
        active: entry.active ? 'false' : 'true',
        token: token
      });
      const statusBadge = entry.active
        ? '<span class="pill pill-on">Aktywny</span>'
        : '<span class="pill pill-off">Wyłączony</span>';

      rowsHtml +=
        '<tr>' +
        '<td><code>' + escapeHtml_(entry.value) + '</code></td>' +
        '<td class="muted">' + escapeHtml_(entry.type) + '</td>' +
        '<td>' + statusBadge + '</td>' +
        '<td style="text-align:right;white-space:nowrap;">' +
        (sheetUrl
          ? '<a class="btn btn-sm btn-ghost" target="_top" href="' +
            escapeHtml_(toggleUrl) +
            '">' +
            (entry.active ? 'Wyłącz' : 'Włącz') +
            '</a> '
          : '') +
        '<a class="btn btn-sm btn-outline-danger" target="_top" href="' +
        escapeHtml_(removeUrl) +
        '">Usuń</a>' +
        '</td>' +
        '</tr>';
    });
  }

  let staticSection = '';
  if (staticList.length > 0) {
    let staticRows = '';
    staticList.forEach(function (entry) {
      staticRows +=
        '<tr><td><code>' +
        escapeHtml_(entry) +
        '</code></td><td style="text-align:right;" class="muted">stały (CONFIG.BLACKLIST_SENDERS)</td></tr>';
    });
    staticSection =
      '<div class="card">' +
      '<h3>Stałe wpisy w kodzie (<code>CONFIG.BLACKLIST_SENDERS</code>)</h3>' +
      '<table><tbody>' + staticRows + '</tbody></table>' +
      '</div>';
  }

  const activeCount = entries.filter(function (e) { return e.active; }).length;
  const latestReportUrl = buildWebAppLink_(webAppUrl, { action: 'bulk', token: token });

  return (
    noticeHtml +
    '<div style="margin-bottom:10px;"><a class="link" target="_top" href="' + escapeHtml_(latestReportUrl) + '">← Wróć do aktualnego raportu</a></div>' +
    '<div class="card">' +
    '<div class="eyebrow">Gmail AI Triage · Zarządzanie domenami i adresami</div>' +
    '<h2>Czarna lista raportów</h2>' +
    '<p class="muted">Wiadomości od poniższych adresów lub domen (np. <code>@stomatologiapark.pl</code> lub <code>sklep.pl</code>) są automatycznie pomijane w raportach.</p>' +
    sheetBanner +
    '<form method="get" target="_top" action="' + escapeHtml_(webAppUrl) + '" class="add-form">' +
    '<input type="hidden" name="action" value="add">' +
    '<input type="hidden" name="token" value="' + escapeHtml_(token) + '">' +
    '<input type="text" name="value" placeholder="np. @stomatologiapark.pl lub newsletter@firma.pl" required>' +
    '<button type="submit" class="btn btn-primary">+ Dodaj</button>' +
    '</form>' +
    '<h3>Wpisy na czarnej liście (aktywne: ' + activeCount + ' / ' + entries.length + ')</h3>' +
    '<table><tbody>' + rowsHtml + '</tbody></table>' +
    '</div>' +
    staticSection
  );
}

function buildWebAppPage_(title, bodyHtml) {
  return (
    '<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + escapeHtml_(title) + '</title>' +
    '<style>' +
    'body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f7f8fa;color:#1e293b;margin:0;padding:24px 14px;}' +
    '.wrap{max-width:680px;margin:0 auto;}' +
    '.card{background:#fff;border:1px solid #e6e9ef;border-right:4px solid #6ba8e5;border-radius:8px;padding:20px;margin-bottom:16px;}' +
    '.eyebrow{font-size:10.5px;font-weight:600;letter-spacing:0.8px;text-transform:uppercase;color:#64748b;margin-bottom:4px;}' +
    'h2{margin:0 0 8px 0;font-size:18px;color:#0f172a;} h3{margin:18px 0 8px 0;font-size:13px;color:#334155;}' +
    '.muted{color:#64748b;font-size:13px;line-height:1.45;}' +
    '.sheet-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#edf5fd;border-right:3px solid #6ba8e5;border-radius:6px;padding:9px 12px;margin:12px 0;font-size:12.5px;color:#1a4d86;}' +
    '.sheet-bar-warn{background:#f7f2e7;border-right-color:#cfb78a;color:#6d5227;}' +
    '.alert{padding:10px 12px;border-radius:6px;margin-bottom:12px;font-size:13px;line-height:1.45;}' +
    '.alert-ok{background:#edf7f1;border-right:3px solid #4fa874;color:#1b5e38;}' +
    '.alert-info{background:#edf5fd;border-right:3px solid #6ba8e5;color:#1a4d86;}' +
    '.alert-err{background:#fdf2f2;border-right:3px solid #d97777;color:#992b2b;}' +
    '.add-form{display:flex;gap:8px;margin:12px 0;}' +
    '.add-form input[type=text]{flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;color:#0f172a;}' +
    '.btn-group{display:flex;flex-direction:column;gap:8px;margin-top:14px;}' +
    '.btn-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;}' +
    '.btn{display:inline-block;padding:8px 12px;border-radius:5px;font-size:12.5px;font-weight:600;text-decoration:none;border:1px solid transparent;cursor:pointer;text-align:center;white-space:nowrap;}' +
    '.btn-sm{padding:4px 9px;font-size:11.5px;}' +
    '.btn-primary{background:#edf5fd;color:#1a4d86;border-color:#c5ddf6;}' +
    '.btn-secondary{background:#f7f2e7;color:#6d5227;border-color:#e2d4ba;}' +
    '.btn-ghost{background:#f8fafc;color:#475569;border-color:#dbe2ea;}' +
    '.btn-outline-danger{background:#fff;color:#9f3a38;border-color:#eccaca;}' +
    '.pill{display:inline-block;padding:2px 7px;border-radius:8px;font-size:11px;font-weight:600;}' +
    '.pill-on{background:#edf5fd;color:#1a4d86;}' +
    '.pill-off{background:#f1f5f9;color:#64748b;}' +
    '.link{color:#1a4d86;text-decoration:none;font-size:12.5px;}' +
    'table{width:100%;border-collapse:collapse;font-size:12.5px;}' +
    'td{padding:7px 4px;border-bottom:1px solid #eef2f6;}' +
    'code{background:#f1f5f9;color:#1e293b;padding:2px 5px;border-radius:4px;font-size:12px;}' +
    '</style></head><body><div class="wrap">' +
    bodyHtml +
    '</div></body></html>'
  );
}

function getDeployedServiceExecUrl_() {
  try {
    const raw = (ScriptApp.getService().getUrl() || '').trim();
    const clean = raw.split('?')[0].replace(/\/+$/, '');
    return /\/exec$/i.test(clean) ? clean : '';
  } catch (e) {
    return '';
  }
}

function createWebAppOutput_(pageTitle, browserTitle, bodyHtml) {
  return HtmlService.createHtmlOutput(buildWebAppPage_(pageTitle, bodyHtml))
    .setTitle(browserTitle || pageTitle || 'Gmail AI Triage')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getPublicReportUrl_() {
  const propUrl = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PUBLIC_REPORT_URL);
  return (propUrl || CONFIG.PUBLIC_REPORT_URL || '').trim();
}

function getWebAppUrl_() {
  const props = PropertiesService.getScriptProperties();
  const propUrl = (props.getProperty(PROP_KEYS.WEB_APP_URL) || '').trim();
  const configured = (propUrl || CONFIG.WEB_APP_URL || '').trim().split('?')[0].replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  const detected = getDeployedServiceExecUrl_();
  if (detected) {
    try {
      props.setProperty(PROP_KEYS.WEB_APP_URL, detected);
    } catch (e) {
      // Ignoruj ewentualny błąd zapisu w trybie tylko do odczytu
    }
  }
  return detected;
}

function getOrCreateWebAppToken_() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(PROP_KEYS.WEB_APP_TOKEN);
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty(PROP_KEYS.WEB_APP_TOKEN, token);
  }
  return token;
}

function buildWebAppLink_(baseUrl, queryParams) {
  const pairs = [];
  Object.keys(queryParams || {}).forEach(function (key) {
    if (queryParams[key] !== undefined && queryParams[key] !== null && queryParams[key] !== '') {
      pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(queryParams[key]));
    }
  });
  const sep = baseUrl.indexOf('?') === -1 ? '?' : '&';
  return pairs.length > 0 ? baseUrl + sep + pairs.join('&') : baseUrl;
}

// ============================================================================
// TRYB ZBIORCZY (MIGAWKA RAPORTU + CHECKBOXY W WEB APP)
// ============================================================================

/**
 * Zapisuje lekką migawkę pozycji z raportu (CacheService na 6h + zapasowo ScriptProperties < 8500 B),
 * aby przycisk "Zaznacz zbiorczo" mógł wyświetlić dokładnie te same maile z checkboxami.
 */
function saveReportSnapshot_(sectionBuckets, runDate) {
  const runId = Utilities.formatDate(runDate || new Date(), CONFIG.TIMEZONE, 'yyyyMMddHHmmss');
  const timeLabel = Utilities.formatDate(runDate || new Date(), CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm');
  const items = [];

  REPORT_SECTIONS.forEach(function (sec) {
    const list = sectionBuckets[sec.key] || [];
    list.forEach(function (entry) {
      const it = entry.item;
      items.push({
        id: it.threadId,
        sec: sec.key,
        s: truncate_(it.subject, 90),
        n: truncate_(it.senderName, 36),
        e: it.senderEmail || '',
        rt: it.replyToEmail || it.senderEmail || '',
        d: it.dateShort || '',
        ts: it.date ? it.date.getTime() : 0,
        t: entry.actionTag || '',
        nr: Boolean(it.isNewReply),
        u: truncate_(entry.summary, 150),
        r: entry.suggestedReply || ''
      });
    });
  });

  const payload = { runId: runId, time: timeLabel, items: items };

  try {
    const cache = CacheService.getScriptCache();
    cache.put('TRIAGE_RUN_' + runId, JSON.stringify(payload), 21600);
    cache.put('TRIAGE_LATEST_RUN_ID', runId, 21600);
  } catch (err) {
    Logger.log('Ostrzeżenie: zapis migawki do CacheService nie powiódł się: %s', err.message);
  }

  try {
    PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_RUN_ID, runId);
  } catch (err) {
    Logger.log('Ostrzeżenie: zapis LAST_RUN_ID nie powiódł się: %s', err.message);
  }

  // Zapasowy zapis najnowszego raportu w ScriptProperties (przycinany bezpiecznie < 8400 B)
  try {
    let propItems = items.map(function (x) {
      return {
        id: x.id,
        sec: x.sec,
        s: truncate_(x.s, 72),
        n: truncate_(x.n, 30),
        e: x.e,
        rt: x.rt,
        d: x.d,
        ts: x.ts || 0,
        t: x.t,
        nr: x.nr,
        u: truncate_(x.u, 110),
        r: truncate_(x.r, 220)
      };
    });
    let serialized = JSON.stringify({ runId: runId, time: timeLabel, items: propItems });
    if (serialized.length > 8400) {
      // Jeśli nadal > 8400 B, skróć propozycje odpowiedzi w zapasowej kopii ScriptProperties
      propItems = propItems.map(function (x) {
        return {
          id: x.id,
          sec: x.sec,
          s: x.s,
          n: x.n,
          e: x.e,
          rt: x.rt,
          d: x.d,
          ts: x.ts || 0,
          t: x.t,
          nr: x.nr,
          u: x.u,
          r: ''
        };
      });
      serialized = JSON.stringify({ runId: runId, time: timeLabel, items: propItems });
    }
    while (serialized.length > 8400 && propItems.length > 1) {
      propItems.pop();
      serialized = JSON.stringify({ runId: runId, time: timeLabel, items: propItems });
    }
    if (serialized.length <= 8400) {
      PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_REPORT, serialized);
    }
  } catch (err) {
    Logger.log('Ostrzeżenie: zapis migawki do ScriptProperties nie powiódł się: %s', err.message);
  }

  return runId;
}

function getLatestRunId_() {
  try {
    const cachedId = CacheService.getScriptCache().get('TRIAGE_LATEST_RUN_ID');
    if (cachedId) return String(cachedId).trim();
  } catch (e) {
    // fallback do ScriptProperties
  }
  try {
    const propId = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.LAST_RUN_ID);
    if (propId) return String(propId).trim();
  } catch (e) {
    // ignoruj
  }
  return '';
}

function loadReportSnapshot_(runId) {
  const effectiveRunId = (runId && String(runId).toLowerCase() !== 'latest')
    ? String(runId).trim()
    : getLatestRunId_();

  if (effectiveRunId) {
    try {
      const cached = CacheService.getScriptCache().get('TRIAGE_RUN_' + effectiveRunId);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {
      // fallback do ScriptProperties
    }
  }

  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.LAST_REPORT);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

/**
 * Usuwa wskazane threadId z zapisanej migawki raportu (CacheService + ScriptProperties),
 * aby wyrzucone maile zniknęły natychmiast z bieżącej strony raportu i nie przenosiły się dalej.
 */
function removeThreadsFromSnapshot_(runId, threadIds, currentSnapshot) {
  const dropSet = {};
  (threadIds || []).forEach(function (id) {
    if (id) dropSet[String(id)] = true;
  });

  const snap = currentSnapshot || loadReportSnapshot_(runId);
  if (!snap || !Array.isArray(snap.items)) {
    return snap;
  }

  const updated = {
    runId: snap.runId,
    time: snap.time,
    items: snap.items.filter(function (it) {
      return it && it.id && !dropSet[String(it.id)];
    })
  };

  const targetRunId = (runId && String(runId).toLowerCase() !== 'latest') ? runId : (snap.runId || getLatestRunId_() || '');
  if (targetRunId) {
    try {
      CacheService.getScriptCache().put('TRIAGE_RUN_' + targetRunId, JSON.stringify(updated), 21600);
    } catch (e) {
      // ignoruj
    }
  }

  try {
    const rawProp = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.LAST_REPORT);
    if (rawProp) {
      const propSnap = JSON.parse(rawProp);
      if (propSnap && Array.isArray(propSnap.items)) {
        propSnap.items = propSnap.items.filter(function (it) {
          return it && it.id && !dropSet[String(it.id)];
        });
        const serialized = JSON.stringify(propSnap);
        if (serialized.length <= 8400) {
          PropertiesService.getScriptProperties().setProperty(PROP_KEYS.LAST_REPORT, serialized);
        }
      }
    }
  } catch (e) {
    // ignoruj
  }

  return updated;
}

function renderBulkSelectBody_(webAppUrl, token, snapshot, runId, noticeHtml, doneIds) {
  const manageUrl = buildWebAppLink_(webAppUrl, { action: 'manage', token: token });
  const parcelsUrl = buildWebAppLink_(webAppUrl, { action: 'parcels', token: token });
  const activeParcelCount = CONFIG.PARCELS_ENABLED ? getActiveParcelCountSafe_() : 0;
  const refreshLatestUrl = buildWebAppLink_(webAppUrl, { action: 'bulk', token: token });

  if (!snapshot || !Array.isArray(snapshot.items)) {
    return (
      noticeHtml +
      '<div class="card">' +
      '<div class="eyebrow">Gmail AI Triage · Tryb zbiorczy</div>' +
      '<h2>Brak zapisanych wiadomości do zaznaczenia</h2>' +
      '<p class="muted">Migawka tego raportu wygasła lub nie została jeszcze wygenerowana. Otwórz tryb zbiorczy z najnowszego raportu email.</p>' +
      '<div class="btn-row">' +
      (CONFIG.PARCELS_ENABLED
        ? '<a class="btn btn-secondary" target="_top" href="' + escapeHtml_(parcelsUrl) + '">Przesyłki do odbioru (' + activeParcelCount + ')</a>'
        : '') +
      '<a class="btn btn-ghost" target="_top" href="' + escapeHtml_(manageUrl) + '">Panel czarnej listy</a>' +
      '</div>' +
      '</div>'
    );
  }

  if (snapshot.items.length === 0) {
    return (
      noticeHtml +
      '<div class="card">' +
      '<div class="eyebrow">Gmail AI Triage · Inbox Zero</div>' +
      '<h2>Wszystkie wiadomości z raportu zostały zarchiwizowane</h2>' +
      '<p class="muted">Raport jest pusty, a powiązany email <strong>' + escapeHtml_(CONFIG.SUMMARY_SUBJECT_PREFIX) + '</strong> został automatycznie zarchiwizowany — Twoja skrzynka odbiorcza jest pusta.</p>' +
      '<div class="btn-row">' +
      '<a class="btn btn-primary" target="_blank" rel="noopener noreferrer" href="https://mail.google.com/mail/u/0/#inbox">Otwórz Inbox ↗</a>' +
      '<a class="btn btn-ghost" target="_top" href="' + escapeHtml_(manageUrl) + '">Panel czarnej listy</a>' +
      '</div>' +
      '</div>'
    );
  }

  const bySection = {};
  snapshot.items.forEach(function (it) {
    if (!bySection[it.sec]) bySection[it.sec] = [];
    bySection[it.sec].push(it);
  });

  let sectionsHtml = '';
  REPORT_SECTIONS.forEach(function (sec) {
    const list = bySection[sec.key] || [];
    if (list.length === 0) return;
    const pal = SECTION_PALETTES[sec.palette] || SECTION_PALETTES.gray;

    sectionsHtml +=
      '<div style="border:1px solid #e6e9ef;border-right:4px solid ' + pal.rightBorder + ';border-radius:6px;overflow:hidden;margin-bottom:12px;background:#fff;">' +
      '<label style="display:flex;align-items:center;gap:9px;background:' + pal.headerBg + ';border-bottom:1px solid ' + pal.headerBorder + ';padding:7px 12px;font-size:12.5px;font-weight:700;color:' + pal.titleColor + ';cursor:pointer;">' +
      '<input type="checkbox" class="js-sec-toggle" data-sec="' + escapeHtml_(sec.key) + '" onchange="toggleSectionBulk(\'' + escapeHtml_(sec.key) + '\', this.checked)" style="width:18px;height:18px;flex-shrink:0;accent-color:' + pal.titleColor + ';">' +
      '<span>' + escapeHtml_(sec.title) + ' (' + list.length + ')</span>' +
      '</label>';

    list.forEach(function (it, idx) {
      const doneState = doneIds && doneIds[it.id];
      const doneBadge = doneState === 'restored'
        ? '<span class="pill pill-on" style="margin-left:6px;">W Inbox</span>'
        : doneState === 'blocked'
          ? '<span class="pill pill-off" style="margin-left:6px;">Zablokowano</span>'
          : '';
      const newReplyBadge = it.nr
        ? '<span style="display:inline-block;background:' + pal.headerBg + ';color:' + pal.titleColor + ';font-size:9.5px;font-weight:700;padding:1px 5px;border-radius:3px;margin-right:5px;">Nowa odp.</span>'
        : '';
      const tagBadge = it.t
        ? ' &nbsp;·&nbsp; <span style="display:inline-block;background:' + pal.tagBg + ';color:' + pal.tagColor + ';font-size:10px;font-weight:600;padding:1px 5px;border-radius:3px;">' + escapeHtml_(it.t) + '</span>'
        : '';
      const gmailUrl = 'https://mail.google.com/mail/u/0/#all/' + it.id;
      const viewUrl = buildWebAppLink_(webAppUrl, {
        action: 'view',
        tid: it.id,
        run: runId || snapshot.runId || '',
        token: token
      });
      const replyItem = { subject: it.s, senderEmail: it.e, replyToEmail: it.rt || it.e };
      const replyWebUrl = buildComposeReplyUrl_(replyItem, it.r || '');
      const replyMailtoUrl = buildMailtoReplyUrl_(replyItem, it.r || '');
      const replyTitle = it.r
        ? 'Otwórz odpowiedź z gotową propozycją AI: ' + truncate_(it.r.replace(/\n/g, ' '), 120)
        : 'Otwórz okno odpowiedzi w Gmail';
      const borderBottom = idx < list.length - 1 ? 'border-bottom:1px solid #eef2f6;' : '';

      sectionsHtml +=
        '<div style="display:flex;align-items:stretch;' + borderBottom + (doneState ? 'opacity:0.6;' : '') + '">' +
        // Lewa część: checkbox + klikalny obszar zaznaczania
        '<label style="display:flex;align-items:flex-start;gap:10px;padding:10px 10px 10px 12px;flex:1;min-width:0;cursor:pointer;">' +
        '<input type="checkbox" name="tid" value="' + escapeHtml_(it.id) + '" data-sec="' + escapeHtml_(sec.key) + '" onchange="onItemCheckboxChange(\'' + escapeHtml_(sec.key) + '\')" style="width:20px;height:20px;margin-top:2px;flex-shrink:0;accent-color:#1a4d86;">' +
        '<span style="flex:1;min-width:0;">' +
        '<div style="font-size:13px;font-weight:600;color:#0f172a;line-height:1.35;">' +
        newReplyBadge +
        '<a class="js-open-link" href="' + escapeHtml_(gmailUrl) + '" data-mobile-href="' + escapeHtml_(viewUrl) + '" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation();" style="color:#0f172a;text-decoration:none;">' +
        escapeHtml_(it.s) +
        '</a>' +
        doneBadge +
        '</div>' +
        '<div style="font-size:11.5px;color:#64748b;margin-top:2px;">' +
        escapeHtml_(it.n) +
        (it.e && it.n.toLowerCase().indexOf(it.e.toLowerCase()) === -1
          ? ' <span style="color:#94a3b8;">&lt;' + escapeHtml_(it.e) + '&gt;</span>'
          : '') +
        ' · ' +
        escapeHtml_(it.d) +
        tagBadge +
        '</div>' +
        '<div style="font-size:12px;color:#475569;margin-top:3px;line-height:1.38;">' +
        escapeHtml_(it.u) +
        '</div>' +
        '</span>' +
        '</label>' +
        // Prawa część: indywidualny przycisk sugerowanej odpowiedzi AI
        '<div style="display:flex;align-items:center;padding:8px 10px 8px 6px;border-left:1px solid #eef2f6;background:#fcfdff;">' +
        '<a class="js-reply-link" href="' + escapeHtml_(replyWebUrl) + '" data-mobile-href="' + escapeHtml_(replyMailtoUrl) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml_(replyTitle) + '" ' +
        'style="display:inline-block;padding:8px 10px;border-radius:5px;border:1px solid ' + (it.r ? '#c5ddf6' : '#dde3ea') + ';background:' + (it.r ? '#edf5fd' : '#ffffff') + ';color:' + (it.r ? '#1a4d86' : '#475569') + ';font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap;">' +
        '&#8617; Odpowiedz</a>' +
        '</div>' +
        '</div>';
    });

    sectionsHtml += '</div>';
  });

  return (
    noticeHtml +
    '<div class="card" style="padding:14px 16px;margin-bottom:12px;">' +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">' +
    '<div>' +
    '<div class="eyebrow">Gmail AI Triage · Panel raportu</div>' +
    '<h2 style="margin-bottom:3px;">Wiadomości z raportu (' + escapeHtml_(snapshot.time || '') + ')</h2>' +
    '<p class="muted" style="margin:0;">Zaznacz maile do zbiorczej archiwizacji, przywrócenia do Inbox lub blokady, albo kliknij <strong>&#8617; Odpowiedz</strong>, aby otworzyć gotową odpowiedź AI.</p>' +
    '</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
    (CONFIG.PARCELS_ENABLED
      ? '<a target="_top" href="' + escapeHtml_(parcelsUrl) + '" class="btn btn-sm btn-secondary" title="Otwórz listę przesyłek do odbioru">Przesyłki (' + activeParcelCount + ')</a>'
      : '') +
    '<a target="_top" href="' + escapeHtml_(refreshLatestUrl) + '" class="btn btn-sm btn-primary" title="Załaduj najnowszą wersję raportu">&#8635; Odśwież</a>' +
    '<button type="button" onclick="toggleAllBulk(true)" class="btn btn-sm btn-ghost">Zaznacz wszystko</button>' +
    '<button type="button" onclick="toggleAllBulk(false)" class="btn btn-sm btn-ghost">Odznacz</button>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<form method="get" target="_top" action="' + escapeHtml_(webAppUrl) + '">' +
    '<input type="hidden" name="action" value="bulk_apply">' +
    '<input type="hidden" name="run" value="' + escapeHtml_(runId || snapshot.runId || '') + '">' +
    '<input type="hidden" name="token" value="' + escapeHtml_(token) + '">' +
    sectionsHtml +
    '<div style="position:sticky;bottom:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;box-shadow:0 4px 14px rgba(15,23,42,0.12);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">' +
    '<span id="bulkCount" style="font-size:12.5px;font-weight:600;color:#334155;">Zaznaczono: 0</span>' +
    '<div style="display:flex;flex-wrap:wrap;gap:8px;">' +
    '<button type="submit" name="op" value="dismiss_triage" title="Zarchiwizuj zaznaczone i usuń z tego oraz kolejnych raportów triage" class="btn btn-ghost">&#10003; Archiwizuj</button>' +
    '<button type="submit" name="op" value="restore_inbox" class="btn btn-primary">&#10515; Przywróć zaznaczone do Inbox</button>' +
    '<button type="submit" name="op" value="block_senders" class="btn btn-outline-danger">&#8856; Zablokuj nadawców</button>' +
    '</div>' +
    '</div>' +
    '</form>' +
    '<div style="margin-top:14px;display:flex;justify-content:space-between;font-size:12.5px;">' +
    '<a class="link" target="_top" href="' + escapeHtml_(manageUrl) + '">← Panel czarnej listy</a>' +
    '<a class="link" target="_blank" rel="noopener noreferrer" href="https://mail.google.com/mail/u/0/#inbox">Otwórz Inbox ↗</a>' +
    '</div>' +
    '<script>' +
    'function updateBulkCount(){var n=document.querySelectorAll("input[name=tid]:checked").length;var el=document.getElementById("bulkCount");if(el)el.textContent="Zaznaczono: "+n;}' +
    'function syncSectionToggle(secKey){var items=document.querySelectorAll("input[name=tid][data-sec=\'"+secKey+"\']");var checked=0;for(var i=0;i<items.length;i++){if(items[i].checked)checked++;}var hdr=document.querySelector("input.js-sec-toggle[data-sec=\'"+secKey+"\']");if(hdr){hdr.checked=(items.length>0&&checked===items.length);hdr.indeterminate=(checked>0&&checked<items.length);}}' +
    'function onItemCheckboxChange(secKey){syncSectionToggle(secKey);updateBulkCount();}' +
    'function toggleSectionBulk(secKey,checked){var items=document.querySelectorAll("input[name=tid][data-sec=\'"+secKey+"\']");for(var i=0;i<items.length;i++){items[i].checked=checked;}syncSectionToggle(secKey);updateBulkCount();}' +
    'function toggleAllBulk(checked){var boxes=document.querySelectorAll("input[name=tid]");for(var i=0;i<boxes.length;i++){boxes[i].checked=checked;}var secs=document.querySelectorAll("input.js-sec-toggle");for(var j=0;j<secs.length;j++){secs[j].checked=checked;secs[j].indeterminate=false;}updateBulkCount();}' +
    '(function(){' +
    '  var isMobile=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||"");' +
    '  if(!isMobile)return;' +
    '  var openLinks=document.querySelectorAll("a.js-open-link");' +
    '  for(var i=0;i<openLinks.length;i++){var m=openLinks[i].getAttribute("data-mobile-href");if(m){openLinks[i].setAttribute("href",m);openLinks[i].setAttribute("target","_top");}}' +
    '  var replyLinks=document.querySelectorAll("a.js-reply-link");' +
    '  for(var j=0;j<replyLinks.length;j++){var r=replyLinks[j].getAttribute("data-mobile-href");if(r){replyLinks[j].setAttribute("href",r);replyLinks[j].removeAttribute("target");}}' +
    '})();' +
    '</script>'
  );
}

/**
 * Buduje link `mailto:` z gotowym tematem i sugerowaną odpowiedzią AI — na Androidzie i iOS
 * otwiera bezpośrednio zainstalowaną aplikację Gmail w trybie pisania odpowiedzi.
 */
function buildMailtoReplyUrl_(item, suggestedReply) {
  const toEmail = String((item && (item.replyToEmail || item.senderEmail)) || '').trim();
  const baseSubject = String((item && item.subject) || '').trim();
  const replySubject = /^re:/i.test(baseSubject) ? baseSubject : 'Re: ' + baseSubject;
  const body = String(suggestedReply || '').trim();

  const queryParts = [];
  if (replySubject) {
    queryParts.push('subject=' + encodeURIComponent(replySubject));
  }
  if (body) {
    queryParts.push('body=' + encodeURIComponent(body));
  }
  return 'mailto:' + encodeURIComponent(toEmail) + (queryParts.length > 0 ? '?' + queryParts.join('&') : '');
}

/**
 * Renderuje czytelny, mobilny podgląd konkretnego wątku email (`action=view`)
 * z pełną treścią wiadomości, listą załączników oraz przyciskami akcji:
 *   - ↩ Odpowiedz (otwiera aplikację Gmail przez `mailto:` na telefonie lub Gmail Web na desktopie)
 *   - ⤓ Przywróć do Inbox (AI-Triage/Recznie)
 *   - ⊘ Zablokuj nadawcę
 */
function renderThreadReaderBody_(webAppUrl, token, thread, snapItem, backUrl, noticeHtml) {
  const threadId = thread.getId();
  const subject = thread.getFirstMessageSubject() || '(brak tematu)';
  const messages = thread.getMessages() || [];
  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const fromRaw = lastMsg ? (lastMsg.getFrom() || '') : '';
  const senderInfo = parseSender_(fromRaw);
  const replyToRaw = lastMsg && typeof lastMsg.getReplyTo === 'function' ? (lastMsg.getReplyTo() || '') : '';
  const replyToInfo = parseSender_(replyToRaw || fromRaw);
  const senderDomain = senderInfo.email.indexOf('@') !== -1 ? '@' + senderInfo.email.split('@')[1].toLowerCase() : '';
  const suggestedReply = (snapItem && snapItem.r) ? snapItem.r : '';

  const replyItem = {
    subject: subject,
    senderEmail: senderInfo.email,
    replyToEmail: replyToInfo.email || senderInfo.email
  };
  const replyWebUrl = buildComposeReplyUrl_(replyItem, suggestedReply);
  const replyMailtoUrl = buildMailtoReplyUrl_(replyItem, suggestedReply);
  const gmailWebUrl = 'https://mail.google.com/mail/u/0/#all/' + threadId;
  const restoreUrl = buildWebAppLink_(webAppUrl, { action: 'restore_inbox', threadId: threadId, token: token });
  const blockUrl = buildWebAppLink_(webAppUrl, {
    action: 'quick_block',
    email: senderInfo.email,
    domain: senderDomain,
    sender: senderInfo.name,
    token: token
  });

  // Renderowanie ostatnich maks. 5 wiadomości w wątku (od najnowszej)
  const recentMessages = messages.slice(Math.max(0, messages.length - 5)).reverse();
  let messagesHtml = '';
  recentMessages.forEach(function (msg, idx) {
    const mFrom = msg.getFrom() || '';
    const mDate = Utilities.formatDate(msg.getDate(), CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm');
    const plain = (msg.getPlainBody() || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 6000);
    const attachments = msg.getAttachments ? msg.getAttachments() : [];
    let attHtml = '';
    if (attachments && attachments.length > 0) {
      const names = attachments.map(function (a) { return escapeHtml_(a.getName()); });
      attHtml =
        '<div style="margin-top:8px;padding:6px 8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:5px;font-size:11.5px;color:#475569;">' +
        '<strong>Załączniki (' + attachments.length + '):</strong> ' + names.join(', ') +
        '</div>';
    }

    messagesHtml +=
      '<div class="card" style="padding:14px 16px;margin-bottom:10px;' + (idx > 0 ? 'border-right-color:#cbd5e1;' : '') + '">' +
      '<div style="font-size:12px;font-weight:600;color:#0f172a;">' + escapeHtml_(mFrom) + '</div>' +
      '<div style="font-size:11px;color:#64748b;margin-top:2px;margin-bottom:10px;">' + escapeHtml_(mDate) + '</div>' +
      '<div style="font-size:13px;color:#1e293b;line-height:1.5;white-space:pre-wrap;word-break:break-word;">' +
      escapeHtml_(plain || '(brak treści tekstowej)') +
      '</div>' +
      attHtml +
      '</div>';
  });

  const aiReplyBox = suggestedReply
    ? '<div class="card" style="padding:12px 14px;background:#f8fbff;border-right-color:#6ba8e5;">' +
      '<div class="eyebrow">Sugerowana odpowiedź AI</div>' +
      '<div style="font-size:12.5px;color:#1e293b;white-space:pre-wrap;line-height:1.45;margin:6px 0 10px 0;">' +
      escapeHtml_(suggestedReply) +
      '</div>' +
      '<a class="btn btn-primary js-reply-link" href="' + escapeHtml_(replyWebUrl) + '" data-mobile-href="' + escapeHtml_(replyMailtoUrl) + '" target="_blank" rel="noopener noreferrer">' +
      '&#8617; Otwórz tę odpowiedź w Gmail</a>' +
      '</div>'
    : '';

  return (
    noticeHtml +
    '<div style="margin-bottom:10px;"><a class="link" target="_top" href="' + escapeHtml_(backUrl) + '">← Wróć do listy raportu</a></div>' +
    '<div class="card" style="padding:14px 16px;">' +
    '<div class="eyebrow">Podgląd wiadomości (' + messages.length + ' w wątku)</div>' +
    '<h2 style="margin-bottom:10px;">' + escapeHtml_(subject) + '</h2>' +
    '<div class="btn-row" style="margin-top:0;">' +
    '<a class="btn btn-primary js-reply-link" href="' + escapeHtml_(replyWebUrl) + '" data-mobile-href="' + escapeHtml_(replyMailtoUrl) + '" target="_blank" rel="noopener noreferrer">&#8617; Odpowiedz</a>' +
    '<a class="btn btn-secondary" target="_top" href="' + escapeHtml_(restoreUrl) + '">&#10515; Przywróć do Inbox</a>' +
    (senderInfo.email
      ? '<a class="btn btn-outline-danger" target="_top" href="' + escapeHtml_(blockUrl) + '">&#8856; Zablokuj nadawcę</a>'
      : '') +
    '<a class="btn btn-ghost" target="_blank" rel="noopener noreferrer" href="' + escapeHtml_(gmailWebUrl) + '">Gmail Web ↗</a>' +
    '</div>' +
    '</div>' +
    aiReplyBox +
    messagesHtml +
    '<script>' +
    '(function(){' +
    '  var isMobile=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||"");' +
    '  if(!isMobile)return;' +
    '  var replyLinks=document.querySelectorAll("a.js-reply-link");' +
    '  for(var j=0;j<replyLinks.length;j++){var r=replyLinks[j].getAttribute("data-mobile-href");if(r){replyLinks[j].setAttribute("href",r);replyLinks[j].removeAttribute("target");}}' +
    '})();' +
    '</script>'
  );
}


// ============================================================================
// MODUŁ PRZESYŁEK DO ODBIORU (GOOGLE SHEETS + MOBILNY WIDOK WEB APP)
// ============================================================================

const PARCEL_SHEET_HEADERS_ = [
  'ID',
  'Status',
  'Kategoria',
  'Lokalizacja / Punkt',
  'Kod odbioru',
  'Nadawca',
  'Zawartość / Zamówienie',
  'Nr przesyłki / zam.',
  'Termin odbioru',
  'Data dodania',
  'Data odbioru',
  'Thread ID'
];

function createEmptyParcelSummary_() {
  return {
    added: [],
    removed: [],
    updated: [],
    activeCount: 0,
    tabUrl: ''
  };
}

function getParcelCategoryMeta_(categoryKey) {
  const key = String(categoryKey || '').toUpperCase().trim();
  for (let i = 0; i < PARCEL_CATEGORIES.length; i++) {
    if (PARCEL_CATEGORIES[i].key === key) {
      return PARCEL_CATEGORIES[i];
    }
  }
  return PARCEL_CATEGORIES[PARCEL_CATEGORIES.length - 1];
}

function getParcelCategoryKeyByTitle_(title) {
  const clean = String(title || '').trim().toLowerCase();
  for (let i = 0; i < PARCEL_CATEGORIES.length; i++) {
    if (PARCEL_CATEGORIES[i].title.toLowerCase() === clean || PARCEL_CATEGORIES[i].key.toLowerCase() === clean) {
      return PARCEL_CATEGORIES[i].key;
    }
  }
  if (clean.indexOf('inpost') !== -1) return 'PACZKOMAT_INPOST';
  if (clean.indexOf('allegro') !== -1) return 'PACZKOMAT_ALLEGRO_ONE';
  if (clean.indexOf('orlen') !== -1) return 'PACZKOMAT_ORLEN';
  if (clean.indexOf('kurier') !== -1) return 'KURIER_BORSUCZA';
  return 'ODBIOR_W_SKLEPIE';
}

/**
 * Szybka heurystyka określająca, czy warto przekazać dłuższy fragment treści maila
 * (CONFIG.PARCEL_BODY_CHARS) do Gemini, aby nie uciąć kodu odbioru ani numeru paczki.
 */
function isLikelyParcelEmail_(subject, fromRaw, rawBody) {
  const hay = [subject || '', fromRaw || '', (rawBody || '').slice(0, 600)].join(' ').toLowerCase();
  return /inpost|paczkomat|allegro\s*one|one\s*box|orlen\s*paczk|dpd|dhl|gls|ups|fedex|pocztex|przesy[łl]k|paczk[aęi]|kod\s*odbioru|gotow[ae]\s*do\s*odbioru|czeka\s*na\s*odbi[óo]r|odebran[ae]|dor[ęe]czon|w\s*dor[ęe]czeniu/i.test(hay);
}

function normalizeTrackingKey_(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

function inferParcelCategoryFromItem_(item) {
  const hay = [
    item && item.subject ? item.subject : '',
    item && item.from ? item.from : '',
    item && item.snippet ? item.snippet : ''
  ].join(' ').toLowerCase();

  if (/allegro\s*one|one\s*box|zielonog[óo]rsk/i.test(hay)) return 'PACZKOMAT_ALLEGRO_ONE';
  if (/orlen\s*paczk|automat\s*orlen/i.test(hay)) return 'PACZKOMAT_ORLEN';
  if (/paczkomat|inpost/i.test(hay)) {
    if (/kurier\s*inpost|dor[ęe]czy\s*kurier/i.test(hay) && !/paczkomat/i.test(hay)) {
      return 'KURIER_BORSUCZA';
    }
    return 'PACZKOMAT_INPOST';
  }
  if (/kurier|dpd|dhl|gls|ups|fedex|pocztex|wydan[ae]\s*do\s*dor[ęe]czenia/i.test(hay)) {
    return 'KURIER_BORSUCZA';
  }
  return 'ODBIOR_W_SKLEPIE';
}

function detectCourierLabel_(text, currentLocation) {
  const rawLoc = String(currentLocation || '').trim();
  if (/^kurier\s+\S+/i.test(rawLoc) && !/^kurier\s+borsucza$/i.test(rawLoc)) {
    return rawLoc;
  }

  const hay = (rawLoc + '\n' + String(text || '')).toLowerCase();
  const carriers = [
    { re: /\bdpd\b/i, label: 'Kurier DPD' },
    { re: /\bdhl\b/i, label: 'Kurier DHL' },
    { re: /\bgls\b/i, label: 'Kurier GLS' },
    { re: /\binpost\b/i, label: 'Kurier InPost' },
    { re: /\bups\b/i, label: 'Kurier UPS' },
    { re: /\bfedex\b/i, label: 'Kurier FedEx' },
    { re: /pocztex/i, label: 'Kurier Pocztex' },
    { re: /allegro\s*one/i, label: 'Kurier Allegro One' },
    { re: /orlen/i, label: 'Kurier Orlen' },
    { re: /amazon/i, label: 'Kurier Amazon' },
    { re: /poczta\s*polska/i, label: 'Kurier Poczta Polska' },
    { re: /\braben\b/i, label: 'Kurier Raben' },
    { re: /\bambrig|ambro/i, label: 'Kurier Ambro Express' }
  ];

  for (let i = 0; i < carriers.length; i++) {
    if (carriers[i].re.test(hay)) {
      return carriers[i].label;
    }
  }

  if (rawLoc && !/^kurier\s+borsucza$/i.test(rawLoc)) {
    return /^kurier\b/i.test(rawLoc) ? rawLoc : 'Kurier ' + rawLoc;
  }
  return 'Kurier';
}

function extractFallbackPickupCode_(text) {
  const s = String(text || '');
  const labeled = s.match(/(?:kod\s*(?:odbioru|pin|do\s*skrytki)|pin)\s*[:#\-]?\s*(\d{4,8})\b/i);
  return labeled ? labeled[1] : '';
}

function extractFallbackTrackingNumber_(text) {
  const s = String(text || '');
  const inpostMatch = s.match(/\b(6\d{23})\b/);
  if (inpostMatch) return inpostMatch[1];
  const allegroMatch = s.match(/\b(A00[A-Z0-9]{7,12})\b/i);
  if (allegroMatch) return allegroMatch[1].toUpperCase();
  const labeled = s.match(/(?:numer\s*(?:przesy[łl]ki|paczki|zam[óo]wienia)|nr\s*(?:przesy[łl]ki|paczki|zam[óo]wienia))\s*[:#\-]?\s*([A-Z0-9\-\/]{6,28})/i);
  return labeled ? labeled[1].trim() : '';
}

/**
 * Normalizuje obiekt `parcel` zwrócony przez Gemini + uzupełnia ewentualne braki regexami.
 */
function normalizeParcelDecision_(rawParcel, item) {
  if (!rawParcel || typeof rawParcel !== 'object') {
    return { event: 'NONE' };
  }
  const event = String(rawParcel.event || 'NONE').toUpperCase().trim();
  const validEvents = ['NONE', 'READY_TO_PICKUP', 'OUT_FOR_DELIVERY', 'PICKED_UP'];
  if (validEvents.indexOf(event) === -1 || event === 'NONE') {
    return { event: 'NONE' };
  }

  const rawCat = String(rawParcel.category || '').toUpperCase().trim();
  const validCats = PARCEL_CATEGORIES.map(function (c) { return c.key; });
  const category = validCats.indexOf(rawCat) !== -1 ? rawCat : inferParcelCategoryFromItem_(item);
  const catMeta = getParcelCategoryMeta_(category);

  const combinedText = [
    item && item.subject ? item.subject : '',
    item && item.from ? item.from : '',
    item && item.snippet ? item.snippet : ''
  ].join('\n');
  const trackingNumber = String(rawParcel.tracking_number || '').trim() || extractFallbackTrackingNumber_(combinedText);
  const pickupCode =
    String(rawParcel.pickup_code || '').trim() ||
    (event === 'READY_TO_PICKUP' || event === 'OUT_FOR_DELIVERY' ? extractFallbackPickupCode_(combinedText) : '');
  let location = String(rawParcel.location || '').trim();
  if (category === 'KURIER_BORSUCZA') {
    location = detectCourierLabel_(combinedText, location);
  } else if (!location) {
    location = catMeta.title;
  }
  const sender = String(rawParcel.sender || '').trim() || (item && item.senderName ? item.senderName : '');
  const contents = String(rawParcel.contents || '').trim();
  const deadline = String(rawParcel.deadline || '').trim();

  return {
    event: event,
    category: category,
    categoryTitle: catMeta.title,
    trackingNumber: truncate_(trackingNumber, 40),
    location: truncate_(location, 90),
    pickupCode: truncate_(pickupCode, 24),
    sender: truncate_(sender, 60),
    contents: truncate_(contents, 100),
    deadline: truncate_(deadline, 40)
  };
}

/**
 * Podłącza (i opcjonalnie tworzy) zakładkę „Przesyłki” w tym samym Arkuszu Google co czarna lista.
 */
function ensureParcelsSheetConnected_(options) {
  const createIfMissing = Boolean(options && options.createIfMissing);
  const baseCtx = ensureBlacklistSheetConnected_({ createIfMissing: createIfMissing });
  if (!baseCtx || !baseCtx.spreadsheet) {
    return null;
  }

  const ss = baseCtx.spreadsheet;
  const tabName = CONFIG.PARCELS_SHEET_NAME || 'Przesyłki';
  let sheet = ss.getSheetByName(tabName);
  let created = false;

  if (!sheet) {
    if (!createIfMissing) {
      return null;
    }
    sheet = ss.insertSheet(tabName);
    created = true;
  }

  initializeParcelsSheetLayout_(sheet);

  const rows = readParcelRows_(sheet);
  const activeCount = rows.filter(function (r) { return isParcelStatusActive_(r.status); }).length;
  const tabUrl = buildSpreadsheetUrl_(baseCtx.sheetId) + '#gid=' + sheet.getSheetId();

  return {
    spreadsheet: ss,
    sheet: sheet,
    sheetId: baseCtx.sheetId,
    tabUrl: tabUrl,
    created: created,
    activeCount: activeCount
  };
}

function initializeParcelsSheetLayout_(sheet) {
  const firstCell = String(sheet.getRange(1, 1).getValue() || '').trim();
  if (firstCell) {
    return;
  }

  sheet.getRange(1, 1, 1, PARCEL_SHEET_HEADERS_.length).setValues([PARCEL_SHEET_HEADERS_]);
  sheet
    .getRange(1, 1, 1, PARCEL_SHEET_HEADERS_.length)
    .setBackground('#f7f2e7')
    .setFontColor('#6d5227')
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 30);
  sheet.setFrozenRows(1);

  const widths = [110, 105, 220, 210, 110, 160, 210, 190, 130, 130, 130, 150];
  widths.forEach(function (w, idx) {
    sheet.setColumnWidth(idx + 1, w);
  });
}

function isParcelStatusActive_(status) {
  const s = String(status || '').trim().toLowerCase();
  return s === 'do odbioru' || s === 'w doręczeniu' || s === 'w doreczeniu';
}

function readParcelRows_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  const values = sheet.getRange(2, 1, lastRow - 1, PARCEL_SHEET_HEADERS_.length).getValues();
  const rows = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const id = String(row[0] || '').trim();
    const status = String(row[1] || '').trim();
    const categoryTitle = String(row[2] || '').trim();
    if (!id && !status && !categoryTitle) continue;

    const catKey = getParcelCategoryKeyByTitle_(categoryTitle);
    const catMeta = getParcelCategoryMeta_(catKey);

    rows.push({
      rowNumber: i + 2,
      id: id || ('ROW-' + (i + 2)),
      status: status || 'Do odbioru',
      category: catKey,
      categoryTitle: categoryTitle || catMeta.title,
      location: String(row[3] || '').trim(),
      pickupCode: String(row[4] || '').trim(),
      sender: String(row[5] || '').trim(),
      contents: String(row[6] || '').trim(),
      trackingNumber: String(row[7] || '').trim(),
      deadline: String(row[8] || '').trim(),
      addedAt: String(row[9] || '').trim(),
      pickedUpAt: String(row[10] || '').trim(),
      threadId: String(row[11] || '').trim()
    });
  }

  return rows;
}

function appendParcelRow_(sheet, rec) {
  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  sheet.getRange(nextRow, 1, 1, PARCEL_SHEET_HEADERS_.length).setValues([[
    rec.id,
    rec.status,
    rec.categoryTitle,
    rec.location || '',
    rec.pickupCode ? "'" + rec.pickupCode : '',
    rec.sender || '',
    rec.contents || '',
    rec.trackingNumber ? "'" + rec.trackingNumber : '',
    rec.deadline || '',
    rec.addedAt || '',
    rec.pickedUpAt || '',
    rec.threadId || ''
  ]]);
  return nextRow;
}

function findMatchingActiveParcelRow_(rows, parcel) {
  const activeRows = rows.filter(function (r) { return isParcelStatusActive_(r.status); });
  const targetTrack = normalizeTrackingKey_(parcel.trackingNumber);

  // 1. Dopasowanie po numerze przesyłki / zamówienia
  if (targetTrack && targetTrack.length >= 5) {
    for (let i = 0; i < activeRows.length; i++) {
      const rowTrack = normalizeTrackingKey_(activeRows[i].trackingNumber);
      if (rowTrack && (rowTrack === targetTrack || rowTrack.indexOf(targetTrack) !== -1 || targetTrack.indexOf(rowTrack) !== -1)) {
        return activeRows[i];
      }
    }
  }

  // 2. Dopasowanie po kodzie odbioru w tej samej kategorii
  const targetCode = String(parcel.pickupCode || '').trim();
  if (targetCode && targetCode.length >= 4) {
    for (let i = 0; i < activeRows.length; i++) {
      if (activeRows[i].category === parcel.category && String(activeRows[i].pickupCode || '').trim() === targetCode) {
        return activeRows[i];
      }
    }
  }

  // 3. Dla PICKED_UP bez numeru przesyłki: jeśli w danej kategorii jest dokładnie 1 otwarta paczka od tego samego nadawcy (lub ogółem 1)
  if (parcel.event === 'PICKED_UP') {
    const sameCat = activeRows.filter(function (r) { return r.category === parcel.category; });
    const targetSender = String(parcel.sender || '').trim().toLowerCase();
    if (targetSender) {
      const sameSender = sameCat.filter(function (r) {
        return r.sender && r.sender.toLowerCase().indexOf(targetSender) !== -1;
      });
      if (sameSender.length === 1) {
        return sameSender[0];
      }
    }
    if (!targetTrack && sameCat.length === 1) {
      return sameCat[0];
    }
  }

  return null;
}

/**
 * Synchronizuje wykryte zdarzenia przesyłkowe z bieżącego przebiegu triage z zakładką „Przesyłki”.
 * Zwraca podsumowanie zmian: { added: [], removed: [], updated: [], activeCount: number, tabUrl: string }.
 */
function syncParcelsFromTriageEntries_(parcelEntries, options) {
  const dryRun = Boolean(options && options.dryRun);
  const runDate = (options && options.runDate) || new Date();
  const summary = createEmptyParcelSummary_();

  const sortedEntries = (parcelEntries || []).slice().sort(function (a, b) {
    const ta = a && a.item && a.item.date ? a.item.date.getTime() : 0;
    const tb = b && b.item && b.item.date ? b.item.date.getTime() : 0;
    return ta - tb;
  });

  const lock =
    typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function'
      ? LockService.getScriptLock()
      : null;
  if (lock) lock.tryLock(8000);
  try {
    const needSheetCreate = !dryRun && sortedEntries.length > 0;
    const ctx = ensureParcelsSheetConnected_({ createIfMissing: needSheetCreate });
    if (!ctx || !ctx.sheet) {
      // Brak zakładki w dryRun lub brak przesyłek
      sortedEntries.forEach(function (entry) {
        if (!entry || !entry.parcel) return;
        if (entry.parcel.event === 'READY_TO_PICKUP' || entry.parcel.event === 'OUT_FOR_DELIVERY') {
          summary.added.push(entry.parcel);
        } else if (entry.parcel.event === 'PICKED_UP') {
          summary.removed.push(entry.parcel);
        }
      });
      summary.activeCount = summary.added.length;
      return summary;
    }

    summary.tabUrl = ctx.tabUrl;
    const rows = readParcelRows_(ctx.sheet);
    const nowStamp = Utilities.formatDate(runDate, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
    let seq = 1;

    sortedEntries.forEach(function (entry) {
      const p = entry && entry.parcel;
      const it = entry && entry.item;
      if (!p || p.event === 'NONE') return;

      const msgStamp = it && it.date
        ? Utilities.formatDate(it.date, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm')
        : nowStamp;

      if (p.event === 'READY_TO_PICKUP' || p.event === 'OUT_FOR_DELIVERY') {
        const targetStatus = p.event === 'OUT_FOR_DELIVERY' ? 'W doręczeniu' : 'Do odbioru';
        const existing = findMatchingActiveParcelRow_(rows, p);

        if (existing) {
          // Aktualizuj istniejący wpis (np. przypomnienie lub przejście W doręczeniu -> Do odbioru) bez duplikatu
          existing.status = targetStatus;
          if (p.location && (!existing.location || existing.location === existing.categoryTitle)) existing.location = p.location;
          if (p.pickupCode && !existing.pickupCode) existing.pickupCode = p.pickupCode;
          if (p.sender && !existing.sender) existing.sender = p.sender;
          if (p.contents && !existing.contents) existing.contents = p.contents;
          if (p.trackingNumber && !existing.trackingNumber) existing.trackingNumber = p.trackingNumber;
          if (p.deadline) existing.deadline = p.deadline;
          if (it && it.threadId) existing.threadId = it.threadId;

          if (!dryRun && existing.rowNumber) {
            ctx.sheet.getRange(existing.rowNumber, 2, 1, 11).setValues([[
              existing.status,
              existing.categoryTitle,
              existing.location,
              existing.pickupCode ? "'" + existing.pickupCode : '',
              existing.sender,
              existing.contents,
              existing.trackingNumber ? "'" + existing.trackingNumber : '',
              existing.deadline,
              existing.addedAt,
              existing.pickedUpAt,
              existing.threadId
            ]]);
          }
          summary.updated.push(existing);
        } else {
          const newId =
            'P-' +
            Utilities.formatDate(runDate, CONFIG.TIMEZONE, 'yyyyMMdd-HHmm') +
            '-' +
            String(seq++).padStart(2, '0');
          const rec = {
            rowNumber: null,
            id: newId,
            status: targetStatus,
            category: p.category,
            categoryTitle: p.categoryTitle,
            location: p.location,
            pickupCode: p.pickupCode,
            sender: p.sender,
            contents: p.contents,
            trackingNumber: p.trackingNumber,
            deadline: p.deadline,
            addedAt: msgStamp,
            pickedUpAt: '',
            threadId: it && it.threadId ? it.threadId : ''
          };

          if (!dryRun) {
            rec.rowNumber = appendParcelRow_(ctx.sheet, rec);
          }
          rows.push(rec);
          summary.added.push(rec);
        }
      } else if (p.event === 'PICKED_UP') {
        const matched = findMatchingActiveParcelRow_(rows, p);
        if (matched) {
          matched.status = 'Odebrana';
          matched.pickedUpAt = msgStamp;
          if (!dryRun && matched.rowNumber) {
            ctx.sheet.getRange(matched.rowNumber, 2).setValue('Odebrana');
            ctx.sheet.getRange(matched.rowNumber, 11).setValue(msgStamp);
          }
          summary.removed.push(matched);
        } else {
          // Przyszedł mail o odbiorze paczki, której nie było jeszcze w arkuszu — pokaż w sekcji usuniętych dla przejrzystości
          summary.removed.push({
            id: '',
            status: 'Odebrana',
            category: p.category,
            categoryTitle: p.categoryTitle,
            location: p.location,
            pickupCode: p.pickupCode,
            sender: p.sender,
            contents: p.contents,
            trackingNumber: p.trackingNumber,
            deadline: '',
            addedAt: '',
            pickedUpAt: msgStamp,
            threadId: it && it.threadId ? it.threadId : ''
          });
        }
      }
    });

    summary.activeCount = rows.filter(function (r) { return isParcelStatusActive_(r.status); }).length;
    return summary;
  } catch (err) {
    Logger.log('Ostrzeżenie: błąd synchronizacji modułu Przesyłki: %s', err.message);
    return summary;
  } finally {
    if (lock) lock.releaseLock();
  }
}

function getActiveParcelCountSafe_() {
  try {
    const ctx = ensureParcelsSheetConnected_({ createIfMissing: false });
    return ctx ? ctx.activeCount : 0;
  } catch (e) {
    return 0;
  }
}

function markParcelStatusById_(parcelId, targetStatus) {
  const lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    const ctx = ensureParcelsSheetConnected_({ createIfMissing: false });
    if (!ctx || !ctx.sheet) return { ok: false };
    const rows = readParcelRows_(ctx.sheet);
    const nowStamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].id === parcelId) {
        ctx.sheet.getRange(rows[i].rowNumber, 2).setValue(targetStatus);
        ctx.sheet.getRange(rows[i].rowNumber, 11).setValue(targetStatus === 'Odebrana' ? nowStamp : '');
        const label = [rows[i].categoryTitle, rows[i].sender || rows[i].location || rows[i].trackingNumber]
          .filter(Boolean)
          .join(' — ');
        return { ok: true, label: label };
      }
    }
    return { ok: false };
  } finally {
    lock.releaseLock();
  }
}

function addManualParcelEntry_(data) {
  const lock = LockService.getScriptLock();
  lock.tryLock(5000);
  try {
    const ctx = ensureParcelsSheetConnected_({ createIfMissing: true });
    if (!ctx || !ctx.sheet) {
      return { ok: false, error: 'Nie udało się podłączyć Arkusza Google.' };
    }
    const catMeta = getParcelCategoryMeta_(data.category);
    const now = new Date();
    const nowStamp = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm');
    const id = 'M-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');
    const rec = {
      id: id,
      status: catMeta.key === 'KURIER_BORSUCZA' ? 'W doręczeniu' : 'Do odbioru',
      category: catMeta.key,
      categoryTitle: catMeta.title,
      location: truncate_(String(data.location || '').trim() || catMeta.title, 90),
      pickupCode: truncate_(String(data.pickupCode || '').trim(), 24),
      sender: truncate_(String(data.sender || '').trim(), 60),
      contents: truncate_(String(data.contents || '').trim(), 100),
      trackingNumber: truncate_(String(data.trackingNumber || '').trim(), 40),
      deadline: truncate_(String(data.deadline || '').trim(), 40),
      addedAt: nowStamp,
      pickedUpAt: '',
      threadId: ''
    };
    appendParcelRow_(ctx.sheet, rec);
    return {
      ok: true,
      label: catMeta.title + (rec.sender ? ' — ' + rec.sender : '') + (rec.pickupCode ? ' (kod: ' + rec.pickupCode + ')' : '')
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Renderuje zwięzłą kartę „Przesyłki do odbioru” w mailu raportu Gmail AI Triage:
 * pokazuje przycisk do mobilnej listy przesyłek (Web App) + podsumowanie dodanych i usuniętych paczek.
 */
function renderParcelSummaryCardHtml_(parcelSummary, parcelsWebUrl, sheetUrl) {
  if (!CONFIG.PARCELS_ENABLED || !parcelSummary) {
    return '';
  }
  const added = parcelSummary.added || [];
  const removed = parcelSummary.removed || [];
  const activeCount = Number(parcelSummary.activeCount) || 0;

  if (activeCount === 0 && added.length === 0 && removed.length === 0) {
    return '';
  }

  const targetUrl = parcelsWebUrl || parcelSummary.tabUrl || sheetUrl || '';
  const sheetLinkUrl = parcelSummary.tabUrl || sheetUrl || '';

  let changesHtml = '';
  if (added.length > 0) {
    let addedRows = '';
    added.forEach(function (p) {
      const showLoc = p.location && p.location.toLowerCase() !== String(p.categoryTitle || '').toLowerCase();
      const details = [
        showLoc ? '<strong>' + escapeHtml_(p.location) + '</strong>' : '',
        p.pickupCode ? '<strong>kod: ' + escapeHtml_(p.pickupCode) + '</strong>' : '',
        p.sender ? escapeHtml_(p.sender) : '',
        p.contents ? escapeHtml_(p.contents) : '',
        p.deadline ? '(' + escapeHtml_(p.deadline) + ')' : ''
      ].filter(Boolean).join(' · ');
      addedRows +=
        '<div style="font-size:11.5px;color:#166534;margin-top:3px;line-height:1.35;">' +
        '<strong>+ ' + escapeHtml_(p.categoryTitle) + '</strong>' +
        (details ? ' — ' + details : '') +
        '</div>';
    });
    changesHtml +=
      '<div style="margin-top:8px;padding:7px 10px;background:#f0fdf4;border-right:3px solid #22c55e;border-radius:4px;">' +
      '<div style="font-size:10.5px;font-weight:700;color:#166534;text-transform:uppercase;letter-spacing:0.3px;">Dodano do listy (' + added.length + ')</div>' +
      addedRows +
      '</div>';
  }

  if (removed.length > 0) {
    let removedRows = '';
    removed.forEach(function (p) {
      const showLoc = p.location && p.location.toLowerCase() !== String(p.categoryTitle || '').toLowerCase();
      const details = [
        showLoc ? escapeHtml_(p.location) : '',
        p.sender ? escapeHtml_(p.sender) : '',
        p.contents ? escapeHtml_(p.contents) : '',
        p.trackingNumber ? '#' + escapeHtml_(p.trackingNumber) : ''
      ].filter(Boolean).join(' · ');
      removedRows +=
        '<div style="font-size:11.5px;color:#475569;margin-top:3px;line-height:1.35;">' +
        '<span style="text-decoration:line-through;">' + escapeHtml_(p.categoryTitle) + '</span>' +
        (details ? ' — ' + details : '') +
        '</div>';
    });
    changesHtml +=
      '<div style="margin-top:6px;padding:7px 10px;background:#f8fafc;border-right:3px solid #94a3b8;border-radius:4px;">' +
      '<div style="font-size:10.5px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.3px;">Usunięto / odebrane (' + removed.length + ')</div>' +
      removedRows +
      '</div>';
  }

  return (
    '<div style="margin:6px 4px 12px 4px;padding:12px 14px;background:#fdfcf8;border:1px solid #ebe2cf;border-right:4px solid #cfb78a;border-radius:6px;">' +
    '<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td valign="middle">' +
    '<div style="font-size:13px;font-weight:700;color:#6d5227;">Przesyłki do odbioru: ' + activeCount + '</div>' +
    '<div style="font-size:11px;color:#8a6d3b;margin-top:2px;">Maile przesyłkowe zostały automatycznie zarchiwizowane i zsynchronizowane z listą.</div>' +
    '</td>' +
    '<td align="right" valign="middle" style="white-space:nowrap;padding-left:10px;">' +
    (targetUrl
      ? '<a href="' + escapeHtml_(targetUrl) + '" target="_blank" rel="noopener noreferrer" ' +
        'style="display:inline-block;background:#6d5227;color:#ffffff;font-size:11.5px;font-weight:600;padding:7px 12px;border-radius:5px;text-decoration:none;">' +
        'Lista przesyłek &#8594;</a>'
      : '') +
    '</td>' +
    '</tr></table>' +
    changesHtml +
    (sheetLinkUrl
      ? '<div style="margin-top:8px;font-size:10.5px;color:#64748b;">' +
        '<a href="' + escapeHtml_(sheetLinkUrl) + '" target="_blank" rel="noopener noreferrer" style="color:#6d5227;text-decoration:none;font-weight:600;">Otwórz zakładkę „Przesyłki” w Google Sheets ↗</a>' +
        '</div>'
      : '') +
    '</div>'
  );
}

/**
 * Mobilny widok listy przesyłek do odbioru w Web App (`action=parcels`),
 * pogrupowany w 5 zdefiniowanych kategorii z 1-klik przyciskiem „✓ Odebrano” i kopiowaniem kodu.
 */
function renderParcelsPageBody_(webAppUrl, token, noticeHtml) {
  const latestReportUrl = buildWebAppLink_(webAppUrl, { action: 'bulk', token: token });
  const manageUrl = buildWebAppLink_(webAppUrl, { action: 'manage', token: token });
  const refreshUrl = buildWebAppLink_(webAppUrl, { action: 'parcels', token: token });

  let ctx = null;
  let allRows = [];
  try {
    ctx = ensureParcelsSheetConnected_({ createIfMissing: true });
    if (ctx && ctx.sheet) {
      allRows = readParcelRows_(ctx.sheet);
    }
  } catch (err) {
    noticeHtml += '<div class="alert alert-err">Błąd odczytu zakładki Przesyłki: ' + escapeHtml_(err.message) + '</div>';
  }

  const activeRows = allRows.filter(function (r) { return isParcelStatusActive_(r.status); });
  const pickedRows = allRows.filter(function (r) { return !isParcelStatusActive_(r.status); }).slice(-10).reverse();

  const grouped = {};
  PARCEL_CATEGORIES.forEach(function (c) { grouped[c.key] = []; });
  activeRows.forEach(function (r) {
    if (!grouped[r.category]) grouped[r.category] = [];
    grouped[r.category].push(r);
  });

  let categoriesHtml = '';
  if (activeRows.length === 0) {
    categoriesHtml =
      '<div class="card" style="border-right-color:#4fa874;text-align:center;padding:22px 16px;">' +
      '<h3 style="margin-top:0;color:#1b5e38;">Brak przesyłek do odbioru</h3>' +
      '<p class="muted" style="margin-bottom:0;">Wszystkie paczki zostały odebrane. Nowe pojawią się automatycznie po kolejnym skanowaniu Gmail AI Triage.</p>' +
      '</div>';
  } else {
    PARCEL_CATEGORIES.forEach(function (cat) {
      const list = grouped[cat.key] || [];
      if (list.length === 0) return;

      let itemsHtml = '';
      list.forEach(function (p, idx) {
        const pickedUrl = buildWebAppLink_(webAppUrl, {
          action: 'parcel_picked_up',
          pid: p.id,
          token: token
        });
        const gmailUrl = p.threadId ? 'https://mail.google.com/mail/u/0/#all/' + p.threadId : '';
        const viewUrl = p.threadId
          ? buildWebAppLink_(webAppUrl, { action: 'view', tid: p.threadId, token: token })
          : '';
        const borderBottom = idx < list.length - 1 ? 'border-bottom:1px solid #eef2f6;' : '';
        const statusPill = p.status === 'W doręczeniu'
          ? '<span class="pill" style="background:#e0f2fe;color:#075985;margin-left:6px;">W doręczeniu</span>'
          : '';

        itemsHtml +=
          '<div style="padding:11px 12px;' + borderBottom + 'display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">' +
          '<div style="flex:1;min-width:0;">' +
          '<div style="font-size:13px;font-weight:700;color:#0f172a;line-height:1.35;">' +
          escapeHtml_(p.location || cat.title) +
          statusPill +
          '</div>' +
          (p.pickupCode
            ? '<div style="margin-top:5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<span style="display:inline-block;background:#fef9c3;color:#854d0e;border:1px solid #fde047;font-size:13px;font-weight:700;padding:2px 8px;border-radius:5px;letter-spacing:0.6px;">Kod: ' +
              escapeHtml_(p.pickupCode) +
              '</span>' +
              '<button type="button" onclick="copyCode(this, \'' + escapeHtml_(p.pickupCode) + '\')" class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:11px;">Kopiuj</button>' +
              '</div>'
            : '') +
          '<div style="font-size:12px;color:#334155;margin-top:5px;line-height:1.4;">' +
          (p.sender ? '<strong>Nadawca:</strong> ' + escapeHtml_(p.sender) : '') +
          (p.sender && p.contents ? ' &nbsp;·&nbsp; ' : '') +
          (p.contents ? escapeHtml_(p.contents) : '') +
          '</div>' +
          '<div style="font-size:11px;color:#64748b;margin-top:3px;line-height:1.35;">' +
          [
            p.trackingNumber ? 'Nr: <code>' + escapeHtml_(p.trackingNumber) + '</code>' : '',
            p.deadline ? 'Termin: <strong>' + escapeHtml_(p.deadline) + '</strong>' : '',
            p.addedAt ? 'Dodano: ' + escapeHtml_(p.addedAt) : ''
          ].filter(Boolean).join(' &nbsp;·&nbsp; ') +
          '</div>' +
          (gmailUrl
            ? '<div style="margin-top:5px;"><a class="link js-open-link" style="font-size:11.5px;" href="' + escapeHtml_(gmailUrl) + '" data-mobile-href="' + escapeHtml_(viewUrl) + '" target="_blank" rel="noopener noreferrer">Otwórz maila ↗</a></div>'
            : '') +
          '</div>' +
          '<div style="flex-shrink:0;">' +
          '<a class="btn btn-sm btn-primary" target="_top" href="' + escapeHtml_(pickedUrl) + '" style="background:#edf7f1;color:#1b5e38;border-color:#b7e4c7;padding:8px 11px;">&#10003; Odebrano</a>' +
          '</div>' +
          '</div>';
      });

      categoriesHtml +=
        '<div style="border:1px solid #e6e9ef;border-right:4px solid ' + cat.border + ';border-radius:7px;overflow:hidden;margin-bottom:12px;background:#fff;">' +
        '<div style="background:' + cat.badgeBg + ';color:' + cat.badgeColor + ';padding:8px 12px;font-size:13px;font-weight:700;display:flex;justify-content:space-between;align-items:center;">' +
        '<span>' + escapeHtml_(cat.title) + '</span>' +
        '<span style="background:rgba(255,255,255,0.75);padding:1px 8px;border-radius:10px;font-size:11px;">' + list.length + '</span>' +
        '</div>' +
        itemsHtml +
        '</div>';
    });
  }

  // Opcje kategorii do formularza ręcznego dodania
  let catOptionsHtml = '';
  PARCEL_CATEGORIES.forEach(function (cat) {
    catOptionsHtml += '<option value="' + escapeHtml_(cat.key) + '">' + escapeHtml_(cat.title) + '</option>';
  });

  // Ostatnio odebrane
  let pickedHtml = '';
  if (pickedRows.length > 0) {
    let pickedList = '';
    pickedRows.forEach(function (p) {
      const restoreUrl = buildWebAppLink_(webAppUrl, {
        action: 'parcel_restore',
        pid: p.id,
        token: token
      });
      pickedList +=
        '<tr>' +
        '<td><strong>' + escapeHtml_(p.categoryTitle) + '</strong><br><span class="muted">' +
        escapeHtml_([p.sender, p.contents, p.trackingNumber].filter(Boolean).join(' · ') || p.location) +
        '</span></td>' +
        '<td class="muted" style="white-space:nowrap;">' + escapeHtml_(p.pickedUpAt || '') + '</td>' +
        '<td style="text-align:right;white-space:nowrap;"><a class="btn btn-sm btn-ghost" target="_top" href="' + escapeHtml_(restoreUrl) + '">Cofnij</a></td>' +
        '</tr>';
    });
    pickedHtml =
      '<details class="card" style="padding:12px 16px;border-right-color:#cbd5e1;">' +
      '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:#475569;">Ostatnio odebrane (' + pickedRows.length + ')</summary>' +
      '<table style="margin-top:10px;"><tbody>' + pickedList + '</tbody></table>' +
      '</details>';
  }

  return (
    noticeHtml +
    '<div style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">' +
    '<a class="link" target="_top" href="' + escapeHtml_(latestReportUrl) + '">← Aktualny raport triage</a>' +
    '<div style="display:flex;gap:10px;align-items:center;">' +
    (ctx && ctx.tabUrl
      ? '<a class="link" target="_blank" rel="noopener noreferrer" href="' + escapeHtml_(ctx.tabUrl) + '">Arkusz Google (Przesyłki) ↗</a>'
      : '') +
    '<a class="link" target="_top" href="' + escapeHtml_(manageUrl) + '">Czarna lista</a>' +
    '</div>' +
    '</div>' +
    '<div class="card" style="padding:14px 16px;margin-bottom:12px;border-right-color:#cfb78a;">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
    '<div>' +
    '<div class="eyebrow">Gmail AI Triage · Lista odbioru</div>' +
    '<h2 style="margin-bottom:2px;">Przesyłki do odbioru (' + activeRows.length + ')</h2>' +
    '<p class="muted" style="margin:0;">Automatycznie aktualizowane z Gmaila (InPost, Allegro One, Orlen, Kurier, Sklep). Kliknij <strong>&#10003; Odebrano</strong> po odbiorze.</p>' +
    '</div>' +
    '<a target="_top" href="' + escapeHtml_(refreshUrl) + '" class="btn btn-sm btn-secondary">&#8635; Odśwież</a>' +
    '</div>' +
    '</div>' +
    categoriesHtml +
    '<details class="card" style="padding:12px 16px;border-right-color:#6ba8e5;">' +
    '<summary style="cursor:pointer;font-size:13px;font-weight:700;color:#1a4d86;">+ Dodaj przesyłkę ręcznie (np. tylko z SMS)</summary>' +
    '<form method="get" target="_top" action="' + escapeHtml_(webAppUrl) + '" style="margin-top:12px;display:grid;gap:8px;">' +
    '<input type="hidden" name="action" value="parcel_add">' +
    '<input type="hidden" name="token" value="' + escapeHtml_(token) + '">' +
    '<select name="category" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;background:#fff;">' + catOptionsHtml + '</select>' +
    '<input type="text" name="location" placeholder="Lokalizacja / punkt lub rodzaj kuriera (np. Kurier DPD)" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<input type="text" name="pickup_code" placeholder="Kod odbioru / PIN" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<input type="text" name="sender" placeholder="Nadawca / Sklep" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<input type="text" name="contents" placeholder="Co jest w paczce (opcjonalnie)" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<input type="text" name="tracking" placeholder="Nr przesyłki / zamówienia (opcjonalnie)" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<input type="text" name="deadline" placeholder="Termin odbioru, np. do 28.12 18:00 (opcjonalnie)" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:5px;font-size:13px;">' +
    '<button type="submit" class="btn btn-primary">+ Zapisz na liście</button>' +
    '</form>' +
    '</details>' +
    pickedHtml +
    '<script>' +
    'function copyCode(btn, code){' +
    '  if(navigator.clipboard && navigator.clipboard.writeText){' +
    '    navigator.clipboard.writeText(code).then(function(){btn.textContent="Skopiowano!";setTimeout(function(){btn.textContent="Kopiuj";},1500);});' +
    '  }' +
    '}' +
    '(function(){' +
    '  var isMobile=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||"");' +
    '  if(!isMobile)return;' +
    '  var openLinks=document.querySelectorAll("a.js-open-link");' +
    '  for(var i=0;i<openLinks.length;i++){var m=openLinks[i].getAttribute("data-mobile-href");if(m){openLinks[i].setAttribute("href",m);openLinks[i].setAttribute("target","_top");}}' +
    '})();' +
    '</script>'
  );
}
