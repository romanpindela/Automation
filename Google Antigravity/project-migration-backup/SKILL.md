---
name: project-migration-backup
description: >-
  Tworzy kompletną paczkę migracyjną (.zip) wybranego projektu wraz z pełnym kontekstem
  sesji Google Antigravity (.gemini/antigravity/brain, .gemini/antigravity/conversations,
  lokalne reguły/skille .agent/.agents/.gemini) oraz plikiem HANDOFF_CONTEXT.md do wznowienia
  pracy na innym komputerze. Używaj zawsze, gdy użytkownik prosi o backup projektu,
  przygotowanie paczki migracyjnej, eksport projektu z kontekstem konwersacji lub przeniesienie
  projektu na inny komputer.
---

# Paczka Migracyjna i Backup Projektu (`project-migration-backup`)

Ten skill przygotowuje kompletną, przenośną paczkę migracyjną (`.zip`) projektu wraz z pełnym kontekstem bieżącej sesji Antigravity, dzięki czemu można bez strat wznowić pracę na innym komputerze.

## Krok 1: Interaktywne potwierdzenie parametrów (OBOWIĄZKOWE)

Przed wykonaniem jakichkolwiek operacji na plikach **zawsze** ustal bieżące wartości domyślne i poproś użytkownika o potwierdzenie:

1. **Katalog źródłowy projektu** — domyślnie aktywny workspace (bieżący katalog roboczy projektu).
2. **Nazwa projektu do backupu** — domyślnie nazwa folderu głównego projektu (np. `MojProjekt`).
3. **Ścieżka docelowa archiwum `.zip`** — domyślnie:
   `C:\dane\BACKUP\<YYYY-MM-DD_HH-mm>_<nazwa-projektu>-antigravity.zip`
   *(gdzie `<YYYY-MM-DD_HH-mm>` to aktualna data i godzina, np. `2026-12-07_11-05_Audyt-VCA-antigravity.zip`)*.

Zadaj użytkownikowi krótkie pytanie (możesz użyć `ask_question` lub pytania w czacie), proponując domyślną nazwę projektu oraz wybór ścieżki docelowej:
- **(Zalecane)** Domyślna ścieżka: `C:\dane\BACKUP\<YYYY-MM-DD_HH-mm>_<nazwa-projektu>-antigravity.zip`
- Pulpit: `%USERPROFILE%\Desktop\<YYYY-MM-DD_HH-mm>_<nazwa-projektu>-antigravity.zip`
- Własna ścieżka (użytkownik podaje inną nazwę projektu lub katalog docelowy)

**Poczekaj na odpowiedź użytkownika zanim przejdziesz do Kroku 2.**

---

## Krok 2: Przygotowanie `_MIGRATION_BACKUP` i skopiowanie kontekstu sesji

Po potwierdzeniu parametrów uruchom skrypt pomocniczy w trybie `Prepare`, podając:
- `-ProjectPath` — bezwzględna ścieżka katalogu głównego projektu,
- `-ConversationId` — bieżące `Conversation ID` z metadanych sesji (np. `899c68e4-...`).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\project-migration-backup\scripts\create-migration-backup.ps1" `
  -Action Prepare `
  -ProjectPath "<SCIEZKA_PROJEKTU>" `
  -ConversationId "<CONVERSATION_ID>"
