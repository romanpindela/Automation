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
| **Akcja** | Mały przycisk **`Otwórz ↗`** (otwiera zarchiwizowany wątek w nowej karcie: `#all/<threadId>`), **`✉`** (otwiera nowe okno odpowiedzi w Gmail) oraz **`🚫`** (dodaje adres lub całą domenę do czarnej listy triage — po wdrożeniu Web App). |

---

## Mechanizmy bezpieczeństwa i niezawodności

1. **Automatyczny retry + fallback modeli (HTTP 503 / 429):** w razie przeciążenia `gemini-3.8-flash` skrypt ponawia próbę i automatycznie przełącza się na `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`.
2. **Zasada Fail-Safe:** jeśli wszystkie modele API zawiodą, wiadomości **nie są archiwizowane** — zostają w Odebranych do ponownej oceny w kolejnym przebiegu.
3. **Prywatność danych:** wywołanie Gemini Interactions API ustawia `store: false` — treść maili nie jest przechowywana na serwerach Gemini.
4. **Bezpieczne przechowywanie klucza API:** `GEMINI_API_KEY` jest trzymany wyłącznie w **Script Properties** (nigdy w kodzie).
5. **Śledzenie odpowiedzi w wątkach:** zapamiętywane jest `lastMessageId`. Jeśli w zarchiwizowanym wątku pojawi się nowa odpowiedź, trafi on ponownie do raportu.
6. **Tryb testowy (`testDryRun`):** generuje i wysyła podgląd raportu HTML **bez archiwizowania** jakichkolwiek wiadomości.

---

## Instalacja i konfiguracja krok po kroku

