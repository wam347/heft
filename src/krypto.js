// Verschlüsselte Sicherungen: normale ZIP-Dateien mit Passwort (WinZip-Format AE-2, AES-256). 7-Zip und WinRAR öffnen sie direkt.
// Je Datei ein eigener Zufallswert und eine Prüfsumme (HMAC); große Dateien laufen stückweise, über 4 GB als ZIP64.
// Dateinamen und Größen in einer ZIP sind auch ohne Passwort zu sehen, deshalb stehen darin nur Nummern und „heft.sqlite“.
// Das Passwort liegt auf dem Server in DATA_DIR/sicherung-passwort.json (für die Nachtsicherung) und kommt in keine Sicherung.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream');
const { promisify } = require('util');
const cfg = require('./config');

const DATEI = 'sicherung-passwort.json';
const FILE = path.join(cfg.DATA_DIR, DATEI);
const ENDUNG = '.sicher.zip'; // Dateien im Sicherungsordner (dort kann es auch gewöhnliche .zip geben)
const ZIP64_AB = 0xf0000000;
const MAX32 = 0xffffffff;
class PasswortFehler extends Error {}
const falsch = () => Object.assign(new PasswortFehler('Das Passwort passt nicht zu dieser Sicherung.'), { passwort: true });
const kaputt = () => new PasswortFehler('Die ZIP-Datei ist beschädigt oder unvollständig.');

// ---------- AES-256 wie in ZIP üblich: Zähler ab 1, niedrigstes Byte zuerst ----------
const ableiten = (pw, salt) => crypto.pbkdf2Sync(pw, salt, 1000, 66, 'sha1');
const teile = (k) => ({ aes: k.subarray(0, 32), mac: k.subarray(32, 64), probe: k.subarray(64) });
function strom(key) {
  const c = crypto.createCipheriv('aes-256-ecb', key, null).setAutoPadding(false);
  let n = 0;
  let rest = Buffer.alloc(0);
  return (buf) => {
    const blocks = Math.max(0, Math.ceil((buf.length - rest.length) / 16));
    const z = Buffer.alloc(blocks * 16);
    for (let i = 0; i < blocks; i++) {
      n++;
      z.writeUInt32LE(n % 0x100000000, i * 16);
      z.writeUInt32LE(Math.floor(n / 0x100000000), i * 16 + 4);
    }
    const ks = Buffer.concat([rest, c.update(z)]);
    const out = Buffer.allocUnsafe(buf.length);
    for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ ks[i];
    rest = ks.subarray(buf.length);
    return out;
  };
}

// ---------- Schreiben ----------
const u16 = (...x) => { const b = Buffer.alloc(x.length * 2); x.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
const u32 = (...x) => { const b = Buffer.alloc(x.length * 4); x.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; };
const u64 = (...x) => { const b = Buffer.alloc(x.length * 8); x.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), i * 8)); return b; };
const AES = Buffer.concat([u16(0x9901, 7, 2), Buffer.from('AE'), Buffer.from([3]), u16(8)]); // AE-2, 256 Bit, darin Deflate
const dosZeit = (d) => (d.getFullYear() < 1980 ? [0, 33] : [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()]);

