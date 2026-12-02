/**
 * ============================================================================
 * Gmail AI Triage — Inbox Zero + 3-poziomowy raport tabelaryczny (Gemini API)
 * ============================================================================
 *
 * Opis:
 *   Skrypt Google Apps Script wykorzystujący Google Gemini API (Interactions API)
 *   do automatycznego porządkowania skrzynki Gmail codziennie o godz.
 *   9:00 oraz 15:00 (strefa Europe/Warsaw).
 *
 *   Zasada działania (Inbox Zero — tylko dzisiejsze nieprzetworzone maile):
 *     1. Skanuje wszystkie nieprzetworzone maile z DZISIAJ (zarówno będące
 *        jeszcze w Odebranych, jak i automatycznie zarchiwizowane filtrem Gmail).
 *     2. Automatycznie archiwizuje wszystkie pozostałe w Odebranych maile
 *        (poza własnymi raportami `[Gmail AI Triage]`).
 *     3. Jeśli nie ma żadnych nowych, nieprzetworzonych maili z dzisiaj —
 *        NIE wysyła raportu.
 *     4. Klasyfikuje każdą wiadomość przez Gemini AI do jednej z 3 sekcji:
 *        - ISTOTNE WIADOMOŚCI (wyraźnie wyróżnione na samej górze raportu)
 *        - WARTO ZOBACZYĆ (część środkowa)
 *        - ZARCHIWIZOWANE POZOSTAŁE SPRAWY (część dolna)
 *     5. Wysyła maksymalnie skondensowany, profesjonalny raport HTML w formie
 *        czytelnych tabel z 1-2 zdaniowym podsumowaniem oraz małymi przyciskami
 *        otwierającymi dany mail lub okno odpowiedzi w nowej karcie.
 *
 * Bezpieczeństwo:
 *   - Klucz GEMINI_API_KEY przechowywany wyłącznie w Script Properties.
 *   - `store: false` w Gemini Interactions API (brak zapisu treści maili w Google).
 *   - Automatyczny retry + fallback modeli przy błędach HTTP 503 / 429:
 *     gemini-3.8-flash -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite.
 *   - Fail-safe: w razie całkowitej awarii API wiadomości nie są oznaczane
 *     jako przetworzone i zostaną ocenione przy kolejnym uruchomieniu.
 *
 * Autor:    Roman Pindela (roman.pindela@gmail.com)
 * Wersja:   2.1.0
 * Licencja: MIT
 */

// ============================================================================
// KONFIGURACJA UŻYTKOWNIKA
// ============================================================================

const CONFIG = {
  // Lista modeli Gemini API w kolejności priorytetu (automatyczny fallback przy HTTP 503 / 429)
  GEMINI_MODELS: [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite'
  ],
  GEMINI_API_URL: 'https://generativelanguage.googleapis.com/v1beta/interactions',
  GEMINI_API_REVISION: '2026-05-20',
  RETRY_ATTEMPTS_PER_MODEL: 2,
  RETRY_BASE_DELAY_MS: 2000,

  // Godziny codziennego uruchamiania (strefa Europe/Warsaw): 9:00 i 15:00
  SCHEDULE_HOURS: [9, 15],
  TIMEZONE: 'Europe/Warsaw',

  // Adres odbiorcy raportu (puste '' = aktualny właściciel konta Gmail)
  SUMMARY_RECIPIENT: '',
  SUMMARY_SUBJECT_PREFIX: '[Gmail AI Triage]',

  // Jeśli nie ma nowych nieprzetworzonych maili z dzisiaj -> NIE wysyłaj raportu
  SEND_EMPTY_SUMMARY: false,

  // Automatyczna archiwizacja WSZYSTKICH maili z Odebranych (poza własnymi raportami)
  AUTO_ARCHIVE_ALL_INBOX: true,

  // Czy pomijać maile oznaczone gwiazdką przy archiwizacji? (false = archiwizuje wszystkie)
  SKIP_STARRED: false,

  // Czy oznaczać zarchiwizowane wiadomości jako przeczytane? (false = zachowuje stan)
  MARK_ARCHIVED_AS_READ: false,

  // Zakres analizy pojedynczego uruchomienia (tylko maile z DZISIAJ wg TIMEZONE)
  ONLY_TODAY: true,
  MAX_THREADS_PER_RUN: 50,      // Maks. liczba wątków na 1 uruchomienie
  BATCH_SIZE: 10,               // Ile maili wysyłać w 1 zapytaniu do Gemini
  MAX_BODY_CHARS: 900,          // Ile znaków treści maila przekazywać do oceny AI

  // Etykiety Gmail tworzone automatycznie przez skrypt
  LABELS: {
    PARENT: 'AI-Triage',
    IMPORTANT: 'AI-Triage/Istotne',
    WORTH_CHECKING: 'AI-Triage/Warto-zobaczyc',
    OTHER: 'AI-Triage/Pozostale'
  },

  // Lista VIP — nadawcy (fragment adresu email lub domena), którzy ZAWSZE trafiają
  // do sekcji ISTOTNE WIADOMOŚCI (nawet jeśli AI uznałoby inaczej)
  VIP_SENDERS: [
    // Przykład: 'aneta.pindela@gmail.com',
    // Przykład: 'przedszkole',
    // Przykład: '@gov.pl',
    // Przykład: '@epuap.gov.pl'
  ],

  // Dodatkowe słowa-wskazówki dla sekcji ISTOTNE WIADOMOŚCI
  IMPORTANT_HINTS: [
    'przedszkole',
    'Aneta',
    'Adrianna',
    'Maja',
    'rodzina',
    'urząd',
    'ePUAP',
    'mObywatel',
    'ZUS',
    'US',
    'bank',
    'przelew',
    'faktura',
    'współpraca',
    'umowa',
    'lekarz',
    'wyniki badań',
    'szkoła'
  ]
};

