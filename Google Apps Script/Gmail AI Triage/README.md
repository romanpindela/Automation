# Gmail AI Triage — Inbox Zero + interaktywny panel raportu AI (Google Apps Script + Gemini API)

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-4285F4.svg)](https://developers.google.com/apps-script)
[![Gemini API](https://img.shields.io/badge/Gemini%20API-gemini--3.5--flash--lite-8E75B2.svg)](https://ai.google.dev/)
[![Schedule](https://img.shields.io/badge/Harmonogram-08%3A15%20%7C%2015%3A00-brightgreen.svg)](#krok-6-harmonogram-0815-i-1500)

Chmurowy automat działający 24/7, który **2 razy dziennie — o 08:15 i 15:00 (`Europe/Warsaw`)** — utrzymuje porządek w skrzynce Gmail (**Inbox Zero**), analizuje **wyłącznie nieobsłużone dotąd wiadomości** (oraz nowe odpowiedzi nawet na starych wątkach) i utrzymuje w Odebranych **maksymalnie 1 aktywny mail `[Gmail AI Triage]`** z eleganckim przyciskiem otwierającym interaktywny **panel zarządzania raportem (Web App)** z checkboxami, gotowymi odpowiedziami AI, podglądem na telefonie, listą przesyłek do odbioru i 1-klik blokowaniem w **Arkuszu Google**.

---

## Przykładowy widok (Inbox Zero i interaktywny panel raportu)

### Skrzynka odbiorcza (Inbox Zero — 1 aktywny raport `[Gmail AI Triage]`)
![Widok skrzynki Inbox Zero](assets/new_inbox_look.jpg)

### Interaktywny panel raportu (Web App)
![Przykładowy raport Gmail AI Triage](assets/sample_raport.jpg)

---

## Jak działa wersja 4.3 (Inbox Zero + 1 aktywny raport + Web App + lista przesyłek)

1. **Zawsze maksymalnie 1 raport `[Gmail AI Triage]` w Inbox (`ROLLING_ACTIVE_REPORT: true`):**
   * E-mail zawiera zwięzłe podsumowanie liczbowe sekcji oraz jeden przycisk **`Otwórz raport i zarządzaj wiadomościami →`**.
   * Jeśli poprzedni raport nadal leży w Inbox (niezarchiwizowany), kolejna tura **scala** jego nieobsłużone pozycje z nowymi mailami, wysyła **1 zbiorczy raport** (najnowsze u góry w każdej sekcji) i **automatycznie archiwizuje stary mail raportu**.
   * Jeśli zarchiwizowałeś poprzedni raport → wszystkie jego pozycje uznawane są za ogarnięte i kolejny raport zawiera wyłącznie nowe wiadomości.
   * Jeśli nie przyszły żadne nowe widoczne maile → duplikat nie jest wysyłany.
2. **W Odebranych mogą pozostać**
   * wiadomości bez oceny, w tym pominięte przez filtry, poza zakresem skanowania lub z nową odpowiedzią,
   * maks. 1 najnowszy mail `[Gmail AI Triage]`,
   * maile przywrócone przez Ciebie do ręcznej obsługi (`AI-Triage/Recznie`).

---

## Wznawianie pracy w wersji 4.3

Skrypt przeznacza do 4 min 30 s na skanowanie i ocenę. Pojedyncze żądanie Gemini ma limit 45 s. Skrypt zapisuje oceny po każdej paczce w User Properties, w tym podsumowania i propozycje odpowiedzi. Przy wznowieniu ponownie skanuje Gmail i wykorzystuje zapisane oceny tylko dla tego samego dnia, wątku i ostatniej wiadomości. Po zakończeniu usuwa oceny tymczasowe. Funkcja `resetProcessedHistory` również je usuwa.

Jeśli zabraknie czasu lub ocen, skrypt wstrzymuje wysyłkę raportu i archiwizację. Jednorazowy wyzwalacz `resumeGmailAiTriage` wznawia pracę po co najmniej minucie. Na wypadek nagłego przerwania wykonania skrypt planuje też wznowienie po 7 min, które usuwa przy normalnym zakończeniu lub zastępuje wcześniejszym wznowieniem. Po pięciu wznowieniach czeka na kolejne zwykłe uruchomienie. Tryb `testDryRun` nie tworzy wyzwalaczy ani nie zapisuje ocen do wznowienia.

W projekcie Apps Script wystarczy podmienić kod z `Gmail-AI-Triage.js` i zapisać. Pozostaw dotychczasowe wyzwalacze dzienne i klucz API. Lokalny test uruchom poleceniem `node triage.test.cjs`. Plik testowy nie jest częścią wdrożenia.

## Sekcje raportu i cicha archiwizacja

Puste sekcje są ukrywane. W każdej kategorii maile są sortowane **od najnowszych u góry**. Kolor grupy wyznacza **prawa ramka (4 px)** oraz pasek tytułu:

### 1. Grupa ISTOTNE — prawa ramka **jasno niebieska** (`AI-Triage/Istotne`)
* **Istotne / Ada i Maja** — przedszkole, szkoła, nauka, e-Dziennik, zajęcia dodatkowe, zebrania i wszystkie sprawy dotyczące Ady i Mai.
* **Istotne / Elektrimont Sp. z o.o.** — maile dotyczące `@elektrimont.pl` oraz korespondencja służbowa Elektrimont.
* **Istotne / Finanse** — rozliczenia, ZUS, podatki, dane do wpłat, rachunki i faktury do opłacenia, ważne komunikaty bankowe.
* **Istotne / LinkedIn — wiadomości** — wyłącznie bezpośrednie wiadomości prywatne (DM / InMail) na LinkedIn.
* **Istotne / Pozostałe** — inne realnie ważne i bezpośrednie sprawy wymagające uwagi lub decyzji.

### 2. Grupa BIEŻĄCE — prawa ramka **jasno beżowa** (`AI-Triage/Sprawy-biezace`)
* **Bieżące / Kalendarz** — powiadomienia, zaproszenia i przypomnienia z kalendarza.
* **Bieżące / Kurier** — **wyłącznie** przesyłki wymagające uwagi **dzisiaj**: wydane do doręczenia dzisiaj („w doręczeniu”, okno godzinowe, kontakt kuriera), dzisiejsze próby doręczenia/awizo oraz paczki dostarczone i czekające dzisiaj w punkcie odbioru / Paczkomacie (z kodem odbioru).

### 3. Grupa DO WIADOMOŚCI — prawa ramka **bardzo jasno szara** (`AI-Triage/Do-wiadomosci`)
* **Do wiadomości / Zakupy** — sklepy internetowe (Allegro, Amazon, Temu, AliExpress i inne): zamówienia, płatności, faktury/paragony, zwroty, reklamacje oraz **wszystkie pozostałe statusy dostaw** (nadanie, przekazanie kurierowi, „w drodze / sortownia”, dostawy w kolejnych dniach, potwierdzenia odbioru).
* **Do wiadomości / Regulaminy i zmiany** — wyłącznie istotne zmiany polityk, regulaminów lub cenników warte uwagi.
* **Do wiadomości / Pozostałe** — inne użyteczne sprawy informacyjne (np. rezerwacje, bilety, aktualizacje usług).

### Cicha archiwizacja (niewidoczne w raporcie)
* **Powiadomienia LinkedIn o postach / artykułach / feedzie:** automatycznie archiwizowane z etykietą **`LinkedIn`** (+ `AI-Triage/Pominiete`).
* **Pozostały szum (promocje, marketing, reklamy, drobne regulaminy):** automatycznie archiwizowane z etykietą `AI-Triage/Pominiete`.

---

## Interaktywny panel raportu (Web App — telefon i komputer)

Po kliknięciu **`Otwórz raport i zarządzaj wiadomościami →`** (lub wejściu na Twój stały link Rebrandly) otwiera się strona zarządzania raportem:

| Funkcja | Działanie |
|---|---|
| **Checkbox przy każdym mailu** | Zaznaczanie pojedynczych wiadomości (na telefonie działa kliknięcie w cały wiersz). |
| **Checkbox w nagłówku sekcji** | 1 kliknięciem zaznacza/odznacza **wszystkie maile z danej kategorii** (np. `☐ Istotne / Finanse`). |
| **`↻ Odśwież`** | Ładuje najnowszą wersję raportu pod stałym adresem (przydatne, gdy trzymasz kartę otwartą przez cały dzień). |
| **`Zaznacz wszystko` / `Odznacz`** | Zaznaczenie lub odznaczenie całej listy raportu. |
| **Kliknięcie w temat** | **Komputer:** otwiera wątek bezpośrednio w Gmail Web (`#all/<id>`). **Telefon:** otwiera szybki, wbudowany podgląd wątku (`action=view`) z pełną treścią, załącznikami i ramką odpowiedzi AI. |
| **`↩ Odpowiedz`** | Indywidualny przycisk przy każdym mailu z **gotową sugerowaną odpowiedzią AI**: na **telefonie** otwiera bezpośrednio zainstalowaną aplikację Gmail (`mailto:`), na **komputerze** okno pisania w Gmail Web. |
| **`✓ Archiwizuj`** *(dolny pasek)* | Archiwizuje zaznaczone maile i usuwa je z bieżącego oraz wszystkich kolejnych raportów (etykieta `AI-Triage/Wykluczone`). Gdy zarchiwizujesz **wszystkie** maile z raportu, automatycznie archiwizuje również sam mail raportu `[Gmail AI Triage]` w Inbox — skrzynka odbiorcza staje się całkowicie pusta (**Inbox Zero**). |
| **`⤓ Przywróć zaznaczone do Inbox`** *(dolny pasek)* | Przenosi zaznaczone maile do **Inbox** jako nieprzeczytane i nadaje etykietę `AI-Triage/Recznie` (trwale wyłączone z triage i auto-archiwizacji). |
| **`⊘ Zablokuj nadawców`** *(dolny pasek)* | Zbiorczo dodaje adresy zaznaczonych nadawców do czarnej listy w **Arkuszu Google**. |

---

## Niezawodność i mechanizmy bezpieczeństwa

1. **Start bez zaległości (`START_DATE`):** przy pierwszym uruchomieniu produkcyjnym zapisuje dzisiejszą datę (`GMAIL_AI_TRIAGE_START_DATE`), a od kolejnego dnia wyłapuje również nieobsłużone maile z poprzedniego wieczora (do `MAX_LOOKBACK_DAYS: 7`).
2. **100% wykrywanie nowych odpowiedzi (`processedMap` + `LAST_RUN_TS`):** nawet jeśli bardzo stary wątek wypadł z mapy `processedMap` (przycinanej bezpiecznie poniżej limitu 9 KB `PropertiesService`), nowa odpowiedź nowsza niż `GMAIL_AI_TRIAGE_LAST_RUN_TS` i tak trafi do raportu z odznaką `Nowa odp.`.
3. **Modele Gemini** — po HTTP 503 skrypt od razu wybiera kolejny model w kolejności `gemini-3.5-flash-lite` → `gemini-3.8-flash` → `gemini-3.1-flash-lite`. Po HTTP 429 ponawia próbę po 2 s. Log pokazuje zużycie tokenów, jeśli API zwróci pole `usage`.
4. **Bezpieczne kodowanie UTF-8 / emoji:** 4-bajtowe emoji w tematach (np. z Google Calendar) konwertowane są na encje HTML (`&#...;`), więc nie zamieniają się w ``.
5. **Prywatność i rotacja tokenu:** `store: false` w Gemini Interactions API, przechowywanie `GEMINI_API_KEY` wyłącznie w Script Properties oraz funkcja `rotateWebAppToken()` do natychmiastowej zmiany tokenu dostępu Web App.

---

## Moduł przesyłek do odbioru (Google Sheets + mobilny widok Web App)

Skrypt automatycznie wykrywa w Gmailu powiadomienia przesyłkowe (bez zewnętrznych API kurierskich — zero dodatkowych uprawnień OAuth), paruje maile **„czeka na odbiór / w doręczeniu”** z mailami **„odebrano / doręczono”**, archiwizuje je pod etykietą `AI-Triage/Przesylki` i utrzymuje zawsze aktualną listę w zakładce **`Przesyłki`** (w tym samym Arkuszu Google co czarna lista) oraz pod adresem Web App `?action=parcels`.

* **5 kategorii odbioru:**
  1. `Paczkomat InPost Borsucza 12`
  2. `Paczkomat AllegroOne Zielonogórska`
  3. `Paczkomat Orlen`
  4. `Kurier Borsucza` *(dzisiejsze doręczenia kurierskie z wykryciem rodzaju kuriera, np. `Kurier DPD`, `Kurier InPost`, `Kurier DHL`, `Kurier GLS`, `Kurier UPS`, `Kurier FedEx`, `Kurier Pocztex`)*
  5. `Odbiór zamówienia w Sklepie`
* **Wyciągane dane:** lokalizacja / punkt, kod odbioru (z przyciskiem `Kopiuj`), nadawca, zawartość paczki, numer przesyłki i termin odbioru.
* **W raporcie email Triage:** pojawia się zwięzła karta **Przesyłki do odbioru** z bezpośrednim linkiem do listy w Web App oraz podsumowaniem **Dodano do listy (`+`)** i **Usunięto / odebrane (`-`)**.
* **W mobilnym Web App:** 1-klik przycisk **`✓ Odebrano`** (z opcją `Cofnij`), link do oryginalnego maila oraz formularz ręcznego dodania przesyłki (np. z samego SMS-a).
* **Opcjonalna ręczna inicjalizacja zakładki:** uruchom raz funkcję `setupParcelsSheet()` (lub pozwól, aby utworzyła się automatycznie przy pierwszej przesyłce).

---

## Hybrydowa czarna lista (Arkusz Google + Web App)

* **Arkusz Google (`Gmail AI Triage — Czarna lista`):** tabela `Wpis (adres lub domena) | Typ | Aktywny (checkbox) | Źródło | Data dodania / Notatka` — obsługuje konkretne adresy (`jan@firma.pl`) oraz całe domeny (`@stomatologiapark.pl`).
* **Panel Web App:** pełne zarządzanie (+ Dodaj, Włącz/Wyłącz, Usuń, link Otwórz Arkusz ↗ oraz powrót `← Wróć do aktualnego raportu`).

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

### Krok 4: Połącz Arkusz Google + Web App
1. **Arkusz Google:** w edytorze wybierz funkcję **`setupBlacklistSheet`** i kliknij **Uruchom** (zatwierdź uprawnienia do Google Sheets). Skrypt utworzy arkusz, zapisze `BLACKLIST_SHEET_ID` i wypisze link w Dzienniku wykonania.
2. **Web App:** kliknij **Wdróż → Nowe wdrożenie** (przy każdej kolejnej aktualizacji kodu: **Wdróż → Zarządzaj wdrożeniami → ikona ołówka → Wersja: Nowa wersja → Wdróż**), typ **Aplikacja internetowa**, *Wykonaj jako: Ja*, *Kto ma dostęp: Tylko ja* (lub *Każdy* przy wielu kontach Google w przeglądarce — dostęp chroni losowy token).
3. **Kliknij raz wygenerowany link `/exec`** — panel sam automatycznie zapisze swój adres jako `WEB_APP_URL` (możesz go też ustawić przez `setWebAppUrl('https://script.google.com/macros/s/.../exec')`).

### Krok 4b *(Opcjonalnie)*: 1 przyjazny adres w Rebrandly (działa przy kolejnych raportach i aktualizacjach)
1. Uruchom w Apps Script funkcję **`getPermanentReportUrl`** — w Dzienniku wykonania dostaniesz stały URL docelowy (bez parametru `run=`):
   * **Zalecany (gdy _Kto ma dostęp: Tylko ja_):** sam czysty adres `https://script.google.com/macros/s/<ID>/exec` (bez tokenu — dostęp chroni logowanie na Twoje konto Google).
   * **Z tokenem (tylko jeśli _Kto ma dostęp: Każdy_):** najpierw uruchom **`rotateWebAppToken`**, aby wygenerować świeży token, a następnie użyj linku `.../exec?token=<NOWY_TOKEN>` i ustaw nieoczywisty alias w Rebrandly.
2. W [Rebrandly](https://app.rebrandly.com/) utwórz krótki link (np. `rebrand.ly/moj-triage`) prowadzący do tego stałego adresu.
3. *(Opcjonalnie)* Uruchom w Apps Script `setPublicReportUrl('https://rebrand.ly/moj-triage')` (lub wpisz adres w `CONFIG.PUBLIC_REPORT_URL`), aby główny przycisk w mailu również prowadził przez Twój przyjazny adres.
4. Przy kolejnych aktualizacjach kodu w Apps Script aktualizuj **zawsze** przez **Wdróż → Zarządzaj wdrożeniami → Edytuj → Nowa wersja → Wdróż** — adres docelowy `/exec` w Rebrandly **nigdy się nie zmieni**.

### Krok 5: Diagnostyka i test (`checkSetup` → `testDryRun`)
1. Uruchom **`checkSetup`** — sprawdź w logu, że wszystkie komponenty mają status `[OK]`.
2. Uruchom **`testDryRun`** — otrzymasz podgląd raportu `[TEST]` bez archiwizacji i bez etykietowania.

### Krok 6: Harmonogram (08:15 i 15:00)
1. Uruchom **`setupTriggers`** — usunie wszystkie poprzednie wyzwalacze czasowe triagu (`runGmailAiTriage`) i pozostawi wyłącznie 2 codzienne uruchomienia o **08:15** oraz **15:00** (`Europe/Warsaw`).

![Konfiguracja wyzwalaczy czasowych](assets/triggers_setup.jpg)

---

## Autor i wersja

* **Autor:** Roman Pindela (`roman.pindela@gmail.com`)
* **GitHub:** [@romanpindela](https://github.com/romanpindela)
* **Wersja:** 4.3.0
* **Licencja:** MIT
