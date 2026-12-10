# Hans & Ich · AK Paper Picks Abstimmung

Abstimmungsseite für die „Paper Picks“ im Newsletter des Arbeitskreises Wissenschaft der D.A.F.

- Mitglieder öffnen die Seite über ihren persönlichen Link (`?k=CODE`), wählen je Kategorie 4 Paper,
  schlagen fehlende Paper vor und reichen Studienpartner-Gesuche ein.
- Abstracts lädt der Browser beim Aufklappen direkt aus PubMed (NCBI E-Utilities).
- Das Kernteam prüft die Vorauswahl vorab (Reiter „Prüfung“), sieht Ergebnisse und Beteiligung
  und bearbeitet danach den Newsletter-Entwurf gemeinsam (Reiter „Redaktion“, mit Freigabe).
- Stimmen, Vorschläge und Gesuche liegen in einem Google Sheet (Backend: `apps-script/Code.gs`).
  Namen, E-Mail-Adressen und Codes stehen nur dort, nicht in diesem Repo.

## Dateien
| Datei | Inhalt |
|---|---|
| `index.html` | die Seite |
| `kandidaten.json` | Kandidaten der aktuellen Runde (Runde, Frist, Paper, Warteliste) |
| `demo-entwurf.json` | Beispiel-Entwurf für die Vorschau (`?demo`) |
| `config.js` | Adresse der Apps-Script-Web-App; leer = Vorschau mit Beispieldaten |
| `apps-script/Code.gs` | Backend für das Google Sheet |

## Ablauf pro Quartal
Die Phase steht im Sheet unter „Einstellungen“ → „Phase“.
1. Claude erstellt die Kandidatenliste und aktualisiert `kandidaten.json` (mit Warteliste).
2. Phase „Prüfung“: das Kernteam markiert ungeeignete Paper (1 Tag); Mitglieder sehen noch keine Abstimmung.
3. Phase „Abstimmung“: Einladungsmails mit den persönlichen Links, Frist 7 Tage, Erinnerung an Tag 5.
4. Nach Fristende exportiert das Sheet das Ergebnis als CSV in den Drive-Ordner.
5. Claude legt den Entwurf als „Paper Picks <Runde> Entwurf.json“ in den Export-Ordner; Phase „Redaktion“.
6. Das Kernteam bearbeitet den Entwurf live; mit 2 Freigaben ist er gesperrt, Claude erstellt die Endfassung.