const PROP_KEYS = {
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  PROCESSED_MAP: 'GMAIL_AI_TRIAGE_PROCESSED_V2'
};

// ============================================================================
// GŁÓWNE FUNKCJE URUCHOMIENIOWE
// ============================================================================

/**
 * Główna funkcja uruchamiana przez wyzwalacze czasowe (9:00 i 15:00).
 * Archiwizuje wszystkie maile w Odebranych, ocenia dzisiejsze nieprzetworzone
 * wiadomości i wysyła 3-sekcyjny raport HTML (tylko gdy są nowe maile).
 */
function runGmailAiTriage() {
  executeTriage_({ dryRun: false });
}

/**
 * BEZPIECZNY TRYB TESTOWY (Dry Run):
 * Klasyfikuje dzisiejsze nieprzetworzone maile przez Gemini AI i wysyła podgląd
 * raportu HTML na skrzynkę, ale NIE archiwizuje wiadomości i NIE zapisuje stanu.
 */
function testDryRun() {
  executeTriage_({ dryRun: true });
}

/**
 * Usuwa WSZYSTKIE poprzednie wyzwalacze w projekcie i tworzy 2 nowe codzienne
 * wyzwalacze czasowe: 9:00 oraz 15:00 (Europe/Warsaw).
 */
function setupTriggers() {
  const handlerName = 'runGmailAiTriage';
  const existing = ScriptApp.getProjectTriggers();

  let removed = 0;
  existing.forEach(function (trigger) {
    ScriptApp.deleteTrigger(trigger);
    removed++;
  });

  CONFIG.SCHEDULE_HOURS.forEach(function (hour) {
    ScriptApp.newTrigger(handlerName)
      .timeBased()
      .everyDays(1)
      .atHour(hour)
      .nearMinute(0)
      .inTimezone(CONFIG.TIMEZONE)
      .create();
  });

  Logger.log(
    'Usunięto poprzednich wyzwalaczy: %s. Utworzono nowe wyzwalacze dla %s: codziennie o %s (%s).',
    removed,
    handlerName,
    CONFIG.SCHEDULE_HOURS.map(function (h) { return String(h).padStart(2, '0') + ':00'; }).join(', '),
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
    if (trigger.getHandlerFunction() === 'runGmailAiTriage') {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  Logger.log('Usunięto wyzwalaczy: %s.', removed);
}

/**
 * Czyści pamięć przetworzonych wiadomości (przydatne podczas testów).
 */
function resetProcessedHistory() {
  PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PROCESSED_MAP);
  Logger.log('Wyczyszczono historię przetworzonych wiadomości.');
}

// ============================================================================
// LOGIKA GŁÓWNA TRIAGE (INBOX ZERO + 3 SEKCJE)
// ============================================================================

/**
 * Wewnętrzny silnik wykonujący pełny przebieg analizy.
 * @param {{ dryRun: boolean }} options
 */
function executeTriage_(options) {
  const dryRun = Boolean(options && options.dryRun);
  const startTime = new Date();
  const apiKey = getGeminiApiKey_();

  Logger.log('=== Start Gmail AI Triage v2.1 (dryRun=%s) ===', dryRun);

  const labels = dryRun ? null : ensureLabelsExist_();
  const processedMap = loadProcessedMap_();

  // 0. Automatyczna archiwizacja wszystkich pozostałych maili z Odebranych (poza własnymi raportami)
  if (!dryRun && CONFIG.AUTO_ARCHIVE_ALL_INBOX) {
    archiveAllInboxThreads_();
  }

  // 1. Pobierz wyłącznie dzisiejsze, nieprzetworzone jeszcze wiadomości (zarówno z Inbox, jak i zarchiwizowane)
  const candidates = fetchTodaysUnprocessedThreads_(processedMap, startTime);
  Logger.log('Znaleziono dzisiejszych nieprzetworzonych wątków do oceny: %s', candidates.length);

  if (candidates.length === 0) {
    Logger.log('Brak nieprzetworzonych maili z dzisiaj — raport nie jest wysyłany. Koniec.');
    return;
  }

  const importantItems = [];
  const worthCheckingItems = [];
  const otherItems = [];
  let lastUsedModel = CONFIG.GEMINI_MODELS[0];

  // 1. Klasyfikacja paczkami przez Gemini AI (z retry + fallback modeli przy 503/429)
  for (let i = 0; i < candidates.length; i += CONFIG.BATCH_SIZE) {
    const batch = candidates.slice(i, i + CONFIG.BATCH_SIZE);
    const batchResult = classifyBatchWithGemini_(batch, apiKey);
    const decisions = batchResult.decisions || {};
    if (batchResult.modelUsed) {
      lastUsedModel = batchResult.modelUsed;
    }

    batch.forEach(function (item) {
      const isVip = isVipSender_(item.from);
      const decision = decisions[item.threadId];

      // Fail-safe: jeśli API zawiodło i nie ma decyzji, NIE archiwizuj maila
      if (!decision) {
        importantItems.push({
          item: item,
          tier: 'IMPORTANT',
          category: isVip ? 'VIP' : 'Błąd API (zostaje w Inbox)',
          summary: 'Chwilowy brak odpowiedzi AI — wiadomość pozostawiona w Odebranych do ponownej oceny.',
          skipArchive: true
        });
        return;
      }

      // Nadawcy VIP zawsze wymuszają najwyższą sekcję ISTOTNE WIADOMOŚCI
      const tier = isVip ? 'IMPORTANT' : normalizeTier_(decision.tier);
      const entry = {
        item: item,
        tier: tier,
        category: decision.category || defaultCategoryForTier_(tier),
        summary: decision.summary || item.subject,
        skipArchive: false
      };

      if (tier === 'IMPORTANT') {
        importantItems.push(entry);
      } else if (tier === 'WORTH_CHECKING') {
        worthCheckingItems.push(entry);
      } else {
        otherItems.push(entry);
      }
    });
  }

  // 2. Archiwizacja WSZYSTKICH poprawnie ocenionych maili + etykiety (poza dryRun)
  let archivedCount = 0;
  if (!dryRun) {
    const allEntries = importantItems.concat(worthCheckingItems, otherItems);
    allEntries.forEach(function (entry) {
      if (entry.skipArchive) {
        return; // Fail-safe przy awarii API
      }
      try {
        const thread = entry.item.thread;
        if (entry.tier === 'IMPORTANT') {
          thread.addLabel(labels.important);
        } else if (entry.tier === 'WORTH_CHECKING') {
          thread.addLabel(labels.worthChecking);
        } else {
          thread.addLabel(labels.other);
        }

        if (CONFIG.MARK_ARCHIVED_AS_READ) {
          thread.markRead();
        }
        thread.moveToArchive();
        processedMap[entry.item.threadId] = entry.item.lastMessageId;
        archivedCount++;
      } catch (err) {
        Logger.log('Błąd archiwizacji wątku %s: %s', entry.item.threadId, err.message);
      }
    });

    saveProcessedMap_(processedMap);
  }

  // 3. Wysłanie skondensowanego raportu HTML
  sendSummaryEmail_({
    importantItems: importantItems,
    worthCheckingItems: worthCheckingItems,
    otherItems: otherItems,
    dryRun: dryRun,
    runDate: startTime,
    modelUsed: lastUsedModel
  });

  Logger.log(
    '=== Koniec Gmail AI Triage: istotne=%s, warto=%s, pozostale=%s, zarchiwizowano=%s (dryRun=%s) ===',
    importantItems.length,
    worthCheckingItems.length,
    otherItems.length,
    archivedCount,
    dryRun
  );
}

// ============================================================================
// POBIERANIE WIADOMOŚCI Z GMAIL I AUTO-ARCHIWIZACJA SKRZYNKI
// ============================================================================

/**
 * Automatycznie archiwizuje wszystkie wątki znajdujące się w Odebranych (Inbox),
 * z wyjątkiem własnych raportów `[Gmail AI Triage]` (oraz opcjonalnie gwiazdkowanych).
 */
function archiveAllInboxThreads_() {
  const queryParts = ['in:inbox'];
  if (CONFIG.SKIP_STARRED) {
    queryParts.push('-is:starred');
  }

  const inboxThreads = GmailApp.search(queryParts.join(' '), 0, 100);
  let archived = 0;

  inboxThreads.forEach(function (thread) {
    const subject = thread.getFirstMessageSubject() || '';
    if (subject.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0) {
      return; // Własne raporty zostają w Odebranych
    }
    try {
      if (CONFIG.MARK_ARCHIVED_AS_READ) {
        thread.markRead();
      }
      thread.moveToArchive();
      archived++;
    } catch (err) {
      Logger.log('Błąd auto-archiwizacji wątku %s: %s', thread.getId(), err.message);
    }
  });

  if (archived > 0) {
    Logger.log('Automatycznie zarchiwizowano wątków z Odebranych: %s', archived);
  }
}

/**
 * Pobiera wyłącznie DZISIEJSZE (wg CONFIG.TIMEZONE) nieprzetworzone jeszcze wątki
 * z całej skrzynki (niezależnie od tego, czy są w Odebranych, czy już zarchiwizowane).
 * Pomija Kosz, Spam, Szkice, czyste wiadomości wysłane przez użytkownika oraz własne raporty.
 *
 * @param {Object<string, string>} processedMap
 * @param {Date} nowDate
 * @returns {Array<Object>}
 */
function fetchTodaysUnprocessedThreads_(processedMap, nowDate) {
  const todayIso = Utilities.formatDate(nowDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');

  // Szukamy z zapasem newer_than:2d, a dokładną granicę "dzisiaj" (00:00-23:59 Europe/Warsaw)
  // weryfikujemy precyzyjnie po dacie ostatniej wiadomości w JS (bez błędów strefy czasowej Gmaila).
  const query = 'newer_than:2d -in:trash -in:spam -in:drafts';
  const threads = GmailApp.search(query, 0, CONFIG.MAX_THREADS_PER_RUN);
  const myEmail = Session.getActiveUser().getEmail().toLowerCase();
  const results = [];

  threads.forEach(function (thread) {
    const threadId = thread.getId();
    const subject = thread.getFirstMessageSubject() || '(brak tematu)';

    // Pomijamy własne maile z raportami tego skryptu
    if (subject.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0) {
      return;
    }

    const messages = thread.getMessages();
    if (!messages || messages.length === 0) {
      return;
    }

    const lastMsg = messages[messages.length - 1];
    const lastMessageId = lastMsg.getId();

    // Filtr: tylko maile z DZISIAJ w lokalnej strefie czasowej
    if (CONFIG.ONLY_TODAY) {
      const msgDateIso = Utilities.formatDate(lastMsg.getDate(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
      if (msgDateIso !== todayIso) {
        return;
      }
    }

    // Jeśli wątek był już oceniany i nie pojawiła się w nim żadna nowsza wiadomość -> pomiń
    if (processedMap[threadId] === lastMessageId) {
      return;
    }

    const fromRaw = lastMsg.getFrom() || '';
    const senderInfo = parseSender_(fromRaw);
    const to = lastMsg.getTo() || '';
    const cc = lastMsg.getCc() || '';
    const isDirectToMe = to.toLowerCase().indexOf(myEmail) !== -1;

    // Pomijamy czyste maile wysłane przez użytkownika do innych osób (nieadresowane do siebie)
    if (senderInfo.email.toLowerCase() === myEmail && !isDirectToMe) {
      return;
    }

    const date = lastMsg.getDate();
    const rawBody = lastMsg.getPlainBody() || '';
    const cleanBody = rawBody
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, CONFIG.MAX_BODY_CHARS);

    const replySubject = /^re:/i.test(subject) ? subject : 'Re: ' + subject;
    const composeUrl = senderInfo.email
      ? 'https://mail.google.com/mail/u/0/?view=cm&fs=1&to=' +
        encodeURIComponent(senderInfo.email) +
        '&su=' +
        encodeURIComponent(replySubject)
      : 'https://mail.google.com/mail/u/0/?view=cm&fs=1';

    results.push({
      thread: thread,
      threadId: threadId,
      lastMessageId: lastMessageId,
      messageCount: messages.length,
      subject: subject,
      from: fromRaw,
      senderName: senderInfo.name,
      senderEmail: senderInfo.email,
      to: to,
      cc: cc,
      isDirectToMe: isDirectToMe,
      date: date,
      dateShort: Utilities.formatDate(date, CONFIG.TIMEZONE, 'dd.MM HH:mm'),
      snippet: cleanBody,
      // Link #all/<threadId> zawsze otwiera zarchiwizowany wątek w Gmail
      gmailUrl: 'https://mail.google.com/mail/u/0/#all/' + threadId,
      composeUrl: composeUrl
    });
  });

  return results;
}

/**
 * Wyciąga czytelne imię/nazwę nadawcy oraz czysty adres email z nagłówka From.
 */
function parseSender_(fromHeader) {
  const raw = (fromHeader || '').trim();
  const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    const name = match[1].replace(/^["']|["']$/g, '').trim();
    const email = match[2].trim();
    return { name: name || email, email: email };
  }
  const emailMatch = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const email = emailMatch ? emailMatch[0] : '';
  return { name: raw || email || '(nieznany)', email: email };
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

// ============================================================================
// INTEGRACJA Z GEMINI API (INTERACTIONS API + RETRY + MODEL FALLBACK)
// ============================================================================

/**
 * Klasyfikuje paczkę wątków email w jednym wywołaniu Gemini API.
 * Zwraca { decisions: { [threadId]: { tier, category, summary } }, modelUsed: string }.
 */
function classifyBatchWithGemini_(batch, apiKey) {
  const systemInstruction = buildSystemPrompt_();

  const payloadEmails = batch.map(function (item) {
    return {
      thread_id: item.threadId,
      from: item.from,
      direct_to_user: item.isDirectToMe,
      messages_in_thread: item.messageCount,
      date: item.dateShort,
      subject: item.subject,
      body_excerpt: item.snippet
    };
  });

  const userPrompt =
    'Sklasyfikuj poniższe wiadomości email do jednej z 3 sekcji (IMPORTANT, WORTH_CHECKING, OTHER_ARCHIVED) ' +
    'i napisz bardzo zwięzłe 1-2 zdaniowe podsumowanie po polsku. Zwróć wyłącznie JSON zgodny ze schematem.\n\n' +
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
            tier: {
              type: 'string',
              enum: ['IMPORTANT', 'WORTH_CHECKING', 'OTHER_ARCHIVED'],
              description:
                'IMPORTANT = istotne sprawy wymagające uwagi/reakcji; WORTH_CHECKING = warto zobaczyć (dostawy, zakupy, ciekawe/przydatne informacje); OTHER_ARCHIVED = pozostałe (promocje, marketing, newsy, regulaminy, social media).'
            },
            category: {
              type: 'string',
              description:
                'Bardzo krótka polska etykieta (1-2 słowa), np.: Przedszkole, Rodzina, Biznes, Urząd, Bank, Zdrowie, Dostawa, Zakupy, Newsletter, Promocja, Regulamin, Systemowe.'
            },
            summary: {
              type: 'string',
              description:
                'Maksymalnie skondensowane podsumowanie w 1-2 krótkich zdaniach po polsku (konkret: o co chodzi i czy trzeba coś zrobić, maks. 180 znaków).'
            }
          },
          required: ['thread_id', 'tier', 'category', 'summary']
        }
      }
    },
    required: ['results']
  };

  const models = CONFIG.GEMINI_MODELS || ['gemini-3.8-flash'];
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
        const response = UrlFetchApp.fetch(CONFIG.GEMINI_API_URL, options);
        const statusCode = response.getResponseCode();
        const rawText = response.getContentText();

        if (statusCode >= 200 && statusCode < 300) {
          const parsedApi = JSON.parse(rawText);
          const modelText = extractTextFromInteractionResponse_(parsedApi);

          if (!modelText) {
            Logger.log('Pusta odpowiedź tekstowa z modelu %s: %s', modelName, rawText.slice(0, 400));
            break;
          }

          const jsonResult = JSON.parse(stripMarkdownCodeFences_(modelText));
          const map = {};
          (jsonResult.results || []).forEach(function (entry) {
            if (entry && entry.thread_id) {
              map[entry.thread_id] = entry;
            }
          });

          Logger.log('Klasyfikacja OK przez model %s (próba %s/%s).', modelName, attempt, maxAttempts);
          return { decisions: map, modelUsed: modelName };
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
          const delay = baseDelayMs * attempt;
          Logger.log('Czekam %s ms przed ponowną próbą na modelu %s...', delay, modelName);
          Utilities.sleep(delay);
        } else if (m < models.length - 1) {
          Logger.log('Przełączam na model zapasowy: %s', models[m + 1]);
        }
      } catch (err) {
        Logger.log('Wyjątek przy modelu %s (próba %s/%s): %s', modelName, attempt, maxAttempts, err.message);
        if (attempt < maxAttempts) {
          Utilities.sleep(baseDelayMs * attempt);
        }
      }
    }
  }

  return { decisions: {}, modelUsed: models[models.length - 1] };
}