// eintraege: [{ name, datei }]; liefert die ZIP-Datei stückweise. Dateien, die inzwischen gelöscht sind, fehlen.
async function* zip(eintraege, passwort) {
  let pos = 0;
  const liste = [];
  const raus = (b) => { pos += b.length; return b; };
  for (const { name, datei } of eintraege) {
    const st = fs.statSync(datei, { throwIfNoEntry: false });
    if (!st) continue;
    const gross = st.size >= ZIP64_AB;
    const n = Buffer.from(name, 'utf8');
    const zeit = u16(...dosZeit(st.mtime));
    const start = pos;
    const extra = Buffer.concat([gross ? Buffer.concat([u16(1, 16), u64(0, 0)]) : Buffer.alloc(0), AES]);
    // 0x809: verschlüsselt, Größe steht hinter den Daten, Name in UTF-8
    yield raus(Buffer.concat([u32(0x04034b50), u16(51, 0x809, 99), zeit, u32(0, gross ? MAX32 : 0, gross ? MAX32 : 0), u16(n.length, extra.length), n, extra]));
    const salt = crypto.randomBytes(16);
    const k = teile(ableiten(passwort, salt));
    const xor = strom(k.aes);
    const mac = crypto.createHmac('sha1', k.mac);
    const von = pos;
    let roh = 0;
    yield raus(Buffer.concat([salt, k.probe]));
    const quelle = fs.createReadStream(datei, { highWaterMark: 1 << 18 });
    quelle.on('data', (c) => { roh += c.length; });
    quelle.pause();
    for await (const c of pipeline(quelle, zlib.createDeflateRaw({ level: 6, chunkSize: 1 << 16 }), () => {})) {
      const g = xor(c);
      mac.update(g);
      yield raus(g);
    }
    yield raus(mac.digest().subarray(0, 10));
    const gepackt = pos - von;
    if (!gross && Math.max(gepackt, roh) >= MAX32) throw new Error(`${name} ist beim Sichern gewachsen.`);
    yield raus(Buffer.concat([u32(0x08074b50, 0), gross ? u64(gepackt, roh) : u32(gepackt, roh)]));
    liste.push({ n, zeit, start, gepackt, roh });
  }
  const verzeichnis = pos;
  for (const { n, zeit, start, gepackt, roh } of liste) {
    const weit = Math.max(start, gepackt, roh) >= ZIP64_AB;
    const extra = Buffer.concat([weit ? Buffer.concat([u16(1, 24), u64(roh, gepackt, start)]) : Buffer.alloc(0), AES]);
    yield raus(Buffer.concat([u32(0x02014b50), u16(51, 51, 0x809, 99), zeit, u32(0, weit ? MAX32 : gepackt, weit ? MAX32 : roh), u16(n.length, extra.length, 0, 0, 0), u32(0, weit ? MAX32 : start), n, extra]));
  }
  const groesse = pos - verzeichnis;
  const weit = pos >= ZIP64_AB || liste.length >= 0xffff;
  if (weit) {
    const hier = pos;
    yield raus(Buffer.concat([u32(0x06064b50), u64(44), u16(51, 51), u32(0, 0), u64(liste.length, liste.length, groesse, verzeichnis)]));
    yield raus(Buffer.concat([u32(0x07064b50, 0), u64(hier), u32(1)]));
  }
  const zahl = weit ? 0xffff : liste.length;
  yield raus(Buffer.concat([u32(0x06054b50), u16(0, 0, zahl, zahl), u32(weit ? MAX32 : groesse, weit ? MAX32 : verzeichnis), u16(0)]));
}

