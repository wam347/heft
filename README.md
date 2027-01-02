# Heft

Online-Notizbuch (Lernportfolio) für den Unterricht – eine selbst gehostete Alternative zum Microsoft Class Notebook.
In der Oberfläche heißt die App **JBS** (oben „JBS Memmingen“, auf dem iPad-Home-Bildschirm „JBS“); das persönliche Heft der Schüler heißt **Lernportfolio**.
Arbeitsblätter kommen per `git push`, Schüler beschreiben sie mit Stift oder Tastatur, Lehrkräfte korrigieren
in einer eigenen Ebene und sehen in einer Statusmatrix, wer was erledigt hat.

> **Stand: Prototyp (Stufen 1 und 2 des Konzepts).** Für Tests mit den eigenen Klassen gedacht, noch nicht für den
> Schulbetrieb freigegeben (Datenschutz, Backup, Betrieb siehe unten).

## Was der Prototyp kann

| Bereich | Funktion |
| --- | --- |
| Konten | Eigene Konten; Admin legt Lehrkräfte an, Fachbereichsleitungen legen Klassen an, Klassenleitungen Schüler (Zugangsdaten zum Ausdrucken), Passwort zurücksetzen |
| Material | Ordner im Material-Repo = Klasse/Abschnitt/Datei; PDF direkt, PPTX/DOCX werden über Gotenberg in PDF umgewandelt; Abgleich per Webhook, alle 5 Minuten oder per Knopf |
| Verteilung | Neues Blatt geht sofort an alle Schüler der Klasse; neue Version: Wer noch nicht angefangen hat, bekommt sie automatisch, alle anderen sehen einen Hinweis |
| Bereiche | Inhaltsbibliothek (Abschnitte), Schülerhefte, Lehrerbereich (`_Lehrer/`), eigene Seiten der Schüler (kariert, liniert, leer) |
| Schreiben | Stift (Apple Pencil, Maus, Finger), Textmarker, Radierer, Textfelder per Tastatur, Rückgängig; mit Stift scrollt der Finger (Handballen-Schutz) |
| Notizfläche | Rechts neben jeder Seite, wächst nach rechts mit |
| Korrektur | Eigene rote Ebene der Lehrkraft, Schülereinträge bleiben unverändert; Durchblättern aller Schüler eines Blatts |
| Status | offen → begonnen → abgegeben → korrigiert, jeweils mit Zeitstempel und Verlauf; Abgabe sperrt das Blatt. Ohne Abgabepflicht gilt ein selbst kontrolliertes Blatt als erledigt |
| Übersicht | Statusmatrix Schüler × Blätter |
| Rollen | Admin, Fachbereichsleitung, Klassenleitung, Lehrkraft je Fach; auch mehrere Lehrkräfte in einem Fach |
| Selbstkontrolle | Lösungen als rote Textfelder (#FF0000) oder Textfelder namens „Lösung …“ in PowerPoint werden zu Eingabefeldern; Schüler kontrollieren selbst, jeder Durchgang wird mit Punkten gespeichert, Lösung danach aufdeckbar, Punkte in der Statusmatrix |
| Blattkopf | Name, Datum und Klasse stehen ab dem ersten Öffnen durch den Schüler im Kopf des Blatts |
| Webapps | Eigene Apps als Seite im Notizbuch mit automatischer Anmeldung (signiertes Token); Ergebnisse kommen signiert zurück, das beste zählt; Apps ohne Anmeldung gehen mit `anmeldung: nein` – siehe [WEBAPPS.md](WEBAPPS.md) |
| Rückmeldung | Stempel („Super!“, „Bitte verbessern“ …), Kommentar und Sprachnachricht der Lehrkraft am Blatt; Schüler sehen sie oben am Blatt und als 💬 im Heft |
| Fehlerübersicht | Je Blatt: welche Aufgaben oft falsch sind, mit den häufigsten falschen Antworten, ohne Namen |
| Live-Quiz | Fragen aus Lernkarten und Wortspeichern am Beamer, Antworten auf dem eigenen Gerät; nichts wird gespeichert |
| Wochenrückblick | Schüler sehen, was sie in der Woche gemacht haben, zum Kopieren ins Berichtsheft |
| Unterrichtsmethoden | Kartenabfrage, Zielscheibe, Lerntempoduett und Helfersystem mit Beamer; nichts wird gespeichert |
| Verpasst | Schüler sehen für die Tage, an denen sie gefehlt haben, was dran war und was noch offen ist |
| Lernstand-Blatt | Eine Seite A4 je Schüler zum Drucken, für Gespräche |
| Kompetenzen | Was jeder schon kann, mit Zertifikat als PDF |
| Pfad und Karte | Dasselbe Lernportfolio als Liste, Lernpfad oder Lernkarte, je Klasse einschaltbar; die Schüler wählen selbst |
| Klassen-Pizza | Alle 16 erledigten Blätter der Klasse ein neuer Belag, zwölf Pizzen füllen nach und nach die Speisekarte, ohne Namen |
| Suche | Über Titel und Text aller Blätter, eigene Eintragungen, Seiten, Notizblock, ToDos, Termine, Links und Pinnwand |
| Benachrichtigungen | Aufs iPad/Handy/PC: neues Blatt, Abgabe morgen, Korrektur oder Rückmeldung da, Pinnwand-Nachricht (je Art abschaltbar) |
| Themen | Je Klasse ankreuzen, welches Thema in welchem Fach oder Lernfeld drankommt; Stand gilt im nächsten Schuljahr als Standard |
| Punkte | Als Excel-Datei je Klasse: Übersicht in Prozent und ein Reiter pro Lernfeld |
| Aufträge | Unterricht nach der vollständigen Handlung: Kunden-Ticket je Gruppe, sechs Phasen, gemeinsame Planung und Doku, Gruppen-Chat, Gruppen wechseln |
| Sicherung | Täglich automatisch in einen eigenen Ordner, 7 täglich + 4 wöchentlich + 6 monatlich |
| Export | Ein Blatt oder das ganze Heft als PDF: Deckblatt (Johann-Bierwirth-Schule, Logo, Klasse mit Schuljahr, Ausbildungsberuf), Gesamtinhalt, je Lernfeld/Fach eine eigene Inhaltsseite – alle Einträge anklickbar; Lesezeichen (oben Deckblatt und Inhalt, je Lernfeld auf seine Inhaltsseite), „↑ Inhalt“ unten auf jeder Seite, Seitenzahlen; Notizfläche verbreitert die Seite; Unicode-Schrift, also auch Ukrainisch und Türkisch |

**Noch nicht enthalten:** Upload im Browser (Material kommt über das Git-Repo).

## Rollen der Lehrkräfte

| Rolle | Sieht | Legt fest |
| --- | --- | --- |
| Admin | alles | Fachbereiche und ihre Leitungen, Klassenleitungen, Lehrkräfte |
| Fachbereichsleitung | alle Klassen des Fachbereichs, alle Fächer | Klassenleitungen, Lehrkräfte; legt Klassen an |
| Klassenleitung | ihre Klassen, alle Fächer | Lehrkräfte; verwaltet Schüler, Klassendaten, Spalten im Reiter *Themen* und das Hochstufen |
| Lehrkraft | nur ihre Fächer in der Klasse | Themen, Termine, Aufträge und Prüfungen in ihrem Fach |

- **Wo?** Admin: Klasse *Lehrer* → **Mitglieder** (Fachbereiche, Überblick). Alle anderen Rollen: in der Klasse unter **Mitglieder**.
- **Fach** ist die Überschrift der Spalten im Reiter *Themen*, ohne Überschrift der Name der Spalte. Lernfelder mit gleicher
  Überschrift zählen zusammen. Wird ein Fach umbenannt, behalten es seine Lehrkräfte.
- **Korrigieren** muss nur, wer für das Fach eingetragen ist, auch als Admin oder Leitung. Bei mehreren Lehrkräften sehen alle
  dieselben Abgaben; hat eine Person korrigiert, ist das Blatt für alle erledigt. Leitungen dürfen als Vertretung korrigieren.
  Fragen der Schüler (✋) gehen ebenfalls an die Lehrkräfte des Fachs.
- **Fach ohne Lehrkraft:** Die Klassenleitung sieht die Abgaben als Hinweis auf der Startseite.
- **Prüfungen** im Klassenordner sehen nur die Leitungen, bis sie im Reiter *Prüfungen* ein Fach wählen.
- Pinnwand, gemeinsame Seiten und die Werkzeuge im Reiter *Unterricht* gelten für die ganze Klasse und stehen allen ihren Lehrkräften offen.
- **Umstellung beim ersten Start:** Wer bisher Lehrkraft einer Klasse war, wird dort Klassenleitung und Lehrkraft für alle Fächer.
  IT- und TAI-Klassen kommen in den Fachbereich Informatik, IM-Klassen in Metalltechnik.
- **Fachbereiche** sind vorgegeben: Informatik, Metalltechnik, Elektrotechnik, Fahrzeugtechnik, Bau- und Holztechnik, Pflege,
  Berufsvorbereitung. Sie heißen wie die Ordner im Material und lassen sich nicht umbenennen oder löschen. Weitere kann der Admin
  anlegen, der Name muss zum Ordner passen.

## Starten mit Portainer

1. **Stacks → Add stack → Repository**, URL `https://github.com/wam347/heft`, Compose-Pfad `docker-compose.yml`.
2. Optional unter *Environment variables* Werte anpassen (alle Variablen: [.env.example](.env.example)).
3. Deploy. Die App läuft auf Port `3030`, Gotenberg nur intern.
4. Als `admin` mit dem Startpasswort `lehrer` anmelden. Das Heft verlangt sofort ein neues Passwort, vorher geht nichts anderes. Dann Lehrkraft anlegen, die Klasse **TAI11** anlegen, unter **Mitglieder** die Lehrkraft und die Schüler eintragen –
   ohne eigenes Repo erscheint dann das mitgelieferte Beispielmaterial.

Hinter einem Reverse Proxy (Nginx Proxy Manager, Caddy) mit HTTPS zusätzlich `COOKIE_SECURE=true` setzen.

## Sicherung

Jede Nacht um `BACKUP_TIME` (Standard 02:30, Zeitzone `TZ`, Standard Europe/Berlin) sichert das Heft in den Ordner
`/backup` im Container:

- `db/heft-JJJJ-MM-TT.sqlite.gz` – die Datenbank (alle Einträge, Korrekturen, Termine …), konsistent auch während des Betriebs.
  Aufbewahrt werden die letzten 7 Tage, 4 Wochen (je eine) und 6 Monate (je eine).
- `db/heft-JJJJ-MM-TT_HHMMSS-von-hand.sqlite.gz` und `…-vor-einspielen.sqlite.gz` – Sicherungen über „Jetzt sichern“ und vor dem
  Einspielen. Sie überschreiben die Nachtsicherung nicht. Es bleiben je die 5 neuesten, höchstens 30 Tage.
- `dateien/` – Spiegel aller Dateien (PDFs, Bilder, Downloads, Sprachnachrichten, im Browser hochgeladene Originale). Da sie sich nie ändern, wird nur Neues kopiert.
- `letzte-sicherung.json` – Ergebnis der letzten Sicherung.

Ohne Angabe ist `/backup` ein eigenes Docker-Volume (`heft-backup`). Besser auf eine andere Platte legen: in Portainer
`BACKUP_PATH=/mnt/platte2/heft-backup` setzen (der Ordner muss für Benutzer 1000 beschreibbar sein:
`sudo chown -R 1000:1000 /mnt/platte2/heft-backup`). Zusätzlich empfiehlt sich eine Kopie außer Haus (z. B. Hetzner Storage Box).
Die Karte **💾 Datensicherung** steht für Admins auf der Startseite (unter Lehrkräfte und Webapps) und unter **Einstellungen**:

- **⬇ Sicherung des gesamten Lernportfolios** – der jetzige Stand als eine Datei `lernportfolio-sicherung-JJJJ-MM-TT.tar.gz`
  (Datenbank + alle PDFs, Bilder, Downloads, Sprachnachrichten).
- **⬆ Alles einspielen …** – so eine Datei (oder eine Datenbank-Sicherung `heft-….sqlite.gz`) hochladen. Vorher wird
  der jetzige Stand automatisch gesichert („vor dem Einspielen“), dann startet der Server neu (Docker:
  `restart: unless-stopped`) und die Seite lädt nach ca. 10 Sekunden neu.
- **Sicherung der Datenbank** – jede einzeln herunterladen (⤓) oder zurückholen (↺ Alles); die Dateien kommen dabei
  aus dem Sicherungsordner.
- **Einzeln …** (Liste) und **⬆ Konto oder Klasse einspielen …** (heruntergeladene Datei) – holt nur ein Konto oder eine
  Klasse zurück, ohne Neustart. Was in der Sicherung bearbeitet ist, ersetzt den heutigen Stand; was dort leer war oder erst
  später dazukam, bleibt. Alle anderen behalten ihren Stand. Gelöschte Konten und Klassen kommen so auch wieder. Bilder und
  Sprachnachrichten endgültig gelöschter Konten stehen nur noch in einer heruntergeladenen Sicherung des gesamten Lernportfolios.
  Vorher wird der jetzige Stand gesichert; klappt das nicht, ändert sich nichts. Technik: `src/teilsicherung.js`.

Hinter einem Reverse Proxy (z. B. Nginx Proxy Manager) muss die erlaubte Upload-Größe für große Sicherungen reichen
(`client_max_body_size`).
`BACKUP_TIME=aus` schaltet die automatische Sicherung ab.

**Verschlüsselung:** Auf der Karte legt der Admin einmal ein **Passwort für Sicherungen** fest (mindestens 12 Zeichen). Ab dann ist
jede neue Sicherung mit AES-256 verschlüsselt, auch die nächtliche und der Ordner `dateien/`. Es sind normale ZIP-Dateien mit Passwort: `heft-….zip`,
`lernportfolio-sicherung-….zip` und im Ordner `dateien/` je Datei eine `….sicher.zip`.

- **Ohne Passwort ist eine Sicherung verloren.** Passwort-Manager und verschlossener Umschlag im Schultresor.
- Beim Einspielen fragt das Heft nach dem Passwort, wenn das eingestellte nicht passt (neuer Server, ältere Sicherung).
- Nach einem Wechsel des Passworts brauchen ältere Datenbank-Sicherungen und heruntergeladene Dateien weiter das alte.
- Sicherungen von vorher bleiben unverschlüsselt und lassen sich weiter einspielen. Im Sicherungsordner fallen sie nach und nach weg,
  spätestens nach rund sechs Monaten. Der Ordner `dateien/` wird sofort umgestellt.
- Damit die Nachtsicherung läuft, liegt das Passwort auf dem Server in `/data/sicherung-passwort.json`. Es kommt in keine Sicherung.
  Die Verschlüsselung schützt also die Sicherungen, nicht den Server selbst.
- `geloescht.json` im Sicherungsordner bleibt lesbar, darin stehen nur Nummern.

**Ohne Heft öffnen (Windows):** Datei mit [7-Zip](https://www.7-zip.org/) oder WinRAR öffnen und das Passwort eingeben. Der
Windows-Explorer allein kann AES-verschlüsselte ZIP-Dateien nicht öffnen. Das Passwort darf keine Umlaute enthalten, weil
ZIP-Programme sie verschieden umsetzen. Dateinamen (nur Nummern) und Größen sind auch ohne Passwort zu sehen. Gegen Ausprobieren
schützt bei ZIP vor allem ein langes Passwort, am besten vier zufällige Wörter. Technik: `src/krypto.js` (WinZip-Format AE-2).

**Wiederherstellen:** Stack stoppen, im Volume `/data` die Datei `heft.sqlite` durch die entpackte Sicherung ersetzen
(`gunzip -c heft-2026-12-24.sqlite.gz > heft.sqlite`, dabei `heft.sqlite-wal` und `heft.sqlite-shm` löschen) und den Inhalt
von `dateien/` nach `/data` kopieren. Stack starten. Verschlüsselte Dateien vorher mit 7-Zip entpacken; einfacher ist
„Alles einspielen“.

## Löschen und Löschfrist

Karte **🗑 Konten und Klassen löschen** (Startseite und *Konto*, nur Admin):

- **Frist abgelaufen:** Konten, deren Besitzer die Schule vor mindestens 30 Tagen verlassen haben (`LOESCHFRIST_TAGE`). Das Heft
  löscht nie von selbst, der Admin bestätigt.
- **Verlassen** heißt bei Schülern: in keiner laufenden Klasse mehr (Klasse archiviert, ausgetragen oder gelöscht) oder in LLDAP
  gelöscht. Bei Lehrkräften: in LLDAP gelöscht (nur mit Prüfkonto, siehe [Anmeldung über LLDAP](#anmeldung-über-lldap)). Kommt
  jemand zurück, endet die Frist. Abschlussklassen deshalb jedes Jahr im Schuljahreswechsel archivieren.
- **Sommerferien:** Wer zwischen 1. Juni und 29. September in keiner laufenden Klasse mehr ist, wird frühestens am 30. September fällig.
  So wird niemand gelöscht, der nur auf die neue Klasse wartet. Ist das Schulkonto in LLDAP gelöscht, gelten einfach die 30 Tage.
- **Prüfungen:** Liegen von einem Konto noch geschriebene Prüfungen im Heft, warnt die Karte. Erst sichern, siehe [Prüfungen](#prüfungen).
- **Klasse oder Archiv** und **einzelnes Konto** gehen jederzeit, zur Bestätigung wird der Name eingetippt.
- **Aufstieg und Klassenwechsel:** Eine Klasse oder ein Archiv lässt sich nicht löschen, solange darin Arbeiten von Schülern liegen, die
  auch in einer anderen Klasse sind.
- Gelöscht werden Blätter, Einträge, Punkte, eigene Seiten, Lernkarten, Vokabeln, Rückmeldungen, Bilder und Sprachnachrichten,
  auch die Dateien im Sicherungsordner. Was mehreren gehört, bleibt ohne Namen: Gruppenseiten, Doku der Gruppe, Stapel und
  Vokabelliste der Klasse.
- **Sicherungen:** Ältere Datenbank-Sicherungen enthalten die Einträge noch rund sechs Monate, bis sie wegfallen. Beim Einspielen einer
  alten Sicherung löscht das Heft die Konten wieder (Merkliste `geloescht.json`, ohne Namen). Nach einem Versehen lässt sich das auf
  der Karte *Datensicherung* abwählen. Heruntergeladene Sicherungen und Kopien außer Haus muss der Admin selbst löschen.
- Einzeln entfernte Bilder und Sprachnachrichten verschwinden als Datei nach 200 Tagen, wenn auch keine Sicherung sie mehr braucht.
- Andere Web-Apps und LLDAP haben eigene Daten, dort getrennt löschen.

## Protokoll und Datenschutzseite

- **📋 Protokoll** (Startseite und *Konto*, nur Admin): wer Konten, Klassen oder Prüfungen gelöscht, Sicherungen
  eingespielt, Passwörter zurückgesetzt oder Rechte geändert hat. Downloads stehen nicht darin. Einträge verfallen nach 90 Tagen, stehen
  nicht in Sicherungen und bleiben beim Einspielen einer alten Sicherung erhalten. Technik: `src/protokoll.js`.
- **Datenschutz** (kleiner Link ganz unten, auch vor der Anmeldung): Infoseite in einfacher Sprache. Text in
  `public/datenschutz-ui.js`, der Link ist eine Zeile in `public/index.html` (`#fuss`) und lässt sich dort verschieben.

## Benachrichtigungen

Schüler und Lehrkräfte schalten sie unter **Konto** (oder über den Hinweis auf der Startseite) je Gerät ein und wählen,
wofür: neues Blatt und „Abgabe morgen“ (am Vortag ab 15 Uhr), Korrektur oder Rückmeldung da, neue Pinnwand-Nachricht.
Auf dem **iPad** geht das nur, wenn das Heft über Teilen → „Zum Home-Bildschirm“ als App abgelegt ist (ab iPadOS 16.4) und
die Seite über HTTPS läuft. Die Schlüssel (VAPID) erzeugt das Heft selbst (`/data/vapid.json`); in Portainer am besten
`PUSH_CONTACT=mailto:…` auf eine Schuladresse setzen. Bei Prüfungen kommt die Meldung erst mit der Freigabe.

## Anmeldung über LLDAP

Lehrkräfte melden sich mit ihrem Konto aus der zentralen Benutzerverwaltung an (Repo `wam347/login`). Der Stack `login` muss auf demselben Server laufen, denn das Heft tritt dessen Docker-Netz `login` bei.

- Wer in LLDAP in der Gruppe `lehrer` ist, kann sich anmelden. Beim ersten Mal wird das Lehrerkonto im Heft automatisch angelegt. Ein vorhandenes lokales Lehrerkonto mit gleichem Benutzernamen wird übernommen, samt Klassen.
- Optional `LLDAP_ADMIN_GROUP` setzen (eine eigene Gruppe, z. B. `heft-admins`), dann werden deren Mitglieder im Heft Admin. Nicht die Gruppe aller Lehrkräfte nehmen, sonst sieht jede Lehrkraft alles (siehe [Rollen der Lehrkräfte](#rollen-der-lehrkräfte)).
- Passwörter dieser Konten werden nur in LLDAP geändert.
- Das Admin-Konto (`ADMIN_USER`) bleibt immer lokal und ist der Notfallzugang.
- **Schüler über LLDAP:** Ist ein Konto in einer Gruppe, die wie eine Heft-Klasse heißt, meldet es sich als Schüler an und kommt automatisch in diese Klasse (z. B. Gruppe `tai11` → Klasse `TAI11`; Groß-/Kleinschreibung und Leerzeichen egal). Die Klasse muss im Heft schon angelegt sein. Der Schüler erscheint in der Klassenliste erst nach seiner ersten Anmeldung. Aus Klassen wird niemand automatisch entfernt.
- Schüler mit Heft-Konto (ausgedruckte Zugangsdaten) können sich weiterhin so anmelden.
- **Gelöschte Konten sofort abmelden:** In LLDAP ein eigenes Konto anlegen (z. B. `heft-pruefung`), nur in die Gruppe
  `lldap_strict_readonly` aufnehmen und in Portainer als `LLDAP_CHECK_USER` und `LLDAP_CHECK_PASSWORD` eintragen. Das Heft vergleicht
  dann jede Minute: Wer in LLDAP gelöscht ist oder als Lehrkraft nicht mehr in der Gruppe `lehrer` ist, wird auf allen Geräten
  abgemeldet. Ohne dieses Konto gilt eine Anmeldung bis zu 30 Tage weiter. Ist LLDAP nicht erreichbar, bleibt jeder angemeldet.
  Ob der Abgleich läuft, steht für Admins auf der Karte „Konten und Klassen löschen“.
- Ohne LLDAP: `LLDAP_URL=aus` setzen und in `docker-compose.yml` die `networks`-Zeilen auskommentieren.

## Prüfungen

Prüfungen liegen im Material-Repo in einem Ordner **`Prüfungen`** (auch `Pruefungen`, `Klausuren`, `Leistungsnachweise`,
gern mit Nummer davor, z. B. `TAI11/90_Prüfungen/01_Kurzarbeit Dateisysteme.pptx`). Schüler sehen sie nicht, bis du sie startest.

Lehrkräfte finden sie im eigenen Reiter **Prüfungen**: Laufendes steht oben, darunter gibt es je Fach eine zugeklappte Zeile
mit allen Prüfungen des Fachs. An jeder Prüfung lässt sich wählen:

- **Art:** Schulaufgabe, Kurzarbeit, Stegreifaufgabe, mündliche oder praktische Note. Steht die Art im Dateinamen, ist sie schon gewählt.
- **Lernfeld:** nur die Lernfelder, die in dieser Klasse zum Fach gehören. Vorgabe ist das Lernfeld mit den meisten Themen aus
  dem Fach. Allgemeinbildende Fächer (Deutsch, Mathematik …) haben kein Lernfeld.
- **Fach:** nur bei Prüfungen aus dem Ordner „Prüfungen“ der Klasse, denn dort steht kein Fach. Bis die Leitung eines wählt, stehen
  sie unter „Ohne Fach“ oder unter dem Namen ihres Unterordners.

Art und Lernfeld ändert jede Lehrkraft, die die Prüfung sieht. Beides ordnet nur, Rechte und Punkte hängen nicht daran.

1. **▶ Starten** (Reiter „Prüfungen“): Alle Schüler der Klasse bekommen die Prüfung.
   Solange sie läuft, sehen sie nur die Prüfung. Alle anderen Blätter, eigene Seiten, Teilen und
   Zusammenarbeit sind gesperrt. Wer abgibt, kann nichts mehr ändern.
2. **■ Einsammeln:** Wer noch nicht abgegeben hat, gibt automatisch ab. Das Heft ist danach wieder frei,
   die Prüfung selbst ist für die Schüler bis zur Freigabe nicht mehr zu öffnen.
3. **Korrigieren** wie gewohnt in der Korrektur-Ebene. Rote Lösungsfelder ergeben einen Punktevorschlag, den nur du siehst.
4. **⤓ ZIP:** eine PDF je Schüler („Name - Titel.pdf“) und eine Gesamt-PDF aller Prüfungen, mit Korrektur und Punkten,
   dazu eine Übersicht mit Gesamtpunkten und Kommentaren und die Sprachnachrichten als Dateien.
5. **👁 Freigeben:** Schüler sehen ihre korrigierte Prüfung mit Punkten, nur im Heft.
   Die Freigabe lässt sich zurücknehmen.

6. **🙈 Bei Schülern ausblenden** (nach dem Einsammeln): Die Prüfung verschwindet bei allen Schülern aus dem Heft
   und aus ihrem Heft-PDF. Bei dir bleibt sie mit Antworten, Korrektur, Punkten und ZIP erhalten.
   **↩ Wieder einblenden** macht das rückgängig.
7. **⤓ Als PDF sichern und löschen** (nach dem Einsammeln): Erst die ZIP herunterladen und prüfen, dann mit Häkchen und Rückfrage
   löschen. Das Heft löscht nur, wenn genau der heutige Stand vollständig heruntergeladen ist; nach einer weiteren Korrektur ist ein
   neuer Download nötig. Die Prüfung selbst bleibt und lässt sich wieder starten. Beim Einspielen einer alten Sicherung werden die
   Abgaben wieder gelöscht. Leistungsnachweise hebt die Schule zwei Jahre auf (§ 40 BaySchO), das gilt dann für die PDFs.

Schüler können Prüfungen **nie** als PDF speichern: Sie stehen nicht im Heft-PDF, der PDF-Knopf fehlt, der Server
verweigert den Export, und die Druckansicht des Browsers bleibt leer. Nur Lehrkräfte bekommen PDFs (ZIP oder einzeln).

Pro Klasse läuft immer nur eine Prüfung gleichzeitig.

## Bilder

Auf allen Seiten (Arbeitsblätter, Notizfläche, eigene und gemeinsame Seiten) lassen sich Bilder einfügen:

- **🖼️** in der Werkzeugleiste: auf dem iPad Foto aufnehmen, aus der Fotomediathek oder aus Dateien, am PC eine Bilddatei
- **Zwischenablage:** Strg+V am PC; auf dem iPad mit 📋 (Einsetzen), falls der Browser es erlaubt
- Das Bild wird verkleinert (max. 1600 px), als JPEG gespeichert und ist danach markiert: ziehen zum Verschieben,
  blauer Punkt unten rechts ändert die Größe. Später mit dem Lasso ➰ antippen. Man kann darauf schreiben.
- Bilder liegen in `DATA_DIR/bilder` und sind im PDF-Export enthalten.

## Passwort ändern

Unter **Konto** (oben rechts) ändern alle ihr Passwort. Bei Schulkonten aus LLDAP ändert das Heft das Passwort direkt
in LLDAP (LDAP-Bind mit dem bisherigen Passwort, dann „Password Modify“ nach RFC 3062). Es gilt danach für alle
angebundenen Dienste. Nötig sind `LLDAP_LDAP_URL` (Standard `ldap://lldap:3890` im Netz `login`) und `LLDAP_BASE_DN`
(Standard `dc=schule,dc=lokal`). Vergessene Passwörter setzt der LLDAP-Admin in der LLDAP-Oberfläche zurück.

## Lehrerklasse

Eine Klasse mit dem Namen **Lehrer** (änderbar über `LEHRER_KLASSE`, `aus` schaltet es ab) ist der gemeinsame Bereich
aller Lehrkräfte. Jedes Lehrerkonto (lokal oder LLDAP) wird dort automatisch Teilnehmender, beim Anlegen der Klasse,
beim Anlegen eines Lehrerkontos und bei jeder Anmeldung. Lehrkräfte bekommen dort die Blätter aus dem Ordner `Lehrer` oder `00_Lehrer`
im Material-Repo, spielen eingebundene Webapps, teilen Seiten und nutzen den Zusammenarbeitsbereich.
Statusmatrix und Mitgliederverwaltung dieser Klasse hat der Admin. Schüler haben keinen Zugang.

## Material-Repo

Ein eigenes Repo (z. B. `wam347/heft-material`) mit dieser Struktur:

```
TAI11/                            ← Ordnername = Klassenname im Heft
├── 01_LF2 Betriebssysteme/       ← Abschnitt; Nummer bestimmt die Reihenfolge
│   ├── 01_Dateisysteme.pptx      ← wird zu PDF umgewandelt
│   └── 02_Partitionierung.pdf
├── 02_LF3 Netzwerke/
│   ├── 01_Subnetting.docx
│   └── 02_Routing/               ← Unterordner = eigener Abschnitt „LF3 Netzwerke › Routing“
│       └── 01_Statische Routen.pptx
└── _Lehrer/                      ← nur für Lehrkräfte sichtbar
    └── Lösungen.pdf
```

- `MATERIAL_REPO_URL` setzen, bei privaten Repos mit Token: `https://<token>@github.com/wam347/heft-material.git`.
- **Webhook** (sofortige Verteilung nach dem Push): GitHub → Settings → Webhooks → Payload URL
  `https://<server>/api/webhook`, Content type `application/json`, Secret = `WEBHOOK_SECRET`.
  Ohne Webhook gleicht der Server alle `SYNC_INTERVAL_MIN` Minuten ab.
- Wird eine Datei gelöscht, verschwindet sie aus der Bibliothek; die Schülerkopien bleiben erhalten.
- **Parallelklassen:** Ein Ordner `IT10` gilt für die Klassen `IT10`, `IT10A`, `IT10B` … (Klassenname = Ordnername plus ein
  Buchstabe). Zusätzlich kann es einen Ordner `IT10A` mit Material nur für diese Klasse geben.
- Im Reiter *Themen* stehen von oben nach unten: **Jetzt abgleichen**, die Themen-Tabelle, Informationen zum Material und das
  Protokoll. Einen eigenen Reiter *Material* hat nur noch die Lehrerklasse.
- **Themen ankreuzen** (Reiter *Themen* je Klasse; Lehrkräfte in ihrem Fach, Leitungen überall): Zeilen sind die Themen (Kapitelordner) aus
  allen Klassenordnern, Spalten die Fächer und Lernfelder der Klasse. Ein Kreuz gibt der Klasse das Thema mit Blättern,
  Lernkarten, Vokabeln, Aufträgen und den Dateien aus `_Lehrer`. Ohne Kreuz bekommt sie es nicht.
  - Je Thema höchstens ein Kreuz. Über den Pfeil lassen sich einzelne Blätter weglassen oder woanders ankreuzen; Dateien
    mit derselben Kapitelnummer gehen mit.
  - **Erster Start:** Der bisherige Stand (Klassenordner und `_Verweis.txt`) wird je Klasse einmal als Kreuze übernommen.
    Danach gelten nur noch die Kreuze, auch wenn sich `_Verweis.txt` ändert.
  - **Nummer je Klasse:** Vor jedem Thema, jedem Ordner darin und jedem Blatt steht ein Feld für die Nummer in dieser Klasse
    (bei Lehrkräften ohne Leitung nur, wo in ihrem Fach ein Kreuz sitzt). Leer gilt die graue Nummer: die vom Ordner darüber
    abgeleitete, sonst die aus dem Material. Aus `2.4` → `4.3` wird bei `2.4.2` die `4.3.2`, auch bei Lernkarten, Wortspeicher,
    Auftrag und Präsentation. Trägt der Ordner eine andere Nummer als seine Blätter (`2000 Digitaltechnik` mit `4.2.1`), zählt der
    gemeinsame Anfang der Blätter (`4.2`). Die Taste „4.3.1, .2 …“ am aufgeklappten Thema zählt die Blätter der Reihe nach durch.
    Die Reihenfolge im Lernportfolio folgt der Nummer. Dateien und Ordner heißen weiter wie im Material, Abgaben, Punkte und
    Versionen ändern sich nicht. Die Nummer im Dateinamen verbindet die Dateien eines Blatts und muss deshalb innerhalb eines
    Themas einheitlich bleiben.
  - **Lernfeld-Ordner im Fach** (`Computersysteme/LF4 …/2000 Digitaltechnik`): Themen sind die Ordner darin. Im Lernportfolio
    stehen sie direkt unter dem Lernfeld der Klasse.
  - **Lernfelder umbenennen:** Klick auf die Spalte. Der neue Name steht danach auch im Lernportfolio, in Excel und im Lernstand.
  - **Fach als Überschrift:** Das Fach einer Spalte steht in Notizbuch, Präsentationen, Prüfungen, Aufträgen, Lernkarten,
    Vokabeln und Lernstand fest über seinen Lernfeldern. Spalten ohne Fach (z. B. Mathematik) stehen darunter ohne Überschrift.
    Ändern: Klick auf die Spalte, Feld „Fach“.
  - **Unterrichtsverteilungsplan:** Lernfelder und Nummern aus `src/plaene.js` werden je Klasse (IT10, TAI11, TAI12) genau einmal
    eingetragen. In TAI11 ziehen dabei Kreuze ins Lernfeld laut Plan um. Danach gilt nur, was in der Tabelle steht.
  - **Neues Blatt** in einem angekreuzten Thema: kommt von selbst. **Neues Thema:** wartet auf ein Kreuz, der Reiter zeigt „neu“
    (in Klassenordnern der Klasse und in Fächern, aus denen sie schon etwas hat).
  - **Kreuz entfernt:** Unbearbeitete Blätter verschwinden. Wer schon gearbeitet hat, behält Blatt und Punkte, auch in Excel,
    Lernstand und Statusmatrix. „Endgültig löschen“ betrifft diese Blätter nicht. Kreuz wieder gesetzt: alles ist wieder da.
  - **Schutz vor leerem Material:** Ist das Material leer oder fehlt plötzlich mehr als die Hälfte der Blätter (ab 20), blendet
    Heft nichts aus und zeigt im Reiter „Themen“ eine Warnung. Ist es Absicht, bestätigt der Admin es dort. „Endgültig löschen“
    entfernt nur Blätter, an denen niemand gearbeitet hat. Fehlt das PDF eines Blatts, erzeugt der Abgleich es aus dem Material neu.
  - **Anderes Lernfeld:** Abgaben und Punkte wandern mit.
  - **Ordner im Material umbenannt:** Das Kreuz zieht mit, wenn Name oder Kapitelnummer eindeutig passt.
    Alles andere (anderer oberster Ordner, umbenannte Datei) in `_Umzug.txt` eintragen, siehe unten.
  - **Nächstes Schuljahr:** Eine neue Klasse startet mit den Kreuzen der letzten Klasse gleichen Namens, sonst mit denen einer
    Parallelklasse. „Kreuze übernehmen von …“ holt sie jederzeit aus einer anderen Klasse.
  - Prüfungen und die Lehrerklasse stehen nicht in der Tabelle, dort bleibt alles wie bisher.
- **Nach Fächern ordnen:** Mit den Kreuzen braucht das Material keine Klassenordner mehr. Aufbau `<Bereich>/<Fach>/<Thema>/…`,
  zum Beispiel `Informatik/Netzwerktechnik/3.4 Strukturen/3.4.1 AB Topologie.pptx`.
  - **`<Bereich>/<Fach>/00_Prüfungen`:** Jede Klasse mit mindestens einem Kreuz in diesem Fach bekommt die Prüfungen in den Reiter
    *Prüfungen*. Schüler sehen sie erst nach dem Start. Klassenordner wie `TAI11/Prüfungen` gehen weiter.
  - **`00_Lehrer`** ganz oben, in einem Bereich oder in einem Fach: nur für die Lehrerklasse, erscheint nie in der Themen-Tabelle.
  - **Welche Fächer stehen in der Tabelle?** Die des Fachbereichs der Klasse (gleicher Name wie der Bereich im Material) und die im
    Bereich `Allgemeinbildende Fächer`. Schon Angekreuztes aus einem anderen Bereich bleibt sichtbar, bis es abgewählt ist. Hat die
    Klasse keinen Fachbereich, oder heißt bei einem selbst angelegten Fachbereich kein Bereich im Material so, steht alles da.
  - **`Allgemeinbildende Fächer/<Fach>`:** Jede Klasse bekommt dafür einmal eine Spalte. Nicht gebrauchte kann die Klassenleitung
    löschen. Prüfungen daraus kommen auch ohne Kreuz in den Reiter *Prüfungen*, solange die Klasse die Spalte hat.
- **`_Zusatz`** in einem Themenordner ist für Lernkarten, Wortspeicher und Aufträge. Die Dateien zählen, als lägen sie direkt im Thema.
- **Umziehen und umbenennen ohne Verlust:** Ganz oben im Material liegt `_Umzug.txt`, eine Zeile je Ordner oder Datei:

  ```
  # alter Pfad -> neuer Pfad
  IT10/LF3 IT-Systeme/3.4 Netzwerkstrukturen und -komponenten -> Informatik/Netzwerktechnik/3.4 Strukturen
  ```

  - Zusammen mit dem Umzug hochladen. Kreuze, Abgaben, Punkte und eigene Vokabeln ziehen beim nächsten Abgleich mit, auch wenn die Zeile erst später dazukommt.
  - Die Zeilen gelten von oben nach unten. Neue Umzüge unten anhängen, alte Zeilen stehen lassen (Klassen übernehmen Kreuze aus dem Vorjahr).
  - Eine Zeile wirkt nur, wenn es am alten Ort nichts mehr gibt und am neuen Ort etwas liegt.
- **Verweis statt Kopie** (nur noch für den ersten Stand einer Klasse und für die Lehrerklasse, sonst gelten die Kreuze): Gleiche Inhalte für zwei Klassen liegen nur einmal im Material. In der anderen Klasse liegt
  im Lernfeld-Ordner nur eine Textdatei `_Verweis.txt`, zum Beispiel in `TAI11/LF4 Computersysteme`:

  ```
  # Zeilen mit # sind Notizen
  quelle: IT10/LF2 IT-Technik
  ohne: 2.3.3
  ohne: 2.5
  ```

  - Das Heft zeigt die Blätter, Lernkarten, Vokabeln, Aufträge und Dateien aus `_Lehrer` so, als lägen sie in diesem Ordner.
    Abgaben, Punkte, Termine und Freigaben sind je Klasse getrennt.
  - `ohne:` lässt etwas weg, `nur:` nimmt nur das Genannte. Beides geht mit einer Kapitelnummer (`2.4` meint auch 2.4.1 und
    2.4.6a) oder mit dem genauen Ordner- oder Dateinamen, eine Angabe je Zeile.
  - Mehrere `quelle:`-Blöcke in einer Datei sind möglich; `ohne:` und `nur:` gelten für die `quelle:` darüber.
  - Eigene Dateien für nur eine Klasse einfach dazulegen (gleicher Kapitelordner). Bei gleichem Namen gilt die eigene Datei.
  - Ein Verweis holt nur Dateien, die in der Quelle wirklich liegen, nicht das, was dort selbst über einen Verweis kommt.
    So bekommt IT11 mit `quelle: TAI11/LF3 Netzwerktechnik` genau den Mehrinhalt, den TAI11 gegenüber IT10 hat.
  - Gibt es die Quelle nicht (Tippfehler, umbenannt), steht eine Warnung im Protokoll und die Blätter bleiben stehen.
  - **Kopien durch einen Verweis ersetzen:** Das Heft erkennt ein Blatt an Klasse, Ordner und Dateiname. Bleiben diese gleich,
    bleiben Abgaben und Punkte erhalten. Zuerst muss diese Heft-Fassung auf dem Server laufen.
- **Nicht ins Lernportfolio:** Ordner und Dateien, deren Name mit `_` beginnt, werden übergangen – auf jeder Ebene
  (z. B. `_Vorlagen/`, `_alt/`, `_Entwurf Arbeitsspeicher.pptx`). Ausnahmen: `_Lehrer` ist der Lehrerbereich, `_Zusatz` gehört zum Thema;
  eine Lernkarten-Datei mit `_` vorne (z. B. `_2.4.4 Lernkarten Arbeitsspeicher.csv`) wird als Stapel im Reiter
  *Lernkarten* angeboten, steht aber nicht in der Übersicht. War die Datei
  schon im Lernportfolio, wird sie bei den Schülern ausgeblendet; ihre Kopien bleiben erhalten.
- **Downloads:** Dateien, die das Heft nicht als Blatt anzeigt (z. B. Packet-Tracer `.pkt`, `.zip`, `.py`, `.vsdx`), erscheinen
  als Download im Abschnitt. Alles in einem Ordner `Downloads` (oder `Dateien`) wird ebenfalls nur zum Herunterladen
  angeboten, auch PDF und Office-Dateien (z. B. Excel-Vorlagen). Die Statusmatrix zeigt, wer die Datei geladen hat.
  Nicht im Heft-PDF. Höchstens 200 MB je Datei; `README.md`, `Thumbs.db` u. Ä. werden übergangen.
- **Unterordner** sind beliebig tief möglich (bis 6 Ebenen). Jeder Ordner mit Dateien wird ein eigener Abschnitt,
  im Heft erscheint das Material als aufklappbarer Ordnerbaum (LF › Kapitel › …). Beim Start der App sind alle Ordner
  zugeklappt; was man öffnet, bleibt offen, bis die App neu geladen wird. Ordnungsnummern wie `01_` werden nicht angezeigt, Kapitelnummern wie
  `2.4` oder `2.4.3_` bleiben bei Ordnern, Blättern und Dateien stehen (`2.4.3_AB_Prozessor_LSG.pptx` → „2.4.3 AB Prozessor“). Ein Unterordner `_Lehrer` ist auch dort nur für Lehrkräfte sichtbar.

### Material im Browser hochladen

Für Lehrkräfte ohne GitHub: im Reiter *Themen* ein Thema aufklappen und **⬆ Datei hochladen** wählen, oder unter einem Fach
**⬆ Neues Thema hochladen**. Der Weg über das Material-Repo bleibt daneben unverändert.

- **Wo die Datei liegt:** im Datenordner unter `hochgeladen/` (Original, nicht im Klon des Repos). Der Ordner gehört zur
  nächtlichen Sicherung und zur „Sicherung des gesamten Lernportfolios“. In der Tabelle `uploads` steht, an welchem Platz im
  Material die Datei gilt. Der Abgleich behandelt sie, als läge sie dort im Repo.
- **Wer darf:** Lehrkräfte in ihren Fächern (Fach mit eigenem Kreuz oder mit gleichem Namen), Leitungen in allen Fächern der Tabelle.
- **Wer bekommt ein neues Blatt?** In einem angekreuzten Thema sofort die Klassen, in denen die Lehrkraft das Fach unterrichtet.
  In anderen Klassen steht es ohne Kreuz in der Tabelle, bis die Lehrkraft dort es ankreuzt. Ein neues Thema wartet überall auf ein Kreuz.
- **Nur für Lehrkräfte** (Häkchen beim Hochladen): wie im Ordner `_Lehrer`. Dateien mit „…Lösung“ am Ende kommen von selbst dorthin.
- **Ersetzen und löschen** geht nur bei hochgeladenen Dateien: wer sie hochgeladen hat, der Admin, und wer in allen Klassen, die sie
  haben, das Fach unterrichtet. Ersetzen wirkt wie eine geänderte Datei im Repo. Nach dem Löschen bleiben Abgaben erhalten; dieselbe
  Datei mit gleichem Namen im selben Thema bringt das Blatt zurück.
- **Herunterladen:** *⬇ Original* an jeder Datei, *⬇ Hochgeladene Originale* oben als ZIP mit Ordnern wie im Material.
- **Gleicher Platz im Repo:** Liegt dort eine Datei mit gleichem Namen, gilt die aus dem Repo. So lässt sich Hochgeladenes ins Repo
  übernehmen, ohne Abgaben zu verlieren. Die hochgeladene Datei kann danach weg.
- **Ordner im Repo umbenannt oder verschoben:** Hochgeladene Dateien ziehen mit (gleiche Kapitelnummer oder `_Umzug.txt`).
- Höchstens 200 MB je Datei; ein Proxy davor muss das auch erlauben. Nicht im Browser: Lernkarten, Wortspeicher, Aufträge,
  HTML-Blätter, eigene Webapps und Prüfungen.
- Übungen aus LearningApps (Paket oder Link) und H5P gehen: siehe [LearningApps und H5P](#learningapps-und-h5p).

### Selbstkorrektur und Abgabepflicht

Zwei Ankreuzfelder je Blatt (Notizbuch der Lehrkraft und Vorschau), nicht bei Prüfungen:

- **☑ Selbstkorrektur** (normal an, nur bei Blättern mit Lösungsfeldern): Schüler drücken **✓ Kontrollieren**, sehen richtig/falsch und
  Punkte und arbeiten weiter. Ist etwas leer, fragt das Heft nach. Jeder Durchgang wird mit Uhrzeit, Punkten und Zahl der ausgefüllten
  Felder gespeichert (ohne Änderung kein neuer). Erst nach einer Kontrolle gibt es **💡 Lösung ansehen**; spätere Durchgänge sind als
  „nach Lösung“ gekennzeichnet. Für Lernstand und Excel zählt der letzte Durchgang **vor** dem Ansehen der Lösung.
- **Ankreuzaufgaben:** Eine Tabellenzeile (oder eine Liste von Kästchen untereinander) ohne ein einziges Kreuz gilt als nicht
  bearbeitet und gibt 0 Punkte. Sonst zählt jedes Kästchen einzeln, auch ein richtig leer gelassenes. Gilt auch bei Prüfungen.
- **☐ Abgabepflicht** (normal aus): Ohne Pflicht heißt der Knopf „Freiwillig abgeben“, und das Blatt gilt als erledigt, sobald es selbst
  kontrolliert und dabei mindestens zur Hälfte ausgefüllt war. Mit Pflicht ist es erst nach der Abgabe erledigt.

Alle Durchgänge stehen im Blatt unter **↻ … Durchgänge** (Schüler und Lehrkraft) und in der Statusmatrix (z. B. „0 → 12 → 💡 39 / 39 P.“).
Kontrollieren geht nur mit Verbindung. Auf der Startseite führt „Zu korrigieren“ direkt zur Spalte und zur ersten Abgabe in der Matrix.

### Selbstkontrolle in PowerPoint

**Weg 1 – Name:** Textfelder, die im Auswahlbereich (Start → Anordnen → Auswahlbereich) **„Lösung …“** heißen
(z. B. „Lösung 1“), werden zu Eingabefeldern – egal in welcher Farbe. Die Feldart ergibt sich aus dem Inhalt:
Zahl mit Einheit (`4,5 GHz`) → Zahl, kurze Antwort (`UHD 730`, `i3-13100 oder i5-13400`) → Wort,
längere Antworten, „z. B.“ oder Rechenwege → Freitext (keine Prüfung, Lösung nach der Abgabe aufdeckbar).

**Weg 2 – Farbe:**

Die Lösung als Textfeld in **Rot (#FF0000)** genau dorthin schreiben, wo die Antwort hingehört.
Beim Abgleich wird das Textfeld aus dem Blatt entfernt und durch ein Eingabefeld ersetzt.

| Im Textfeld | Bedeutung |
| --- | --- |
| `NTFS` | Wort; Groß-/Kleinschreibung und Leerzeichen egal; Alternativen mit `\|` trennen |
| `#24 ±1` | Zahl mit Toleranz (auch `+-`), Einheit dahinter erlaubt |
| `#3939,30 €`, `#3.939,30 €` | Betrag; Nachkommastellen mit Komma. Ein Punkt vor genau drei Ziffern trennt Tausender: `1.500` ist 1500. In Schülerantworten zählen `3939,30` und `3.939,30` gleich |
| `[x]` / `[ ]` | Ankreuzfeld: muss angekreuzt bzw. leer sein (Textfeld über das Kästchen legen) |
| `X` / `✓` und `–` / `✗` | ebenso Ankreuzfeld: `X`/`✓` = ankreuzen, `–`/`✗` = leer lassen. Bei richtig/falsch in **beide** Kästchen ein Lösungsfeld legen (X und –), sonst verrät das einzelne Feld die Antwort |
| `4 Steckplätze`, `256 GB (…)` | Zahl mit Einheit, auch als Wort; Klammerzusatz zählt nicht |
| `?Musterlösung` | Freitext ohne Prüfung, Lösung nach der Abgabe aufdeckbar |

**Freitexte durchsehen:** Nach der Abgabe öffnet die Lehrkraft im Blatt **💬 Freitexte**. Dort stehen alle Freitexte neben der
Musterlösung, und sie tippt richtig, teilweise oder falsch an. Lernende sehen das Zeichen, sobald das Blatt korrigiert ist.
Mit `KI_URL`, `KI_KEY` und `KI_MODELL` vergleicht eine **KI** die getippten Freitexte mit der Musterlösung (jede
OpenAI-Schnittstelle, für IONOS `KI_URL=https://openai.inference.de-txl.ionos.com/v1`, zum Ausprobieren mit
erfundenen Antworten auch Claude: `KI_URL=https://api.anthropic.com/v1`, `KI_MODELL=claude-haiku-5-5`). Das läuft beim Kontrollieren und
Abgeben von selbst. Lernende sehen dann 🤖 ✓, ≈ oder ✗ am Feld und unter **💬 Freitexte** einen kurzen Hinweis. Das Urteil der
Lehrkraft geht vor. Die KI bekommt Aufgabe, Musterlösung und Antwort, aber weder Name noch Klasse. Sie vergibt keine Punkte,
und bei Prüfungen gibt es sie nicht. Ohne `KI_URL` ist sie aus. Gleiche Antworten werden nicht zweimal geschickt, je Schüler
und Tag höchstens `KI_MAX_TAG` Antworten. Technik: `src/ki.js`.

In alle Eingabefelder (auch Freitext) tippen die Schüler direkt hinein. Auf dem iPad kann man mit dem Apple Pencil
auch direkt ins Feld schreiben: iPadOS wandelt die Handschrift automatisch in Text um (Funktion „Handschrift“/Scribble,
Einstellungen → Apple Pencil).

So stellst du die Farbe ein: Text markieren → Schriftfarbe → *Weitere Farben* → *Benutzerdefiniert* → Hex `FF0000`
(bzw. RGB 255, 0, 0). Ähnliche Rottöne (z. B. `C00000`) werden auch erkannt, Designfarben nicht. Lösungen dürfen auch in
**Tabellenzellen** stehen (das Eingabefeld bekommt dann die Größe der Zelle). Am besten steht die Lösung in einem
eigenen Textfeld; steht sie zusammen mit anderem Text in einem Feld, bleibt der andere Text erhalten.
Findet der Abgleich keine Lösungsfelder, steht im Protokoll (Reiter *Themen*, ganz unten), welche Textfarben in der Datei
vorkommen. Eine andere Lösungsfarbe lässt sich mit `LOESUNGSFARBE` festlegen. Ein Beispiel liegt in `beispiel-material/TAI11/01_LF2 Betriebssysteme/`.

### Name, Datum und Klasse im Blattkopf

Stehen oben auf einer Seite die drei Beschriftungen `Name:`, `Datum:` und `Klasse:` (wie in der Blattvorlage), trägt das
Heft die Werte ein, sobald der Schüler das Blatt zum ersten Mal öffnet. An der Datei ist nichts zu ändern, auch
vorhandene Blätter und Prüfungen gehen sofort. Regeln:

- Datum und Klasse gelten ab dem ersten Öffnen und bleiben dann stehen, auch nach dem Hochstufen der Klasse. Ohne
  Verbindung geöffnet zählt der Tag auf dem Gerät. Der Name kommt aus dem Konto, eine Korrektur dort wirkt sofort.
- Schon angefangene Blätter bekommen beim nächsten Öffnen das Datum, an dem sie begonnen wurden. Was der Schüler selbst in
  ein Kästchen geschrieben hat, bleibt; dieses Kästchen füllt das Heft nicht. Abgegebene Blätter bleiben unverändert.
- Die Einträge zählen nicht als Lösungsfeld und nicht als „begonnen“. Sie stehen auch im PDF.
- Lange Namen werden kleiner oder zweizeilig. Gemeinsame Seiten und HTML-Blätter bekommen keine Einträge.

### Offline arbeiten

Das Heft läuft als App mit Service Worker. Einmal mit Verbindung angemeldet, hält jedes Gerät die Blätter der eigenen
Klassen der letzten 4 Wochen, alle offenen Blätter und alles Geöffnete vor (Lehrkräfte: Abgaben der letzten 4 Wochen).
Offline geht: Blätter öffnen, schreiben, tippen, Fotos einfügen, abgeben (wird gesendet, sobald wieder Verbindung besteht;
die Auswertung kommt dann), korrigieren. Oben rechts zeigt „● offline · n warten“ den Stand.

Wurde ein Blatt auf zwei Geräten bearbeitet, führt das Heft beide Stände zusammen (Striche, Texte und Bilder beider
Geräte; Gelöschtes bleibt gelöscht; bei demselben Antwortfeld gilt die neuere Eingabe). Prüfungen werden nie auf dem
Gerät gespeichert und laufen nur online. Termine, ToDos, Links und Pinnwand-Nachrichten lassen sich offline anlegen, abhaken und löschen; sie werden beim
nächsten Kontakt übertragen. Nur online: Abgleich mit dem Material-Repo, gemeinsame Seiten, Abgeben im 🌐-Browserfenster. Auf dem iPad das Heft über „Zum Home-Bildschirm“ als App anlegen, dann behält
iOS die Daten.

### PDFs und Downloads auf iPhone und iPad

Vom Home-Bildschirm gestartet hat JBS nur ein Fenster ohne Zurück-Knopf. PDFs und andere Dateien öffnen sich auf iPhone und
iPad deshalb in einer eigenen Ansicht mit **← Zurück** und **Teilen / Sichern** (drucken, in Dateien sichern, in einer anderen
App öffnen). Das gilt automatisch für alle Links auf `/api/…`; per Skript öffnet man Dateien mit `oeffneDatei()` aus
`public/datei-ui.js`. Höchstens 250 MB je Datei, größere Sicherungen am Computer herunterladen.

### Links, Geodreieck, Lineal, Zirkel

Links im PDF (auch aus PowerPoint/Word) sind im Heft dezent blau unterlegt. Antippen mit dem Finger öffnet sie (Internet
in neuem Tab, Sprünge im Dokument scrollen), mit dem Stift schreibt man darüber; mit der Maus öffnen sie sich, wenn das
✋-Werkzeug aktiv ist. Im Heft-PDF bleiben sie anklickbar.

📐 Geodreieck, 📏 Lineal (30 cm) und 🧭 Zirkel liegen im Maßstab des Blatts auf der Seite (1 cm = 1 cm im Ausdruck).
Verschieben mit Finger oder Maus, drehen mit zwei Fingern oder dem Mausrad (rastet bei 15°-Schritten ein). Ein Strich mit
dem Stift entlang einer Kante wird gerade, die Länge wird angezeigt. Beim Zirkel den roten Mittelpunkt und den blauen
Radiuspunkt ziehen (oder den Radius eintippen) und den Bogen mit dem Stift ziehen. Solange ein Werkzeug liegt, scrollt der
Finger ohne Zoom-Geste. Die Werkzeuge erscheinen nicht im Ausdruck und sind auch in Prüfungen erlaubt.

### Startseite

Kopfband mit „Weiter, wo du warst“ (letztes Blatt, zuletzt gelesene Seite), Terminen, ToDos, wichtigen Links und
Pinnwand. Lehrkräfte tragen Termine, Links und Pinnwand-Nachrichten pro Klasse ein, jeder kann eigene Termine, ToDos
und Links ergänzen. Abgabetermine setzt die Lehrkraft im Notizbuch direkt am Blatt (📅 Termin). Neue Arbeitsblätter
(PDF/PowerPoint/HTML, Webapps) bekommen zunächst das Ende des bayerischen Schuljahres – den letzten Freitag bis
einschließlich 31. Juli, 2027 also den 30.07. (fest einstellbar mit `SCHULJAHRESENDE=JJJJ-MM-TT`). Bestehende Blätter
wurden einmalig auf den 30.07.2027 gesetzt. Termine erscheinen bei den Schülern am Blatt und – ab drei Wochen vorher –
bei den Terminen; sind am Vortag mehr als zwei Blätter fällig, kommt eine Sammel-Benachrichtigung. Lehrkräfte sehen zusätzlich „Zu korrigieren“ und „Wer hängt hinterher?“ (offene
Blätter nach dem Abgabetermin oder seit über 14 Tagen). Farben und Logo nach der JBS-CI (RAL-Datei).

Rechts im Kopfband steht das **Wetter** in Memmingen (Open-Meteo, ohne Anmeldung). Der Standort des Geräts wird nicht
abgefragt. Antippen des Ortsnamens wählt einen anderen Ort, nur auf diesem Gerät. Die Daten holt der Server, das Gerät
spricht nicht mit dem Wetterdienst; der Server braucht dafür Zugang zu `api.open-meteo.com` und `geocoding-api.open-meteo.com`.
Eine Internetsuche gibt es aus Datenschutzgründen nicht mehr.

**Heute dran** zeigt, was heute ansteht: neue Blätter, Abgaben heute und morgen, neue Rückmeldungen und Termine. Im
Kopfband läuft ein **Countdown** bis zur nächsten Prüfung (Termin mit Haken „Prüfung“ oder mit Wörtern wie Kurzarbeit,
Schulaufgabe, Test im Titel). Darunter die **Suche**: Sie findet Blätter auch über ihren Text (der Text neuer Blätter
wird nach dem Abgleich im Hintergrund erfasst), eigene Eintragungen, Seiten und alles von der Startseite.

**Rückmeldung am Blatt:** Die Lehrkraft öffnet das Blatt eines Schülers und klickt „+ Rückmeldung geben“: Stempel,
Kommentar oder 🎙 Sprachnachricht (bis 3 Minuten). Der Schüler sieht sie oben am Blatt, im Heft als „💬 Rückmeldung“
und unter „Heute dran“. Bei Prüfungen erst nach der Freigabe.

**Textbausteine:** Beim Schreiben einer Rückmeldung lässt sich ein häufiger Kommentar speichern und später mit einem Klick
einsetzen. Jede Lehrkraft hat ihre eigenen (höchstens 60). Technik: `src/textbausteine.js`.

**Fehlerübersicht:** 📊 am Blatt im Notizbuch und in der Vorschau. Zeigt je Aufgabe, wie viele sie falsch hatten, und die
häufigsten falschen Antworten. Umschalten zwischen erstem Versuch und letztem Stand vor der Lösung. Ohne Namen, also auch
für den Beamer. Gezählt wird nur die aktuelle Fassung des Blatts, Freitexte nicht. Technik: `src/fehler.js`.

**Punkte als Excel:** In der Statusmatrix „⤓ Punkte als Excel“. Ein Reiter pro Lernfeld (oberste Ordnerebene im
Material-Repo, Prüfungen eigener Reiter) mit Punkten je Blatt, Summe und Prozent; dazu eine Übersicht in Prozent je Lernfeld.

### Klassen-Pizza und Wochenrückblick

**Klassen-Pizza:** als eigene Zeile im Kopfband der Schüler, bei Lehrkräften auf der Klassenseite (dort auch für den Beamer).
Alle 16 erledigten Blätter kommt ein Belag dazu. Ist die Pizza fertig, steht sie auf der Speisekarte und die nächste kommt in
den Ofen: zwölf Pizzen von Margherita (4 Beläge, 64 Blätter) bis Mario Spezial (8 Beläge, 128 Blätter), zusammen 1024 Blätter.
Danach beginnt die nächste Runde. Ein Klick auf die Kachel öffnet die Speisekarte, jede Pizza lässt sich dort ansehen.
Es zählt jedes Blatt einmal, das abgegeben oder ohne Abgabepflicht selbst kontrolliert ist, auch rückwirkend; Prüfungen nicht.
Einmal gezählt bleibt gezählt, auch wenn das Blatt zurückgegeben oder ein Konto gelöscht wird. Pizzen und Beläge stehen oben
in `src/pizza.js` (Bilder dazu in `public/pizza-ui.js`), der Platz ist je eine Zeile mit `pizzaKachel` in `public/app.js`.

**Wochenrückblick:** 🗓 auf der Klassenseite der Schüler. Blätter, Aufträge und Lernkarten der Woche nach Fach, zum Ändern und
Kopieren. Lehrkräfte sehen ihn nicht, während einer Prüfung ist er gesperrt. Technik: `src/woche.js`.

**Das habe ich verpasst:** 🤒 auf der Klassenseite der Schüler. Höchstens 31 Tage auf einmal, Tage mit eingetragener Abwesenheit
stehen als Knopf da. Als „dran“ gilt ein Blatt, an dem an dem Tag mindestens ein Viertel der Klasse gearbeitet hat (wenigstens zwei),
dazu Aufträge, Leistungsnachweise (nur der Tag) und Pinnwand. Technik: `src/verpasst.js`.

### Schreiben wie in GoodNotes

- **Formerkennung:** Nach dem Zeichnen den Stift kurz still halten – aus der Linie wird eine gerade Linie (rastet bei 0°/45°/90° ein,
  das Ende folgt dem Stift weiter), ein Kreis, eine Ellipse, ein Rechteck, Dreieck, Vieleck oder ein Linienzug (z. B. Pfeil).
  Mit dem Textmarker gibt es gerade Linien. ◯△ in der Werkzeugleiste schaltet die Formerkennung ab (je Gerät).
- **Eigene Stifte (+):** Das + neben den Farben legt einen Stift mit beliebiger Farbe an (höchstens 12, je Konto auf diesem Gerät
  gemerkt). Löschen im selben Fenster unter „Meine Stifte“.
- **Werkzeuge ausblenden:** Auf kleinen Bildschirmen (iPhone) blendet „▴ Ausblenden“ die Werkzeuge aus, „▾ Einblenden“ holt sie
  zurück. Kopfzeile, Status und „☝ scrollt/schreibt“ bleiben stehen, der gewählte Stift schreibt weiter.
- **Lasso:** Markiertes verschieben, mit dem blauen Punkt vergrößern, mit dem roten Punkt drehen (Striche), mit einer Farbe umfärben.
  Menü über der Auswahl: Kopieren, Ausschneiden, Duplizieren, ★ Sticker, 🃏 Lernkarte, Löschen. „⎀ Einfügen“ setzt Kopiertes auf
  jeder Seite und in jedem Blatt ein (auch Strg+C/X/V/D).
- **Papiervorlagen:** kariert, liniert, Punktraster, Millimeterpapier, Cornell-Notizen, isometrisch, leer – bei eigenen Seiten auch je Seite.
- **Seitenübersicht (▦ Seiten):** Miniaturen aller Seiten, Lesezeichen (★), bei eigenen Seiten umsortieren, Seite dazwischen einfügen,
  löschen und Vorlage ändern.
- **Sticker (★):** Netzwerksymbole (PC, Laptop, Server, Switch, Router, Firewall, Internet, Access Point, Drucker, Smartphone, Datenbank,
  NAS, Benutzer, Verbindung), OSI- und TCP/IP-Modell (auch leer zum Ausfüllen) – als Striche in der Stiftfarbe, also umfärb- und
  vergrößerbar. Eigene Sticker: etwas mit dem Lasso markieren → „★ Sticker“.
- **Abdeckband (▭):** Rechteck aufziehen deckt ab, Antippen deckt auf und wieder zu (z. B. Lösungen oder Fachbegriffe zum Lernen).
  Mit dem Abdeckband-Werkzeug oder Radierer antippen entfernt es. Im PDF-Export ist es nicht zu sehen.

### Papier scannen

Schüler tippen in der Klasse auf **📷 Seiten scannen** (oder auf einer eigenen Seite auf 📷): Foto aufnehmen oder wählen,
der Blattrand wird automatisch erkannt (die vier Ecken lassen sich verschieben), das Blatt wird perspektivisch gerade
gerückt und als Dokument (schwarz-weiß, gegen Schatten), in Graustufen oder in Farbe übernommen. Mehrere Fotos
nacheinander ergeben mehrere Seiten. Auf den Scans kann man wie auf jeder Seite schreiben.
**Texterkennung:** Der Server erkennt gedruckten Text im Hintergrund (Tesseract, Deutsch und Englisch – Handschrift kaum).
Gescannte Seiten sind danach in der Suche zu finden; Lasso auf das Bild → „Text“ zeigt den erkannten Text zum Kopieren
oder als Textfeld. `OCR_LANG=aus` schaltet die Texterkennung ab.

### Lernkarten

Reiter **Lernkarten** in jeder Klasse. Die Lehrkraft legt Stapel als Datei mit „Lernkarten“ im Namen ins Material-Repo,
z. B. `TAI11/02_LF3/Lernkarten Netzwerkgeräte.xlsx` oder `.csv` (Spalten: Vorderseite; Rückseite; optional Hinweis – eine
Kopfzeile wird erkannt). Die Schüler bekommen den Stapel wie ein Blatt. Eigene Stapel legen Schüler im Reiter an, tippen
Karten ein, fügen eine Liste aus Excel ein oder markieren im Heft etwas mit dem Lasso → „🃏 Lernkarte“ (der markierte Bereich
wird zum Bild auf der Karte). Gelernt wird nach dem Karteikasten: 5 Fächer, gewusst → ein Fach weiter (nächste Wiederholung
nach 1, 2, 4, 8, 16 Tagen), nicht gewusst → zurück ins erste Fach. 🔊 liest die Karte vor. In der Statusmatrix steht je
Schüler „gelernt / gesamt“ (gelernt = mindestens Fach 4). Fällige Karten erscheinen unter „Heute dran“.
Im Reiter *Lernkarten* stehen die Stapel aus dem Material als aufklappbarer Ordnerbaum wie im Lernportfolio. Überall gilt die alphanumerische Reihenfolge wie im Dateimanager (2.4.3 vor 2.4.10).

**Lernkarten der Klasse:** „+ Stapel der Klasse“ legt einen gemeinsamen Stapel an. Alle aus der Klasse fügen Karten hinzu
(auch per Lasso), bei jeder Karte steht „eingestellt von …“, beim Stapel „angelegt von …“ und wie viele mitgemacht haben.
Eigene Karten ändern oder löschen darf nur, wer sie eingestellt hat (die Lehrkraft alle); Titel ändern und den Stapel
löschen nur, wer ihn angelegt hat, und die Lehrkraft. Jeder lernt mit eigenem Lernstand. Geteilte eigene Stapel stehen
ebenfalls dort.

**Drucken** (🖨 bei jedem Stapel): *Karten zum Ausschneiden* (8 je Blatt, beidseitig an der langen Kante drucken – die
Rückseiten sind gespiegelt und liegen genau hinter den Vorderseiten), *Karten zum Falten* (einseitig, links Frage, rechts
Antwort, in der Mitte falten) oder *als Liste*. **Teilen:** Im Editor „👥 mit der Klasse teilen“ – dann sehen alle den
Stapel unter „Geteilt in der Klasse“, lernen ihn mit eigenem Lernstand, drucken oder kopieren ihn; ändern kann nur, wem er
gehört. **📋 Kopieren** legt jeden Stapel (auch die der Lehrkraft) als eigenen, bearbeitbaren Stapel an; Lehrkräfte können
dabei eine andere eigene Klasse wählen und den Stapel dort gleich freigeben.

### Vokabelbuch

Reiter **Vokabeln** in jeder Klasse: eine Tabelle mit *Abkürzung / Begriff, Bedeutung, Englisch, Ukrainisch, Türkisch,
Sonstiges* und *Lernfeld / Kapitel*. Oben lässt sich nach Lernfeld, Kapitel oder Unterkapitel filtern (drei Ebenen, z. B.
LF2 › 2.4 › 2.4.4; das Unterkapitel kommt aus der Nummer am Anfang der Dateinamen im Kapitelordner; ein Lernfeld schließt
seine Kapitel ein); der Filter gilt auch für PDF, Excel und „🃏 Lernkarten“. Drei Listen:

- **📚 Lehrkraft:** kommt aus dem Material-Repo – eine Datei mit `Vokabeln`, `Wortspeicher` oder `Glossar` im Namen
  (`.csv`, `.txt`, `.xlsx`, Spalten `Begriff;Bedeutung;Englisch;Ukrainisch;Türkisch;Sonstiges`, Kopfzeile erlaubt) im
  Kapitelordner, z. B. `LF2 IT-Technik/2.4 Komponenten/2.4.4 Vokabeln Arbeitsspeicher.csv`. Das Kapitel ergibt sich aus
  dem Ordner. Die Datei steht nicht in der Übersicht des Lernportfolios. Nur lesen; mit „→ 🔒“ / „→ 👥“ übernehmen
  Schüler Einträge (samt Kapitel) in ihre Liste oder in die Klassenliste.

- **👥 Klasse (gemeinsam):** alle aus der Klasse tragen ein und verbessern direkt in der Tabelle; Änderungen erscheinen bei
  allen nach wenigen Sekunden (kurz gelb markiert). Löschen kann, wer den Eintrag angelegt hat, und die Lehrkraft.
- **🔒 Meine Liste:** nur für mich. Einträge wandern mit „→ 🔒“ bzw. „→ 👥“ zwischen beiden Listen (Doppelte werden übersprungen).

Das Vokabelbuch startet immer leer mit einem zugeklappten Kapitelbaum (mit Anzahl der Einträge); „Alle anzeigen“ geht auch. Suchen in allen Spalten, sortieren per Klick auf die Spaltenüberschrift, Spalten ein- und ausblenden (merkt sich das Gerät),
🔊 liest Englisch, Ukrainisch und Türkisch in der jeweiligen Sprache vor. „Liste einfügen“ übernimmt Zeilen aus Excel
(Tab oder `;`). 🖨 PDF druckt die sichtbaren Spalten auf A4 quer, ⬇ Excel exportiert alles, 🃏 Lernkarten macht aus den
Einträgen einen eigenen Stapel (Vorderseite Begriff, Rückseite nach Wahl, z. B. Bedeutung + Ukrainisch). Während einer
Prüfung ist der Reiter ausgeblendet, archivierte Klassen sind nur lesbar; beim Schuljahreswechsel ziehen Vokabelbuch und
eigene Lernkarten (samt Lernstand) in die neue Klasse mit.

### Präsentieren und Folgen

Lehrkräfte finden ihre Präsentationen im Reiter **Präsentationen**, geordnet nach Lernfeld und Kapitel, mit zwei Knöpfen direkt in
der Liste: **▶ Präsentieren** öffnet das Original in PowerPoint, **▶ In Notizbuch präsentieren** zeigt es im Heft (siehe unten). Erkannt werden sie an „PR“, „PPT“ oder „Präsentation“ im Namen (z. B. `_Lehrer/2.1.1 PR Grundlagen.pptx`) oder an einem
Ordner „Präsentationen“. Anderes aus `_Lehrer` (z. B. Lösungen) bleibt im Notizbuch unter „Lehrerbereich“.

**In PowerPoint öffnen:** Der Browser startet PowerPoint über `ms-powerpoint:`. Unter **⚙ Womit präsentieren?**
wählt die Lehrkraft das Programm für ihr Gerät: Für LibreOffice, OpenOffice und andere wird die Datei heruntergeladen und mit einem
Klick auf den Download geöffnet. Weil PowerPoint nicht im Heft angemeldet ist, bekommt es eine eigene Adresse mit Zufallsschlüssel
(`src/original.js`): nur für Lehrkräfte, die das Blatt sehen dürfen, nur für diese eine Datei, gültig 3 Minuten und nach dem ersten
Laden noch 1 Minute, ungültig nach dem Abmelden. Danach führt ein weitergegebener Link ins Leere. Die Schüler folgen in PowerPoint nicht live.

**Im Notizbuch präsentieren:** In der Vorschau eines Arbeitsblatts **▶ Präsentieren** (bei Präsentationen **▶ In Notizbuch präsentieren**, oder in der Klasse **▶ Tafel präsentieren** für eine leere Tafel, auf
jeder eigenen Seite der Lehrkraft ebenso). Das Heft legt ein Tafelbild an (beim nächsten Mal desselben Blatts wird es
weiterverwendet). Alle in der Klasse sehen unten den Hinweis „… präsentiert – Folgen“ und sehen dann live dieselbe Stelle,
den 🔴 Laserpointer und alles, was die Lehrkraft schreibt. Wer selbst scrollt, folgt nicht mehr („▶ Wieder folgen“).
**⤓ In mein Heft** übernimmt das Tafelbild auf das eigene Blatt (bei einer Tafel als eigene Seite). **■ Beenden** schließt
die Präsentation bei allen. Verlässt die Lehrkraft die Seite, ohne zu beenden, erinnert sie auf jeder Seite ein roter Hinweis
„Deine Präsentation läuft noch“ mit **Öffnen** und **■ Beenden**.

**Schüler dürfen: ☑ Übernehmen ☑ PDF** – zwei Ankreuzfelder neben „▶ Präsentieren“ (Reiter Präsentationen und Vorschau), normalerweise
beide an. Ohne „Übernehmen“ fehlt „⤓ In mein Lernportfolio“, ohne „PDF“ fehlt „⤓ PDF“, auch auf schon übernommenen Seiten und im
Lernportfolio-PDF der Schüler. Die Einstellung wird je Blatt und Klasse gemerkt und wirkt sofort, auch in einer laufenden Präsentation.
Das eigene Arbeitsblatt der Schüler ist davon nicht betroffen. Bildschirmfotos lassen sich nicht verhindern.

Bei Blättern mit Selbstkontrolle stehen auf dem Tafelbild auch die **Felder für die Maschinenschrift** und die Ankreuzfelder:
Was die Lehrkraft eintippt oder ankreuzt, sehen alle sofort, und „⤓ In mein Heft“ füllt damit die noch leeren Felder im
eigenen Blatt. **💡 Lösungen einblenden** zeigt die Lösungen in den Feldern (in Lösungsfarbe) – auch bei allen, die folgen;
vorher bekommen die Geräte der Schüler die Lösungen gar nicht. „🙈 Lösungen ausblenden“ nimmt sie wieder weg.

**Original zum Ausfüllen:** In der Vorschau (Lehrkraft) „⌨ Original zum Ausfüllen (PDF)“, im Blatt (Schüler) unter „⤓ PDF“ –
das leere Original mit echten PDF-Formularfeldern an den Stellen der Selbstkontrolle (Textfelder, Ankreuzfelder), ohne
Lösungen. Lässt sich in jedem PDF-Programm (Acrobat, Vorschau, Edge, iPad) ausfüllen. Bei Prüfungen gibt es das für Schüler nicht.

### Live-Blick und Frage-Knopf

Im Notizbuch bei jedem Arbeitsblatt **👁 Live**: Miniaturen aller Schülerblätter, die sich alle 3 Sekunden aktualisieren –
grüner Punkt = gerade im Blatt, mit der Seite, auf der der Schüler ist (oder eine feste Seite wählen). Klick öffnet das Blatt
mit der Korrektur-Ebene. Schüler tippen im Blatt auf **✋ Frage** (optional mit kurzem Text): Die Lehrkraft sieht oben rechts
sofort „✋ Olena · TAI11 · Dateisysteme“, im Live-Blick steht die Kachel vorne und rot, auf der Startseite im Cockpit.
„erledigt“ nimmt die Frage zurück, der Schüler bekommt einen Hinweis.

### Unterricht: Timer, Blitzumfrage, Zufall, Gruppen

Reiter **Unterricht** in jeder Klasse (Lehrkräfte):

- **Timer:** 3–45 Minuten oder eigene Zeit, mit Beschriftung. „🖥 Beamer“ zeigt ihn groß im Vollbild (letzte Minute gelb,
  danach „Zeit ist um“). Die Schüler sehen die Restzeit unten links auf ihrem Gerät. Anhalten, −5/−1/+1/+5 min (Abziehen nie unter eine Minute), Stopp.
  Läuft eine Prüfung, wird bei 0 standardmäßig **nichts** eingesammelt („Zeit ist um“ – du entscheidest). Wahlweise
  „automatisch einsammeln“: dann gibt bei 0 ab, wer keinen Zeitzuschlag hat; wer einen hat, schreibt bis zu seinem eigenen Ende.

**Zeitzuschlag (Nachteilsausgleich):** unter **Mitglieder** je Schüler in Prozent der Bearbeitungszeit und/oder festen Minuten
(gilt für alle Prüfungen der Klasse mit Timer). Sehen können ihn alle Lehrkräfte der Klasse, ändern nur die Leitungen. Die Schüler sehen ihre eigene, längere Restzeit. In der laufenden Prüfung
zeigt „👥 Schüler & Zeit“ die Restzeit je Schüler, gibt einzelnen „+5 min“ (nur für diese Prüfung) und sammelt einzeln ein.
„■ Einsammeln“ fragt: alle ohne Zeitzuschlag oder alle. Die Prüfung ist erst eingesammelt (und das Heft wieder frei),
wenn alle abgegeben haben.
- **Blitzumfrage:** Daumen (👍 🤷 👎), Ampel, eigene Antworten (2–6) oder „ein Wort“ (Wortwolke). Die Frage erscheint sofort
  auf allen Schülergeräten, geantwortet wird anonym. Ergebnis live, auf Wunsch am Beamer und für die Schüler.
  Gespeichert wird nur, wie oft eine Antwort gewählt wurde. Wer schon abgestimmt hat, steht nur im Arbeitsspeicher, solange die
  Umfrage läuft. Deshalb lässt sich eine Stimme nicht ändern, und ein Neustart beendet offene Umfragen. Technik: `src/umfrage.js`.
- **Live-Quiz:** Fragen aus Lernkarten und Wortspeichern der Klasse, vier Antworten, 5 bis 20 Fragen. Die Stapel stehen in
  einem aufklappbaren Baum wie im Notizbuch, am Anfang geschlossen, mit Suche. Der Beamer zeigt Frage, Namen
  der Mitspieler und die ersten fünf mit Punkten, den eigenen Platz sieht jeder nur auf seinem Gerät. Mitspielen ist freiwillig.
  Alles steht nur im Arbeitsspeicher und ist nach dem Beenden, nach zwei Stunden Ruhe oder einem Neustart weg. Eine Prüfung
  beendet das Quiz. Technik: `src/quiz.js`.
- **Kartenabfrage:** Alle schreiben kurze Karten (höchstens zehn je Person), du ordnest sie unter bis zu sechs Überschriften: antippen
  oder ziehen. Ohne Namen, wenn du es nicht anders einstellst. Neue Karten lassen sich am Beamer verdecken, bis sie einsortiert sind.
  Das Ergebnis kannst du als Text kopieren.
- **Zielscheibe:** Rückmeldung zu zwei bis acht Aussagen in 3 bis 10 Stufen, anonym, als Punkte auf der Scheibe mit Durchschnitt.
  Vorgegeben sind die vier Standardfragen von Oncoo. Eigene merkt sich das Gerät, „↺ Standardfragen“ holt die Vorgabe zurück.
- **Lerntempoduett:** Wer eine Aufgabe fertig hat, bekommt automatisch die nächste Person zum Vergleichen, die auch fertig ist. Kommt niemand
  mehr nach, geht es zu dritt oder ohne Partner weiter. Am Beamer steht nur die Zahl derer, die noch allein arbeiten.
- **Helfersystem:** Wer fertig ist, wird Helfer für diese Aufgabe. Wer Hilfe braucht, sehen nur mögliche Helfer und die Lehrkraft.
  Für Fragen an die Lehrkraft bleibt „✋ Frage“ im Blatt.
  Diese vier Methoden stehen nur im Arbeitsspeicher: weg nach dem Beenden, nach zwölf Stunden Ruhe oder einem Neustart. Eine Prüfung
  beendet sie. Jede läuft je Klasse höchstens einmal, mehrere nebeneinander gehen. Technik: `src/methoden.js`.
- **Zufällig aufrufen:** niemand kommt doppelt dran, bis alle einmal dran waren; Anwesenheit abhaken. Auch am Beamer.
- **Gruppen auslosen:** nach Gruppengröße (höchstens … Personen, niemand bleibt allein) oder Anzahl; wer schon zusammen war,
  kommt möglichst nicht wieder zusammen, am Beamer zeigen, auf Knopfdruck je Gruppe eine gemeinsame Seite
  anlegen (leer oder mit einem Arbeitsblatt), die nur die Gruppe und die Lehrkräfte sehen.

### Aufträge: vom Ticket zur Doku

Eigener Reiter **Aufträge** neben dem Lernportfolio, geordnet als Ordnerbaum wie das Material (LF › Kapitel). Lehrkräfte bereiten
dort vor, führen durch und finden frühere Aufträge; Schüler finden dort ihre Tickets und Dokus. Eine Klasse arbeitet in sechs Phasen: Ticket, Information,
Planung, Ausführung, Kontrolle, Bewertung.

1. **Vorbereiten:** Anwesenheit abhaken (grüner Punkt = heute schon in der App), Gruppen auslosen. Die App vermeidet Paare, die
   schon zusammen waren, und wechselt die Rollen (Technik, Protokoll, Präsentation, Zeit). Tauschen: zwei Namen antippen.
2. **Tickets schicken:** Die Schüler sehen unten rechts „Neues Ticket von …“. Gleichzeitig läuft immer nur ein Auftrag je Klasse.
3. **▶ Weiter** schaltet die nächste Phase bei allen frei und startet auf Wunsch den Timer. Frühere Phasen bleiben offen.
4. Die Gruppe schreibt gemeinsam; schreibt jemand in einem Feld, ist es für die anderen so lange gesperrt. Für Skizzen und Fotos
   hat jede Gruppe eine gemeinsame Seite.
5. **💬 Gruppen-Chat:** Unten rechts im Auftrag stimmt sich die Gruppe ab, siehe unten.
6. **🖥 Vergleich** zeigt am Beamer die Gruppen mit demselben Ticket nebeneinander.
7. **✔ Abschließen:** Die Doku (Ticket, Planung, Ausführung, Kontrolle, Bewertung) steht bei allen aus der Gruppe im Lernportfolio
   und im Heft-PDF. Ohne Punkte und Note.

**Nachzügler:** „kommt dazu“ steckt sie in die kleinste Gruppe, „arbeitet allein“ gibt ein eigenes Ticket mit allen Phasen. Bei
einem durchgeführten Auftrag geht auch „nachholen lassen“. Die Anwesenheit wird nach 14 Tagen gelöscht.

**Gruppen-Chat:** Jede Gruppe hat je Auftrag einen eigenen Chat.

- Es schreiben nur die Mitglieder der Gruppe, solange der Auftrag läuft. Neue Nachrichten zeigt
  die rote Leiste „Auftrag öffnen“ auch auf allen anderen Seiten. Es gibt keine Benachrichtigung aufs Gerät.
- Wer den Auftrag als Lehrkraft sieht (Lehrkräfte des Fachs, Leitungen, Admin), kann mitlesen und Nachrichten löschen. Das steht für
  die Schüler immer oben im Chat. In der Übersicht des Auftrags führt „💬 Chat“ zur jeweiligen Gruppe.
- Eigene Nachrichten kann jeder löschen. Es bleibt nur der Hinweis, dass dort etwas gelöscht wurde.
- **Nicht gespeichert:** Nachrichten stehen nur im Arbeitsspeicher. Sie sind weg, sobald der Auftrag abgeschlossen ist, der Server neu
  startet oder zwölf Stunden vorbei sind (`STUNDEN` in `src/chat.js`). Sie stehen in keiner Sicherung, Doku oder Suche.
- Während einer Prüfung ist der Chat für Schüler gesperrt. Wer allein arbeitet, hat keinen Chat.

**Ticketdatei** neben dem Arbeitsblatt im Material-Repo, der Name beginnt mit `_Auftrag`, z. B. `_Auftrag 2.4.4 Arbeitsspeicher.txt`:

```
titel: 2.4.4 Der Arbeitsspeicher
blatt: 2.4.4_AB_Arbeitsspeicher.pptx      (Dateiname des Arbeitsblatts in derselben Klasse)
gruppen: 3

[Ticket A]                                (beliebig viele: Ticket B, Ticket C …)
von: Luigi (Marios Pizza)
betreff: Der PC piept
text: Hallo Support-Team!
  Lange Texte gehen eingerückt weiter.
aufgabe: Startet das Szenario „Der PC piept“.   (erscheint in der Ausführung)
soll: Der PC startet ohne Fehler.         (wird in der Kontrolle mit ja/nein geprüft)
lehrer: Lösung – sehen nur Lehrkräfte

[Planung]                                 (auch [Information], [Ausführung], [Kontrolle], [Bewertung])
minuten: 15
aufgabe: Findet zwei mögliche Ursachen.
link: Mainboard 3D | https://…
feld: Mögliche Ursache 1 | Satzanfang als Hilfe …
wahl: Hat es funktioniert? | ja | teilweise | nein
```

In der Information steht immer zuerst „Wartet auf Anweisungen und Informationen der Lehrkraft.“ (kommt von selbst). Für das
Ticket sind 2 Minuten vorgesehen. Alles außer den Tickets ist freiwillig: Ohne `feld:`/`wahl:` gibt es Standardfelder (zwei Lösungen mit Vor- und Nachteilen,
Entscheidung …). `aufgabe: {ticket}` in der Ausführung legt fest, an welcher Stelle die Aufgaben des Tickets stehen. Ein laufender
Auftrag behält den Stand der Datei vom Start. Zeilen mit `#` sind Notizen, Fehler stehen im Protokoll (Reiter *Themen*, ganz unten).

### Lernstand

Reiter **Lernstand**: je Schüler und Lernfeld (oberste Ordnerebene) der Anteil der erreichten Punkte aus Selbstkontrolle,
Webapps und Prüfungen, dazu Abgaben und gelernte Lernkarten, farbig wie eine Ampel, mit Klassendurchschnitt. Schüler
sehen dort ihren eigenen Stand als Balken mit dem Durchschnitt der Klasse.

**Lernstand-Blatt:** Lehrkräfte drucken dort eine Seite A4 je Schüler (Name antippen) oder für die ganze Klasse: Lernfelder,
Themen ab 80 % und unter 60 %, offene Blätter, Platz für Notizen und Unterschriften. Enthalten sind nur die Fächer, die die
Lehrkraft sieht, und nur freigegebene Prüfungen. Technik: `src/standblatt.js`.

### Kompetenzen und Zertifikat

Reiter **Lernstand**, ganz oben: Schüler sehen, was sie schon können, nach Fächern und auch aus früheren Klassen.
Lehrkräfte sehen die Klasse, tippen auf einen Namen und können einzelne Kompetenzen **bestätigen** oder **zurückstellen**.
**Zertifikat drucken** gibt eine PDF im Format A4 mit allen erreichten Kompetenzen und Platz für Unterschrift und Stempel, für
einen Schüler oder für die ganze Klasse. Schüler können ihr eigenes selbst drucken. Es wird keine KI verwendet.

- **Sätze:** Datei `_Kompetenzen.txt` im Themenordner (oder in `_Zusatz`), je Zeile die Nummern der Blätter und ein Satz, der mit
  „Ich kann“ beginnt und mit einem Verb endet: `2.4.2, 2.4.3: Ich kann Mainboard und Prozessor passend auswählen.`
  Es gelten die Nummern im Dateinamen. Ohne Zeile zählt das ganze Thema als eine Kompetenz.
- **Regel:** Eine Nummer ist geschafft, wenn Blatt, Lern-App oder Auftrag mindestens 70 % hat, das beste Ergebnis zählt. Beim
  Auftrag ist es der Anteil der Punkte, die die Gruppe in der Kontrolle mit „ja“ beantwortet hat; er zählt erst nach dem Ende.
  Erreicht ist eine Kompetenz, wenn zwei Drittel ihrer Nummern geschafft sind. Beide Zahlen stehen oben in `src/kompetenzen.js`.
- **Freitext und Praxis** ohne automatische Punkte bestätigt die Lehrkraft. Ihr Urteil geht immer vor.
- **Lernkarten** stehen als Zahl auf dem Zertifikat, entscheiden aber nichts. **Prüfungen** zählen nicht, sie haben eine Note.
- Lehrkräfte sehen und bestätigen nur ihre Fächer. Steht nicht alles auf dem Zertifikat, steht das unten dabei.

### Liste, Pfad und Karte

Lehrkräfte schalten es im Notizbuch der Klasse mit **🧭 Pfad und Karte einschalten** frei (am Anfang aus, zieht beim Hochstufen mit
um). Dann steht in „Mein Lernportfolio“ ein Umschalter. Die Schüler wählen selbst, am Anfang steht die Liste; gemerkt wird die Wahl
je Klasse auf dem Gerät. Lehrkräfte sehen immer zuerst die Liste, Pfad und Karte zeigen ihnen eine Vorschau ohne Lernstand.

- **Gleiche Blätter:** Pfad und Karte sind nur andere Ansichten der Liste. Nichts ist gesperrt, niemand muss etwas anlegen.
- **Station = Kompetenz** aus `_Kompetenzen.txt`, mit allen Blättern und Lern-Apps dieser Nummern. Die Reihenfolge ist die
  der Liste, also nach den Nummern der Klasse. Blätter ohne Station stehen darunter bei „Dazu in diesem Thema“.
- **Geschafft** ist eine Station nach derselben Regel wie im Reiter Lernstand, auch mit dem Urteil der Lehrkraft.
- **Hier weiter** zeigt auf das erste Blatt der ersten offenen Station: zuerst, was noch nicht bearbeitet ist, dann Blätter unter 70 %.
- **Karte:** ein Kreis je Thema des Lernfelds. Antippen öffnet das Thema im Pfad.

### Schuljahreswechsel

**Konto → Schuljahreswechsel** (ab Klassenleitung): je Klasse „hochstufen“ (z. B. IT10A → IT11A, neues Schuljahr) oder „Ausbildung
beendet – archivieren“. Hochstufen legt die neue Klasse mit denselben Schülern und Lehrkräften an; sie bekommt das Material
aus dem passenden Ordner. Die alte Klasse wird zum Archiv („IT10A (2026/27)“): Schüler sehen ihr Heft weiter, aber nur zum
Lesen; auf der Startseite steht es unter „📦 Archiv“. Vokabeln, Stapel
und Zeitzuschlag kommen in die neue Klasse mit. Der alte Name ist danach frei für den nächsten Jahrgang – deshalb von
oben nach unten vorgehen (erst die Abschlussklassen). Im Archiv: **⤓ Alle Hefte als ZIP** (je Schüler eine PDF) und
„Wieder aktivieren“.

### Klassenwechsel

**Mitglieder → Klasse wechseln …** (wer beide Klassen leitet: Klassenleitung beider, Fachbereichsleitung oder Admin; nicht während einer
Prüfung). Der Schüler nimmt seinen Stand mit:

- Bearbeitete Blätter, die es in der neuen Klasse auch gibt (dieselbe Datei im Material), ziehen samt Einträgen, Korrektur und Punkten
  um. Bekommt die neue Klasse ein Blatt erst später, zieht der Stand dann nach.
- Mit kommen auch eigene Seiten, Lernkarten, das persönliche Vokabelbuch, Termine, Links und der Zeitzuschlag.
- Alles andere bleibt in der bisherigen Klasse: Prüfungen, Aufträge, geteilte Seiten, Blätter, die die neue Klasse nicht hat. Hat er ein
  Blatt in beiden Klassen bearbeitet, bleiben beide Stände. Der Schüler liest das weiter unter „📦 Archiv“.
- Mit LLDAP zusätzlich die Gruppe dort ändern. Das Heft nimmt ihn sonst nicht wieder in die alte Klasse auf, solange er in einer
  anderen ist.
- „Entfernen“ ist nur für Schüler, die die Schule verlassen. Technik: `src/wechsel.js`.

**Klassendaten** (Reiter Mitglieder): Schuljahr und Ausbildungsberuf fürs Deckblatt des Heft-PDFs. Ist kein Beruf
eingetragen, wird er aus dem Klassennamen geraten (TAI → Technische/r Assistent/in für Informatik, IT → Fachinformatiker/in
für Systemintegration, ZM/IM → Zerspanungs-/Industriemechaniker/in). Beim Hochstufen wird er übernommen.

### HTML-Arbeitsblätter (mit Claude erstellt)

Eine `.html`-Datei mit A4-Seiten (`<section class="page">`) wird wie ein PDF-Blatt eingelesen. Gotenberg (Chromium)
druckt die leeren Seiten. Die Lösungen stecken schon in der Datei, das Heft macht daraus die Selbstkontrolle:

- `data-k="…"` (Base64) an Eingabefeldern und Schreibzeilen → Lösungsfeld. Wörter und Zahlen werden geprüft,
  Formeln und Rechenwege kann man nach der Abgabe nur aufdecken. Schreibzeilen behalten ihren Zeilenabstand.
- `data-solcb="1"` / `"0"` an Ankreuzfeldern → muss angekreuzt / darf nicht angekreuzt sein.
- Regler, Werkzeugleiste und alles mit `noprint` fallen weg. Name und Datum im Kopf bleiben freie Schreibfläche.

**Im eigenen Browserfenster:** Schüler öffnen das Blatt über 🌐 so, wie es der Kollege gebaut hat (Regler, Stift,
Radierer). Die Lösungen werden vorher aus der Datei entfernt. Eingaben, Name/Datum und Stiftstriche speichert das Heft
automatisch. *Abgeben* wertet aus wie bei PowerPoint. Danach gibt es *Lösung zeigen* und grüne/rote Rahmen.
Dieselben Antworten stehen auch auf der Heftseite (Link „als Heftseite“). Bei Prüfungen ist das Drucken im Fenster gesperrt.

**Mit Lösung öffnen (PDF):** In der Blatt-Vorschau erzeugt das Heft für Lehrkräfte ein Lösungsblatt zum Drucken.
PowerPoint/Word kommen im Original mit roten Lösungen, HTML-Blätter mit eingeschaltetem Lösungsmodus. Bei allen anderen
Blättern mit Lösungsfeldern trägt das Heft die Lösungen rot ein.

Gotenberg muss das normale Image `gotenberg/gotenberg:8` sein (mit Chromium), nicht die `-libreoffice`-Variante.

**Lösungsdateien:** Endet ein Dateiname auf `Lösung` oder `Lösungen` (z. B. `Druck_Kolbenkräfte_Lösung.pdf`), kommt die
Datei automatisch in den Lehrerbereich desselben Ordners. Schüler sehen sie nie.

### Webapps

Eine Datei `Name.webapp` im Abschnitt bindet eine eigene App ein (Anleitung: [WEBAPPS.md](WEBAPPS.md)):

```
name: Netzwerk-Rallye
app: netzwerk-rally
url: https://rallye.example.de/
```

### LearningApps und H5P

Fertige Übungen als Seite im Lernportfolio, mit Punkten in Statusmatrix, Lernstand und Kompetenzen.

| | LearningApps | H5P |
| --- | --- | --- |
| Erstellen | auf learningapps.org | woanders, z. B. mit Lumi |
| Hochladen (Reiter *Themen*) | SCORM-Paket (ZIP) oder Link | `.h5p`-Datei |
| Material-Repo | SCORM-Paket, oder `Name.webapp` mit `url: https://learningapps.org/…` | `.h5p`-Datei |
| Läuft | auf learningapps.org, nur mit Internet | auf dem Server des Hefts |

- **Name:** „2.4.9 PC Wartung“ mit Nummer, wie bei Blättern. Ein Paket mit dem Namen aus dem Download (`LearningApp_SCORM_….zip`)
  bekommt den Titel aus LearningApps. Im Ordner `Downloads` bleibt das Paket ein Download, ebenso SCORM-Pakete anderer Anbieter.
- **Punkte:** Das beste Ergebnis zählt. Alles richtig, oder bei H5P die ganze Übung beendet: Status **abgegeben**. Sonst bleibt es
  bei **begonnen**, und der Schüler drückt **✓ Ich bin fertig**. Manche Übungen melden keine Punkte (z. B. Akkordeon, Pinnwand).
  LearningApps meldet mit jedem Klick auf „Prüfen“: je Element richtig oder falsch, daraus wird der Anteil von 100 Punkten.
  Bei H5P zählt das Ergebnis der ganzen Übung, im Buch (Interactive Book) und in der Spalte nach jeder Aufgabe der Zwischenstand.
- **Nur Übung:** Die Punkte meldet der Browser, sie lassen sich fälschen. Im Ordner `00_Prüfungen` lehnt das Heft solche Dateien ab.
- **Neue Fassung:** Ersetzen gilt sofort für alle, Punkte bleiben. Ein Zwischenstand in der Übung wird nicht gespeichert.
- **Abschottung (H5P):** Pakete enthalten fremden Code. Er läuft in einem Rahmen ohne Cookie und ohne Zugriff auf das Heft und lädt
  nichts von fremden Servern.
- **YouTube in H5P:** Im Paket steht nur ein Link. Statt des Videos erscheint ein Knopf, das Heft zeigt das Video dann in einem eigenen
  Fenster (youtube-nocookie.com), und erst nach dem Hinweis, dass Google die IP-Adresse erfährt. In interaktiven Videos fehlen dabei die
  eingebauten Fragen und Texte; dafür das Video als Datei ins Paket legen. Andere fremde Videos bleiben leer.
- **Fehlende Bausteine:** Pakete von h5p.org sind manchmal unvollständig. Das Heft sagt das beim Hochladen; in Lumi öffnen und neu speichern.
- Das Abspielprogramm liegt in `public/h5p-baustein/` ([h5p-standalone](https://github.com/tunapanda/h5p-standalone) 3.8.2, MIT; der
  enthaltene H5P-Kern von H5P Group steht unter GPL-3.0). Aktualisieren: Ordner `dist` des npm-Pakets hierher kopieren.

## Lokal entwickeln

```bash
npm install
npm start            # http://localhost:3000, Anmeldung: admin / lehrer
npm test             # Durchlauf aller Abläufe gegen einen frischen Server
npm run beispiel     # Beispiel-PDFs neu erzeugen
```

Ohne Gotenberg funktionieren nur PDF-Dateien; für PPTX/DOCX lokal z. B.
`docker run -p 3001:3000 gotenberg/gotenberg:8` und `GOTENBERG_URL=http://localhost:3001`.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `src/server.js` | HTTP-Schnittstelle (Express) |
| `src/db.js` | Datenmodell (SQLite) |
| `src/auth.js` | Anmeldung, Sitzungen, Rechte |
| `src/sync.js` | git-Abgleich, Umwandlung, Verteilung, Versionen |
| `src/upload.js`, `public/upload-ui.js` | Material im Browser hochladen |
| `src/auftrag.js` | Aufträge: Ticketdatei, Anwesenheit, Gruppen, Phasen, Doku |
| `src/loeschen.js` | Konten, Klassen und Archive löschen, Löschfrist, unbenutzte Dateien |
| `src/lldap-abgleich.js` | In LLDAP gelöschte Konten abmelden |
| `src/wetter.js` | Wetter für die Startseite über den Server |
| `src/chat.js` | Gruppen-Chat der Aufträge: Rechte, Löschen, nur im Arbeitsspeicher |
| `src/fehler.js`, `src/textbausteine.js` | Fehlerübersicht je Blatt, Textbausteine der Lehrkräfte |
| `src/methoden.js` | Kartenabfrage, Zielscheibe, Lerntempoduett, Helfersystem |
| `src/kompetenzen.js`, `public/kompetenz-ui.js` | Kompetenzen und Zertifikat |
| `src/lernpfad.js`, `public/lernpfad-ui.js` | Lernportfolio als Pfad oder Karte |
| `src/verpasst.js`, `src/standblatt.js` | „Das habe ich verpasst“, Lernstand-Blatt als PDF |
| `src/quiz.js`, `src/pizza.js`, `src/woche.js` | Live-Quiz, Klassen-Pizza, Wochenrückblick |
| `src/wechsel.js` | Klassenwechsel eines Schülers mit seinem Stand |
| `src/krypto.js` | Verschlüsselte Sicherungen (ZIP mit AES-256) |
| `src/export.js` | PDF-Export von Blatt und Heft |
| `src/kopf.js` | Name, Datum, Klasse im Blattkopf: Lage im PDF, Eintrag beim ersten Öffnen |
| `src/pptx.js` | Lösungsfelder aus PowerPoint lesen, Auswertung |
| `src/uebung.js`, `public/h5p-baustein/` | Übungen aus LearningApps und H5P: erkennen, abspielen, Punkte |
| `src/webapp.js` | Token und Ergebnis-Schnittstelle für eigene Webapps |
| `src/app-klassen.js` | Angekreuzte Klassen an die Webapps schicken |
| `integration/heft-connect.js` | Zum Kopieren in eigene Webapps |
| `public/` | Oberfläche ohne Framework; `viewer.js` ist die Blattansicht mit PDF.js |

Alle Daten liegen im Volume `/data`: `heft.sqlite` (Datenbank), `pdf/` (umgewandelte Blätter) und `hochgeladen/` (Originale aus dem Browser).
Für ein Backup reicht es, dieses Volume zu sichern.

### Abweichungen vom Konzept

Der Prototyp ist bewusst schlank gehalten: SQLite statt PostgreSQL, Express ohne SvelteKit und Speichern
per HTTP (letzte Änderung gewinnt) statt Yjs. Das Ebenen-Format (Vektordaten in PDF-Punkten) ist so gewählt,
dass Echtzeit-Sync und Offline-Modus später ohne Datenumbau dazukommen können.

## Vor dem echten Einsatz

- Datenschutzbeauftragten und Schulleitung einbinden, Löschfrist bestätigen lassen (voreingestellt 30 Tage nach dem Verlassen)
- HTTPS über Reverse Proxy, `COOKIE_SECURE=true`
- Sicherungsordner auf eine zweite Platte legen (`BACKUP_PATH`) und einmal die Wiederherstellung üben
- Prüfkonto für LLDAP einrichten (siehe [Anmeldung über LLDAP](#anmeldung-über-lldap))

## Zusammenarbeit (gemeinsame Seiten)

- **Eigene Seiten** sind zuerst privat. In der Seite gibt „👥 Teilen“ sie einzelnen Mitschülern oder der ganzen Klasse frei. Alle Freigegebenen schreiben gleichzeitig (Abgleich live über Server-Sent Events, Fallback alle 15 s).
- **Zusammenarbeitsbereich** je Klasse: Seiten, die alle aus der Klasse bearbeiten. Lehrkräfte legen dort leere Seiten an oder stellen ein Arbeitsblatt mit „👥 Gruppenarbeit“ hinein.
- **Lehrkräfte** sehen alle geteilten Seiten, schreiben mit (rot) und können mit „🔒 Teilen sperren“ Teilen und Zusammenarbeit einer Klasse sperren, z. B. während einer Prüfung. Eigene Seiten bleiben für ihre Besitzer weiter nutzbar.
- Gemeinsame Seiten sind im Heft-PDF enthalten (Eigene Seiten, Zusammenarbeitsbereich, Mit mir geteilt).
