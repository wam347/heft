// Übungen aus LearningApps und H5P als Seite im Lernportfolio (kind „webapp“, siehe README „LearningApps und H5P“).
//
// LearningApps: Die Übung läuft auf learningapps.org, auch beim SCORM-Paket von dort (es enthält nur einen Rahmen).
// H5P: Das Paket liegt in FILE_DIR und wird zum Abspielen nach tmp/h5p/ entpackt (in keiner Sicherung, entsteht neu).
// Es enthält fremden Code. Er läuft in einem Rahmen mit sandbox ohne allow-same-origin: kein Cookie, kein Zugriff auf
// das Heft und seine Schnittstelle, nichts von fremden Servern. Dieselbe Abschottung steht im Kopf jeder Antwort,
// falls jemand die Adresse direkt öffnet. Weil der Rahmen kein Cookie hat, steckt die Erlaubnis in der Adresse.
//
// Die Punkte meldet der Browser, sie lassen sich also fälschen. Deshalb zählen sie nur als Übung, nie in Prüfungen.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const JSZip = require('jszip');
const db = require('./db');
const cfg = require('./config');

class PaketFehler extends Error {}

// ---------- LearningApps ----------
// Kennung aus einer Adresse oder einem Einbettungscode: …/show?id=p1xp…, …/watch?v=p1xp…, …/view1234567, …/1234567
function learningappsId(text) {
  const m = /^(?:https?:)?(?:\/\/)?(?:www\.)?learningapps\.org\/([^\s"'<>]*)/i.exec(String(text || '').trim())
    || /(?:https?:)?\/\/(?:www\.)?learningapps\.org\/([^\s"'<>]*)/i.exec(String(text || ''));
  if (!m) return null;
  const rest = m[1].replace(/&amp;/gi, '&');
  const id = /[?&](?:id|v|app)=([a-z0-9]+)/i.exec(rest)?.[1] || /^(?:view)?(\d+)(?:[/?#]|$)/i.exec(rest)?.[1];
  return id && /^(p[a-z0-9]{5,24}|\d{1,12})$/.test(id) ? id : null;
}
// Kurze Nummern kennt nur „watch“, die langen Kennungen zeigt „show“ ohne Rand
const learningappsUrl = (id) => (/^\d/.test(id) ? `https://learningapps.org/watch?app=${id}` : `https://learningapps.org/show?id=${id}&fullscreen=1`);

const LA_ZIP = 1024 * 1024; // das Paket hat rund 12 KB
const xml = (s) => s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" }[k]));
// SCORM-Paket aus LearningApps → { id, title }; alles andere (auch SCORM von anderen Anbietern) → null
async function scorm(buf) {
  if (buf.length > LA_ZIP || !buf.includes('imsmanifest.xml')) return null;
  try {
    const zip = await JSZip.loadAsync(buf);
    const text = async (name) => (zip.file(name) ? zip.file(name).async('string') : '');
    const id = learningappsId(/<iframe\b[^>]*>/i.exec(await text('index.html'))?.[0]);
    if (!id) return null;
    const title = /<item\b[^>]*>\s*<title>([^<]*)<\/title>/i.exec(await text('imsmanifest.xml'))?.[1] || '';
    return { id, title: xml(title).trim() };
  } catch {
    return null;
  }
}
// So heißt das Paket beim Herunterladen: Der Name sagt nichts, dann gilt der Titel aus LearningApps
const ohneNamen = (file) => /^_*LearningApp_SCORM_/i.test(file);

// ---------- Art einer Seite ----------
function art(meta) {
  if (meta?.h5p) return 'h5p';
  return /^https?:\/\/(www\.)?learningapps\.org\//i.test(meta?.url || '') && learningappsId(meta.url) ? 'learningapps' : null;
}

// ---------- H5P: prüfen und entpacken ----------
const MAX_PAKET = 200 * 1024 * 1024;
const MAX_ENTPACKT = 600 * 1024 * 1024;
const MAX_DATEIEN = 10000;
// Nur, was H5P selbst erlaubt; HTML gehört nicht dazu
const ERLAUBT = new Set('json js css png jpg jpeg gif bmp svg webp ico tif tiff eot ttf otf woff woff2 mp4 webm ogv ogg mp3 m4a wav txt pdf vtt webvtt csv xml md gltf glb doc docx xls xlsx ppt pptx odt ods odp rtf'.split(' '));
const endung = (name) => path.posix.extname(name).slice(1).toLowerCase();
const ordnerVon = (d) => [`${d.machineName}-${d.majorVersion}.${d.minorVersion}`, d.machineName];

async function oeffnen(buf) {
  if (buf.length > MAX_PAKET) throw new PaketFehler('Das H5P-Paket ist zu groß (höchstens 200 MB).');
  let zip;
  try { zip = await JSZip.loadAsync(buf); } catch { throw new PaketFehler('Das H5P-Paket ist beschädigt.'); }
  const json = async (name) => {
    if (!zip.file(name)) return null;
    try { return JSON.parse((await zip.file(name).async('string')).replace(/^\uFEFF/, '')); } catch { throw new PaketFehler(`Das H5P-Paket ist beschädigt (${name}).`); }
  };
  const kopf = await json('h5p.json');
  if (!kopf || !zip.file('content/content.json') || !Array.isArray(kopf.preloadedDependencies)) throw new PaketFehler('Das ist kein H5P-Paket.');
  if (Object.keys(zip.files).length > MAX_DATEIEN) throw new PaketFehler('Das H5P-Paket enthält zu viele Dateien.');
  // h5p.org lässt beim Herunterladen manchmal Bausteine weg: Ohne sie bleibt die Seite leer
  const fehlt = new Set();
  const gesehen = new Set();
  const offen = [...kopf.preloadedDependencies];
  while (offen.length) {
    const d = offen.pop();
    const key = ordnerVon(d)[0];
    if (gesehen.has(key)) continue;
    gesehen.add(key);
    const ordner = ordnerVon(d).find((o) => zip.file(`${o}/library.json`));
    if (!ordner) { fehlt.add(key); continue; }
    offen.push(...((await json(`${ordner}/library.json`)).preloadedDependencies || []));
  }
  if (!kopf.preloadedDependencies.some((d) => d.machineName === kopf.mainLibrary)) fehlt.add(kopf.mainLibrary);
  if (fehlt.size) throw new PaketFehler(`Im H5P-Paket fehlen Bausteine: ${[...fehlt].slice(0, 5).join(', ')}. Bitte das Paket in Lumi öffnen und neu speichern.`);
  return zip;
}

const ORT = path.join(cfg.DATA_DIR, 'tmp', 'h5p');
const laufend = new Map(); // Name → Promise, damit eine Klasse das Paket nur einmal entpackt
async function auspacken(name, zip) {
  const ziel = path.join(ORT, name.replace(/\.h5p$/, ''));
  const teil = `${ziel}.${crypto.randomBytes(4).toString('hex')}`;
  let summe = 0;
  try {
    for (const f of Object.values(zip.files)) {
      if (f.dir || !ERLAUBT.has(endung(f.name))) continue;
      const out = path.join(teil, f.name);
      if (!out.startsWith(teil + path.sep)) continue;
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const zaehler = new Transform({ transform(c, _e, cb) {
        summe += c.length;
        cb(summe > MAX_ENTPACKT ? new PaketFehler('Das H5P-Paket ist entpackt zu groß.') : null, c);
      } });
      await pipeline(f.nodeStream(), zaehler, fs.createWriteStream(out));
    }
    fs.mkdirSync(ORT, { recursive: true });
    if (!fs.existsSync(ziel)) fs.renameSync(teil, ziel);
  } finally {
    fs.rmSync(teil, { recursive: true, force: true });
  }
  return ziel;
}
// Ordner mit dem entpackten Paket; null, wenn das Original fehlt
function ordner(name) {
  const ziel = path.join(ORT, name.replace(/\.h5p$/, ''));
  if (fs.existsSync(ziel)) return Promise.resolve(ziel);
  if (!laufend.has(name)) {
    laufend.set(name, (async () => {
      const original = path.join(cfg.FILE_DIR, name);
      if (!fs.existsSync(original)) return null;
      return auspacken(name, await oeffnen(fs.readFileSync(original)));
    })().finally(() => laufend.delete(name)));
  }
  return laufend.get(name);
}
// Beim Abgleich: prüfen, Original aufheben, gleich entpacken
async function ablegen(buf, hash) {
  const name = `${hash.slice(0, 40)}.h5p`;
  const zip = await oeffnen(buf);
  await auspacken(name, zip);
  sichern(buf, name);
  return name;
}
const sichern = (buf, name) => { const p = path.join(cfg.FILE_DIR, name); if (!fs.existsSync(p)) fs.writeFileSync(p, buf); };

// ---------- H5P: abspielen ----------
const SECRET = crypto.randomBytes(32); // nach einem Neustart lädt „↻ Neu laden“ eine neue Adresse
const signatur = (name, bis) => crypto.createHmac('sha256', SECRET).update(`${name}|${bis}`).digest('hex').slice(0, 40);
// Gilt bis Ende des nächsten Tages und bleibt so lange gleich, damit der Browser Dateien behalten kann
function startUrl(name) {
  const tag = 86400;
  const bis = (Math.floor(Date.now() / 1000 / tag) + 2) * tag;
  return `/h5p/${name.replace(/\.h5p$/, '')}-${bis}-${signatur(name, bis)}/`;
}
function erlaubnis(zugang) {
  const m = /^([a-f0-9]{40})-(\d{1,12})-([a-f0-9]{40})$/.exec(zugang);
  if (!m || Number(m[2]) < Date.now() / 1000) return null;
  const soll = signatur(`${m[1]}.h5p`, Number(m[2]));
  return crypto.timingSafeEqual(Buffer.from(soll), Buffer.from(m[3])) ? `${m[1]}.h5p` : null;
}

const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
function abschotten(req, res) {
  // Adresse ausgeschrieben, weil 'self' in einem abgeschotteten Rahmen nicht in jedem Browser gilt
  const host = /^[\w.:[\]-]+$/.test(req.get('host') || '') ? req.get('host') : '';
  const hier = ["'self'", host && `http://${host}`, host && `https://${host}`, cfg.PUBLIC_URL].filter(Boolean).join(' ');
  res.set({
    'Content-Security-Policy': `sandbox ${SANDBOX}; default-src ${hier} data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; base-uri 'none'; frame-ancestors ${hier}`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Origin': '*', // der Rahmen gilt als fremde Seite; ohne Cookie, die Erlaubnis steckt in der Adresse
  });
}

const L10N = {
  fullscreen: 'Vollbild', disableFullscreen: 'Vollbild beenden', copyrights: 'Nutzungsrechte', copyrightInformation: 'Nutzungsrechte', close: 'Schließen',
  title: 'Titel', author: 'Urheber', year: 'Jahr', source: 'Quelle', license: 'Lizenz', noCopyrights: 'Zu diesem Inhalt gibt es keine Angaben zum Urheberrecht.',
  copyrightsDescription: 'Urheber und Lizenz ansehen.', confirmDialogHeader: 'Bitte bestätigen', confirmDialogBody: 'Wirklich weiter? Das lässt sich nicht rückgängig machen.',
  cancelLabel: 'Abbrechen', confirmLabel: 'Bestätigen', showMore: 'Mehr', showLess: 'Weniger', by: 'von', startingOver: 'Du beginnst von vorne.',
};
// Läuft im abgeschotteten Rahmen:
// - Ohne eigene Herkunft wirft der Browser schon beim Lesen von localStorage und Cookies einen Fehler: leerer Ersatz im Speicher.
// - H5P legt einen Teil seiner Daten erst an, wenn jQuery „fertig“ meldet. Der Baustein wartet nicht darauf, dann bricht der Start
//   je nach Ladezeit ab. Deshalb startet die Seite H5P selbst (preventH5PInit: false heißt dort: nicht starten).
// - Es zählt das Ergebnis der ganzen Übung. Buch und Spalte melden es erst am Ende oder gar nicht, dort zählt nach jeder Aufgabe der Zwischenstand.
// - YouTube läuft in einem abgeschotteten Rahmen nicht und soll ohne Klick nichts laden: Der Knopf bittet das Heft, das Video zu zeigen (viewer.js).
const SKRIPT = `
(function () {
  ['localStorage', 'sessionStorage'].forEach(function (n) {
    var m = new Map();
    Object.defineProperty(window, n, { configurable: true, value: {
      getItem: function (k) { return m.has(String(k)) ? m.get(String(k)) : null; }, setItem: function (k, v) { m.set(String(k), String(v)); },
      removeItem: function (k) { m.delete(String(k)); }, clear: function () { m.clear(); }, key: function (i) { return Array.from(m.keys())[i] || null; }, get length() { return m.size; } } });
  });
  Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return ''; }, set: function () {} });
  var hier = location.pathname, el = document.getElementById('h5p');
  var senden = function (type, d) { parent.postMessage(Object.assign({ type: type }, d), location.origin); };
  var kaputt = function (x) { console.error(x); el.textContent = 'Die Übung lässt sich nicht öffnen. Bitte neu laden oder der Lehrkraft Bescheid geben.'; };
  var melden = function (score, max, fertig) { senden('heft-uebung', { score: max > 0 ? score : null, max: max > 0 ? max : null, fertig: fertig || (max > 0 && score >= max) }); };
  var ergebnis = function (e) {
    var verb = e.getVerb();
    if (verb !== 'completed' && verb !== 'answered') return;
    if (!e.getVerifiedStatementValue(['context', 'contextActivities', 'parent'])) return melden(e.getScore(), e.getMaxScore(), verb === 'completed');
    if (verb !== 'answered' && !(e.getScore() > 0)) return; // ein Kapitel nur angesehen
    var ganz = H5P.instances[0], art = ganz && ganz.libraryInfo && ganz.libraryInfo.machineName;
    if ((art === 'H5P.InteractiveBook' || art === 'H5P.Column') && ganz.getMaxScore && ganz.getMaxScore() > 0) melden(ganz.getScore(), ganz.getMaxScore(), false);
  };
  var youtube = function (alt) {
    var neu = function YouTube(quellen) {
      var id = (/(?:youtu\\.be\\/|\\/embed\\/|\\/v\\/|\\/shorts\\/|[?&]v=)([\\w-]{11})/.exec(quellen[0].path) || [])[1], ich = this, nichts = function () {};
      var zeigen = function () { if (id) senden('heft-video', { id: id }); };
      ich.play = zeigen; // der Startknopf interaktiver Videos liegt über unserem Knopf
      ['pause', 'seek', 'mute', 'unMute', 'setVolume', 'setPlaybackRate', 'setQuality', 'setCaptionsTrack', 'getCaptionsTrack', 'getQualities', 'getQuality', 'getPlaybackRates'].forEach(function (n) { ich[n] = nichts; });
      ['getCurrentTime', 'getDuration', 'getBuffered', 'getVolume'].forEach(function (n) { ich[n] = function () { return 0; }; });
      ich.isMuted = function () { return false; };
      ich.getPlaybackRate = function () { return 1; };
      ich.pressToPlay = false;
      ich.appendTo = function (c) {
        var k = document.createElement('button');
        k.type = 'button'; k.className = 'heft-video'; k.textContent = id ? '▶ YouTube-Video ansehen' : 'Das YouTube-Video lässt sich nicht öffnen.'; k.disabled = !id;
        k.onclick = function (e) { e.stopPropagation(); zeigen(); };
        c.append(k);
      };
    };
    neu.canPlay = alt.canPlay;
    return neu;
  };
  try {
    new H5PStandalone.H5P(el, {
      id: '1', h5pJsonPath: hier + 'paket', embedType: 'div', icon: false, frame: true, copyright: true, reportingIsEnabled: true, preventH5PInit: false,
      frameJs: '/h5p-baustein/frame.bundle.js', frameCss: '/h5p-baustein/styles/h5p.css', translations: { H5P: ${JSON.stringify(L10N)} }
    }).then(function () {
      H5P.externalDispatcher.on('xAPI', ergebnis);
      (H5P.videoHandlers || []).forEach(function (v, i, alle) { if (v === H5P.VideoYouTube) alle[i] = youtube(v); }); // dieselbe Liste, H5P.Video hat sie schon
      H5P.preventInit = true;
      H5P.jQuery(function () { try { H5P.init(document.body); } catch (x) { kaputt(x); } });
    }).catch(kaputt);
  } catch (x) { kaputt(x); }
})();`;
const SEITE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>H5P</title>
<style>body{margin:0;padding:12px;background:#fff;font-family:Calibri,Arial,sans-serif}#h5p{max-width:1100px;margin:0 auto}.heft-video{display:block;box-sizing:border-box;width:100%;min-height:180px;border:0;background:#1c2b3a;color:#fff;font:600 18px Calibri,Arial,sans-serif;cursor:pointer}.h5p-interactive-video .heft-video{font-size:0}</style></head>
<body><div id="h5p"></div><script src="/h5p-baustein/main.bundle.js"></script><script>${SKRIPT}</script></body></html>`;

function register(app) {
  app.use('/h5p-baustein', (_req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }); // Schriften im abgeschotteten Rahmen
  app.get('/h5p/:zugang', (req, res) => {
    abschotten(req, res);
    if (!erlaubnis(req.params.zugang)) return res.status(403).type('text').send('Die Adresse ist abgelaufen. Bitte die Übung im Lernportfolio neu öffnen.');
    if (!req.path.endsWith('/')) return res.redirect(`/h5p/${req.params.zugang}/`);
    res.set('Cache-Control', 'private, no-cache');
    res.type('html').send(SEITE);
  });
  app.get('/h5p/:zugang/paket/*pfad', async (req, res) => {
    abschotten(req, res);
    const name = erlaubnis(req.params.zugang);
    if (!name) return res.status(403).end();
    let root = null;
    try { root = await ordner(name); } catch (e) { console.error('[h5p]', name, e.message); }
    if (!root) return res.status(404).end();
    res.sendFile(req.params.pfad.join('/'), { root, maxAge: '1d' }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
  });
  app.use('/h5p', (_req, res) => res.status(404).end());
}

// ---------- Ergebnis ----------
// Punkte, die der Browser des Schülers meldet. Das beste Ergebnis bleibt, auch wenn eine neue Fassung andere Punkte hat.
function ergebnis(copy, body, setStatus, userId) {
  const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const max = zahl(body?.max);
  const score = zahl(body?.score);
  const punkte = score != null && max != null;
  if (punkte ? !(max > 0 && max <= 100000 && score >= 0 && score <= max) : body?.fertig !== true) return { code: 400, error: 'Ungültiges Ergebnis.' };
  if (punkte) {
    const besser = copy.score == null || !copy.max_score || score / max >= copy.score / copy.max_score;
    if (besser) db.prepare('UPDATE copies SET score = ?, max_score = ? WHERE id = ?').run(score, max, copy.id);
    db.prepare("UPDATE copies SET result_at = datetime('now') WHERE id = ?").run(copy.id);
  }
  if (body.fertig === true && ['offen', 'begonnen'].includes(copy.status)) setStatus(copy.id, copy.status, 'abgegeben', userId);
  else if (copy.status === 'offen') setStatus(copy.id, 'offen', 'begonnen', userId);
  return { code: 200, ok: true };
}

module.exports = { PaketFehler, learningappsId, learningappsUrl, scorm, ohneNamen, art, oeffnen, ablegen, sichern, ordner, startUrl, register, ergebnis };