function buildSystemPrompt_() {
  return [
    'Jesteś precyzyjnym asystentem triage dla skrzynki Gmail użytkownika (Roman Pindela).',
    'Wszystkie maile są automatycznie archiwizowane (Inbox Zero), a użytkownik czyta wyłącznie Twój skondensowany raport podzielony na 3 sekcje.',
    '',
    'Przypisz każdy mail do jednej z 3 sekcji (`tier`):',
    '',
    '1. `IMPORTANT` (ISTOTNE WIADOMOŚCI — najwyższy priorytet, góra raportu):',
    '   - Rodzina i prywatne: Aneta, rodzina, dzieci (Adrianna, Maja), przedszkole, szkoła, zajęcia dodatkowe.',
    '   - Bezpośrednia korespondencja od konkretnej osoby (1-na-1), odpowiedzi w aktywnych wątkach, pytania wymagające decyzji lub odpowiedzi.',
    '   - Biznes i współprace: oferty współpracy, klienci, projekty, umowy, faktury B2B do opłacenia.',
    '   - Instytucje i finanse: urzędy (ePUAP, mObywatel, ZUS, US, podatki), ważne komunikaty bankowe (alerty bezpieczeństwa, blokady, umowy — NIE marketing), lekarze/wyniki badań/wizyty, rachunki z terminem płatności, kody 2FA i alerty logowania.',
    '   - W razie wątpliwości między IMPORTANT a WORTH_CHECKING wybierz IMPORTANT.',
    '',
    '2. `WORTH_CHECKING` (WARTO ZOBACZYĆ — środek raportu):',
    '   - Statusy przesyłek i dostaw (InPost, Paczkomat, DPD, DHL, kurier — np. paczka czeka do odbioru).',
    '   - Potwierdzenia zakupów i zamówień e-commerce (Allegro, Amazon, sklepy) oraz paragony/faktury zakupowe.',
    '   - Wartościowe aktualizacje usług, zaproszenia na wydarzenia, ciekawe branżowe newslettery/raporty.',
    '',
    '3. `OTHER_ARCHIVED` (ZARCHIWIZOWANE POZOSTAŁE SPRAWY — dół raportu):',
    '   - Promocje, rabaty, wyprzedaże, kody zniżkowe, masowy marketing i reklamy.',
    '   - Ogólne newsy, powiadomienia z social mediów, prośby o ocenę zakupu.',
    '   - Zmiany regulaminów, polityki prywatności, automatyczne powiadomienia systemowe bez wymaganej akcji.',
    '',
    'Zasady pisania pola `summary`:',
    '- Maksymalnie 1-2 krótkie, konkretne zdania po polsku (bez lania wody i bez powtarzania tematu słowo w słowo).',
    '- Jeśli wymagana jest akcja lub termin (np. kwota, data, odbiór paczki), podaj ją wprost.',
    '',
    'Słowa-wskazówki spraw istotnych: ' + CONFIG.IMPORTANT_HINTS.join(', ') + '.',
    'Zwróć wyłącznie poprawny JSON zgodny ze schematem.'
  ].join('\n');
}

