# Google Calendar Notifications Cleaner — hurtowe usuwanie powiadomień ze wszystkich kalendarzy Google (Google Apps Script + Calendar API v3)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Google Calendar API](https://img.shields.io/badge/Google%20Calendar%20API-v3-34A853.svg)](https://developers.google.com/calendar/api)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)

Skrypt Google Apps Script działający bezpośrednio na Twoim koncie Google, który w **~20–30 sekund** hurtowo usuwa powiadomienia (**zarówno e-mail, jak i wyskakujące „Notification” / `popup`**) ze wszystkich wydarzeń cyklicznych oraz przyszłych wydarzeń pojedynczych we wszystkich Twoich kalendarzach Google, a jednocześnie **zeruje domyślne powiadomienia na każdym kalendarzu** (`defaultReminders: []`), dzięki czemu nowo tworzone wydarzenia czasowe nie dostają niechcianych przypomnień.

---

## Jaki problem rozwiązuje

Korzystając przez lata z wielu kalendarzy Google (głównego, współdzielonego rodzinnego, firmowego, importowanych plików `.ics` czy integracji z narzędziami typu Todoist / Copilot / Outlook), bardzo łatwo doprowadzić do sytuacji, w której:

1. **Skrzynka Gmail jest codziennie zalewana mailami z Google Calendar**, a telefon bombarduje niechcianymi powiadomieniami push/popup (`Notification`).
2. **Dziesiątki lub setki wydarzeń cyklicznych** (urodziny, święta, badania, zajęcia dzieci, opłaty) mają zapisane na stałe własne reguły przypomnień (`overrides`) — zmiana domyślnych ustawień kalendarza w przeglądarce **nie usuwa** już zapisanych przypomnień z istniejących wydarzeń.
3. **Interfejs Google Calendar nie posiada przycisku „Usuń powiadomienia ze wszystkich wydarzeń”** — ręczne otwieranie, edytowanie i zapisywanie 80+ serii cyklicznych zajęłoby godziny i łatwo byłoby pominąć pojedyncze wyjątki lub serie o rzadkim interwale (np. co 2 lub 5 lat).
4. **Proste skrypty często zatrzymują się na 6-minutowym limicie Apps Script**, ponieważ marnują czas na edycję tysięcy historycznych wydarzeń sprzed wielu lat, zanim zdążą dotrzeć do aktywnych wydarzeń cyklicznych.

**Rozwiązanie:** ten skrypt korzysta z oficjalnego **Google Calendar API v3** (`singleEvents: false` + priorytetowe kolejki) i rozwiązuje wszystkie 4 problemy za jednym uruchomieniem — bez instalowania żadnego oprogramowania na komputerze i bez przekazywania danych osobom trzecim.

---

## Co dokładnie robi skrypt

Skrypt wykonuje pracę w dwóch logicznych fazach z zachowaniem priorytetów i pełnego bezpieczeństwa:

### Faza 1: Domyślne powiadomienia wszystkich kalendarzy (`CalendarList.patch`)
* Przechodzi przez **wszystkie kalendarze** obecne na Twojej liście w Google Calendar — również kalendarze współdzielone oraz kalendarze tylko do odczytu / zaimportowane (np. kalendarz firmowy podpięty po linku ICS).
* W trybie domyślnym (`REMOVE_MODE: 'ALL'`) ustawia **`defaultReminders: []`** (brak domyślnych powiadomień) dla każdego kalendarza. W trybie `'EMAIL_ONLY'` usuwa z ustawień domyślnych wyłącznie pozycje `email`, zachowując `popup`.
* Dzięki temu **nowo dodawane wydarzenia czasowe** oraz istniejące wydarzenia dziedziczące ustawienia kalendarza (`useDefault: true`) przestają wysyłać jakiekolwiek powiadomienia.
* Opcjonalnie (`CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS: true`) potrafi również wyłączyć maile z sekcji *Inne powiadomienia* (*New events / Changed events / Cancelled events / Event responses*).

### Faza 2: Czyszczenie wydarzeń w 3 kolejkach priorytetowych (`Events.list` + `Events.patch`)
Dla każdego kalendarza, w którym masz uprawnienia zapisu (`owner` lub `writer`), skrypt pobiera listę z parametrem `singleEvents: false` (dzięki czemu widzi bezpośrednio definicje całych serii cyklicznych niezależnie od tego, czy powtarzają się co tydzień, co rok czy co 5 lat) i dzieli wydarzenia wymagające czyszczenia na **3 priorytety**:

1. **ETAP 1 (najwyższy priorytet) — Wszystkie wydarzenia cykliczne:**
   * serie główne (`recurrence`),
   * zmodyfikowane pojedyncze wystąpienia wyjątków (`recurringEventId`).