```

Skrypt automatycznie:
1. Utworzy (lub odświeży) katalog `<SCIEZKA_PROJEKTU>\_MIGRATION_BACKUP`.
2. Skopiuje artefakty i logi bieżącej sesji z `%USERPROFILE%\.gemini\antigravity\brain\<CONVERSATION_ID>` do `_MIGRATION_BACKUP\antigravity_brain\<CONVERSATION_ID>`.
3. Skopiuje pliki konwersacji odpowiadające `<CONVERSATION_ID>` z `%USERPROFILE%\.gemini\antigravity\conversations` do `_MIGRATION_BACKUP\antigravity_conversations\`.
4. Skopiuje ewentualne lokalne reguły/skille z katalogu projektu (`.agent`, `.agents`, `_agent`, `_agents`, `.gemini`, `GEMINI.md`, `AGENTS.md`) do `_MIGRATION_BACKUP\local_customizations\`.
5. Zwróci wynik JSON z listą skopiowanych zasobów oraz skróconym drzewem katalogów projektu (z pominięciem katalogów cache).

---

## Krok 3: Wygenerowanie `HANDOFF_CONTEXT.md`

Na podstawie historii bieżącej konwersacji oraz struktury projektu zwróconej w Kroku 2 utwórz plik:
`<SCIEZKA_PROJEKTU>\_MIGRATION_BACKUP\HANDOFF_CONTEXT.md`

Plik **musi** zawierać następujące sekcje:

1. **Metadane migracji**
   - Nazwa projektu, data i godzina utworzenia backupu, oryginalna ścieżka projektu, `Conversation ID`, docelowa ścieżka archiwum `.zip`.
2. **Podsumowanie dotychczasowych ustaleń**
   - Główny cel projektu, kluczowe decyzje techniczne/biznesowe, założenia, ograniczenia oraz preferencje użytkownika ustalone w trakcie sesji.
3. **Struktura katalogów projektu**
   - Czytelne drzewo głównych folderów i plików projektu (bez `node_modules`, `.venv`, itp.) z krótkim opisem roli kluczowych katalogów.
4. **Lista wygenerowanych plików wynikowych**
   - Zestawienie wszystkich istotnych plików utworzonych lub zmodyfikowanych w projekcie oraz skopiowanych artefaktów z `antigravity_brain`.
5. **Aktualny stan prac**
   - Co zostało ukończone, co jest w toku, znane problemy/ryzyka oraz konkretna lista najbliższych kroków (TODO).
6. **Instrukcja wznowienia pracy na nowym komputerze**
   - Krótka instrukcja krok po kroku (rozpakowanie `.zip`, ewentualne odtworzenie środowiska typu `npm install` / `venv`, opcjonalne przekopiowanie `antigravity_brain` i `antigravity_conversations` do `%USERPROFILE%\.gemini\antigravity\`).
   - **Gotowy prompt startowy** w bloku kodu, który użytkownik może wkleić w nowej konwersacji Antigravity na nowym komputerze, np.:
     > „Wznawiamy pracę nad projektem przeniesionym z innego komputera. Przeczytaj plik `_MIGRATION_BACKUP/HANDOFF_CONTEXT.md` oraz przejrzyj zawartość `_MIGRATION_BACKUP/antigravity_brain/`, a następnie potwierdź zrozumienie aktualnego stanu prac i zaproponuj realizację pierwszego kroku z listy TODO.”

---

## Krok 4: Spakowanie projektu do archiwum `.zip`

Po zapisaniu `HANDOFF_CONTEXT.md` uruchom skrypt w trybie `Pack`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\project-migration-backup\scripts\create-migration-backup.ps1" `
  -Action Pack `
  -ProjectPath "<SCIEZKA_PROJEKTU>" `
  -ProjectName "<NAZWA_PROJEKTU>" `
  -OutputZipPath "<DOCELOWA_SCIEZKA_ZIP>"
```

Skrypt:
- Automatycznie utworzy katalog docelowy (np. `C:\dane\BACKUP\`), jeśli nie istnieje.
- Spakuje cały katalog roboczy projektu wraz z `_MIGRATION_BACKUP` (w tym `HANDOFF_CONTEXT.md`), `.git` oraz plikami konfiguracyjnymi.
- Pominie zbędne katalogi tymczasowe i cache: `node_modules`, `.venv`, `venv`, `env`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.tox`, `.next`, `.nuxt`, `.turbo`, `.parcel-cache`, `.sass-cache`, `.cache`, `coverage`, `.DS_Store`, `Thumbs.db`.
- Pominie sam plik docelowy `.zip` (zabezpieczenie przed rekurencją).
- Zwróci JSON z dokładną ścieżką `.zip`, rozmiarem (MB), liczbą spakowanych plików, listą pominiętych katalogów oraz ewentualnymi ostrzeżeniami (np. zablokowane pliki).

---

## Krok 5: Weryfikacja i raport końcowy

Sprawdź w wyniku JSON, czy `Status` to `"OK"` oraz czy rozmiar archiwum > 0. Następnie przedstaw użytkownikowi zwięzłe podsumowanie:

1. **Dokładna ścieżka do archiwum `.zip`** (klikalny link `file:///...`) oraz jego rozmiar i liczba plików.
2. **Lista skopiowanych elementów** w `_MIGRATION_BACKUP`:
   - katalog `antigravity_brain/<conversation-id>` (liczba plików),
   - pliki z `antigravity_conversations` (liczba plików),
   - lokalne reguły/skille w `local_customizations` (jeśli wykryto),
   - wygenerowany plik `HANDOFF_CONTEXT.md`.
3. **Pominięte katalogi cache/tymczasowe** (jeśli wystąpiły) oraz ewentualne ostrzeżenia.

## Powiązane zasoby

- Skrypt automatyzujący: [create-migration-backup.ps1](./scripts/create-migration-backup.ps1)
- Gotowe prompty do wklejenia w Antigravity: [prompt-do-wklejenia.md](./examples/prompt-do-wklejenia.md)
