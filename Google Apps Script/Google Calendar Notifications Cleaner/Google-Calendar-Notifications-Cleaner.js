/**
 * ============================================================================
 * Google Calendar Notifications Cleaner (Google Apps Script + Calendar API v3)
 * ============================================================================
 * Autor:  Roman Pindela (roman.pindela@gmail.com)
 * Wersja: 2.0.0
 * Licencja: MIT
 *
 * CO ROBI SKRYPT:
 * 1. Ustawia domyślne powiadomienia = BRAK (defaultReminders: []) na WSZYSTKICH
 *    kalendarzach na Twojej liście (również kalendarzach tylko do odczytu /
 *    zaimportowanych, ponieważ defaultReminders są ustawieniem prywatnym użytkownika).
 * 2. Usuwa powiadomienia (domyślnie WSZYSTKIE: email oraz popup / "Notification")
 *    z wydarzeń we wszystkich kalendarzach z prawem zapisu (owner / writer),
 *    z zachowaniem kolejności priorytetowej:
 *      - ETAP 1: wszystkie wydarzenia cykliczne (serie główne + wyjątki),
 *      - ETAP 2: wszystkie przyszłe wydarzenia pojedyncze,
 *      - ETAP 3: (opcjonalnie) historyczne wydarzenia pojedyncze sprzed dzisiaj.
 *
 * WYMAGANIA:
 * - Włączona usługa zaawansowana: Usługi (+) -> Google Calendar API (identyfikator: Calendar).
 *
 * JAK URUCHOMIĆ:
 * 1. Najpierw wybierz z górnego paska funkcję `previewCalendarNotifications` i kliknij "Uruchom"
 *    (100% bezpieczny podgląd w Dzienniku wykonania — nic nie zmienia).
 * 2. Następnie wybierz funkcję `removeAllCalendarNotifications` i kliknij "Uruchom",
 *    aby zapisać zmiany.
 */

const CONFIG = {
  // 'ALL'        -> usuwa WSZYSTKIE powiadomienia (email ORAZ popup / "Notification")
  // 'EMAIL_ONLY' -> usuwa wyłącznie powiadomienia e-mail (zachowuje popup / "Notification")
  REMOVE_MODE: 'ALL',

  // true  -> zeruje domyślne powiadomienia (defaultReminders) na WSZYSTKICH kalendarzach
  //          (w trybie 'ALL' ustawia []; w trybie 'EMAIL_ONLY' usuwa tylko wpisy method='email')
  // false -> nie zmienia domyślnych powiadomień kalendarzy
  CLEAR_ALL_CALENDAR_DEFAULTS: true,

  // false -> nie rusza maili o aktywności w kalendarzu (utworzenie/zmiana/anulowanie/odpowiedź)
  // true  -> dodatkowo wyłącza maile o aktywności (notificationSettings) na wszystkich kalendarzach
  CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS: false,

  // false -> czyści WSZYSTKIE wydarzenia (cykliczne + pojedyncze)
  // true  -> czyści WYŁĄCZNIE wydarzenia cykliczne (serie główne + zmodyfikowane wyjątki)
  ONLY_RECURRING_EVENTS: false,

  // false (ZALECANE) -> pomija zakończone wydarzenia pojedyncze sprzed dzisiaj
  //                     (i tak nigdy nie wyślą już powiadomienia, a tysiące starych wpisów
  //                      mogą wyczerpać 6-minutowy limit czasu wykonania Apps Script).
  // true             -> po wyczyszczeniu cyklicznych i przyszłych czyści też historyczne pojedyncze.
  CLEAN_PAST_SINGLE_EVENTS: false,

  // false -> dla wydarzeń czasowych z useDefault=true nie wykonuje zbędnego PATCH,
  //          gdy CLEAR_ALL_CALENDAR_DEFAULTS=true (bo domyślne powiadomienia kalendarza są już puste).
  //          Uwaga: zdarzenia całodniowe z useDefault=true w trybie 'ALL' są odpinane zawsze.
  // true  -> wymusza jawne { useDefault: false, overrides: [] } na każdym wydarzeniu z useDefault=true.
  FORCE_DETACH_USE_DEFAULT: false,

  // Bezpieczny limit czasu (4,5 min z 6-minutowego limitu Apps Script)
  MAX_EXECUTION_MS: 4.5 * 60 * 1000,

  // Krótka przerwa między zapisami (ms), aby nie przekroczyć limitów API Google Calendar
  SLEEP_MS_BETWEEN_WRITES: 50
};