### Krok 1: Uzyskaj klucz Gemini API
1. Wejdź na [Google AI Studio — API Keys](https://aistudio.google.com/apikey).
2. Kliknij **Create API key** i skopiuj wygenerowany klucz.

### Krok 2: Utwórz projekt Google Apps Script
1. Otwórz [script.google.com](https://script.google.com/) na koncie Google, którego skrzynkę chcesz porządkować.
2. Kliknij **Nowy projekt** i nazwij go np. `Gmail AI Triage`.
3. Wklej całą zawartość pliku [`Gmail-AI-Triage.js`](Gmail-AI-Triage.js) do pliku `Kod.gs`.
4. *(Opcjonalnie)* W **Ustawienia projektu** włącz `appsscript.json` i wklej zawartość [`appsscript.json`](appsscript.json).
5. Zapisz projekt (`Ctrl + S`).

### Krok 3: Zapisz klucz API w Script Properties
1. W lewym menu Apps Script kliknij **Ustawienia projektu** (ikona koła zębatego).
2. W sekcji **Właściwości skryptu** (Script Properties) dodaj właściwość:
   * **Właściwość:** `GEMINI_API_KEY`
   * **Wartość:** `<Twój klucz z Google AI Studio>`
3. Kliknij **Zapisz właściwości skryptu**.

### Krok 4: Dostosuj listę VIP (opcjonalnie)
W `CONFIG.VIP_SENDERS` możesz dopisać konkretne adresy e-mail lub domeny (np. adres Anety, przedszkola, `@gov.pl`), aby zawsze trafiały na górę raportu do sekcji **ISTOTNE WIADOMOŚCI**.

### Krok 5: Wykonaj bezpieczny test (`testDryRun`)
1. Wybierz z górnej listy funkcję **`testDryRun`** i kliknij **Uruchom**.
2. Zatwierdź uprawnienia Google przy pierwszym uruchomieniu.
3. Sprawdź maila `[Gmail AI Triage] [TEST]` — zobaczysz gotowy układ 3 tabel bez archiwizowania żadnych wiadomości.

### Krok 6: Uruchomienie harmonogramu (9:00 i 15:00)
1. Wybierz z górnej listy funkcję **`setupTriggers`** i kliknij **Uruchom** — automatycznie **usunie wszystkie poprzednie wyzwalacze** i utworzy 2 nowe.
2. Skrypt ustawi 2 codzienne wyzwalacze dla funkcji `runGmailAiTriage`:
   * **09:00** (`Europe/Warsaw`)
   * **15:00** (`Europe/Warsaw`)

### *(Opcjonalnie)* Natychmiastowa auto-archiwizacja w Gmailu od razu po nadejściu maila
Skrypt sam archiwizuje wszystkie maile w Odebranych podczas uruchomień o 9:00 i 15:00. Jeśli chcesz, aby **każdy przychodzący mail znikał z Odebranych natychmiast po otrzymaniu** (a w Odebranych pojawiały się wyłącznie raporty z triage):
1. W Gmailu wejdź w **Ustawienia → Filtry i zablokowane adresy → Utwórz nowy filtr**.
2. W polu **Nie zawiera słów** wpisz: `"[Gmail AI Triage]"` i kliknij **Utwórz filtr**.
3. Zaznacz **Pomiń skrzynkę odbiorczą (Archiwizuj)** i zapisz filtr.
Skrypt bez problemu wykryje i oceni wszystkie dzisiejsze maile (nawet te już zarchiwizowane przez filtr Gmaila).

### Krok 7 *(Opcjonalny, zalecany)*: Włącz przyciski czarnej listy (`🚫` i panel zarządzania)
Aby bezpośrednio z maila jednym kliknięciem dodawać adresy lub całe domeny (np. `@stomatologiapark.pl`) do czarnej listy triage oraz przeglądać i usuwać wpisy:
1. W edytorze Apps Script kliknij w prawym górnym rogu **Wdróż → Nowe wdrożenie**.
2. Kliknij ikonę koła zębatego i wybierz typ **Aplikacja internetowa**.
3. Ustaw:
   * **Wykonaj jako:** `Ja`
   * **Kto ma dostęp:** `Tylko ja` *(najwyższe bezpieczeństwo — panel jest dodatkowo chroniony prywatnym tokenem)*
4. Kliknij **Wdróż** i skopiuj wygenerowany **URL aplikacji internetowej** (`https://script.google.com/macros/s/.../exec`).
5. Wejdź w **Ustawienia projektu → Właściwości skryptu** i dodaj właściwość:
   * **Właściwość:** `WEB_APP_URL`
   * **Wartość:** `<skopiowany URL aplikacji internetowej>`
6. Od kolejnego raportu przy każdym wierszu pojawi się przycisk **`🚫`** (wybór: zablokuj adres lub całą domenę), a w stopce przycisk **`⚙️ Zarządzaj czarną listą triage`**, który otwiera pełną listę wpisów z możliwością ich **usuwania** i ręcznego dodawania.

### Jak dodać lub usunąć adres / domenę z czarnej listy?
Masz 3 równoważne sposoby:
1. **Z raportu mailowego (1-klik):** kliknij **`🚫`** przy dowolnym mailu (aby zablokować adres lub domenę) albo **`⚙️ Zarządzaj czarną listą triage`** w stopce raportu, aby podejrzeć wszystkie zablokowane adresy/domeny i usunąć wybrane przyciskiem **`Usuń`**.
2. **Z poziomu kodu (`CONFIG.BLACKLIST_SENDERS`):** wpisz stałe pozycje, np. `['@stomatologiapark.pl', 'info@sklep.pl']` (aby usunąć — wykasuj wpis z tablicy i zapisz).
3. **Z edytora Apps Script:** uruchom pomocnicze funkcje `listBlacklist()`, `addToBlacklist('@stomatologiapark.pl')` lub `removeFromBlacklist('@stomatologiapark.pl')` (albo edytuj właściwość `GMAIL_AI_TRIAGE_BLACKLIST_V1` w *Ustawienia projektu → Właściwości skryptu*).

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
| `WEB_APP_URL` | `''` | URL wdrożonej Aplikacji internetowej (można podać tu lub w Script Properties jako `WEB_APP_URL`). |

---

## Funkcje pomocnicze

* `testDryRun()` — pełna klasyfikacja dzisiejszych nieprzetworzonych maili i podgląd raportu HTML **bez archiwizowania**.
* `runGmailAiTriage()` — uruchomienie produkcyjne (wywoływane automatycznie przez wyzwalacze).
* `setupTriggers()` — usuwa wszystkie stare wyzwalacze i tworzy nowe na **9:00** i **15:00**.
* `removeTriggers()` — wyłącza automat (usuwa wszystkie wyzwalacze).
* `resetProcessedHistory()` — czyści pamięć ocenionych wątków (do testów).

---

## Zrzuty ekranu (Konfiguracja)

### Konfiguracja klucza API w Script Properties
![Konfiguracja klucza API (1)](assets/api_keys_setup.jpg)

![Konfiguracja klucza API (2)](assets/api_key_setup2.jpg)

### Konfiguracja wyzwalaczy czasowych (9:00 i 15:00)
![Konfiguracja wyzwalaczy czasowych](assets/triggers_setup.jpg)

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 2.2.0
* **Licencja:** MIT
