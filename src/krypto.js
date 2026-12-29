// Verschlüsselte Sicherungen im OpenPGP-Format (RFC 4880, mit Passwort): AES-256, Prüfsumme über den ganzen Inhalt,
// Schlüssel aus dem Passwort mit 65 MB SHA-256. Jedes OpenPGP-Programm öffnet die Dateien, unter Windows Gpg4win (Kleopatra),
// sonst: gpg -d DATEI.gpg > DATEI
// Das Passwort liegt auf dem Server in DATA_DIR/sicherung-passwort.json (für die Nachtsicherung) und kommt in keine Sicherung.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Transform } = require('stream');
const cfg = require('./config');

const DATEI = 'sicherung-passwort.json';
const FILE = path.join(cfg.DATA_DIR, DATEI);
const COUNT = 0xff; // 65 011 712 Bytes
const CHUNK = 65536;
class PasswortFehler extends Error {}

// ---------- Schlüssel aus dem Passwort ----------
const cache = new Map();
function schluessel(passwort, salt, count = COUNT) {
  const id = crypto.createHash('sha256').update(`${salt.toString('hex')}:${count}:${passwort}`).digest('hex');
  if (cache.has(id)) return cache.get(id);
  const unit = Buffer.concat([salt, Buffer.from(passwort, 'utf8')]);
  let left = Math.max(unit.length, (16 + (count & 15)) << ((count >> 4) + 6));
  const block = Buffer.alloc(unit.length * Math.ceil(CHUNK / unit.length));
  for (let i = 0; i < block.length; i += unit.length) unit.copy(block, i);
  const h = crypto.createHash('sha256');
  for (; left > 0; left -= block.length) h.update(left < block.length ? block.subarray(0, left) : block);
  const key = h.digest();
  if (cache.size > 40) cache.clear();
  cache.set(id, key);
  return key;
}

// ---------- Pakete mit Teillängen ----------
class Packen {
  constructor(tag) { this.kopf = Buffer.from([0xc0 | tag]); this.rest = Buffer.alloc(0); }
  push(buf) {
    this.rest = this.rest.length ? Buffer.concat([this.rest, buf]) : buf;
    const out = [];
    while (this.rest.length >= CHUNK) {
      out.push(this.kopf, Buffer.from([0xf0]), this.rest.subarray(0, CHUNK)); // 0xe0 | 16 = 64 KiB
      this.kopf = Buffer.alloc(0);
      this.rest = this.rest.subarray(CHUNK);
    }
    return Buffer.concat(out);
  }
  end() {
    const len = Buffer.alloc(5, 0xff);
    len.writeUInt32BE(this.rest.length, 1);
    return Buffer.concat([this.kopf, len, this.rest]);
  }
}
class Auspacken {
  constructor(tag) { this.tag = tag; this.buf = Buffer.alloc(0); this.left = 0; this.letzter = false; this.fertig = false; }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    while (!this.fertig) {
      if (this.left) {
        const n = Math.min(this.left, this.buf.length);
        if (!n) break;
        out.push(this.buf.subarray(0, n));
        this.buf = this.buf.subarray(n);
        this.left -= n;
        if (this.left) break;
      }
      if (this.letzter) { this.fertig = true; break; }
      let at = 0;
      if (this.tag != null) {
        if (!this.buf.length) break;
        if (this.buf[0] !== (0xc0 | this.tag)) throw new PasswortFehler('Diese verschlüsselte Datei stammt nicht aus dem Lernportfolio oder ist beschädigt.');
        at = 1;
      }
      const b = this.buf[at];
      if (b === undefined) break;
      const need = at + (b < 192 ? 1 : b < 224 ? 2 : b === 255 ? 5 : 1);
      if (this.buf.length < need) break;
      if (b < 192) this.left = b;
      else if (b < 224) this.left = ((b - 192) << 8) + this.buf[at + 1] + 192;
      else if (b === 255) this.left = this.buf.readUInt32BE(at + 1);
      else this.left = 2 ** (b & 31);
      this.letzter = b < 224 || b === 255;
      this.tag = null;
      this.buf = this.buf.subarray(need);
    }
    return Buffer.concat(out);
  }
}