2. **ETAP 2 — Wszystkie przyszłe wydarzenia pojedyncze:**
   * wydarzenia niecykliczne kończące się **dzisiaj lub w przyszłości** (`end >= dzisiaj`).
3. **ETAP 3 (domyślnie wyłączony: `CLEAN_PAST_SINGLE_EVENTS: false`) — Archiwalne wydarzenia pojedyncze:**
   * stare, już zakończone wydarzenia pojedyncze sprzed dzisiejszej daty — domyślnie pomijane, ponieważ nigdy więcej nie wyślą żadnego powiadomienia, a ich czyszczenie na wieloletnich kalendarzach niepotrzebnie zużywa 6-minutowy limit czasu Google Apps Script.

Dla każdego zakwalifikowanego wydarzenia skrypt wysyła precyzyjne żądanie `Calendar.Events.patch`:
* ustawia `{ reminders: { useDefault: false, overrides: [] } }` (w trybie `'ALL'`) lub zachowuje wyłącznie powiadomienia nie-emailowe (w trybie `'EMAIL_ONLY'`),
* przekazuje parametr **`sendUpdates: 'none'`** — Google Calendar **nie wysyła nikomu żadnych maili** o aktualizacji wydarzenia.

### Bezpieczeństwo, prywatność i mechanizmy ochronne
* **Współdzielone kalendarze (np. rodzinne) są w 100% bezpieczne:** w Google Calendar API pola `reminders` i `defaultReminders` są **ściśle prywatne dla zalogowanego użytkownika**. Usunięcie powiadomień na Twoim koncie **nie usuwa ani nie zmienia** powiadomień innych osób korzystających z tego samego współdzielonego kalendarza.
* **Bezpieczny tryb podglądu (`previewCalendarNotifications`):** osobna funkcja, która wykonuje pełny skan i wypisuje w Dzienniku wykonania listę planowanych zmian bez wykonania ani jednego zapisu.
* **Ochrona przed limitem 6 minut Apps Script (`4,5 min`):** jeśli masz tysiące wydarzeń do aktualizacji (np. po włączeniu czyszczenia historii), skrypt zatrzyma się bezpiecznie po 4,5 minuty i wypisze komunikat. Ponieważ już wyczyszczone wpisy są automatycznie pomijane, wystarczy kliknąć **Uruchom** ponownie — skrypt jest w **100% idempotentny**.
* **Automatyczne ponawianie przy limitach API:** przy błędach `403 / 429 / Rate Limit` skrypt wykonuje do 3 prób z rosnącym opóźnieniem.

---

## Dostępne funkcje i konfiguracja (`CONFIG`)

### Funkcje do uruchomienia z paska narzędzi Apps Script

| Funkcja | Działanie |
|---|---|
| **`previewCalendarNotifications`** | **Krok 1 — Bezpieczny podgląd (`DRY-RUN`).** Skanuje wszystkie kalendarze i wypisuje w logu dokładną liczbę oraz nazwy wydarzeń i kalendarzy do zmiany. **Nic nie zapisuje.** |
| **`removeAllCalendarNotifications`** | **Krok 2 — Właściwe czyszczenie.** Zapisuje zmiany na koncie zgodnie z ustawieniami w `CONFIG`. |

### Parametry konfiguracyjne na początku pliku [`Google-Calendar-Notifications-Cleaner.js`](Google-Calendar-Notifications-Cleaner.js)

| Parametr `CONFIG` | Domyślnie | Opis |
|---|---|---|
| `REMOVE_MODE` | `'ALL'` | `'ALL'` = usuwa **wszystkie** powiadomienia (`email` + `popup`/Notification).<br>`'EMAIL_ONLY'` = usuwa **wyłącznie** `email` (zostawia `popup`). |
| `CLEAR_ALL_CALENDAR_DEFAULTS` | `true` | `true` = zeruje domyślne powiadomienia (`defaultReminders`) na wszystkich kalendarzach (również `reader`/importowanych). |
| `CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS` | `false` | `true` = wyłącza dodatkowo maile o zmianach/aktywności w kalendarzu (*New/Changed/Cancelled events*, *Responses*). |
| `ONLY_RECURRING_EVENTS` | `false` | `false` = czyści wydarzenia cykliczne **oraz** pojedyncze.<br>`true` = czyści **wyłącznie** wydarzenia cykliczne. |
| `CLEAN_PAST_SINGLE_EVENTS` | `false` | `false` = pomija historyczne pojedyncze sprzed dzisiaj (szybkie wykonanie).<br>`true` = czyści również archiwum pojedynczych wydarzeń. |
| `FORCE_DETACH_USE_DEFAULT` | `false` | `false` = przy wyzerowanych domyślnych kalendarza nie robi zbędnych zapisów dla czasowych zdarzeń `useDefault: true` (całodniowe są odpinane zawsze).<br>`true` = ręcznie odpina każde `useDefault: true`. |