// ---------- Lesen ----------
const istZip = (b) => b.length >= 4 && b.readUInt32LE(0) === 0x04034b50;
const stueck = (fd, von, laenge) => {
  const b = Buffer.alloc(laenge);
  let da = 0;
  while (da < laenge) {
    const n = fs.readSync(fd, b, da, laenge - da, von + da);
    if (!n) throw kaputt();
    da += n;
  }
  return b;
};
// Inhaltsverzeichnis: [{ name, methode, geheim, von, laenge, roh, crc }], auch von anderen Programmen gepackt
function verzeichnis(fd) {
  try {
    const size = fs.fstatSync(fd).size;
    const ab = Math.max(0, size - 65557);
    const b = stueck(fd, ab, size - ab);
    let e = b.length - 22;
    while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) throw kaputt();
    let zahl = b.readUInt16LE(e + 10), lang = b.readUInt32LE(e + 12), start = b.readUInt32LE(e + 16);
    if (e >= 20 && b.readUInt32LE(e - 20) === 0x07064b50) {
      const z = stueck(fd, Number(b.readBigUInt64LE(e - 12)), 56);
      if (z.readUInt32LE(0) !== 0x06064b50) throw kaputt();
      [zahl, lang, start] = [32, 40, 48].map((o) => Number(z.readBigUInt64LE(o)));
    }
    if (start + lang > size) throw kaputt();
    const v = stueck(fd, start, lang);
    const out = [];
    for (let i = 0, p = 0; i < zahl; i++) {
      if (v.readUInt32LE(p) !== 0x02014b50) throw kaputt();
      const flags = v.readUInt16LE(p + 8);
      const x = { methode: v.readUInt16LE(p + 10), crc: v.readUInt32LE(p + 16), laenge: v.readUInt32LE(p + 20), roh: v.readUInt32LE(p + 24), aes: null };
      let kopf = v.readUInt32LE(p + 42);
      const nl = v.readUInt16LE(p + 28), xl = v.readUInt16LE(p + 30);
      x.name = v.toString('utf8', p + 46, p + 46 + nl);
      for (let q = p + 46 + nl, ende = q + xl; q + 4 <= ende;) {
        const id = v.readUInt16LE(q), l = v.readUInt16LE(q + 2);
        let o = q + 4;
        if (id === 1) {
          const weiter = () => { o += 8; return Number(v.readBigUInt64LE(o - 8)); };
          if (x.roh === MAX32) x.roh = weiter();
          if (x.laenge === MAX32) x.laenge = weiter();
          if (kopf === MAX32) kopf = weiter();
        } else if (id === 0x9901) { x.aes = { version: v.readUInt16LE(o), staerke: v[o + 4] }; x.methode = v.readUInt16LE(o + 5); }
        q += 4 + l;
      }
      if (((flags & 1) && x.aes?.staerke !== 3) || ![0, 8].includes(x.methode)) throw new PasswortFehler('Diese ZIP-Datei nutzt ein Verfahren, das JBS nicht kennt. Bitte die Datei nehmen, die JBS erstellt hat.');
      const l = stueck(fd, kopf, 30);
      if (l.readUInt32LE(0) !== 0x04034b50) throw kaputt();
      x.von = kopf + 30 + l.readUInt16LE(26) + l.readUInt16LE(28);
      if (x.von + x.laenge > start || (x.aes && x.laenge < 28)) throw kaputt();
      out.push(x);
      p += 46 + nl + xl + v.readUInt16LE(p + 32);
    }
    return out;
  } catch (e) {
    throw e instanceof PasswortFehler ? e : kaputt();
  }
}
// Passenden Schlüssel suchen: zwei Prüfbytes verraten ein falsches Passwort sofort
function schluessel(fd, x, passwoerter) {
  const b = stueck(fd, x.von, 18);
  for (const p of passwoerter) {
    const k = teile(ableiten(p, b.subarray(0, 16)));
    if (k.probe.equals(b.subarray(16))) return k;
  }
  throw falsch();
}
// Inhalt einer Datei aus der ZIP, stückweise; am Ende wird die Prüfsumme geprüft
async function* klartext(fd, x, passwoerter) {
  const k = x.aes && schluessel(fd, x, passwoerter);
  const xor = k && strom(k.aes);
  const mac = k && crypto.createHmac('sha1', k.mac);
  let pos = x.von + (k ? 18 : 0);
  const ende = x.von + x.laenge - (k ? 10 : 0);
  while (pos < ende) {
    const b = stueck(fd, pos, Math.min(1 << 18, ende - pos));
    pos += b.length;
    if (!k) { yield b; continue; }
    mac.update(b);
    yield xor(b);
    await new Promise((ok) => setImmediate(ok));
  }
  if (k && !mac.digest().subarray(0, 10).equals(stueck(fd, ende, 10))) throw kaputt();
}
async function auspacken(datei, ordner, passwoerter = []) {
  const pws = [...passwoerter, ...eigene()];
  const fd = fs.openSync(datei, 'r');
  try {
    const namen = [];
    for (const x of verzeichnis(fd)) {
      if (x.name.endsWith('/')) continue;
      if (/[\\\0:]/.test(x.name) || x.name.startsWith('/') || x.name.split('/').some((t) => !t || t === '.' || t === '..')) throw kaputt();
      const ziel = path.join(ordner, x.name);
      fs.mkdirSync(path.dirname(ziel), { recursive: true });
      try {
        await promisify(pipeline)(klartext(fd, x, pws), ...(x.methode === 8 ? [zlib.createInflateRaw()] : []), fs.createWriteStream(ziel));
      } catch (e) { throw e instanceof PasswortFehler || !/^Z_/.test(e.code || '') ? e : kaputt(); }
      if (fs.statSync(ziel).size !== x.roh) throw kaputt();
      namen.push(x.name);
    }
    return namen;
  } finally { fs.closeSync(fd); }
}

