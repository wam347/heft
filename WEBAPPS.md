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

## Was die App tun muss

Das Heft öffnet die App in einem Rahmen mit `?heft_token=<Token>`. Das Token ist ein JWT (HS256),
signiert mit dem Secret, und enthält:

| Feld | Bedeutung |
| --- | --- |
| `sub` | eindeutige Kennung des Benutzers, z. B. `u17` |
| `name` | Vorname |
| `cls` | Klasse, z. B. `TAI11` |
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

## Worauf achten

- **Einbetten erlauben:** Die App darf kein `X-Frame-Options: DENY` senden. Bei einer Content-Security-Policy
  `frame-ancestors` die Adresse des Hefts erlauben.
- **Cookies im Rahmen:** Safari blockiert Cookies fremder Domains in Rahmen. Am einfachsten läuft die App unter
  derselben Domain wie das Heft (z. B. `heft.schule.de` und `rallye.schule.de`), oder sie merkt sich den
  Benutzer über das Token statt über ein Cookie.
- **Demo:** Die eingebaute App `demo` (`/demo-webapp/`) zeigt den Ablauf; im Beispielmaterial liegt
  `04_Demo-Quiz.webapp`.