// ---------- Verschlüsseln und entschlüsseln (stückweise) ----------
class Verschluesseln {
  constructor({ passwort, salt }) {
    const key = schluessel(passwort, salt);
    this.c = crypto.createCipheriv('aes-256-cfb', key, Buffer.alloc(16));
    this.sha = crypto.createHash('sha1');
    this.aussen = new Packen(18);
    this.innen = new Packen(11);
    this.start = Buffer.concat([Buffer.from([0xc3, 13, 4, 9, 3, 8]), salt, Buffer.from([COUNT])]);
    const zufall = crypto.randomBytes(16);
    this.erst = [zufall, zufall.subarray(14)];
    this.inhalt = Buffer.from([0x62, 0, 0, 0, 0, 0]); // binär, ohne Namen und Datum
  }
  klar(buf) { this.sha.update(buf); return this.c.update(buf); }
  push(buf) {
    const out = [];
    let roh = Buffer.alloc(0);
    if (this.start) {
      out.push(this.start);
      this.start = null;
      roh = Buffer.concat([Buffer.from([1]), this.klar(Buffer.concat(this.erst))]);
      buf = Buffer.concat([this.inhalt, buf]);
    }
    out.push(this.aussen.push(Buffer.concat([roh, this.klar(this.innen.push(buf))])));
    return Buffer.concat(out);
  }
  end() {
    const a = this.start ? this.push(Buffer.alloc(0)) : Buffer.alloc(0);
    const b = this.klar(Buffer.concat([this.innen.end(), Buffer.from([0xd3, 0x14])]));
    const c = this.c.update(this.sha.digest());
    return Buffer.concat([a, this.aussen.push(Buffer.concat([b, c])), this.aussen.end()]);
  }
}
const FALSCH = 'Das Passwort passt nicht zu dieser Sicherung.';
const KAPUTT = 'Die verschlüsselte Datei ist beschädigt oder unvollständig.';
class Entschluesseln {
  constructor(passwoerter) { this.pw = passwoerter; this.vor = Buffer.alloc(0); this.sha = crypto.createHash('sha1'); this.aussen = new Auspacken(18); this.innen = new Auspacken(11); this.ende = Buffer.alloc(0); this.kopf = Buffer.alloc(0); }
  push(buf) {
    if (!this.salt) {
      this.vor = Buffer.concat([this.vor, buf]);
      if (this.vor.length < 15) return Buffer.alloc(0);
      if (!istVerschluesselt(this.vor)) throw new PasswortFehler('Diese verschlüsselte Datei stammt nicht aus dem Lernportfolio.');
      this.salt = this.vor.subarray(6, 14);
      this.count = this.vor[14];
      buf = this.vor.subarray(15);
      this.vor = Buffer.alloc(0);
    }
    let roh = this.aussen.push(buf);
    if (!this.d) {
      this.vor = Buffer.concat([this.vor, roh]);
      if (this.vor.length < 19) return Buffer.alloc(0);
      // Zwei wiederholte Bytes am Anfang verraten ein falsches Passwort sofort
      for (const p of this.pw) {
        const d = crypto.createDecipheriv('aes-256-cfb', schluessel(p, this.salt, this.count), Buffer.alloc(16));
        const erst = d.update(this.vor.subarray(1, 19));
        if (erst[14] !== erst[16] || erst[15] !== erst[17]) continue;
        this.d = d;
        this.sha.update(erst);
        break;
      }
      if (!this.d) throw Object.assign(new PasswortFehler(FALSCH), { passwort: true });
      roh = this.vor.subarray(19);
    }
    // Die letzten 22 Bytes sind die Prüfsumme
    const klar = Buffer.concat([this.ende, this.d.update(roh)]);
    const n = Math.max(0, klar.length - 22);
    this.ende = klar.subarray(n);
    this.sha.update(klar.subarray(0, n));
    return this.ohneKopf(this.innen.push(klar.subarray(0, n)));
  }
  // Kopf des Inhalts: Art, Länge des Namens, Name, Datum
  ohneKopf(buf) {
    if (!this.kopf) return buf;
    this.kopf = Buffer.concat([this.kopf, buf]);
    const n = 6 + (this.kopf[1] || 0);
    if (this.kopf.length < Math.max(2, n)) return Buffer.alloc(0);
    const rest = this.kopf.subarray(n);
    this.kopf = null;
    return rest;
  }
  end() {
    if (!this.d) throw new PasswortFehler(KAPUTT);
    this.sha.update(this.ende.subarray(0, 2));
    if (this.ende.length !== 22 || this.ende[0] !== 0xd3 || !this.aussen.fertig || !this.innen.fertig || this.kopf || !this.sha.digest().equals(this.ende.subarray(2))) throw new PasswortFehler(KAPUTT);
    return Buffer.alloc(0);
  }
}
const istVerschluesselt = (b) => b.length >= 6 && b[0] === 0xc3 && b[1] === 13 && b[2] === 4 && b[3] === 9 && b[4] === 3 && b[5] === 8;

