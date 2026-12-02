/**
 * ============================================================================
 * Gmail AI Triage — Automatyczna selekcja, archiwizacja i podsumowanie maili
 * ============================================================================
 *
 * Opis:
 *   Skrypt Google Apps Script wykorzystujący Google Gemini API (Interactions API)
 *   do codziennej analizy skrzynki odbiorczej Gmail o godz. 6:00, 13:00 i 18:00.
 *
 *   - Rozpoznaje maile ISTOTNE (przedszkole, Aneta, rodzina, bezpośrednia
 *     korespondencja, biznes/współprace, urzędy, banki, zdrowie) i pozostawia
 *     je w Odebranych (Inbox).
 *   - Rozpoznaje czyste POWIADOMIENIA (zakupy Allegro/e-commerce, dostawy,
 *     promocje, newslettery, newsy, zmiany regulaminów), automatycznie je
 *     archiwizuje i oznacza etykietą `AI-Triage/Zarchiwizowane`.
 *   - Wysyła czytelny raport HTML ze zwięzłym opisem oraz bezpośrednim linkiem
 *     do każdego zarchiwizowanego maila (a opcjonalnie także listą istotnych).
 *
 * Bezpieczeństwo:
 *   - Klucz GEMINI_API_KEY jest przechowywany wyłącznie w Script Properties
 *     (Ustawienia projektu -> Właściwości skryptu), nigdy w kodzie.
 *   - W przypadku błędu API lub niepewności AI mail ZAWSZE zostaje w Odebranych
 *     (zasada fail-safe — żadna ważna wiadomość nie zginie).
 *   - Maile oznaczone gwiazdką (Starred) oraz od nadawców z listy VIP nigdy
 *     nie są archiwizowane.
 *   - Ustawienie `store: false` w Gemini Interactions API wyłącza zapisywanie
 *     treści maili po stronie serwerów Gemini.
 *
 * Autor:   Roman Pindela (roman.pindela@gmail.com)
 * Wersja:  1.1.0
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

  // Godziny codziennego uruchamiania (strefa Europe/Warsaw)
  SCHEDULE_HOURS: [6, 13, 18],
  TIMEZONE: 'Europe/Warsaw',

  // Adres odbiorcy podsumowania (puste '' = aktualny właściciel konta Gmail)
  SUMMARY_RECIPIENT: '',
  SUMMARY_SUBJECT_PREFIX: '[Gmail AI Triage]',

  // Czy wysyłać maila z podsumowaniem, gdy nie zarchiwizowano żadnej wiadomości?
  SEND_EMPTY_SUMMARY: false,

  // Czy w mailu z podsumowaniem pokazać też krótką listę istotnych maili zostawionych w Inbox?
  INCLUDE_IMPORTANT_IN_SUMMARY: true,

  // Czy oznaczać zarchiwizowane powiadomienia jako przeczytane? (false = zachowuje stan)
  MARK_ARCHIVED_AS_READ: false,

  // Zakres analizy pojedynczego uruchomienia
  SEARCH_DAYS_BACK: 2,          // Ile dni wstecz szukać w Odebranych
  MAX_THREADS_PER_RUN: 40,      // Maks. liczba wątków na 1 uruchomienie (limit czasu GAS)
  BATCH_SIZE: 10,               // Ile maili wysyłać w 1 zapytaniu do Gemini (oszczędność tokenów i czasu)
  MAX_BODY_CHARS: 900,          // Ile znaków treści maila przekazywać do oceny AI

  // Etykiety Gmail tworzone automatycznie przez skrypt
  LABELS: {
    PARENT: 'AI-Triage',
    ARCHIVED: 'AI-Triage/Zarchiwizowane',
    IMPORTANT: 'AI-Triage/Istotne'
  },

  // Lista VIP — nadawcy (fragment adresu email lub domena), którzy ZAWSZE zostają w Odebranych
  // (bez konieczności pytania AI, 100% gwarancji)
  VIP_SENDERS: [
    // Przykład: 'aneta.pindela@gmail.com',
    // Przykład: 'przedszkole',
    // Przykład: '@gov.pl',
    // Przykład: '@epuap.gov.pl'
  ],

  // Dodatkowe słowa kluczowe w temacie/nadawcy, które AI powinno traktować jako szczególnie ważne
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
  ],

  // Minimalna pewność AI (0.0 - 1.0), aby zarchiwizować wiadomość.
  // Jeśli AI ma mniejszą pewność, mail dla bezpieczeństwa zostaje w Odebranych.
  MIN_ARCHIVE_CONFIDENCE: 0.75
};

const PROP_KEYS = {
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  PROCESSED_MAP: 'GMAIL_AI_TRIAGE_PROCESSED_V1'
};

// ============================================================================
// GŁÓWNE FUNKCJE URUCHOMIENIOWE
// ============================================================================

/**
 * Główna funkcja uruchamiana przez wyzwalacze czasowe (6:00, 13:00, 18:00).
 * Analizuje nowe maile w Odebranych, archiwizuje powiadomienia i wysyła raport.
 */