function normalizeTier_(tier) {
  const t = String(tier || '').toUpperCase().trim();
  if (t === 'IMPORTANT' || t === 'WORTH_CHECKING' || t === 'OTHER_ARCHIVED') {
    return t;
  }
  return 'IMPORTANT';
}

function defaultCategoryForTier_(tier) {
  if (tier === 'IMPORTANT') return 'Istotne';
  if (tier === 'WORTH_CHECKING') return 'Info';
  return 'Powiadomienie';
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
// GENEROWANIE SKONDENSOWANEGO RAPORTU HTML (3 TABELE)
// ============================================================================

function sendSummaryEmail_(params) {
  const recipient = CONFIG.SUMMARY_RECIPIENT || Session.getActiveUser().getEmail();
  const timeStr = Utilities.formatDate(params.runDate, CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm');
  const modeTag = params.dryRun ? ' [TEST]' : '';

  const total =
    params.importantItems.length +
    params.worthCheckingItems.length +
    params.otherItems.length;

  const subject =
    CONFIG.SUMMARY_SUBJECT_PREFIX +
    modeTag +
    ' ' +
    timeStr +
    ' | Istotne: ' +
    params.importantItems.length +
    ' | Warto: ' +
    params.worthCheckingItems.length +
    ' | Pozostałe: ' +
    params.otherItems.length;

  const htmlBody = buildSummaryHtml_(params, timeStr, total);
  const plainBody = buildSummaryPlainText_(params, timeStr, total);

  GmailApp.sendEmail(recipient, subject, plainBody, {
    htmlBody: htmlBody,
    name: 'Gmail AI Triage'
  });

  Logger.log('Wysłano raport do %s (temat: %s)', recipient, subject);
}

/**
 * Buduje profesjonalny, maksymalnie skondensowany raport HTML z 3 tabelami.
 */
function buildSummaryHtml_(params, timeStr, total) {
  const dryRunBanner = params.dryRun
    ? '<div style="background:#fff8e1;border-left:4px solid #f9ab00;color:#664d03;padding:8px 12px;margin-bottom:14px;font-size:12px;border-radius:4px;">' +
      '<strong>TRYB TESTOWY (Dry Run):</strong> Żadna wiadomość nie została zarchiwizowana. Podgląd podziału na 3 sekcje.' +
      '</div>'
    : '';

  const sectionImportant = renderSectionTable_({
    title: 'ISTOTNE WIADOMOŚCI',
    subtitle: 'Wymagają uwagi lub reakcji',
    items: params.importantItems,
    emptyText: 'Brak pilnych / istotnych wiadomości w tym przebiegu.',
    accentColor: '#c5221f',
    headerBg: '#fce8e6',
    headerBorder: '#f6aea9',
    badgeBg: '#c5221f',
    badgeText: '#ffffff',
    rowAltBg: '#fffafa',
    prominent: true
  });

  const sectionWorth = renderSectionTable_({
    title: 'WARTO ZOBACZYĆ',
    subtitle: 'Dostawy, zakupy, przydatne informacje',
    items: params.worthCheckingItems,
    emptyText: 'Brak wiadomości w tej kategorii.',
    accentColor: '#1967d2',
    headerBg: '#e8f0fe',
    headerBorder: '#aecbfa',
    badgeBg: '#e8f0fe',
    badgeText: '#174ea6',
    rowAltBg: '#f8faff',
    prominent: false
  });

  const sectionOther = renderSectionTable_({
    title: 'ZARCHIWIZOWANE POZOSTAŁE SPRAWY',
    subtitle: 'Promocje, newslettery, regulaminy, powiadomienia',
    items: params.otherItems,
    emptyText: 'Brak pozostałych powiadomień.',
    accentColor: '#5f6368',
    headerBg: '#f1f3f4',
    headerBorder: '#dadce0',
    badgeBg: '#e8eaed',
    badgeText: '#3c4043',
    rowAltBg: '#fafafa',
    prominent: false
  });

  return (
    '<!DOCTYPE html><html><body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;color:#202124;max-width:860px;margin:0 auto;padding:12px;background:#ffffff;">' +
    // Pasek nagłówkowy
    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#1f2937;color:#ffffff;border-radius:8px;margin-bottom:14px;">' +
    '<tr>' +
    '<td style="padding:12px 16px;">' +
    '<div style="font-size:16px;font-weight:700;letter-spacing:0.2px;">Gmail AI Triage — Raport Inbox Zero</div>' +
    '<div style="font-size:12px;color:#d1d5db;margin-top:2px;">' +
    escapeHtml_(timeStr) +
    ' (' +
    escapeHtml_(CONFIG.TIMEZONE) +
    ') &nbsp;•&nbsp; Przetworzono: <strong>' +
    total +
    '</strong></div>' +
    '</td>' +
    '<td align="right" style="padding:12px 16px;white-space:nowrap;">' +
    '<span style="display:inline-block;background:#d93025;color:#fff;font-size:11px;font-weight:700;padding:4px 8px;border-radius:12px;margin-left:4px;">Istotne: ' +
    params.importantItems.length +
    '</span>' +
    '<span style="display:inline-block;background:#1a73e8;color:#fff;font-size:11px;font-weight:700;padding:4px 8px;border-radius:12px;margin-left:4px;">Warto: ' +
    params.worthCheckingItems.length +
    '</span>' +
    '<span style="display:inline-block;background:#4b5563;color:#fff;font-size:11px;font-weight:700;padding:4px 8px;border-radius:12px;margin-left:4px;">Pozostałe: ' +
    params.otherItems.length +
    '</span>' +
    '</td>' +
    '</tr>' +
    '</table>' +
    dryRunBanner +
    sectionImportant +
    sectionWorth +
    sectionOther +
    // Stopka
    '<div style="margin-top:16px;padding-top:10px;border-top:1px solid #e8eaed;font-size:11px;color:#70757a;">' +
    'Gmail AI Triage v2.1 • Model: <code>' +
    escapeHtml_(params.modelUsed || CONFIG.GEMINI_MODELS[0]) +
    '</code> • Harmonogram: 09:00, 15:00 • Etykiety: <code>' +
    escapeHtml_(CONFIG.LABELS.PARENT) +
    '</code>' +
    '</div>' +
    '</body></html>'
  );
}

/**
 * Renderuje jedną sekcję raportu jako zwartą, profesjonalną tabelę HTML.
 */
function renderSectionTable_(cfg) {
  const count = cfg.items.length;
  const wrapperStyle = cfg.prominent
    ? 'border:2px solid ' + cfg.accentColor + ';border-radius:8px;overflow:hidden;margin-bottom:16px;'
    : 'border:1px solid ' + cfg.headerBorder + ';border-radius:8px;overflow:hidden;margin-bottom:14px;';

  let html = '<div style="' + wrapperStyle + '">';

  // Nagłówek sekcji
  html +=
    '<div style="background:' +
    cfg.headerBg +
    ';border-bottom:1px solid ' +
    cfg.headerBorder +
    ';padding:8px 12px;">' +
    '<span style="font-size:' +
    (cfg.prominent ? '14px' : '13px') +
    ';font-weight:700;color:' +
    cfg.accentColor +
    ';letter-spacing:0.3px;">' +
    (cfg.prominent ? '★ ' : '') +
    escapeHtml_(cfg.title) +
    ' (' +
    count +
    ')</span>' +
    '<span style="font-size:11px;color:#5f6368;margin-left:8px;">— ' +
    escapeHtml_(cfg.subtitle) +
    '</span>' +
    '</div>';

  if (count === 0) {
    html +=
      '<div style="padding:10px 12px;font-size:12px;color:#70757a;">' +
      escapeHtml_(cfg.emptyText) +
      '</div></div>';
    return html;
  }

  // Tabela
  html +=
    '<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px;line-height:1.35;">' +
    '<thead>' +
    '<tr style="background:#f8f9fa;border-bottom:1px solid #e0e0e0;color:#5f6368;font-size:11px;text-transform:uppercase;">' +
    '<th align="left" style="padding:6px 10px;width:30%;">Nadawca / Temat</th>' +
    '<th align="left" style="padding:6px 10px;width:54%;">Podsumowanie</th>' +
    '<th align="right" style="padding:6px 10px;width:16%;white-space:nowrap;">Akcja</th>' +
    '</tr>' +
    '</thead><tbody>';

  cfg.items.forEach(function (entry, idx) {
    const it = entry.item;
    const bg = idx % 2 === 1 ? cfg.rowAltBg : '#ffffff';
    const borderBottom = idx < count - 1 ? 'border-bottom:1px solid #eceff1;' : '';

    html +=
      '<tr style="background:' +
      bg +
      ';' +
      borderBottom +
      '">' +
      // Kolumna 1: Nadawca + kategoria + temat
      '<td valign="top" style="padding:7px 10px;">' +
      '<div style="font-weight:600;color:#202124;margin-bottom:2px;">' +
      '<a href="' +
      escapeHtml_(it.gmailUrl) +
      '" target="_blank" rel="noopener noreferrer" style="color:#202124;text-decoration:none;">' +
      escapeHtml_(truncate_(it.subject, 75)) +
      '</a>' +
      '</div>' +
      '<div style="font-size:11px;color:#5f6368;">' +
      '<span style="display:inline-block;background:' +
      cfg.badgeBg +
      ';color:' +
      cfg.badgeText +
      ';font-size:10px;font-weight:600;padding:1px 5px;border-radius:3px;margin-right:4px;">' +
      escapeHtml_(entry.category) +
      '</span>' +
      escapeHtml_(truncate_(it.senderName, 34)) +
      ' · ' +
      escapeHtml_(it.dateShort) +
      '</div>' +
      '</td>' +
      // Kolumna 2: Podsumowanie 1-2 zdania
      '<td valign="top" style="padding:7px 10px;color:#3c4043;">' +
      escapeHtml_(entry.summary) +
      '</td>' +
      // Kolumna 3: Małe przyciski (Otwórz w nowej karcie + Odpowiedz w nowym oknie)
      '<td valign="top" align="right" style="padding:7px 10px;white-space:nowrap;">' +
      '<a href="' +
      escapeHtml_(it.gmailUrl) +
      '" target="_blank" rel="noopener noreferrer" title="Otwórz wątek w nowej karcie" ' +
      'style="display:inline-block;background:' +
      cfg.accentColor +
      ';color:#ffffff;font-size:11px;font-weight:600;padding:4px 8px;border-radius:4px;text-decoration:none;">Otwórz ↗</a>' +
      ' ' +
      '<a href="' +
      escapeHtml_(it.composeUrl) +
      '" target="_blank" rel="noopener noreferrer" title="Napisz odpowiedź w nowym oknie" ' +
      'style="display:inline-block;background:#f1f3f4;color:#3c4043;border:1px solid #dadce0;font-size:11px;font-weight:600;padding:3px 6px;border-radius:4px;text-decoration:none;">✉</a>' +
      '</td>' +
      '</tr>';
  });

  html += '</tbody></table></div>';
  return html;
}

/**
 * Wersja tekstowa (fallback dla klientów poczty bez HTML).
 */
function buildSummaryPlainText_(params, timeStr, total) {
  const lines = [
    'Gmail AI Triage — Raport Inbox Zero (' + timeStr + ')',
    params.dryRun ? '[TRYB TESTOWY — BEZ ARCHIWIZACJI]' : '',
    'Przetworzono: ' +
      total +
      ' | Istotne: ' +
      params.importantItems.length +
      ' | Warto zobaczyć: ' +
      params.worthCheckingItems.length +
      ' | Pozostałe: ' +
      params.otherItems.length,
    ''
  ];

  appendPlainSection_(lines, '=== ISTOTNE WIADOMOŚCI ===', params.importantItems);
  appendPlainSection_(lines, '=== WARTO ZOBACZYĆ ===', params.worthCheckingItems);
  appendPlainSection_(lines, '=== ZARCHIWIZOWANE POZOSTAŁE SPRAWY ===', params.otherItems);

  return lines.filter(function (l) { return l !== null; }).join('\n');
}

function appendPlainSection_(lines, heading, items) {
  lines.push(heading);
  if (!items || items.length === 0) {
    lines.push('(brak)', '');
    return;
  }
  items.forEach(function (entry, idx) {
    lines.push(
      (idx + 1) +
        '. [' +
        entry.category +
        '] ' +
        entry.item.subject +
        ' (' +
        entry.item.senderName +
        ') — ' +
        entry.summary +
        ' | ' +
        entry.item.gmailUrl
    );
  });
  lines.push('');
}

// ============================================================================
// FUNKCJE POMOCNICZE (ETYKIETY, STAN, KLUCZ API, HTML)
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
    worthChecking: getOrCreateLabel_(CONFIG.LABELS.WORTH_CHECKING),
    other: getOrCreateLabel_(CONFIG.LABELS.OTHER)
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
  const keys = Object.keys(map);
  const maxEntries = 400;
  let trimmed = map;

  if (keys.length > maxEntries) {
    trimmed = {};
    keys.slice(keys.length - maxEntries).forEach(function (k) {
      trimmed[k] = map[k];
    });
  }

  PropertiesService.getScriptProperties().setProperty(
    PROP_KEYS.PROCESSED_MAP,
    JSON.stringify(trimmed)
  );
}

function truncate_(str, maxLen) {
  const s = String(str || '');
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