const stream = (x) => new Transform({
  transform(chunk, _e, cb) { try { cb(null, x.push(chunk)); } catch (e) { cb(e); } },
  flush(cb) { try { cb(null, x.end()); } catch (e) { cb(e); } },
});
const ganz = (x, buf) => Buffer.concat([x.push(buf), x.end()]);

// ---------- Eingestelltes Passwort ----------
function einstellung() {
  try {
    const x = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return typeof x.passwort === 'string' && x.passwort ? { ...x, salt: Buffer.from(x.salt, 'hex') } : null;
  } catch { return null; }
}
const eigene = () => { const e = einstellung(); return e ? [e.passwort, ...(e.frueher ? [e.frueher] : [])] : []; };
function schreiben(x) {
  fs.writeFileSync(`${FILE}.part`, JSON.stringify(x), { mode: 0o600 });
  fs.renameSync(`${FILE}.part`, FILE);
}
function festlegen(passwort) {
  const alt = einstellung();
  // frueher: nur bis die Dateien im Sicherungsordner auf das neue Passwort umgestellt sind
  schreiben({ passwort, salt: crypto.randomBytes(8).toString('hex'), seit: new Date().toISOString(), ...(alt ? { frueher: alt.passwort } : {}) });
}
function frueherVergessen() {
  const e = einstellung();
  if (e?.frueher) schreiben({ passwort: e.passwort, salt: e.salt.toString('hex'), seit: e.seit });
}
const verschluesseln = (e) => stream(new Verschluesseln(e));
const entschluesseln = (passwoerter = []) => stream(new Entschluesseln([...passwoerter, ...eigene()]));

// ---------- Dateien im Sicherungsordner: NAME oder NAME.gpg ----------
function dateiVerschluesseln(von, nach, e) {
  const st = fs.statSync(von);
  fs.writeFileSync(`${nach}.part`, ganz(new Verschluesseln(e), fs.readFileSync(von)));
  fs.renameSync(`${nach}.part`, nach);
  fs.utimesSync(nach, st.atime, st.mtime);
  return st.size;
}
const dateiLesen = (p, passwoerter = []) => ganz(new Entschluesseln([...passwoerter, ...eigene()]), fs.readFileSync(p));
function saltVon(p) {
  const b = Buffer.alloc(15);
  const fd = fs.openSync(p, 'r');
  try { fs.readSync(fd, b, 0, 15, 0); } finally { fs.closeSync(fd); }
  return istVerschluesselt(b) ? b.subarray(6, 14) : null;
}
// Datei aus einer Sicherung holen, verschlüsselt oder nicht. false = gibt es dort nicht
function holen(quelle, ziel, passwoerter) {
  if (fs.lstatSync(quelle, { throwIfNoEntry: false })?.isFile()) { fs.copyFileSync(quelle, ziel); return true; }
  if (!fs.lstatSync(`${quelle}.gpg`, { throwIfNoEntry: false })?.isFile()) return false;
  fs.writeFileSync(ziel, dateiLesen(`${quelle}.gpg`, passwoerter));
  return true;
}

module.exports = { DATEI, PasswortFehler, einstellung, festlegen, frueherVergessen, verschluesseln, entschluesseln, istVerschluesselt, dateiVerschluesseln, dateiLesen, saltVon, holen, Verschluesseln, Entschluesseln, ganz };