function runGmailAiTriage() {
  executeTriage_({ dryRun: false });
}

/**
 * BEZPIECZNY TRYB TESTOWY (Dry Run):
 * Klasyfikuje maile przez Gemini AI i wysyła podgląd raportu na skrzynkę,
 * ale NIE archiwizuje żadnych wiadomości i NIE zapisuje stanu przetworzenia.
 * Uruchom tę funkcję jako pierwszą, aby zweryfikować działanie skryptu.
 */
function testDryRun() {
  executeTriage_({ dryRun: true });
}

/**
 * Konfiguruje 3 codzienne wyzwalacze czasowe: 6:00, 13:00 i 18:00 (Europe/Warsaw).
 * Bezpieczna do ponownego uruchomienia — usuwa stare triggery tej funkcji przed dodaniem nowych.
 */
function setupTriggers() {
  const handlerName = 'runGmailAiTriage';
  const existing = ScriptApp.getProjectTriggers();

  let removed = 0;
  existing.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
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
    'Skonfigurowano wyzwalacze dla %s: codziennie o %s (%s). Usunięto poprzednich: %s.',
    handlerName,
    CONFIG.SCHEDULE_HOURS.map(function (h) { return String(h).padStart(2, '0') + ':00'; }).join(', '),
    CONFIG.TIMEZONE,
    removed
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
 * Czyści pamięć przetworzonych wiadomości (przydatne tylko podczas testów).
 */
function resetProcessedHistory() {
  PropertiesService.getScriptProperties().deleteProperty(PROP_KEYS.PROCESSED_MAP);
  Logger.log('Wyczyszczono historię przetworzonych wiadomości.');
}

// ============================================================================
// LOGIKA GŁÓWNA TRIAGE
// ============================================================================

/**
 * Wewnętrzny silnik wykonujący pełny przebieg analizy.
 * @param {{ dryRun: boolean }} options
 */
function executeTriage_(options) {
  const dryRun = Boolean(options && options.dryRun);
  const startTime = new Date();
  const apiKey = getGeminiApiKey_();

  Logger.log('=== Start Gmail AI Triage (dryRun=%s) ===', dryRun);

  const labels = dryRun ? null : ensureLabelsExist_();
  const processedMap = loadProcessedMap_();

  const candidates = fetchInboxCandidates_(processedMap);
  Logger.log('Znaleziono nowych wątków do oceny: %s', candidates.length);

  if (candidates.length === 0) {
    if (CONFIG.SEND_EMPTY_SUMMARY || dryRun) {
      sendSummaryEmail_({
        archivedItems: [],
        importantItems: [],
        dryRun: dryRun,
        runDate: startTime
      });
    }
    Logger.log('Brak nowych wiadomości do przetworzenia. Koniec.');
    return;
  }

  const archivedItems = [];
  const importantItems = [];
  const toClassify = [];

  // 1. Szybki filtr lokalny (VIP nigdy nie trafia do archiwizacji)
  candidates.forEach(function (item) {
    if (isVipSender_(item.from)) {
      importantItems.push({
        item: item,
        category: 'VIP / Zaufany nadawca',
        reason: 'Nadawca znajduje się na liście VIP — automatycznie pozostawiony w Odebranych.',
        confidence: 1.0
      });
    } else {
      toClassify.push(item);
    }
  });

  // 2. Klasyfikacja paczkami przez Gemini AI (z retry + fallback modeli przy 503/429)
  let lastUsedModel = CONFIG.GEMINI_MODELS[0];

  for (let i = 0; i < toClassify.length; i += CONFIG.BATCH_SIZE) {
    const batch = toClassify.slice(i, i + CONFIG.BATCH_SIZE);
    const batchResult = classifyBatchWithGemini_(batch, apiKey);
    const decisions = batchResult.decisions || {};
    if (batchResult.modelUsed) {
      lastUsedModel = batchResult.modelUsed;
    }

    batch.forEach(function (item) {
      const decision = decisions[item.threadId];

      if (!decision) {
        importantItems.push({
          item: item,
          category: 'Nieokreślone (bezpieczne pozostawienie)',
          reason: 'Brak jednoznacznej decyzji AI (np. chwilowy błąd API) — pozostawiono w Odebranych do ponownej oceny.',
          confidence: 0,
          skipProcessedMark: true
        });
        return;
      }

      const shouldArchive =
        decision.action === 'ARCHIVE_NOTIFICATION' &&
        Number(decision.confidence) >= CONFIG.MIN_ARCHIVE_CONFIDENCE;

      if (shouldArchive) {
        archivedItems.push({
          item: item,
          category: decision.category || 'Powiadomienie',
          reason: decision.summary || 'Automatyczne powiadomienie.',
          confidence: Number(decision.confidence) || 0
        });
      } else {
        importantItems.push({
          item: item,
          category: decision.category || 'Istotne',
          reason: decision.summary || 'Wiadomość uznana za istotną.',
          confidence: Number(decision.confidence) || 0
        });
      }
    });
  }

  // 3. Zastosowanie akcji w Gmail (tylko poza dryRun)
  if (!dryRun) {
    archivedItems.forEach(function (entry) {
      try {
        const thread = entry.item.thread;
        thread.addLabel(labels.archived);
        if (CONFIG.MARK_ARCHIVED_AS_READ) {
          thread.markRead();
        }
        thread.moveToArchive();
        processedMap[entry.item.threadId] = entry.item.lastMessageId;
      } catch (err) {
        Logger.log('Błąd archiwizacji wątku %s: %s', entry.item.threadId, err.message);
      }
    });

    importantItems.forEach(function (entry) {
      if (entry.skipProcessedMark) {
        return; // Zostaw do ponownej oceny przy kolejnym uruchomieniu
      }
      try {
        entry.item.thread.addLabel(labels.important);
        processedMap[entry.item.threadId] = entry.item.lastMessageId;
      } catch (err) {
        Logger.log('Błąd oznaczania wątku %s: %s', entry.item.threadId, err.message);
      }
    });

    saveProcessedMap_(processedMap);
  }

  // 4. Wysłanie maila z podsumowaniem
  const shouldSendEmail =
    dryRun ||
    archivedItems.length > 0 ||
    (CONFIG.SEND_EMPTY_SUMMARY && importantItems.length > 0);

  if (shouldSendEmail) {
    sendSummaryEmail_({
      archivedItems: archivedItems,
      importantItems: importantItems,
      dryRun: dryRun,
      runDate: startTime,
      modelUsed: lastUsedModel
    });
  }

  Logger.log(
    '=== Koniec Gmail AI Triage: zarchiwizowano=%s, istotne=%s (dryRun=%s) ===',
    archivedItems.length,
    importantItems.length,
    dryRun
  );
}

// ============================================================================
// POBIERANIE WIADOMOŚCI Z GMAIL
// ============================================================================

/**
 * Pobiera nowe/zaktualizowane wątki z Odebranych (pomijając gwiazdkowane i własne raporty).
 * @param {Object<string, string>} processedMap
 * @returns {Array<Object>}
 */
function fetchInboxCandidates_(processedMap) {
  const query = [
    'in:inbox',
    '-is:starred',
    'newer_than:' + CONFIG.SEARCH_DAYS_BACK + 'd'
  ].join(' ');

  const threads = GmailApp.search(query, 0, CONFIG.MAX_THREADS_PER_RUN);
  const myEmail = Session.getActiveUser().getEmail().toLowerCase();
  const results = [];

  threads.forEach(function (thread) {
    const threadId = thread.getId();
    const subject = thread.getFirstMessageSubject() || '(brak tematu)';

    // Pomijamy własne maile z podsumowaniami tego skryptu
    if (subject.indexOf(CONFIG.SUMMARY_SUBJECT_PREFIX) === 0) {
      return;
    }

    const messages = thread.getMessages();
    if (!messages || messages.length === 0) {
      return;
    }

    const lastMsg = messages[messages.length - 1];
    const lastMessageId = lastMsg.getId();

    // Jeśli ten wątek był już oceniany i nie pojawiła się w nim żadna nowsza wiadomość -> pomiń
    if (processedMap[threadId] === lastMessageId) {
      return;
    }

    const from = lastMsg.getFrom() || '';
    const to = lastMsg.getTo() || '';
    const cc = lastMsg.getCc() || '';
    const date = lastMsg.getDate();
    const isDirectToMe = to.toLowerCase().indexOf(myEmail) !== -1;

    // Skrócona treść z oczyszczeniem nadmiarowych białych znaków
    const rawBody = lastMsg.getPlainBody() || '';
    const cleanBody = rawBody
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, CONFIG.MAX_BODY_CHARS);

    results.push({
      thread: thread,
      threadId: threadId,
      lastMessageId: lastMessageId,
      messageCount: messages.length,
      subject: subject,
      from: from,
      to: to,
      cc: cc,
      isDirectToMe: isDirectToMe,
      date: date,
      dateFormatted: Utilities.formatDate(date, CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm'),
      snippet: cleanBody,
      // UWAGA: używamy #all/<threadId>, ponieważ po archiwizacji link #inbox/<id> nie działa!
      gmailUrl: 'https://mail.google.com/mail/u/0/#all/' + threadId
    });
  });

  return results;
}

/**
 * Sprawdza, czy nadawca pasuje do listy VIP_SENDERS.
 * @param {string} fromHeader
 * @returns {boolean}
 */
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
// INTEGRACJA Z GEMINI API (INTERACTIONS API + STRUCTURED OUTPUT)
// ============================================================================

/**
 * Klasyfikuje paczkę wątków email w jednym wywołaniu Gemini API.
 * Zwraca mapę { [threadId]: { action, category, summary, confidence } }.
 * @param {Array<Object>} batch
 * @param {string} apiKey
 * @returns {Object}
 */
function classifyBatchWithGemini_(batch, apiKey) {
  const systemInstruction = buildSystemPrompt_();

  const payloadEmails = batch.map(function (item) {
    return {
      thread_id: item.threadId,
      from: item.from,
      to: item.to,
      cc: item.cc,
      direct_to_user: item.isDirectToMe,
      messages_in_thread: item.messageCount,
      date: item.dateFormatted,
      subject: item.subject,
      body_excerpt: item.snippet
    };
  });

  const userPrompt =
    'Sklasyfikuj poniższe wiadomości email i zwróć wynik ściśle według schematu JSON.\n\n' +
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
            action: {
              type: 'string',
              enum: ['KEEP_IMPORTANT', 'ARCHIVE_NOTIFICATION'],
              description:
                'KEEP_IMPORTANT jeśli mail jest istotny lub wymaga uwagi; ARCHIVE_NOTIFICATION wyłącznie dla czystych powiadomień, promocji, newsów, statusów przesyłek, zakupów Allegro, zmian regulaminów.'
            },
            category: {
              type: 'string',
              description:
                'Krótka polska kategoria, np.: Przedszkole/Rodzina, Biznes/Współpraca, Urząd/Bank, Korespondencja prywatna, Zakupy/Allegro, Dostawa/Kurier, Promocja/Marketing, Newsletter/Newsy, Regulamin/Systemowe.'
            },
            summary: {
              type: 'string',
              description:
                'Bardzo zwięzłe, 1-zdaniowe podsumowanie treści maila po polsku (maks. 140 znaków).'
            },
            confidence: {
              type: 'number',
              description: 'Pewność klasyfikacji w przedziale od 0.0 do 1.0.'
            }
          },
          required: ['thread_id', 'action', 'category', 'summary', 'confidence']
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
          // Np. 400/401/403 — nie powtarzaj na tym modelu, spróbuj kolejnego tylko przy 404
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

/**
 * Buduje precyzyjny prompt systemowy dla klasyfikatora emaili.
 * @returns {string}
 */
function buildSystemPrompt_() {
  return [
    'Jesteś precyzyjnym asystentem klasyfikującym maile w skrzynce Gmail użytkownika (Roman Pindela).',
    'Twoim zadaniem jest odróżnienie wiadomości ISTOTNYCH (KEEP_IMPORTANT) od czystych POWIADOMIEŃ (ARCHIVE_NOTIFICATION).',
    '',
    'ZASADA NACZELNA (BEZPIECZEŃSTWO):',
    'W razie jakichkolwiek wątpliwości ZAWSZE wybieraj KEEP_IMPORTANT. Lepiej zostawić w Odebranych jedno powiadomienie za dużo niż zarchiwizować ważnego maila.',
    '',
    'Oznacz jako KEEP_IMPORTANT (zostaw w Odebranych):',
    '1. Sprawy rodzinne i prywatne: wiadomości od Anety, rodziny, znajomych, sprawy dotyczące dzieci (Adrianna, Maja), przedszkola, szkoły, zajęć dodatkowych.',
    '2. Bezpośrednia korespondencja od konkretnej osoby (1-na-1), odpowiedzi w aktywnych wątkach, prośby o odpowiedź lub decyzję.',
    '3. Sprawy biznesowe i zawodowe: oferty współpracy, kontakt od klientów/partnerów, projekty, umowy, faktury B2B wymagające opłacenia lub weryfikacji.',
    '4. Instytucje, finanse i formalności: urzędy (ePUAP, mObywatel, ZUS, US, podatki), ważne komunikaty z banków (alerty bezpieczeństwa, blokady, umowy, wezwania, ważne zmiany na koncie — NIE ogólny marketing bankowy), ubezpieczenia, sądy, kancelarie, lekarze/przychodnie/wyniki badań/wizyty.',
    '5. Kody jednorazowe 2FA / alerty logowania / pilne powiadomienia o awariach lub terminach płatności rachunków (prąd, gaz, internet, czynsz, czesne).',
    '',
    'Oznacz jako ARCHIVE_NOTIFICATION (zarchiwizuj i umieść w podsumowaniu):',
    '1. Powiadomienia o zakupach e-commerce: Allegro, Amazon, sklepy internetowe (potwierdzenie złożenia zamówienia, podziękowanie za zakup, prośba o ocenę zakupu).',
    '2. Powiadomienia o przesyłkach i dostawach: InPost, Paczkomat, DPD, DHL, Orlen Paczka, Poczta Polska (statusy nadania, w drodze, dostarczono).',
    '3. Promocje, rabaty, wyprzedaże, kody zniżkowe, masowy marketing, oferty reklamowe sklepów i banków.',
    '4. Newslettery, newsy, przeglądy prasy, digesty, powiadomienia z mediów społecznościowych (Facebook, LinkedIn, YouTube, X itp.).',
    '5. Automatyczne informacje o nowym regulaminie sklepu/serwisu, zmianie polityki prywatności, automatyczne raporty informacyjne niewymagające żadnej akcji.',
    '',
    'Dodatkowe słowa-wskazówki spraw istotnych: ' + CONFIG.IMPORTANT_HINTS.join(', ') + '.',
    'Zwróć wyłącznie poprawny JSON zgodny ze schematem.'
  ].join('\n');
}

/**
 * Wydobywa tekst odpowiedzi z obiektu Interaction (Interactions API v1beta).
 * Obsługuje zarówno nowy format `steps` (2026-05-20), jak i fallback `outputs`.
 * @param {Object} data
 * @returns {string}
 */
function extractTextFromInteractionResponse_(data) {
  if (!data) return '';

  // Format aktualny (Api-Revision: 2026-05-20): steps[] -> type === 'model_output' -> content[]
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

  // Fallback dla starszego kształtu odpowiedzi Interactions API (`outputs`)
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

/**
 * Usuwa ewentualne bloki ```json ... ``` gdyby model je dodał.
 * @param {string} text
 * @returns {string}
 */
function stripMarkdownCodeFences_(text) {
  return (text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

// ============================================================================
// GENEROWANIE I WYSYŁKA PODSUMOWANIA HTML
// ============================================================================

/**
 * Wysyła czytelny raport HTML z linkami do wszystkich zarchiwizowanych powiadomień
 * (oraz opcjonalnie listą istotnych wiadomości zostawionych w Odebranych).
 * @param {{ archivedItems: Array, importantItems: Array, dryRun: boolean, runDate: Date }} params
 */
function sendSummaryEmail_(params) {
  const recipient = CONFIG.SUMMARY_RECIPIENT || Session.getActiveUser().getEmail();
  const timeStr = Utilities.formatDate(params.runDate, CONFIG.TIMEZONE, 'dd.MM.yyyy HH:mm');
  const modeTag = params.dryRun ? ' [TRYB TESTOWY — BEZ ARCHIWIZACJI]' : '';

  const subject =
    CONFIG.SUMMARY_SUBJECT_PREFIX +
    modeTag +
    ' Podsumowanie (' +
    timeStr +
    ') — zarchiwizowano: ' +
    params.archivedItems.length;

  const htmlBody = buildSummaryHtml_(params, timeStr);
  const plainBody = buildSummaryPlainText_(params, timeStr);

  GmailApp.sendEmail(recipient, subject, plainBody, {
    htmlBody: htmlBody,
    name: 'Gmail AI Triage'
  });

  Logger.log('Wysłano podsumowanie do %s (temat: %s)', recipient, subject);
}

/**
 * Buduje estetyczną treść HTML podsumowania z bezpośrednimi linkami do maili.
 */
function buildSummaryHtml_(params, timeStr) {
  const archived = params.archivedItems;
  const important = params.importantItems;

  const dryRunBanner = params.dryRun
    ? '<div style="background:#fff3cd;border:1px solid #ffeeba;color:#856404;padding:12px 16px;border-radius:8px;margin-bottom:16px;font-size:14px;">' +
      '<strong>TRYB TESTOWY (Dry Run):</strong> Żadna wiadomość nie została jeszcze zarchiwizowana. Poniżej widzisz, jakie decyzje podjęło Gemini AI.' +
      '</div>'
    : '';

  let archivedSection = '';
  if (archived.length === 0) {
    archivedSection =
      '<p style="color:#5f6368;font-size:14px;">Brak nowych powiadomień do archiwizacji w tym przebiegu.</p>';
  } else {
    const grouped = groupByCategory_(archived);
    Object.keys(grouped).forEach(function (category) {
      archivedSection +=
        '<h3 style="margin:20px 0 8px 0;font-size:15px;color:#1a73e8;border-bottom:1px solid #e8eaed;padding-bottom:4px;">' +
        escapeHtml_(category) +
        ' (' +
        grouped[category].length +
        ')</h3>';

      grouped[category].forEach(function (entry) {
        const it = entry.item;
        const pct = Math.round((entry.confidence || 0) * 100);
        archivedSection +=
          '<div style="background:#f8f9fa;border:1px solid #e8eaed;border-radius:8px;padding:12px 14px;margin-bottom:10px;">' +
          '<div style="font-size:14px;font-weight:600;margin-bottom:4px;">' +
          '<a href="' +
          escapeHtml_(it.gmailUrl) +
          '" target="_blank" style="color:#1a0dab;text-decoration:none;">' +
          escapeHtml_(it.subject) +
          '</a>' +
          '</div>' +
          '<div style="font-size:12px;color:#5f6368;margin-bottom:6px;">' +
          '<strong>Od:</strong> ' +
          escapeHtml_(it.from) +
          ' &nbsp;|&nbsp; <strong>Data:</strong> ' +
          escapeHtml_(it.dateFormatted) +
          ' &nbsp;|&nbsp; <strong>Pewność AI:</strong> ' +
          pct +
          '%' +
          '</div>' +
          '<div style="font-size:13px;color:#202124;margin-bottom:8px;">' +
          escapeHtml_(entry.reason) +
          '</div>' +
          '<div>' +
          '<a href="' +
          escapeHtml_(it.gmailUrl) +
          '" target="_blank" style="display:inline-block;background:#1a73e8;color:#ffffff;font-size:12px;padding:5px 10px;border-radius:4px;text-decoration:none;">Otwórz maila w Gmail →</a>' +
          '</div>' +
          '</div>';
      });
    });
  }

  let importantSection = '';
  if (CONFIG.INCLUDE_IMPORTANT_IN_SUMMARY && important.length > 0) {
    importantSection +=
      '<hr style="border:none;border-top:1px solid #dadce0;margin:24px 0;">' +
      '<h2 style="font-size:17px;color:#137333;margin:0 0 10px 0;">Istotne wiadomości (pozostawione w Odebranych: ' +
      important.length +
      ')</h2>';

    important.forEach(function (entry) {
      const it = entry.item;
      importantSection +=
        '<div style="background:#e6f4ea;border:1px solid #ceead6;border-radius:8px;padding:10px 14px;margin-bottom:8px;">' +
        '<div style="font-size:14px;font-weight:600;">' +
        '<a href="' +
        escapeHtml_(it.gmailUrl) +
        '" target="_blank" style="color:#137333;text-decoration:none;">' +
        escapeHtml_(it.subject) +
        '</a>' +
        ' <span style="font-size:11px;font-weight:normal;background:#ffffff;color:#137333;padding:2px 6px;border-radius:4px;margin-left:6px;">' +
        escapeHtml_(entry.category) +
        '</span>' +
        '</div>' +
        '<div style="font-size:12px;color:#3c4043;margin-top:3px;">' +
        '<strong>Od:</strong> ' +
        escapeHtml_(it.from) +
        ' &nbsp;|&nbsp; ' +
        escapeHtml_(it.dateFormatted) +
        '</div>' +
        '<div style="font-size:13px;color:#202124;margin-top:4px;">' +
        escapeHtml_(entry.reason) +
        '</div>' +
        '</div>';
    });
  }

  return (
    '<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#202124;max-width:720px;margin:0 auto;padding:16px;">' +
    '<div style="background:#1a73e8;color:#ffffff;padding:16px 20px;border-radius:10px;margin-bottom:18px;">' +
    '<h1 style="margin:0;font-size:20px;">Gmail AI Triage — Podsumowanie</h1>' +
    '<div style="font-size:13px;opacity:0.92;margin-top:4px;">' +
    'Przebieg: ' +
    escapeHtml_(timeStr) +
    ' (' +
    escapeHtml_(CONFIG.TIMEZONE) +
    ') &nbsp;|&nbsp; Zarchiwizowano: <strong>' +
    archived.length +
    '</strong> &nbsp;|&nbsp; Istotne w Odebranych: <strong>' +
    important.length +
    '</strong>' +
    '</div>' +
    '</div>' +
    dryRunBanner +
    '<h2 style="font-size:17px;color:#202124;margin:0 0 8px 0;">Zarchiwizowane powiadomienia (' +
    archived.length +
    ')</h2>' +
    archivedSection +
    importantSection +
    '<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e8eaed;font-size:11px;color:#70757a;">' +
    'Wygenerowano automatycznie przez <strong>Gmail AI Triage</strong> (Google Apps Script + ' +
    escapeHtml_(params.modelUsed || (CONFIG.GEMINI_MODELS && CONFIG.GEMINI_MODELS[0]) || 'gemini-3.8-flash') +
    '). Wszystkie zarchiwizowane wiadomości znajdziesz również pod etykietą <code>' +
    escapeHtml_(CONFIG.LABELS.ARCHIVED) +
    '</code>.' +
    '</div>' +
    '</body></html>'
  );
}

/**
 * Wersja tekstowa (fallback dla klientów poczty bez HTML).
 */
function buildSummaryPlainText_(params, timeStr) {
  const lines = [
    'Gmail AI Triage — Podsumowanie (' + timeStr + ')',
    params.dryRun ? '[TRYB TESTOWY — BEZ ARCHIWIZACJI]' : '',
    'Zarchiwizowano powiadomień: ' + params.archivedItems.length,
    'Pozostawiono istotnych w Odebranych: ' + params.importantItems.length,
    '',
    '=== ZARCHIWIZOWANE POWIADOMIENIA ==='
  ];

  params.archivedItems.forEach(function (entry, idx) {
    lines.push(
      (idx + 1) +
        '. [' +
        entry.category +
        '] ' +
        entry.item.subject +
        ' | Od: ' +
        entry.item.from +
        ' | ' +
        entry.reason +
        ' | Link: ' +
        entry.item.gmailUrl
    );
  });

  if (CONFIG.INCLUDE_IMPORTANT_IN_SUMMARY && params.importantItems.length > 0) {
    lines.push('', '=== ISTOTNE (POZOSTAWIONE W ODEBRANYCH) ===');
    params.importantItems.forEach(function (entry, idx) {
      lines.push(
        (idx + 1) +
          '. [' +
          entry.category +
          '] ' +
          entry.item.subject +
          ' | Od: ' +
          entry.item.from +
          ' | ' +
          entry.reason +
          ' | Link: ' +
          entry.item.gmailUrl
      );
    });
  }

  return lines.filter(Boolean).join('\n');
}

// ============================================================================
// FUNKCJE POMOCNICZE (ETYKIETY, STAN, KLUCZ API, HTML)
// ============================================================================

/**
 * Pobiera klucz Gemini API z PropertiesService (Script Properties).
 * @returns {string}
 */
function getGeminiApiKey_() {
  const key = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.GEMINI_API_KEY);
  if (!key || !key.trim()) {
    throw new Error(
      'Brak klucza GEMINI_API_KEY! Dodaj go w Apps Script: Ustawienia projektu (ikona koła zębatego) -> Właściwości skryptu -> Dodaj właściwość: GEMINI_API_KEY.'
    );
  }
  return key.trim();
}

/**
 * Tworzy wymagane etykiety Gmail, jeśli jeszcze nie istnieją.
 */
function ensureLabelsExist_() {
  getOrCreateLabel_(CONFIG.LABELS.PARENT);
  return {
    archived: getOrCreateLabel_(CONFIG.LABELS.ARCHIVED),
    important: getOrCreateLabel_(CONFIG.LABELS.IMPORTANT)
  };
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

/**
 * Wczytuje mapę przetworzonych wątków { threadId: lastMessageId }.
 */
function loadProcessedMap_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.PROCESSED_MAP);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

/**
 * Zapisuje mapę przetworzonych wątków (z limitem 400 ostatnich wpisów, by nie przekroczyć limitu Properties).
 */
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

function groupByCategory_(entries) {
  const grouped = {};
  entries.forEach(function (entry) {
    const cat = entry.category || 'Inne powiadomienia';
    if (!grouped[cat]) {
      grouped[cat] = [];
    }
    grouped[cat].push(entry);
  });
  return grouped;
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
