# Google Antigravity — `project-migration-backup`

Skill i skrypt pomocniczy PowerShell 5.1 dla **Google Antigravity**, który tworzy kompletną, przenośną paczkę migracyjną (`.zip`) wybranego projektu wraz z pełnym kontekstem bieżącej sesji AI (`brain`, `conversations`, lokalne reguły/skille oraz plik `HANDOFF_CONTEXT.md`).

## Zawartość modułu

```text
project-migration-backup/
├── SKILL.md                           # Definicja skilla Google Antigravity
├── scripts/
│   └── create-migration-backup.ps1    # Skrypt PowerShell 5.1 (Prepare & Pack)
├── examples/
│   └── prompt-do-wklejenia.md         # Gotowe prompty (ze skillem i standalone)
└── README.md                          # Dokumentacja modułu
```

## Instalacja w Google Antigravity

Skopiuj cały katalog `project-migration-backup` do globalnego katalogu skilli Antigravity:

```powershell
Copy-Item -Path ".\Google Antigravity\project-migration-backup" `
          -Destination "$env:USERPROFILE\.gemini\config\skills\project-migration-backup" `
          -Recurse -Force
```

## Jak używać

W dowolnej sesji Antigravity wklej:

```text
Użyj skilla project-migration-backup i przygotuj kompletną paczkę migracyjną tego projektu do przeniesienia na inny komputer. Zapytaj mnie najpierw o nazwę projektu i potwierdzenie ścieżki docelowej backupu.
```

Po uruchomieniu agent:
1. Zapyta o **nazwę projektu** oraz potwierdzenie **ścieżki docelowej** (domyślnie `C:\dane\BACKUP\<YYYY-MM-DD_HH-mm>_<nazwa-projektu>-antigravity.zip`, z opcją zmiany np. na Pulpit).
2. Utworzy w projekcie folder `_MIGRATION_BACKUP` i skopiuje do niego artefakty sesji z `.gemini\antigravity\brain`, `.gemini\antigravity\conversations` oraz lokalne reguły/skille (`.agent`, `.agents`, `.gemini`, `GEMINI.md`, `AGENTS.md`).
3. Wygeneruje plik `_MIGRATION_BACKUP\HANDOFF_CONTEXT.md` z podsumowaniem ustaleń, strukturą projektu, listą plików, stanem prac i gotowym promptem wznowienia na nowym komputerze.
4. Spakuje cały katalog projektu (pomijając `node_modules`, `.venv`, `__pycache__`, `.next`, `.cache` itp.) do jednego pliku `.zip`.
5. Wypisze dokładną ścieżkę archiwum `.zip`, jego rozmiar i listę skopiowanych elementów.
