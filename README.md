# Hans & Ich · AK Paper Picks Abstimmung

Abstimmungsseite für die „Paper Picks“ im Newsletter des Arbeitskreises Wissenschaft der D.A.F.

- Mitglieder öffnen die Seite über ihren persönlichen Link (`?k=CODE`), wählen je Kategorie 4 Paper,
  schlagen fehlende Paper vor und reichen Studienpartner-Gesuche ein.
- Abstracts lädt der Browser beim Aufklappen direkt aus PubMed (NCBI E-Utilities).
- Stimmen, Vorschläge und Gesuche liegen in einem Google Sheet (Backend: `apps-script/Code.gs`).
  Namen, E-Mail-Adressen und Codes stehen nur dort, nicht in diesem Repo.

## Dateien
| Datei | Inhalt |
|---|---|
| `index.html` | die Seite |
| `kandidaten.json` | Kandidaten der aktuellen Runde (Runde, Frist, Paper) |
| `config.js` | Adresse der Apps-Script-Web-App; leer = Vorschau mit Beispieldaten |
| `apps-script/Code.gs` | Backend für das Google Sheet |

## Ablauf pro Quartal
1. Claude erstellt die Kandidatenliste und aktualisiert `kandidaten.json`.
2. Im Sheet unter „Einstellungen“ Runde und Frist anpassen.
3. Einladungsmails mit den persönlichen Links verschicken.
4. Nach Fristende exportiert das Sheet das Ergebnis als CSV in den Drive-Ordner.