// ---------- Eingestelltes Passwort ----------
function einstellung() {
  try {
    const x = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return typeof x.passwort === 'string' && x.passwort ? x : null;
  } catch { return null; }
}
const eigene = () => { const e = einstellung(); return e ? [e.passwort, ...(e.frueher ? [e.frueher] : [])] : []; };
function schreiben(x) {
  fs.writeFileSync(`${FILE}.part`, JSON.stringify(x), { mode: 0o600 });
  fs.renameSync(`${FILE}.part`, FILE);
}
function festlegen(passwort) {
  const alt = einstellung();
  // neu und frueher: nur bis die Dateien im Sicherungsordner auf dieses Passwort umgestellt sind
  schreiben({ passwort, seit: new Date().toISOString(), neu: true, ...(alt ? { frueher: alt.passwort } : {}) });
}
function umgestellt() {
  const e = einstellung();
  if (e?.neu || e?.frueher) schreiben({ passwort: e.passwort, seit: e.seit });
}

// ---------- Dateien im Sicherungsordner: NAME oder NAME.sicher.zip ----------
async function dateiVerschluesseln(von, nach, passwort) {
  const st = fs.statSync(von);
  await promisify(pipeline)(zip([{ name: path.basename(nach, ENDUNG), datei: von }], passwort), fs.createWriteStream(`${nach}.part`));
  fs.renameSync(`${nach}.part`, nach);
  fs.utimesSync(nach, st.atime, st.mtime);
}
// Passt eines der Passwörter? Nur die Prüfbytes, schnell
async function passt(p, passwoerter) {
  const fd = fs.openSync(p, 'r');
  try {
    const l = stueck(fd, 0, 30);
    const b = stueck(fd, 30 + l.readUInt16LE(26) + l.readUInt16LE(28), 18);
    for (const pw of passwoerter) if ((await promisify(crypto.pbkdf2)(pw, b.subarray(0, 16), 1000, 66, 'sha1')).subarray(64).equals(b.subarray(16))) return true;
    return false;
  } catch { return false; } finally { fs.closeSync(fd); }
}
function dateiLesen(p, passwoerter = []) {
  const fd = fs.openSync(p, 'r');
  try {
    const [x, ...mehr] = verzeichnis(fd);
    if (!x?.aes || mehr.length) throw kaputt();
    const k = schluessel(fd, x, [...passwoerter, ...eigene()]);
    const b = stueck(fd, x.von + 18, x.laenge - 28);
    if (!crypto.createHmac('sha1', k.mac).update(b).digest().subarray(0, 10).equals(stueck(fd, x.von + x.laenge - 10, 10))) throw kaputt();
    const klar = strom(k.aes)(b);
    return x.methode === 8 ? zlib.inflateRawSync(klar) : klar;
  } finally { fs.closeSync(fd); }
}
// Datei aus einer Sicherung holen, verschlüsselt oder nicht. false = gibt es dort nicht
function holen(quelle, ziel, passwoerter) {
  if (fs.lstatSync(quelle, { throwIfNoEntry: false })?.isFile()) { fs.copyFileSync(quelle, ziel); return true; }
  if (!fs.lstatSync(quelle + ENDUNG, { throwIfNoEntry: false })?.isFile()) return false;
  fs.writeFileSync(ziel, dateiLesen(quelle + ENDUNG, passwoerter));
  return true;
}

module.exports = { DATEI, ENDUNG, PasswortFehler, einstellung, eigene, festlegen, umgestellt, zip, istZip, auspacken, dateiVerschluesseln, dateiLesen, passt, holen };
