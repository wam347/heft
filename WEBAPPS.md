# Eigene Webapps im Heft

Eigene Lernspiele (z. B. Netzwerk-Rallye, OSI-Frames, Live-Lab) erscheinen als Seite im Notizbuch.
Die Schüler sind dort automatisch angemeldet, und das Ergebnis landet in der Statusmatrix.

## Ablauf

1. **Registrieren** – als Admin auf der Startseite unter *Webapps*: Name, Kennung (z. B. `netzwerk-rally`)
   und Adresse (z. B. `https://rallye.example.de/`). Das Heft erzeugt ein **Secret**.
2. **Secret in die App** – z. B. als Umgebungsvariable `HEFT_SECRET` im Portainer-Stack der App.
3. **Seite ins Material-Repo** – eine Textdatei mit der Endung `.webapp` im gewünschten Abschnitt:

   ```
   name: Netzwerk-Rallye
   app: netzwerk-rally
   url: https://rallye.example.de/
   ```

   Die `url` muss mit der registrierten Adresse beginnen.

## Apps ohne Anmeldung

Kennt eine App das Heft nicht (z. B. ein Spiel, in das man nur mit Name und Raum kommt), reicht die Datei im Material-Repo:

```
name: OSI-Frames: Schichten öffnen
app: osi-frames
url: https://osi.example.de/?level=1
anmeldung: nein
```

- Keine Registrierung, kein Secret. Die App bekommt kein Token und keine Schülerdaten. `app:` darf fehlen.
- Punkte gibt es nicht (Ausnahme: Adressen auf learningapps.org, siehe README „LearningApps und H5P“). Öffnen setzt den Status auf **begonnen**, mit **✓ Ich bin fertig** meldet der Schüler selbst **abgegeben**.
- Die Adresse muss mit `https://` erreichbar sein, sonst zeigt der Browser die App im Heft nicht an.
- `alert()` und `confirm()` funktionieren im Rahmen nicht, die App braucht eigene Fenster dafür.

## Was die App tun muss

Das Heft öffnet die App in einem Rahmen mit `?heft_token=<Token>`. Das Token ist ein JWT (HS256),
signiert mit dem Secret, und enthält:

| Feld | Bedeutung |
| --- | --- |
| `sub` | eindeutige Kennung des Benutzers, z. B. `u17` |
| `name` | Vorname |
| `cls` | Klasse, z. B. `TAI11` |
| `kid` | feste Kennung der Klasse (nur bei übernommenen Klassen, siehe [Klassen übernehmen](#klassen-übernehmen)) |
| `role` | `student` oder `teacher` (Vorschau, Ergebnisse zählen nicht) |
| `copy` | Nummer des Blatts im Heft |
| `ret` | Adresse für die Ergebnis-Meldung |
| `exp` | Ablauf (8 Stunden) |

Ergebnis melden: `POST` an `ret` mit JSON `{ token, score, maxScore, done, details }` und dem Header
`X-Heft-Signature: sha256=<HMAC-SHA256 des Rohtexts mit dem Secret>`.

- `done: true` setzt den Status auf **abgegeben**, sonst **begonnen**.
- Das **beste** Ergebnis bleibt gespeichert, die App kann also mehrfach melden.
- Die Meldung muss vom **Server** der App kommen, nicht aus dem Browser, damit das Secret geheim bleibt.
- Optional: Nach der Meldung im Browser `window.parent.postMessage({ type: 'heft-result' }, '*')` aufrufen,
  dann zeigt das Heft das neue Ergebnis sofort an (sonst nach spätestens 10 Sekunden).

Fertige Funktionen dafür: [`integration/heft-connect.js`](integration/heft-connect.js) – einfach in die App kopieren.

```js
const heft = require('./heft-connect');
const user = heft.verifyToken(req.query.heft_token, process.env.HEFT_SECRET); // null = ungültig
// … Spiel läuft, Token in der Sitzung merken …
await heft.sendResult(token, { score: 7, maxScore: 10, done: true }, process.env.HEFT_SECRET);
```

## Klassen übernehmen

Der Admin kreuzt auf der Startseite unter *Webapps* die Klassen an, die in die Apps sollen. Das Heft schickt sie an jede
registrierte App, danach bei jeder Änderung von selbst (Name, Schuljahr, Hochstufen, Archiv). Ist eine App nicht erreichbar,
versucht es das Heft alle 10 Minuten wieder. Das Ergebnis je App steht in der Tabelle darunter.

`POST <Adresse der App>/api/heft/klassen`, Header `X-Heft-Signature` wie beim Ergebnis (HMAC-SHA256 des Rohtexts mit dem Secret):

```json
{ "art": "klassen", "zeit": 1798700000,
  "klassen": [{ "id": "9f2c…", "name": "TAI11", "jahr": "2026/2027", "archiv": false }] }
```

- Es gehen nur Kennung, Name, Schuljahr und Archiv an die App, keine Schülerdaten. `jahr` ist leer, wenn im Heft kein gültiges Schuljahr steht.
- Die Liste enthält alle angekreuzten Klassen. Fehlt eine, wurde sie abgewählt: Die App löscht deshalb nichts.
- `zeit` in Sekunden; die App lehnt Nachrichten ab, die älter als 10 Minuten sind.
- Antwort: `{ "art": "klassen", "ok": true, "neu": [], "verbunden": [], "belegt": [] }`, bei Fehlern `{ "art": "klassen", "error": "…" }`.
  Ohne `art` nimmt das Heft an, dass die App das noch nicht kann.
- Klassenwechsel: Steht `kid` im Token, setzt die App den Schüler in diese Klasse. Das Heft schickt `kid` nur, wenn er genau in dieser einen laufenden Klasse ist.

Fertige Umsetzung zum Kopieren: `heft-klassen.js` in `wam347/kundenprojekt` (ebenso in den anderen Apps).

## Worauf achten

- **Einbetten erlauben:** Die App darf kein `X-Frame-Options: DENY` senden. Bei einer Content-Security-Policy
  `frame-ancestors` die Adresse des Hefts erlauben.
- **Cookies im Rahmen:** Safari blockiert Cookies fremder Domains in Rahmen. Am einfachsten läuft die App unter
  derselben Domain wie das Heft (z. B. `heft.schule.de` und `rallye.schule.de`), oder sie merkt sich den
  Benutzer über das Token statt über ein Cookie.
- **Demo:** Die eingebaute App `demo` (`/demo-webapp/`) zeigt den Ablauf; im Beispielmaterial liegt
  `04_Demo-Quiz.webapp`.
