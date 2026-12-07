# Gotowe prompty do wklejenia w Google Antigravity

## Wersja 1: Krótki prompt (korzysta z zainstalowanego skilla `project-migration-backup`)

Wklej w dowolnej sesji Antigravity, gdy chcesz zrobić backup i paczkę migracyjną projektu:

```text
Użyj skilla project-migration-backup i przygotuj kompletną paczkę migracyjną tego projektu do przeniesienia na inny komputer. Zapytaj mnie najpierw o nazwę projektu i potwierdzenie ścieżki docelowej backupu.
```

---

## Wersja 2: Pełny prompt standalone (działa nawet na komputerze bez zainstalowanego skilla)

```text
Przygotuj kompletną paczkę migracyjną tego projektu do przeniesienia na inny komputer.

Najpierw zapytaj mnie o:
1. Nazwę projektu do backupu (zaproponuj nazwę bieżącego katalogu roboczego jako domyślną).
2. Potwierdzenie ścieżki docelowej backupu — domyślnie:
   C:\dane\BACKUP\<YYYY-MM-DD_HH-mm>_<nazwa-projektu>-antigravity.zip
   (z możliwością zmiany np. na Pulpit lub inną ścieżkę).

Po moim potwierdzeniu wykonaj kolejno poniższe kroki:
1. Utwórz w katalogu głównym projektu folder _MIGRATION_BACKUP.
2. Skopiuj do niego wszystkie artefakty i pliki kontekstowe powiązane z tą konwersacją z mojego profilu użytkownika (katalogi .gemini/antigravity/brain oraz .gemini/antigravity/conversations odpowiadające tej sesji, a także ewentualne lokalne reguły/skille .agent, .agents lub .gemini).
3. Wygeneruj wewnątrz _MIGRATION_BACKUP plik HANDOFF_CONTEXT.md zawierający:
   - kompletne podsumowanie dotychczasowych ustaleń,
   - strukturę katalogów projektu,
   - listę wygenerowanych plików wynikowych,
   - aktualny stan prac (ukończone, w trakcie, TODO),
   - instrukcję i gotowy prompt dla agenta na nowym komputerze, jak wznowić pracę od tego miejsca.
4. Spakuj cały katalog roboczy projektu (wraz z _MIGRATION_BACKUP, pomijając jedynie zbędne pliki tymczasowe/cache typu node_modules, .venv, __pycache__) do jednego archiwum .zip w potwierdzonej ścieżce docelowej (tworząc brakujące katalogi).
5. Na koniec wypisz dokładną ścieżkę do utworzonego archiwum .zip, jego rozmiar oraz listę skopiowanych elementów.
```
