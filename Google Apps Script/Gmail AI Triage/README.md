# Gmail AI Triage — Automatyczna selekcja, archiwizacja i podsumowanie maili (Google Apps Script + Gemini API)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Gemini API](https://img.shields.io/badge/Gemini%20API-gemini--3.8--flash-8E75B2.svg)](https://ai.google.dev/)
[![Schedule](https://img.shields.io/badge/Harmonogram-06%3A00%20%7C%2013%3A00%20%7C%2018%3A00-brightgreen.svg)](#krok-4-uruchomienie-harmonogramu-600-1300-1800)

Chmurowy automat działający 24/7 (bez konieczności włączonego komputera), który **3 razy dziennie — o 6:00, 13:00 i 18:00 (`Europe/Warsaw`)** — skanuje skrzynkę odbiorczą Gmail, ocenia wiadomości za pomocą **Google Gemini API (`gemini-3.8-flash` / Interactions API)**, archiwizuje czyste powiadomienia i wysyła czytelne podsumowanie HTML z bezpośrednim linkiem do każdego maila.

---

## Jak działa klasyfikacja AI?

### Pozostawiane w Odebranych (`KEEP_IMPORTANT` → etykieta `AI-Triage/Istotne`)
* **Rodzina i prywatne:** wiadomości od Anety, rodziny, znajomych, sprawy dzieci (przedszkole, szkoła, zajęcia dodatkowe).
* **Bezpośrednia korespondencja 1-na-1:** maile od konkretnych osób, odpowiedzi w aktywnych wątkach, prośby o odpowiedź lub decyzję.
* **Biznes i współprace:** zapytania ofertowe, klienci, partnerzy, projekty, umowy, faktury B2B.
* **Instytucje i sprawy formalne:** urzędy (ePUAP, mObywatel, ZUS, US, podatki), ważne komunikaty bankowe (alerty bezpieczeństwa, blokady, umowy — bez ogólnego marketingu), lekarze i wyniki badań, ubezpieczenia, terminy rachunków, kody 2FA.
* **Lista VIP i gwiazdki:** maile oznaczone gwiazdką (`Starred`) oraz nadawcy wpisani w `CONFIG.VIP_SENDERS` są zawsze chronieni bez udziału AI.

### Archiwizowane automatycznie (`ARCHIVE_NOTIFICATION` → etykieta `AI-Triage/Zarchiwizowane`)
* **Zakupy i e-commerce:** Allegro, Amazon, sklepy internetowe (potwierdzenia zamówienia, podziękowania za zakup, prośby o opinię).
* **Dostawy i przesyłki:** InPost / Paczkomat, DPD, DHL, Orlen Paczka, Poczta Polska.
* **Promocje i marketing:** rabaty, wyprzedaże, kody zniżkowe, oferty reklamowe.
* **Newslettery i newsy:** przeglądy prasy, digesty, powiadomienia z social mediów.
* **Regulaminy i systemowe:** informacje o zmianie regulaminu sklepu, polityki prywatności, automatyczne raporty niewymagające reakcji.

---

## Mechanizmy bezpieczeństwa

1. **Zasada Fail-Safe:** w przypadku błędu API, limitu zapytań albo pewności AI poniżej `75%` (`MIN_ARCHIVE_CONFIDENCE = 0.75`), wiadomość **zawsze zostaje w Odebranych**.
2. **Bezpieczne linki do zarchiwizowanych maili:** podsumowanie generuje linki w formacie `https://mail.google.com/mail/u/0/#all/<threadId>`, dzięki czemu otwierają one dokładnie zarchiwizowany wątek jednym kliknięciem.
3. **Prywatność danych:** wywołanie Gemini Interactions API ustawia `store: false` — treść maili nie jest przechowywana po stronie serwerów Gemini.
4. **Bezpieczne przechowywanie klucza API:** `GEMINI_API_KEY` jest trzymany wyłącznie w **Script Properties** (nigdy w kodzie repozytorium).
5. **Śledzenie odpowiedzi w wątkach:** skrypt zapamiętuje ID ostatniej wiadomości w wątku (`lastMessageId`). Jeśli w już ocenionym wątku pojawi się nowa odpowiedź, zostanie on ponownie oceniony.
6. **Tryb testowy (`testDryRun`):** pozwala sprawdzić decyzje AI na żywej skrzynce i obejrzeć raport mailowy **bez archiwizowania ani jednej wiadomości**.

---

## Instalacja i konfiguracja krok po kroku

### Krok 1: Uzyskaj klucz Gemini API
1. Wejdź na [Google AI Studio — API Keys](https://aistudio.google.com/apikey).
2. Kliknij **Create API key** i skopiuj wygenerowany klucz.

### Krok 2: Utwórz projekt Google Apps Script
1. Otwórz [script.google.com](https://script.google.com/) na koncie Google, którego skrzynkę chcesz porządkować.
2. Kliknij **Nowy projekt** i nazwij go np. `Gmail AI Triage`.
3. Wklej całą zawartość pliku [`Gmail-AI-Triage.js`](Gmail-AI-Triage.js) do pliku `Kod.gs` (zastępując domyślną pustą funkcję).
4. *(Opcjonalnie)* W **Ustawienia projektu** (ikona koła zębatego) zaznacz **Pokaż plik manifestu „appsscript.json” w edytorze**, a następnie wklej zawartość [`appsscript.json`](appsscript.json).
5. Zapisz projekt (`Ctrl + S`).

### Krok 3: Zapisz klucz API w Script Properties
1. W lewym menu Apps Script kliknij **Ustawienia projektu** (ikona koła zębatego).
2. Przewiń do sekcji **Właściwości skryptu** (Script Properties) i kliknij **Dodaj właściwość skryptu**.
3. Wpisz:
   * **Właściwość:** `GEMINI_API_KEY`
   * **Wartość:** `<Twój klucz z Google AI Studio>`
4. Kliknij **Zapisz właściwości skryptu**.

### Krok 4: Dostosuj listę VIP (opcjonalnie)
W pliku `Gmail-AI-Triage.js` w sekcji `CONFIG.VIP_SENDERS` możesz dopisać konkretne adresy e-mail lub domeny (np. adres Anety, adres przedszkola, domeny `@gov.pl`), które mają mieć 100% gwarancję pozostania w Odebranych.

### Krok 5: Wykonaj bezpieczny test (`testDryRun`)
1. W edytorze wybierz z górnej listy funkcję **`testDryRun`** i kliknij **Uruchom**.
2. Przy pierwszym uruchomieniu Google poprosi o autoryzację uprawnień (dostęp do Gmaila i wywołań zewnętrznych API) — kliknij **Sprawdź uprawnienia** → wybierz swoje konto → **Zaawansowane** → **Otwórz: Gmail AI Triage** → **Zezwól**.
3. Po chwili na Twoją skrzynkę trafi mail `[Gmail AI Triage] [TRYB TESTOWY — BEZ ARCHIWIZACJI]` z podglądem decyzji AI. Żaden mail nie zostanie jeszcze zarchiwizowany.

### Krok 6: Uruchomienie harmonogramu (6:00, 13:00, 18:00)
1. Gdy wyniki testu będą satysfakcjonujące, wybierz z górnej listy funkcję **`setupTriggers`** i kliknij **Uruchom**.
2. Skrypt automatycznie utworzy 3 codzienne wyzwalacze czasowe dla funkcji `runGmailAiTriage`:
   * **06:00** (`Europe/Warsaw`)
   * **13:00** (`Europe/Warsaw`)
   * **18:00** (`Europe/Warsaw`)
3. Wyzwalacze możesz podejrzeć w lewym menu w zakładce **Reguły** (ikona zegara).

---

## Najważniejsze opcje w `CONFIG`

| Opcja | Domyślna wartość | Opis |
|---|---|---|
| `GEMINI_MODELS` | `['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']` | Kolejność modeli Gemini API z automatycznym retry i fallbackiem przy HTTP 503/429. |
| `SCHEDULE_HOURS` | `[6, 13, 18]` | Godziny codziennych uruchomień (strefa `Europe/Warsaw`). |
| `INCLUDE_IMPORTANT_IN_SUMMARY` | `true` | Czy w podsumowaniu pokazywać także listę istotnych maili zostawionych w Inbox. |
| `SEND_EMPTY_SUMMARY` | `false` | Czy wysyłać raport, gdy w danym przebiegu nic nie zarchiwizowano. |
| `MARK_ARCHIVED_AS_READ` | `false` | Czy oznaczać archiwizowane powiadomienia jako przeczytane. |
| `MIN_ARCHIVE_CONFIDENCE` | `0.75` | Minimalna pewność AI (0–1) wymagana do zarchiwizowania maila. |
| `VIP_SENDERS` | `[]` | Lista adresów/domen, które nigdy nie zostaną zarchiwizowane. |

---

## Funkcje pomocnicze

* `testDryRun()` — uruchamia pełną klasyfikację i wysyła raport podglądowy **bez archiwizowania**.
* `runGmailAiTriage()` — pojedyncze uruchomienie produkcyjne (wywoływane automatycznie przez triggery).
* `setupTriggers()` — tworzy/odświeża wyzwalacze na 6:00, 13:00 i 18:00.
* `removeTriggers()` — zatrzymuje automat (usuwa wszystkie wyzwalacze).
* `resetProcessedHistory()` — czyści pamięć ocenionych wątków (do testów).

---

## Zrzuty ekranu (Konfiguracja)

### Konfiguracja klucza API w Script Properties
![Konfiguracja klucza API (1)](assets/api_keys_setup.jpg)

![Konfiguracja klucza API (2)](assets/api_key_setup2.jpg)

### Konfiguracja wyzwalaczy czasowych (6:00, 13:00, 18:00)
![Konfiguracja wyzwalaczy czasowych](assets/triggers_setup.jpg)

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 1.0.0
* **Licencja:** MIT