/**
 * KROK 1 (BEZPIECZNY PODGLĄD):
 * Skanuje wszystkie kalendarze i wypisuje w Dzienniku wykonania dokładnie to,
 * co zostałoby zmienione — NIE wykonuje żadnych zapisów.
 */
function previewCalendarNotifications() {
  executeNotificationsCleanup_(true);
}

/**
 * KROK 2 (WŁAŚCIWE CZYSZCZENIE):
 * Zeruje domyślne powiadomienia kalendarzy i usuwa powiadomienia z wydarzeń
 * zgodnie z ustawieniami w obiekcie CONFIG.
 */
function removeAllCalendarNotifications() {
  executeNotificationsCleanup_(false);
}

/**
 * Główna funkcja wykonawcza (prywatna — uruchamiaj przez previewCalendarNotifications
 * lub removeAllCalendarNotifications).
 *
 * @param {boolean} dryRun true = tylko podgląd bez zapisu, false = faktyczny zapis zmian
 */
function executeNotificationsCleanup_(dryRun) {
  if (typeof Calendar === 'undefined' || !Calendar.CalendarList || !Calendar.Events) {
    throw new Error(
      'Brak włączonej usługi Google Calendar API! ' +
      'W lewym panelu Apps Script kliknij "+" przy "Usługi", wybierz "Google Calendar API" (identyfikator: Calendar) i kliknij "Dodaj".'
    );
  }

  const mode = String(CONFIG.REMOVE_MODE || 'ALL').toUpperCase();
  if (mode !== 'ALL' && mode !== 'EMAIL_ONLY') {
    throw new Error('Nieprawidłowa wartość CONFIG.REMOVE_MODE: "' + CONFIG.REMOVE_MODE + '". Dozwolone: "ALL" lub "EMAIL_ONLY".');
  }

  const startTime = Date.now();
  const timeZone = Session.getScriptTimeZone() || 'Europe/Warsaw';
  const todayStr = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');

  let calendarsCount = 0;
  let calendarsDefaultsCleared = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;
  let totalErrors = 0;
  let timedOut = false;

  // Kolejki priorytetowe zapewniają, że cykliczne i przyszłe zdarzenia zostaną wyczyszczone jako pierwsze
  const queueRecurring = [];    // ETAP 1: serie cykliczne + zmodyfikowane wyjątki
  const queueFutureSingle = []; // ETAP 2: przyszłe pojedyncze (end >= dzisiaj)
  const queuePastSingle = [];   // ETAP 3: archiwalne pojedyncze (tylko gdy CLEAN_PAST_SINGLE_EVENTS = true)

  Logger.log('================================================================');
  Logger.log('Google Calendar Notifications Cleaner v2.0.0');
  Logger.log('Tryb wykonania: ' + (dryRun ? 'PODGLĄD (DRY-RUN — brak zmian)' : 'ZAPIS PRODUKCYJNY'));
  Logger.log('Zakres usuwania: ' + mode + ' | Tylko cykliczne: ' + CONFIG.ONLY_RECURRING_EVENTS + ' | Archiwalne pojedyncze: ' + CONFIG.CLEAN_PAST_SINGLE_EVENTS);
  Logger.log('Data odniesienia (dzisiaj): ' + todayStr + ' (' + timeZone + ')');
  Logger.log('================================================================');

  let calPageToken = null;
  do {
    const calList = Calendar.CalendarList.list({ pageToken: calPageToken, maxResults: 250 });
    const calendars = calList.items || [];

    for (const cal of calendars) {
      calendarsCount++;
      const calId = cal.id;
      const calName = cal.summaryOverride || cal.summary || calId;
      const currentDefaults = cal.defaultReminders || [];
      const currentActivity = (cal.notificationSettings && cal.notificationSettings.notifications) || [];

      // ----------------------------------------------------------------------
      // KROK 1: Czyszczenie ustawień domyślnych na wpisie CalendarList
      // (działa prywatnie dla konta użytkownika — także dla kalendarzy "reader")
      // ----------------------------------------------------------------------
      const calPatchPayload = {};
      const calLogReasons = [];

      if (CONFIG.CLEAR_ALL_CALENDAR_DEFAULTS && currentDefaults.length > 0) {
        const targetDefaults = (mode === 'ALL')
          ? []
          : currentDefaults
              .filter(r => r.method !== 'email')
              .map(r => ({ method: r.method, minutes: r.minutes || 0 }));

        if (targetDefaults.length !== currentDefaults.length) {
          calPatchPayload.defaultReminders = targetDefaults;
          calLogReasons.push('defaultReminders: ' + JSON.stringify(currentDefaults) + ' -> ' + JSON.stringify(targetDefaults));
        }
      }

      if (CONFIG.CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS && currentActivity.length > 0) {
        const targetActivity = (mode === 'ALL')
          ? []
          : currentActivity.filter(n => n.method !== 'email');

        if (targetActivity.length !== currentActivity.length) {
          calPatchPayload.notificationSettings = { notifications: targetActivity };
          calLogReasons.push('notificationSettings: ' + currentActivity.length + ' -> ' + targetActivity.length);
        }
      }

      if (Object.keys(calPatchPayload).length > 0) {
        Logger.log('[CAL-DEFAULT] [' + (dryRun ? 'DRY-RUN' : 'PATCH') + '] ' + calName + ' (' + cal.accessRole + ') | ' + calLogReasons.join(' | '));
        if (!dryRun) {
          try {
            Calendar.CalendarList.patch(calPatchPayload, calId);
            calendarsDefaultsCleared++;
            Utilities.sleep(CONFIG.SLEEP_MS_BETWEEN_WRITES);
          } catch (err) {
            totalErrors++;
            Logger.log('  [BŁĄD CAL-DEFAULT] ' + calName + ': ' + err.message);
          }
        } else {
          calendarsDefaultsCleared++;
        }
      }

      // Wydarzenia możemy edytować wyłącznie w kalendarzach z rolą owner lub writer
      if (cal.accessRole !== 'owner' && cal.accessRole !== 'writer') {
        continue;
      }

      // ----------------------------------------------------------------------
      // KROK 2: Skanowanie wydarzeń (singleEvents: false -> serie główne, wyjątki i pojedyncze)
      // ----------------------------------------------------------------------
      const calHasEmailDefaultBefore = currentDefaults.some(r => r.method === 'email');
      const calNonEmailDefaults = currentDefaults
        .filter(r => r.method !== 'email')
        .map(r => ({ method: r.method, minutes: r.minutes || 0 }));

      let evPageToken = null;
      do {
        const evResp = Calendar.Events.list(calId, {
          singleEvents: false,
          maxResults: 2500,
          pageToken: evPageToken
        });
        const events = evResp.items || [];

        for (const ev of events) {
          if (ev.status === 'cancelled') continue;

          const isRecurringMaster = Array.isArray(ev.recurrence) && ev.recurrence.length > 0;
          const isRecurringException = Boolean(ev.recurringEventId);
          const isRecurring = isRecurringMaster || isRecurringException;

          if (CONFIG.ONLY_RECURRING_EVENTS && !isRecurring) {
            totalSkipped++;
            continue;
          }

          const rem = ev.reminders || {};
          const overrides = Array.isArray(rem.overrides) ? rem.overrides : [];
          const isAllDay = Boolean(ev.start && ev.start.date);

          let newOverrides = null;
          let reason = '';

          if (mode === 'ALL') {
            const hasExplicitOverrides = overrides.length > 0;
            const needsDetachDefault = rem.useDefault === true && (
              CONFIG.FORCE_DETACH_USE_DEFAULT ||
              isAllDay ||
              !CONFIG.CLEAR_ALL_CALENDAR_DEFAULTS
            );

            if (hasExplicitOverrides || needsDetachDefault) {
              newOverrides = [];
              reason = hasExplicitOverrides
                ? 'usuwam wszystkie (' + overrides.map(r => r.method + ':' + (r.minutes || 0) + 'm').join(', ') + ')'
                : 'odpinam useDefault=true -> brak powiadomień';
            }
          } else {
            // Tryb EMAIL_ONLY
            if (rem.useDefault === true) {
              if (!CONFIG.CLEAR_ALL_CALENDAR_DEFAULTS && calHasEmailDefaultBefore) {
                newOverrides = calNonEmailDefaults;
                reason = 'useDefault=true (odpinam domyślny e-mail kalendarza)';
              }
            } else if (overrides.some(r => r.method === 'email')) {
              const kept = overrides
                .filter(r => r.method !== 'email')
                .map(r => ({ method: r.method, minutes: r.minutes || 0 }));
              newOverrides = kept;
              reason = 'usuwam email, zachowuję ' + kept.length + ' inne';
            }
          }

          if (newOverrides === null) {
            totalSkipped++;
            continue;
          }

          const item = {
            calId: calId,
            calName: calName,
            evId: ev.id,
            summary: ev.summary || '(bez tytułu)',
            tag: isRecurringMaster ? 'SERIA' : (isRecurringException ? 'WYJĄTEK' : 'POJEDYNCZE'),
            reason: reason,
            newOverrides: newOverrides
          };

          if (isRecurring) {
            queueRecurring.push(item);
          } else {
            const endRaw = (ev.end && (ev.end.dateTime || ev.end.date)) || '';
            const endDate = endRaw.slice(0, 10);
            if (!endDate || endDate >= todayStr) {
              queueFutureSingle.push(item);
            } else if (CONFIG.CLEAN_PAST_SINGLE_EVENTS) {
              queuePastSingle.push(item);
            } else {
              totalSkipped++;
            }
          }
        }

        evPageToken = evResp.nextPageToken;
      } while (evPageToken);
    }

    calPageToken = calList.nextPageToken;
  } while (calPageToken);

  Logger.log('\n=== KOLEJKI WYDARZEŃ DO WYCZYSZCZENIA ===');
  Logger.log('Przeskanowane kalendarze: ' + calendarsCount);
  Logger.log('ETAP 1 (cykliczne): ' + queueRecurring.length);
  Logger.log('ETAP 2 (przyszłe pojedyncze): ' + queueFutureSingle.length);
  Logger.log('ETAP 3 (archiwalne pojedyncze): ' + queuePastSingle.length);

  function processQueue(label, queue) {
    if (queue.length === 0 || timedOut) return;
    Logger.log('\n--- ' + label + ' (' + queue.length + ') ---');

    for (const item of queue) {
      if (Date.now() - startTime > CONFIG.MAX_EXECUTION_MS) {
        timedOut = true;
        return;
      }

      Logger.log(
        '  [' + (dryRun ? 'DRY-RUN' : 'PATCH') + '] [' + item.calName + '] [' + item.tag + '] ' +
        item.summary + ' | ' + item.reason
      );

      if (dryRun) {
        totalUpdated++;
        continue;
      }

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          Calendar.Events.patch(
            {
              reminders: {
                useDefault: false,
                overrides: item.newOverrides
              }
            },
            item.calId,
            item.evId,
            { sendUpdates: 'none' }
          );
          totalUpdated++;
          Utilities.sleep(CONFIG.SLEEP_MS_BETWEEN_WRITES);
          break;
        } catch (err) {
          const msg = String(err.message || err);
          const isRateLimit = (
            msg.indexOf('Rate Limit') !== -1 ||
            msg.indexOf('rateLimitExceeded') !== -1 ||
            msg.indexOf('403') !== -1 ||
            msg.indexOf('429') !== -1 ||
            msg.indexOf('quota') !== -1
          );
          if (attempt < 3 && isRateLimit) {
            Utilities.sleep(1000 * attempt);
          } else {
            totalErrors++;
            Logger.log('  [BŁĄD] ' + item.summary + ' (' + item.evId + '): ' + msg);
            break;
          }
        }
      }
    }
  }

  processQueue('ETAP 1: Wydarzenia cykliczne (serie + wyjątki)', queueRecurring);
  processQueue('ETAP 2: Przyszłe wydarzenia pojedyncze', queueFutureSingle);
  processQueue('ETAP 3: Archiwalne wydarzenia pojedyncze', queuePastSingle);

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  Logger.log('\n================================================================');
  Logger.log('KONIEC (' + (dryRun ? 'DRY-RUN — nic nie zmieniono' : 'ZAPISANO') + ') | Czas: ' + elapsedSec + ' s');
  Logger.log('Wyzerowane domyślne powiadomienia kalendarzy: ' + calendarsDefaultsCleared);
  Logger.log('Wydarzenia do zmiany / zaktualizowane: ' + totalUpdated);
  Logger.log('Pominięte (już czyste lub poza zakresem): ' + totalSkipped);
  Logger.log('Błędy: ' + totalErrors);
  if (timedOut) {
    Logger.log('UWAGA: Osiągnięto bezpieczny limit czasu (4,5 min). Kliknij "Uruchom" ponownie — skrypt automatycznie pominie już wyczyszczone wydarzenia i dokończy pozostałe.');
  }
  Logger.log('================================================================');
}