---

## Wstęp: jak utworzyć projekt w Google Apps Script i uruchomić skrypt (krok po kroku)

Nie potrzebujesz żadnego programu na komputerze — wszystko konfigurujesz bezpośrednio w przeglądarce na swoim koncie Google (czas: **ok. 2–3 minuty**).

### Krok 1: Utwórz nowy projekt w Google Apps Script
1. Otwórz stronę **[script.google.com](https://script.google.com/)** i upewnij się w prawym górnym rogu, że jesteś zalogowany na **właściwe konto Google** (to samo, na którym masz kalendarze).
2. Kliknij niebieski przycisk **`+ Nowy projekt`** (*New project*) w lewym górnym rogu.
3. Kliknij tytuł **`Projekt bez nazwy`** (*Untitled project*) na górze ekranu i nadaj mu czytelną nazwę, np. **`Google Calendar Notifications Cleaner`**, po czym kliknij **Zmień nazwę**.

### Krok 2: Wklej kod skryptu
1. W edytorze zobaczysz otwarty plik `Kod.gs` z pustą funkcją `function myFunction() {}`.
2. Zaznacz cały ten domyślny tekst (`Ctrl + A`) i **usuń go**.
3. Otwórz plik [`Google-Calendar-Notifications-Cleaner.js`](Google-Calendar-Notifications-Cleaner.js) z tego repozytorium, skopiuj całą jego zawartość i wklej do `Kod.gs`.
4. Zapisz plik skrótem **`Ctrl + S`** (lub kliknij ikonę dyskietki na górnym pasku).

### Krok 3: Włącz usługę Google Calendar API (v3) — wymagane!
Skrypt używa zaawansowanego **Google Calendar API v3**, ponieważ standardowe `CalendarApp` w Apps Script nie pozwala zarządzać `defaultReminders` ani czyścić wszystkich reguł z pełną kontrolą `sendUpdates: 'none'`. Wybierz **jedną** z dwóch metod (metoda A jest najszybsza):

* **Metoda A (klikana — zalecana):**
  1. W lewym panelu bocznym znajdź sekcję **Usługi** (*Services*) i kliknij znak **`+`** obok niej.
  2. Na liście znajdź i kliknij **Google Calendar API**.
  3. Upewnij się, że pole **Wersja** to `v3`, a **Identyfikator** to dokładnie **`Calendar`** (z dużej litery).
  4. Kliknij niebieski przycisk **Dodaj** (*Add*). Na lewym pasku pod *Usługi* pojawi się wpis `Calendar`.
* **Metoda B (przez plik manifestu `appsscript.json`):**
  1. W lewym panelu wejdź w **⚙️ Ustawienia projektu** (*Project Settings*) i zaznacz pole **Pokaż plik manifestu „appsscript.json” w edytorze**.
  2. Wróć do **Edytora** (`</>`), otwórz plik `appsscript.json`, zastąp jego zawartość plikiem [`appsscript.json`](appsscript.json) z tego repozytorium i zapisz (`Ctrl + S`).

### Krok 4: Sprawdź konfigurację w `CONFIG` (opcjonalnie)
Na górze wklejonego pliku `Kod.gs` znajdziesz obiekt `const CONFIG = { ... }`:
* Domyślne ustawienia usuwają **wszystkie powiadomienia** (`email` + `popup`/Notification) ze wszystkich wydarzeń cyklicznych i przyszłych pojedynczych oraz ustawiają **brak domyślnych powiadomień** dla wszystkich kalendarzy.
* Jeśli chcesz usunąć **wyłącznie maile** (zostawiając `popup`), zmień `REMOVE_MODE: 'EMAIL_ONLY'`.
* Jeśli chcesz dodatkowo wyłączyć maile o zmianach/dodaniu wydarzeń w kalendarzu, zmień `CLEAR_ACTIVITY_EMAIL_NOTIFICATIONS: true`.
* Po każdej zmianie zapisz plik (`Ctrl + S`).

### Krok 5: Pierwsze uruchomienie — bezpieczny podgląd (`previewCalendarNotifications`) i autoryzacja
1. Na górnym pasku edytora (obok przycisków *Uruchom* / *Debuguj*) rozwiń listę wyboru funkcji i wybierz **`previewCalendarNotifications`**.
2. Kliknij **▶ Uruchom** (*Run*).
3. **Przy pierwszym uruchomieniu Google poprosi o autoryzację Twojego własnego skryptu:**
   * Kliknij **Przejrzyj uprawnienia** (*Review permissions*).
   * Wybierz swoje konto Google.
   * Zobaczysz ekran ostrzegawczy **„Google nie zweryfikowało tej aplikacji”** (*Google hasn't verified this app*) — to normalne dla prywatnych skryptów tworzonych na własnym koncie.
   * Kliknij mały link **Zaawansowane** (*Advanced*) w lewym dolnym rogu, a następnie **Przejdź do: Google Calendar Notifications Cleaner (niebezpieczne)** (*Go to ... (unsafe)*).
   * Kliknij **Zezwól** (*Allow*), aby przyznać skryptowi dostęp do Twoich kalendarzy.
4. Na dole ekranu otworzy się **Dziennik wykonania** (*Execution log*). Zobaczysz w nim:
   * listę kalendarzy, którym zostaną wyzerowane `defaultReminders`,
   * podsumowanie kolejek (`ETAP 1 (cykliczne)`, `ETAP 2 (przyszłe pojedyncze)`),
   * pełną listę wydarzeń oznaczonych jako `[DRY-RUN]` (żadne zmiany nie zostały jeszcze zapisane).

### Krok 6: Właściwe uruchomienie czyszczenia (`removeAllCalendarNotifications`)
1. Jeśli podgląd w Dzienniku wykonania wygląda poprawnie, na górnym pasku zmień wybraną funkcję z `previewCalendarNotifications` na **`removeAllCalendarNotifications`**.
2. Kliknij **▶ Uruchom** (*Run*).
3. Poczekaj ok. **15–40 sekund** do pojawienia się podsumowania `KONIEC (ZAPISANO)` w Dzienniku wykonania.
4. *(Jeśli zobaczysz na końcu komunikat o osiągnięciu bezpiecznego limitu 4,5 min — np. gdy włączyłeś czyszczenie starej historii — po prostu kliknij **▶ Uruchom** jeszcze raz; skrypt pominie już wyczyszczone wpisy i dokończy resztę).*
5. Odśwież kartę **Google Calendar** w przeglądarce (`F5`) — otwórz dowolne wcześniej oznaczone wydarzenie i sprawdź, że sekcja powiadomień zniknęła.

### Krok 7: Jednorazowa ręczna weryfikacja dla NOWYCH wydarzeń całodniowych (ograniczenie Google API)
Google Calendar w interfejsie WWW posiada dwa osobne pola domyślnych powiadomień:
* **Powiadomienia o wydarzeniach** (*Event notifications*) — dla wydarzeń z określoną godziną → **wyzerowane w 100% przez skrypt**.
* **Powiadomienia o wydarzeniach całodniowych** (*All-day event notifications*) → Google **nie udostępnia** tego ustawienia w żadnym publicznym API.

Wszystkie **istniejące** wydarzenia całodniowe (cykliczne i pojedyncze) zostały już wyczyszczone przez skrypt. Aby jednak **nowo tworzone w przyszłości** wydarzenia całodniowe również nie dostawały automatycznych powiadomień, wykonaj raz tę krótką czynność ręcznie:
1. Otwórz [calendar.google.com](https://calendar.google.com/) → kliknij ikonę koła zębatego **⚙️ → Ustawienia** (*Settings*).
2. W lewym menu kliknij kolejno swoje kalendarze w sekcji **Ustawienia moich kalendarzy** (zwłaszcza główny i współdzielony).
3. Znajdź sekcję **Powiadomienia o wydarzeniach całodniowych** (*All-day event notifications*) i usuń wszystkie widoczne wpisy przyciskiem **`×`**.

---

## Rozwiązywanie problemów (Troubleshooting)

| Objawy / komunikat | Przyczyna i rozwiązanie |
|---|---|
| `Brak włączonej usługi Google Calendar API!` lub `ReferenceError: Calendar is not defined` | Nie dodano usługi zaawansowanej. Wykonaj **Krok 3** (Usługi `+` → *Google Calendar API* → identyfikator `Calendar` → *Dodaj*). |
| Po uruchomieniu nadal widać powiadomienia na części wydarzeń | Sprawdź dwie rzeczy: (1) czy uruchomiłeś **`removeAllCalendarNotifications`**, a nie `previewCalendarNotifications` (`DRY-RUN`), (2) czy w Dzienniku wykonania pojawił się komunikat o limicie 4,5 min — jeśli tak, kliknij **Uruchom** ponownie. |
| W przeglądarce nadal widać stare przypomnienie mimo komunikatu `PATCH` | Odśwież kartę Google Calendar (`F5` / `Ctrl + R`) — interfejs webowy Google Calendar potrafi agresywnie buforować szczegóły otwartych wydarzeń. |
| Czy skrypt usunął powiadomienia mojej żonie/współpracownikowi na kalendarzu współdzielonym? | **Nie.** W Google Calendar API przypomnienia (`reminders` i `defaultReminders`) są zapisywane osobno dla każdego użytkownika. |

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 2.0.0
* **Licencja:** MIT
