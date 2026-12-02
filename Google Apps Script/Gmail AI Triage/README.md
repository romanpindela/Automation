# Gmail AI Triage — Inbox Zero + 3-poziomowy raport tabelaryczny (Google Apps Script + Gemini API)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Gemini API](https://img.shields.io/badge/Gemini%20API-gemini--3.8--flash-8E75B2.svg)](https://ai.google.dev/)
[![Schedule](https://img.shields.io/badge/Harmonogram-09%3A00%20%7C%2015%3A00-brightgreen.svg)](#krok-6-uruchomienie-harmonogramu-900-i-1500)

Chmurowy automat działający 24/7 (bez konieczności włączonego komputera), który **2 razy dziennie — o 9:00 i 15:00 (`Europe/Warsaw`)** — automatycznie archiwizuje wszystkie maile z Odebranych (Inbox Zero), analizuje **wyłącznie dzisiejsze nieprzetworzone jeszcze wiadomości** (zarówno z Odebranych, jak i automatycznie zarchiwizowane filtrem Gmail) i wysyła maksymalnie skondensowany raport HTML w formie 3 czytelnych tabel. **Jeśli danego dnia nie pojawiły się żadne nowe nieprzetworzone maile, raport nie jest wysyłany.**

---

## Zasada działania (Inbox Zero + 3 sekcje raportu)

Wszystkie ocenione wiadomości są automatycznie archiwizowane i oznaczane odpowiednią etykietą `AI-Triage/*`, a następnie grupowane w jednym zwartym raporcie tabelarycznym:

### 1. ★ ISTOTNE WIADOMOŚCI (wyraźnie wyróżnione na początku raportu — etykieta `AI-Triage/Istotne`)
* **Rodzina i prywatne:** Aneta, rodzina, dzieci (Adrianna, Maja), przedszkole, szkoła, zajęcia dodatkowe.
* **Bezpośrednia korespondencja 1-na-1:** maile od konkretnych osób, odpowiedzi w aktywnych wątkach, pytania wymagające decyzji lub reakcji.
* **Biznes i współprace:** oferty współpracy, klienci, partnerzy, projekty, umowy, faktury B2B do opłacenia.
* **Instytucje i finanse:** urzędy (ePUAP, mObywatel, ZUS, US, podatki), ważne komunikaty bankowe (alerty bezpieczeństwa, blokady, umowy), lekarze i wyniki badań, terminy rachunków, kody 2FA.
* **Nadawcy z listy `VIP_SENDERS`:** zawsze trafiają do tej sekcji.

### 2. WARTO ZOBACZYĆ (część środkowa — etykieta `AI-Triage/Warto-zobaczyc`)
* **Dostawy i przesyłki:** InPost / Paczkomat, DPD, DHL, kurierzy (np. paczka gotowa do odbioru).
* **Zakupy i e-commerce:** potwierdzenia zamówień Allegro, Amazon, sklepów internetowych, paragony/faktury zakupowe.
* **Przydatne informacje:** aktualizacje usług, zaproszenia na wydarzenia, wartościowe newslettery branżowe.

### 3. ZARCHIWIZOWANE POZOSTAŁE SPRAWY (część dolna — etykieta `AI-Triage/Pozostale`)
* **Promocje i marketing:** rabaty, wyprzedaże, kody zniżkowe, oferty reklamowe.
* **Szum informacyjny:** ogólne newsy, powiadomienia z mediów społecznościowych, prośby o ocenę zakupu.
* **Regulaminy i systemowe:** zmiany regulaminów, polityki prywatności, automatyczne powiadomienia niewymagające akcji.

### Kolumny w tabeli raportu
| Kolumna | Zawartość |
|---|---|
| **Nadawca / Temat** | Klikalny temat maila, kolorowy badge kategorii, nazwa nadawcy oraz data/godzina. |
| **Podsumowanie** | Maksymalnie skondensowane 1–2 zdania po polsku: o co chodzi i czy wymagana jest reakcja/termin. |
| **Akcja** | **`Otwórz ↗`** (otwiera zarchiwizowany wątek w nowej karcie: `#all/<threadId>`), **`✉`** (otwiera nowe okno odpowiedzi w Gmail) oraz **`🚫`** (dodaje adres lub całą domenę do czarnej listy triage). |

---

## Mechanizmy bezpieczeństwa i niezawodności

1. **Automatyczny retry + fallback modeli (HTTP 503 / 429):** w razie przeciążenia `gemini-3.8-flash` skrypt ponawia próbę i automatycznie przełącza się na `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`.
2. **Zasada Fail-Safe:** jeśli wszystkie modele API zawiodą, wiadomości nie są oznaczane jako przetworzone i zostają do ponownej oceny przy kolejnym uruchomieniu.
3. **Prywatność danych:** wywołanie Gemini Interactions API ustawia `store: false` — treść maili nie jest przechowywana na serwerach Gemini.
4. **Bezpieczne przechowywanie sekretów:** `GEMINI_API_KEY` oraz `WEB_APP_URL` przechowywane są w **Script Properties** (nigdy w kodzie repozytorium).
5. **Śledzenie odpowiedzi w wątkach:** zapamiętywane jest `lastMessageId`. Jeśli w zarchiwizowanym wątku pojawi się nowa odpowiedź, trafi on ponownie do raportu.
6. **Tryb testowy (`testDryRun`):** generuje i wysyła podgląd raportu HTML **bez archiwizowania** jakichkolwiek wiadomości.

---

## Kompletna instrukcja konfiguracji (krok po kroku)

### Krok 1: Uzyskaj klucz Gemini API
1. Wejdź na [Google AI Studio — API Keys](https://aistudio.google.com/apikey).
2. Kliknij **Create API key** i skopiuj wygenerowany klucz.

### Krok 2: Utwórz projekt Google Apps Script
1. Otwórz [script.google.com](https://script.google.com/) na koncie Google, którego skrzynkę chcesz porządkować.
2. Kliknij **Nowy projekt** i nazwij go np. `Gmail AI Triage`.
3. Wklej całą zawartość pliku [`Gmail-AI-Triage.js`](Gmail-AI-Triage.js) do pliku `Kod.gs` (zastępując domyślną pustą funkcję).
4. *(Opcjonalnie)* W **Ustawienia projektu** zaznacz **Pokaż plik manifestu „appsscript.json” w edytorze**, a następnie wklej zawartość [`appsscript.json`](appsscript.json).
5. Zapisz projekt (`Ctrl + S`).

### Krok 3: Skonfiguruj Script Properties (`GEMINI_API_KEY`)
1. W lewym menu Apps Script kliknij **Ustawienia projektu** (ikona koła zębatego).
2. Przewiń do sekcji **Właściwości skryptu** (Script Properties) i kliknij **Dodaj właściwość skryptu**:
   * **Właściwość:** `GEMINI_API_KEY`
   * **Wartość:** `<Twój klucz z Google AI Studio>`
3. Kliknij **Zapisz właściwości skryptu**.

![Konfiguracja klucza API (1)](assets/api_keys_setup.jpg)

![Konfiguracja klucza API (2)](assets/api_key_setup2.jpg)

### Krok 4: Wdróż panel czarnej listy jako Web App (`🚫` i `⚙️ Zarządzaj czarną listą`)
Dzięki temu z poziomu każdego raportu możesz 1 kliknięciem zablokować nadawcę lub całą domenę (np. `@stomatologiapark.pl`), a także przeglądać i usuwać wpisy:
1. W prawym górnym rogu edytora Apps Script kliknij **Wdróż → Nowe wdrożenie**.
2. Kliknij ikonę koła zębatego i wybierz typ **Aplikacja internetowa**.
3. Ustaw:
   * **Opis:** `Gmail AI Triage Web App`
   * **Wykonaj jako:** `Ja`
   * **Kto ma dostęp:** `Tylko ja`
4. Kliknij **Wdróż** (przy pierwszym wdrożeniu zatwierdź uprawnienia Google).
5. Skopiuj wygenerowany **URL aplikacji internetowej** (`https://script.google.com/macros/s/.../exec`).
6. Wróć do **Ustawienia projektu → Właściwości skryptu** i dodaj drugą właściwość:
   * **Właściwość:** `WEB_APP_URL`
   * **Wartość:** `<skopiowany URL aplikacji internetowej>`
7. Kliknij **Zapisz właściwości skryptu**.

> **Wskazówka:** Jako właściciel konta możesz dodać ten link Web App do zakładek przeglądarki — otworzy panel zarządzania czarną listą bezpośrednio (bez potrzeby podawania tokenu w URL).

### Krok 5: Wykonaj bezpieczny test (`testDryRun`)
1. W edytorze wybierz z górnej listy funkcję **`testDryRun`** i kliknij **Uruchom**.
2. Przy pierwszym uruchomieniu zatwierdź uprawnienia (**Sprawdź uprawnienia → Twoje konto → Zaawansowane → Otwórz: Gmail AI Triage → Zezwól**).
3. Jeśli dzisiaj przyszły nieprzetworzone maile, otrzymasz maila `[Gmail AI Triage] [TEST]` z podglądem 3 tabel — bez archiwizowania żadnych wiadomości.

### Krok 6: Uruchomienie harmonogramu (9:00 i 15:00)
1. Wybierz z górnej listy funkcję **`setupTriggers`** i kliknij **Uruchom**.
2. Funkcja automatycznie **usunie wszystkie poprzednie wyzwalacze** i utworzy 2 nowe wyzwalacze dla `runGmailAiTriage`:
   * **09:00** (`Europe/Warsaw`)
   * **15:00** (`Europe/Warsaw`)
3. Wyzwalacze możesz zweryfikować w zakładce **Reguły** (ikona zegara po lewej stronie).

![Konfiguracja wyzwalaczy czasowych](assets/triggers_setup.jpg)

### Krok 7 *(Opcjonalnie)*: Natychmiastowa auto-archiwizacja w Gmailu od razu po nadejściu maila
Skrypt sam archiwizuje wszystkie maile w Odebranych podczas uruchomień o 9:00 i 15:00. Jeśli chcesz, aby **każdy przychodzący mail znikał z Odebranych natychmiast po otrzymaniu** (a w Odebranych pojawiały się wyłącznie raporty z triage):
1. W Gmailu wejdź w **Ustawienia → Filtry i zablokowane adresy → Utwórz nowy filtr**.
2. W polu **Nie zawiera słów** wpisz: `"[Gmail AI Triage]"` i kliknij **Utwórz filtr**.
3. Zaznacz **Pomiń skrzynkę odbiorczą (Archiwizuj)** i zapisz filtr.

---

## Zarządzanie czarną listą (dodawanie i usuwanie domen / adresów)

1. **Przycisk `🚫` w raporcie mailowym:** otwiera wybór **„Zablokuj adres”** lub **„Zablokuj całą domenę”** (np. `@stomatologiapark.pl`).
2. **Przycisk `⚙️ Zarządzaj czarną listą triage` w stopce raportu (lub bezpośredni link Web App):** wyświetla wszystkie zablokowane adresy i domeny z formularzem **+ Dodaj** oraz przyciskiem **Usuń** przy każdym wpisie.
3. **Stała lista w kodzie (`CONFIG.BLACKLIST_SENDERS`):** np. `['@stomatologiapark.pl', 'info@sklep.pl']`.
4. **Funkcje w edytorze Apps Script:** `listBlacklist()`, `addToBlacklist('@domena.pl')`, `removeFromBlacklist('@domena.pl')`.

---

## Aktualizacja kodu w przyszłości (ważne dla Web App)

Gdy wkleisz nowszą wersję [`Gmail-AI-Triage.js`](Gmail-AI-Triage.js) do Apps Script:
1. Zapisz plik (`Ctrl + S`).
2. Aby zmiany zadziałały również w panelu Web App **bez zmiany adresu `WEB_APP_URL`**, kliknij:
   **Wdróż → Zarządzaj wdrożeniami → ikona ołówka (Edytuj) → Wersja: Nowa wersja → Wdróż**.
3. Jeśli zmieniły się godziny w `CONFIG.SCHEDULE_HOURS`, uruchom ponownie **`setupTriggers`**.

---

## Zestawienie właściwości skryptu (Script Properties)

| Właściwość | Wymagana | Kto ustawia | Opis |
|---|---|---|---|
| `GEMINI_API_KEY` | Tak | Użytkownik | Klucz API z Google AI Studio. |
| `WEB_APP_URL` | Zalecana | Użytkownik | Adres wdrożonego Web App (włącza przyciski `🚫` i panel czarnej listy). |
| `GMAIL_AI_TRIAGE_BLACKLIST_V1` | Auto | Skrypt | Lista JSON zablokowanych adresów i domen. |
| `GMAIL_AI_TRIAGE_PROCESSED_V2` | Auto | Skrypt | Mapa ostatnio przetworzonych wątków (`threadId → lastMessageId`). |
| `GMAIL_AI_TRIAGE_WEB_TOKEN` | Auto | Skrypt | Prywatny losowy token bezpieczeństwa dla linków w raporcie. |

---

## Najważniejsze opcje w `CONFIG`

| Opcja | Domyślna wartość | Opis |
|---|---|---|
| `GEMINI_MODELS` | `['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']` | Kolejność modeli Gemini API z automatycznym retry i fallbackiem przy HTTP 503/429. |
| `SCHEDULE_HOURS` | `[9, 15]` | Godziny codziennych uruchomień (strefa `Europe/Warsaw`). |
| `AUTO_ARCHIVE_ALL_INBOX` | `true` | Automatycznie archiwizuje wszystkie maile z Odebranych (poza raportami `[Gmail AI Triage]`). |
| `ONLY_TODAY` | `true` | Ogranicza triage wyłącznie do dzisiejszych nieprzetworzonych maili (wg `Europe/Warsaw`). |
| `SKIP_STARRED` | `false` | `false` = archiwizuje również maile z gwiazdką. |
| `SEND_EMPTY_SUMMARY` | `false` | Gdy brak nowych nieprzetworzonych maili z dzisiaj — raport nie jest wysyłany. |
| `MARK_ARCHIVED_AS_READ` | `false` | Czy oznaczać archiwizowane maile jako przeczytane. |
| `VIP_SENDERS` | `[]` | Lista adresów/domen wymuszających sekcję **ISTOTNE WIADOMOŚCI**. |
| `BLACKLIST_SENDERS` | `[]` | Stała czarna lista adresów/domen (np. `'@stomatologiapark.pl'`) pomijanych w triage. |

---

## Rozwiązywanie problemów (Troubleshooting)

* **Błąd `HTTP 503 service_unavailable` w logach:** chwilowe przeciążenie wybranego modelu Gemini — skrypt automatycznie ponawia próbę i przełącza się na kolejny model z `CONFIG.GEMINI_MODELS`.
* **Nie przyszedł raport o 9:00 lub 15:00:** sprawdź w **Wykonania (Executions)** w Apps Script — jeśli nie było żadnych nowych nieprzetworzonych maili z dzisiaj, skrypt celowo nie wysyła pustego raportu.
* **Przycisk `🚫` nie pojawia się w raporcie:** sprawdź, czy dodałeś właściwość `WEB_APP_URL` w **Ustawienia projektu → Właściwości skryptu**.
* **Chcę przetestować skrypt ponownie na dzisiejszych mailach:** uruchom funkcję **`resetProcessedHistory`**, a następnie **`testDryRun`**.

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 2.2.0
* **Licencja:** MIT
