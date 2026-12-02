# Gmail AI Triage — Inbox Zero + kompaktowy raport tabelaryczny AI (Google Apps Script + Gemini API)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Gemini API](https://img.shields.io/badge/Gemini%20API-gemini--3.8--flash-8E75B2.svg)](https://ai.google.dev/)
[![Schedule](https://img.shields.io/badge/Harmonogram-09%3A00%20%7C%2015%3A00-brightgreen.svg)](#krok-6-uruchomienie-harmonogramu-900-i-1500)

Chmurowy automat działający 24/7, który **2 razy dziennie — o 9:00 i 15:00 (`Europe/Warsaw`)** — porządkuje skrzynkę Gmail (Inbox Zero), analizuje **wyłącznie nieobsłużone dotąd wiadomości** (bez etykiety `AI-Triage/*` oraz wątki z nową odpowiedzią, począwszy od daty startu raportu) i wysyła lekki, zbity, tabelaryczny raport HTML podzielony na sekcje tematyczne, z gotowymi propozycjami odpowiedzi AI i 1-klik blokowaniem adresów prosto w **Arkuszu Google**.

---

## Przykładowy raport w Gmailu

![Przykładowy raport Gmail AI Triage](assets/sample_raport.jpg)

---

## Sekcje raportu i cicha archiwizacja (v3.2)

Puste sekcje są automatycznie ukrywane. Kolor grupy wyznacza wyłącznie **prawa ramka (4 px)** oraz delikatny pasek tytułu:

### Grupa ISTOTNE — prawa ramka **jasno niebieska** (`AI-Triage/Istotne`)
* **Istotne / Ada i Maja** — przedszkole, szkoła, nauka, e-Dziennik, zajęcia dodatkowe, zebrania i wszystkie sprawy dotyczące Ady i Mai.
* **Istotne / Elektrimont Sp. z o.o.** — maile dotyczące `@elektrimont.pl` oraz korespondencja służbowa Elektrimont.
* **Istotne / Finanse** — rozliczenia, ZUS, podatki, dane do wpłat, rachunki i faktury do opłacenia, ważne komunikaty bankowe.
* **Istotne / LinkedIn — wiadomości** — wyłącznie bezpośrednie wiadomości prywatne (DM / InMail) na LinkedIn.
* **Istotne / Pozostałe** — inne realnie ważne i bezpośrednie sprawy wymagające uwagi lub decyzji.

### Grupa BIEŻĄCE — prawa ramka **jasno beżowa** (`AI-Triage/Sprawy-biezace`)
* **Bieżące / Kalendarz** — powiadomienia, zaproszenia i przypomnienia z kalendarza.
* **Bieżące / Zakupy** — informacje ze sklepów internetowych (Allegro, Amazon, Temu, AliExpress i inne): potwierdzenia zamówień, płatności, faktury/paragony/rachunki zakupowe, zwroty i reklamacje.
* **Bieżące / Kurier** — informacje o przesyłkach i dostawach: InPost / Paczkomat, DPD, GLS, DHL, Allegro One / Allegro One Box, Orlen Paczka, Poczta Polska, statusy „w drodze”, kody odbioru, awiza.
* **Bieżące / Pozostałe** — inne użyteczne bieżące informacje (np. rezerwacje, bilety).

### Grupa DO WIADOMOŚCI — prawa ramka **bardzo jasno szara** (`AI-Triage/Do-wiadomosci`)
* **Do wiadomości** — wyłącznie zmiany polityk, regulaminów lub cenników, na które naprawdę warto rzucić okiem.

### Cicha archiwizacja (niewidoczne w raporcie)
* **Powiadomienia LinkedIn o postach / artykułach / feedzie:** automatycznie archiwizowane z dodaną etykietą **`LinkedIn`** (+ `AI-Triage/Pominiete`), nie zaśmiecają raportu.
* **Pozostały szum (promocje, marketing, reklamy, nieistotne regulaminy):** automatycznie archiwizowane z etykietą `AI-Triage/Pominiete` i **niepokazywane w raporcie**.

### Kolumny i interakcje w tabeli raportu
| Element | Działanie |
|---|---|
| **Nadawca** | Nazwa nadawcy + krótka data/godzina (`dd.MM HH:mm`). |
| **Temat** | Kliknięcie tytułu przechodzi bezpośrednio do wiadomości w Gmailu (przy nowej odpowiedzi pokazuje mikro-etykietę `Nowa odp.`). |
| **Podsumowanie** | Opcjonalny konkret w mikro-tagu (np. `do 14:00`, `420 zł`, `kod 482910`) + 1 krótkie zdanie podsumowania. |
| **`↗`** | Otwiera wiadomość w nowym oknie / karcie. |
| **`↩`** | Otwiera nowe okno odpowiedzi w Gmailu **z gotową zaproponowaną odpowiedzią AI** (podświetlone na niebiesko, gdy AI przygotowało odpowiedź). |
| **`⊘`** | 1 kliknięciem **automatycznie dodaje adres nadawcy do czarnej listy w Arkuszu Google** (na stronie potwierdzenia możesz 1 klikiem rozszerzyć blokadę na całą domenę albo cofnąć). |

---

## Zasada startu i wykrywania nieobsłużonych wiadomości

1. **Start bez zaległości (`START_DATE`):** przy pierwszym produkcyjnym uruchomieniu skrypt automatycznie zapisuje dzisiejszą datę (`GMAIL_AI_TRIAGE_START_DATE`), więc na start **nie wyłapuje wczorajszych i wcześniejszych nieoznaczonych maili**, a od kolejnego dnia wyłapuje także nieobsłużone maile z poprzedniego wieczora (do `MAX_LOOKBACK_DAYS: 7`).
2. **Etykiety `AI-Triage/*` + nowe odpowiedzi:** skrypt pomija wątki posiadające którąkolwiek etykietę `AI-Triage` / `AI-Triage/*`. Jeśli jednak w już oznaczonym wątku przyjdzie **nowa odpowiedź od nadawcy**, wątek ponownie pojawia się w raporcie (`Nowa odp.`), a jego etykieta priorytetu jest automatycznie aktualizowana.

---

## Hybrydowa czarna lista (Arkusz Google + 1-klik `⊘` z raportu)

* **Arkusz Google (`Gmail AI Triage — Czarna lista`):** tabela `Wpis (adres lub domena) | Typ | Aktywny (checkbox) | Źródło | Data dodania / Notatka`. Każda zmiana ręczna w arkuszu działa od razu przy kolejnym uruchomieniu.
* **Przycisk `⊘` w raporcie (Web App):** natychmiast dopisuje adres nadawcy do Arkusza Google.
* **Panel Web App:** pełna lista zsynchronizowana z Arkuszem Google (+ Dodaj, Włącz/Wyłącz, Usuń, link Otwórz Arkusz ↗).

---

## Kompletna instrukcja konfiguracji (krok po kroku)

### Krok 1: Uzyskaj klucz Gemini API
1. Wejdź na [Google AI Studio — API Keys](https://aistudio.google.com/apikey), utwórz i skopiuj klucz API.

### Krok 2: Wklej kod i manifest w Google Apps Script
1. Otwórz projekt na [script.google.com](https://script.google.com/) i wklej [`Gmail-AI-Triage.js`](Gmail-AI-Triage.js) do `Kod.gs`.
2. W **Ustawienia projektu** włącz **Pokaż plik manifestu „appsscript.json”** i wklej zawartość [`appsscript.json`](appsscript.json).
3. Zapisz projekt (`Ctrl + S`).

### Krok 3: Dodaj `GEMINI_API_KEY` w Script Properties
1. **Ustawienia projektu → Właściwości skryptu → Dodaj właściwość skryptu:**
   * **Właściwość:** `GEMINI_API_KEY`
   * **Wartość:** `<Twój klucz z Google AI Studio>`

![Konfiguracja klucza API (1)](assets/api_keys_setup.jpg)

![Konfiguracja klucza API (2)](assets/api_key_setup2.jpg)

### Krok 4: Połącz Arkusz Google + Web App (przyciski `⊘`)
1. **Arkusz Google:** w edytorze wybierz funkcję **`setupBlacklistSheet`** i kliknij **Uruchom** (zatwierdź uprawnienia do Google Sheets). Skrypt utworzy arkusz, zapisze `BLACKLIST_SHEET_ID` i wypisze link w Dzienniku wykonania.
2. **Web App:** kliknij **Wdróż → Nowe wdrożenie** (lub przy aktualizacji: **Zarządzaj wdrożeniami → Edytuj → Nowa wersja → Wdróż**), typ **Aplikacja internetowa**, *Wykonaj jako: Ja*, *Kto ma dostęp: Tylko ja* (lub *Każdy* przy wielu kontach Google w przeglądarce — dostęp chroni losowy token).
3. **Kliknij raz wygenerowany link `/exec`** — panel sam automatycznie zapisze swój adres jako `WEB_APP_URL` (możesz go też wpisać ręcznie w *Właściwości skryptu → `WEB_APP_URL`* albo uruchomić `setWebAppUrl('https://script.google.com/macros/s/.../exec')`).

### Krok 5: Diagnostyka i test (`checkSetup` → `testDryRun`)
1. Uruchom **`checkSetup`** — sprawdź w logu, że wszystkie komponenty mają status `[OK]`.
2. Uruchom **`testDryRun`** — otrzymasz podgląd raportu `[TEST]` bez archiwizacji i bez etykietowania.

### Krok 6: Harmonogram (9:00 i 15:00)
1. Uruchom **`setupTriggers`** — ustawi codzienne wyzwalacze o **09:00** i **15:00** (`Europe/Warsaw`).

![Konfiguracja wyzwalaczy czasowych](assets/triggers_setup.jpg)

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 3.2.0
* **Licencja:** MIT
