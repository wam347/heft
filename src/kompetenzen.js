// Kompetenzen: Was kann der Schüler schon? Übersicht im Reiter „Lernstand“ und Zertifikat als PDF. Ohne KI: feste Regeln.
//
// Die Sätze („Ich kann …“) stehen im Material in „_Kompetenzen.txt“ (Themenordner oder darin „_Zusatz“):
//   2.4.2, 2.4.3: Ich kann Mainboard und Prozessor passend auswählen.
// Zu einem Satz gehören alle Blätter, Lern-Apps und Aufträge mit einer dieser Nummern (Nummer im Dateinamen).
//
// Regel: Eine Nummer ist geschafft, wenn Blatt, Lern-App oder Gruppen-Auftrag mindestens GUT Prozent hat (das beste zählt).
// Eine Kompetenz ist erreicht, wenn zwei Drittel ihrer Nummern geschafft sind. Die Lehrkraft kann bestätigen oder zurückstellen,
// das geht immer vor (copies.kompetenz = 1 oder -1 an den Blättern; so wandert es bei Klassenwechsel und Sicherung mit).
// Prüfungen zählen nicht: Sie haben eine Note und gehören zu mehreren Kompetenzen.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const cfg = require('./config');
const auth = require('./auth');
const rollen = require('./rollen');
const staff = require('./staff');
const verweis = require('./verweis');
const { doneSql, scoreSql, maxSql, runsSql } = require('./selfcheck');
const { countsSql } = require('./themen');

const GUT = 70; // Prozent
const ANTEIL = 2 / 3; // so viele Nummern müssen geschafft sein
const nfc = (s) => String(s).normalize('NFC');
const natural = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare;
const bad = (res, code, msg) => res.status(code).json({ error: msg });

// ---------- Sätze aus dem Material ----------
function parse(text) {
  const out = [];
  for (const raw of nfc(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(\d[\d.a-z,;\s]*?)\s*:\s*(\S.*?)\s*$/i.exec(raw);
    if (m) out.push({ nummern: m[1].toLowerCase().split(/[,;\s]+/).filter(Boolean), text: m[2] });
  }
  return out;
}
let gelesen = { zeit: 0, map: new Map() };
// Ordner im Material (ohne _Zusatz) → Sätze
function saetze() {
  if (Date.now() - gelesen.zeit < 30e3) return gelesen.map;
  const map = new Map();
  const walk = (rel, depth) => {
    let list;
    try { list = verweis.listDir(path.join(cfg.MATERIAL_DIR, rel)); } catch { return; }
    for (const d of list) {
      const at = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory() && depth < 7) walk(at, depth + 1);
      else if (d.isFile() && /^_kompetenzen\.txt$/i.test(d.name)) {
        const dir = nfc(verweis.withoutExtra(rel));
        map.set(dir, [...(map.get(dir) || []), ...parse(fs.readFileSync(path.join(cfg.MATERIAL_DIR, at), 'utf8'))]);
      }
    }
  };
  walk('', 0);
  gelesen = { zeit: Date.now(), map };
  return map;
}
// Kompetenz zu einer Datei im Material. eigen = eigener Satz; ohne eigenen Satz gilt der Themenordner als eine Kompetenz.
function zuordnen(src) {
  const dir = path.posix.dirname(src);
  const nr = verweis.numberOf(path.posix.basename(src));
  for (let d = dir; d && d !== '.'; d = path.posix.dirname(d)) {
    const s = nr && saetze().get(d)?.find((x) => x.nummern.includes(nr));
    if (s) return { key: `${d}#${s.nummern.join(',')}`, text: s.text, nr, eigen: true };
  }
  const thema = path.posix.basename(dir).replace(/^\d+(?:\.\d+)*[a-z]?[\s_.-]+/i, '') || path.posix.basename(dir);
  return { key: dir, text: `Ich kann Aufgaben zum Thema „${thema}“ lösen.`, nr: nr || path.posix.basename(src), eigen: false };
}

// ---------- Auswertung ----------
// Klassen des Schülers, die ältesten zuerst. user: Lehrkraft, die nur ihre Klassen und Fächer sieht (null = der Schüler selbst)
function klassenVon(studentId, user) {
  const s = db.prepare('SELECT * FROM users WHERE id = ?').get(studentId);
  return rollen.classesOf(s).filter((c) => c.my_role === 'student' && !staff.isStaffName(c.name) && (!user || auth.teachesClass(user, c.id)))
    .sort((a, b) => !!b.archived - !!a.archived || a.id - b.id);
}

const pruefbar = (json) => { try { return JSON.parse(json || '[]').some((f) => f.type !== 'frei'); } catch { return false; } };

// Abgeschlossene Aufträge des Schülers in einer Klasse. Ergebnis = Anteil der Punkte aus dem Ticket, die in der Kontrolle „ja“ haben
function auftraege(studentId, classId, user) {
  return db.prepare(`SELECT j.id, j.title, j.def, j.folder, g.ticket, g.id AS gruppe FROM job_members m JOIN job_groups g ON g.id = m.group_id JOIN jobs j ON j.id = g.job_id
                     WHERE m.user_id = ? AND j.class_id = ? AND j.done = 1`).all(studentId, classId)
    .filter((j) => !user || rollen.mayFolder(user, classId, j.folder))
    .map((j) => {
      const def = JSON.parse(j.def);
      const soll = (def.tickets[j.ticket] || def.tickets[0]).soll;
      const ja = db.prepare("SELECT COUNT(*) FROM job_fields WHERE group_id = ? AND key LIKE '4.soll%' AND value = 'ja'").pluck().get(j.gruppe);
      return { titel: j.title, blatt: nfc(def.blatt || '').toLowerCase(), prozent: soll.length ? Math.min(100, Math.round((ja / soll.length) * 100)) : null };
    });
}

function inKlasse(studentId, cls, user) {
  const rows = db.prepare(
    `SELECT s.id, s.title, s.kind, s.src, s.sort, sec.sort AS secSort, sec.title AS ordner, c.kompetenz, c.status, ${scoreSql} score, ${maxSql} max, ${runsSql} runs, ${doneSql} fertig,
       v.fields_json AS felder, ${rollen.fachSql('s')} AS fach
     FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id LEFT JOIN versions v ON v.id = s.current_version_id
     WHERE c.student_id = ? AND s.class_id = ? AND ${countsSql('s', 'c')} AND s.kind IN ('pdf', 'webapp') AND s.src IS NOT NULL AND sec.area = 'bibliothek' AND ${user ? rollen.sichtSql(user) : '1'}`
  ).all(studentId, cls.id).sort((a, b) => natural(a.secSort, b.secSort) || natural(a.sort, b.sort));
  const jobs = auftraege(studentId, cls.id, user);
  const map = new Map();
  for (const r of rows) {
    const z = zuordnen(nfc(r.src));
    if (!map.has(z.key)) map.set(z.key, { key: z.key, text: z.text, eigen: z.eigen, fach: r.fach || r.ordner.split(' › ')[0], klasse: cls.name, urteil: 0, blaetter: [], nummern: new Map() });
    const k = map.get(z.key);
    if (r.kompetenz) k.urteil = r.kompetenz;
    k.blaetter.push(r.id);
    if (!k.nummern.has(z.nr)) k.nummern.set(z.nr, { pruefbar: false, prozent: null, nachweise: [] });
    const n = k.nummern.get(z.nr);
    const dazu = (art, titel, prozent) => {
      n.nachweise.push({ art, titel, prozent });
      if (prozent != null) { n.pruefbar = true; n.prozent = Math.max(n.prozent ?? 0, prozent); }
    };
    if (r.kind === 'webapp' || pruefbar(r.felder)) n.pruefbar = true;
    const zaehlt = r.score != null && r.max && (['abgegeben', 'korrigiert'].includes(r.status) || r.runs || r.kind === 'webapp');
    if (zaehlt || r.fertig) dazu(r.kind === 'webapp' ? 'app' : 'blatt', r.title, zaehlt ? Math.min(100, Math.round((r.score / r.max) * 100)) : null);
    const datei = path.posix.basename(nfc(r.src)).toLowerCase();
    for (const j of jobs) if (!j.verbucht && j.blatt && (j.blatt === datei || j.blatt === datei.replace(/\.[^.]+$/, ''))) { j.verbucht = true; dazu('auftrag', j.titel, j.prozent); }
  }
  const out = [];
  for (const k of map.values()) {
    const alle = [...k.nummern.values()];
    const zaehlen = alle.filter((n) => n.pruefbar);
    // Ohne eigenen Satz und ohne prüfbares Blatt (Spickzettel, Infoblatt): keine Kompetenz
    if (!k.eigen && !zaehlen.length && !k.urteil) continue;
    const geschafft = zaehlen.filter((n) => n.prozent >= GUT).length;
    const noetig = Math.max(1, Math.ceil(zaehlen.length * ANTEIL));
    const { nummern, ...rest } = k;
    out.push({
      ...rest, geschafft, noetig, gesamt: zaehlen.length, nachweise: alle.flatMap((n) => n.nachweise),
      nurLehrkraft: !zaehlen.length, // nur Freitext oder Praxis: kann nur die Lehrkraft bestätigen
      stand: k.urteil === 1 ? 'erreicht' : k.urteil !== -1 && zaehlen.length && geschafft >= noetig ? 'erreicht' : alle.some((n) => n.nachweise.length) || k.urteil ? 'unterwegs' : 'offen',
    });
  }
  return out;
}

// Alles, was der Schüler bisher erreicht hat, auch aus früheren Klassen. Kommt eine Kompetenz mehrfach vor, zählt der bessere
// Stand; ein Urteil der Lehrkraft in der neueren Klasse geht vor.
function daten(studentId, user = null) {
  const rang = { offen: 0, unterwegs: 1, erreicht: 2 };
  const map = new Map();
  for (const cls of klassenVon(studentId, user)) {
    for (const k of inKlasse(studentId, cls, user)) {
      const alt = map.get(k.key);
      if (alt && !k.urteil && rang[alt.stand] > rang[k.stand]) continue;
      map.delete(k.key);
      map.set(k.key, { ...k, classId: cls.id });
    }
  }
  const faecher = new Map();
  for (const k of map.values()) (faecher.get(k.fach) || faecher.set(k.fach, []).get(k.fach)).push(k);
  return { faecher: [...faecher].map(([fach, liste]) => ({ fach, liste, erreicht: liste.filter((k) => k.stand === 'erreicht').length })), erreicht: [...map.values()].filter((k) => k.stand === 'erreicht').length, gesamt: map.size };
}
const oeffentlich = (d, classId) => ({ ...d, faecher: d.faecher.map((f) => ({ ...f, liste: f.liste.map(({ blaetter, eigen, classId: c, ...k }) => ({ ...k, hier: c === classId })) })) });

// Was sonst noch dazugehört: eine Zeile auf dem Zertifikat
function dazu(studentId, user) {
  const n = { auftraege: 0, karten: 0, apps: new Set() };
  for (const cls of klassenVon(studentId, user)) {
    n.auftraege += auftraege(studentId, cls.id, user).length;
    for (const r of db.prepare(`SELECT s.id, s.src, s.kind, c.score FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE c.student_id = ? AND s.class_id = ? AND s.kind IN ('karten', 'webapp') AND c.score > 0 AND ${countsSql('s', 'c')} AND ${user ? rollen.sichtSql(user) : '1'}`).all(studentId, cls.id)) {
      if (r.kind === 'karten') n.karten += Math.round(r.score);
      else n.apps.add(r.src || r.id);
    }
  }
  const wort = (x, eins, viele) => (x ? `${x} ${x === 1 ? eins : viele}` : null);
  return [wort(n.auftraege, 'Auftrag im Team abgeschlossen', 'Aufträge im Team abgeschlossen'), wort(n.apps.size, 'Übung in Lern-Apps', 'Übungen in Lern-Apps'), wort(n.karten, 'Lernkarte gelernt', 'Lernkarten gelernt')].filter(Boolean);
}

// ---------- Zertifikat ----------
const kann = (text) => { const t = text.replace(/^ich kann\s+/i, '').replace(/\.$/, ''); return t.charAt(0).toUpperCase() + t.slice(1); };

// zh: Zeilenhöhe. Bliebe für die letzte Seite nur die Unterschrift, rücken die Zeilen enger zusammen.
function zertifikat(P, ctx, cls, name, d, extra, teilweise, zh = 14) {
  const { doc, fonts, logo } = ctx;
  const { A4, C } = P;
  const L = 62, B = A4.w - 2 * L, UNTEN = 62;
  const seiten = [];
  let page, y;
  const mitte = (t, size, font, color) => { const s = P.safe(font, t); page.drawText(s, { x: (A4.w - font.widthOfTextAtSize(s, size)) / 2, y, size, font, color }); };
  const neu = () => {
    page = doc.addPage([A4.w, A4.h]);
    seiten.push(page);
    page.drawRectangle({ x: 24, y: 24, width: A4.w - 48, height: A4.h - 48, borderColor: C.blue, borderWidth: 2.5 });
    page.drawRectangle({ x: 30, y: 30, width: A4.w - 60, height: A4.h - 60, borderColor: C.line, borderWidth: 0.8 });
    y = A4.h - 62;
  };
  const platz = (h) => {
    if (y - h >= UNTEN) return;
    neu();
    page.drawText(P.safe(fonts.regular, `Kompetenz-Zertifikat · ${name}`), { x: L, y, size: 9, font: fonts.regular, color: C.quiet });
    y -= 26;
  };
  neu();
  if (logo) {
    const w = 120, h = (logo.height / logo.width) * w;
    page.drawImage(logo, { x: (A4.w - w) / 2, y: A4.h - 48 - h, width: w, height: h });
    y = A4.h - 48 - h - 40;
  }
  mitte('Kompetenz-Zertifikat', 25, fonts.bold, C.blue);
  y -= 36;
  let gr = 20;
  while (gr > 11 && fonts.bold.widthOfTextAtSize(P.safe(fonts.bold, name), gr) > B) gr--;
  mitte(name, gr, fonts.bold, C.ink);
  y -= 20;
  mitte([`Klasse ${cls.name}`, cls.school_year && !cls.name.includes(cls.school_year) ? `Schuljahr ${cls.school_year}` : null].filter(Boolean).join(' · '), 11, fonts.regular, C.quiet);
  if (cls.beruf) { y -= 15; mitte(cls.beruf, 11, fonts.regular, C.quiet); }
  y -= 28;
  mitte('hat im Lernportfolio diese Kompetenzen gezeigt und kann:', 11.5, fonts.regular, C.ink);
  y -= 26;
  for (const f of d.faecher) {
    const liste = f.liste.filter((k) => k.stand === 'erreicht');
    if (!liste.length) continue;
    const zeilen = liste.map((k) => P.wrap(kann(k.text), fonts.regular, 10.5, B - 20));
    platz(22 + zeilen[0].length * zh); // Überschrift nie allein am Seitenende
    page.drawText(P.safe(fonts.bold, f.fach), { x: L, y, size: 12, font: fonts.bold, color: C.blue });
    page.drawLine({ start: { x: L, y: y - 5 }, end: { x: L + B, y: y - 5 }, thickness: 0.6, color: C.line });
    y -= 21;
    for (const z of zeilen) {
      platz(z.length * zh);
      page.drawText('✓', { x: L + 2, y, size: 10.5, font: fonts.bold, color: C.blue });
      for (const t of z) { page.drawText(t, { x: L + 20, y, size: 10.5, font: fonts.regular, color: C.ink }); y -= zh; }
      y -= 2.5;
    }
    y -= 10;
  }
  const mehr = extra.length ? P.wrap(`Außerdem: ${extra.join(', ')}.`, fonts.regular, 10, B) : [];
  const hinweis = P.wrap(`Grundlage: Arbeitsblätter, Lern-Apps, Aufträge im Team und Bestätigungen der Lehrkraft.${teilweise ? ' Enthalten sind nur die Fächer der ausstellenden Lehrkraft.' : ''} Kein Zeugnis, keine Note. Gültig mit Unterschrift.`, fonts.regular, 8, B);
  const vorher = seiten.length;
  platz(mehr.length * 14 + 66 + hinweis.length * 11);
  if (seiten.length > vorher && zh > 12) {
    for (let i = 0; i < seiten.length; i++) doc.removePage(doc.getPageCount() - 1);
    return zertifikat(P, ctx, cls, name, d, extra, teilweise, zh - 1);
  }
  for (const t of mehr) { page.drawText(t, { x: L, y, size: 10, font: fonts.regular, color: C.ink }); y -= 14; }
  // Unterschriften unten auf der letzten Seite
  y = UNTEN + 32 + hinweis.length * 11;
  for (const [x, w, t] of [[L, 150, 'Memmingen, Datum'], [L + 190, B - 190, 'Lehrkraft (Unterschrift, Stempel der Schule)']]) {
    page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.7, color: C.ink });
    page.drawText(t, { x, y: y - 11, size: 8, font: fonts.regular, color: C.quiet });
  }
  page.drawText(P.safe(fonts.regular, P.stamp()), { x: L + 2, y: y + 5, size: 10.5, font: fonts.regular, color: C.ink });
  y -= 30;
  for (const t of hinweis) { page.drawText(t, { x: L, y, size: 8, font: fonts.regular, color: C.quiet }); y -= 11; }
  if (seiten.length > 1) seiten.forEach((p, i) => {
    const t = `Seite ${i + 1} von ${seiten.length}`;
    p.drawText(t, { x: A4.w - L - fonts.regular.widthOfTextAtSize(t, 8), y: 40, size: 8, font: fonts.regular, color: C.quiet });
  });
}

// ---------- Adressen ----------
const schuelerDer = (classId) => db.prepare("SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name COLLATE NOCASE").all(classId);

function register(api) {
  // Schüler: nur sich selbst. Lehrkraft: Schüler ihrer Klasse, nur die eigenen Fächer.
  const zugriff = (req, res) => {
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
    const lehrkraft = !!cls && auth.teachesClass(req.user, cls.id);
    if (!cls || staff.isStaffName(cls.name) || !(lehrkraft || auth.memberOfClass(req.user, cls.id) || auth.warInKlasse(req.user, cls.id))) { bad(res, 403, 'Kein Zugriff.'); return null; }
    if (!lehrkraft && require('./exams').runningExam(cls.id)) { bad(res, 409, 'Während der Prüfung ist das übrige Lernportfolio gesperrt.'); return null; }
    const wer = req.params.schueler ?? req.query.schueler;
    let leute = lehrkraft ? schuelerDer(cls.id) : [{ id: req.user.id, name: req.user.display_name }];
    if (lehrkraft && wer) leute = leute.filter((s) => s.id === Number(wer));
    if (!lehrkraft && wer && Number(wer) !== req.user.id) { bad(res, 403, 'Kein Zugriff.'); return null; }
    if (wer && !leute.length) { bad(res, 404, 'Schüler nicht gefunden.'); return null; }
    return { cls, lehrkraft, leute, user: lehrkraft ? req.user : null };
  };

  api.get('/classes/:id/kompetenzen', auth.requireUser, (req, res) => {
    const z = zugriff(req, res);
    if (!z) return;
    const regel = { gut: GUT };
    if (!z.lehrkraft || req.query.schueler) return res.json({ lehrkraft: z.lehrkraft, regel, schueler: z.leute[0], ...oeffentlich(daten(z.leute[0].id, z.user), z.cls.id) });
    res.json({ lehrkraft: true, regel, liste: z.leute.map((s) => { const d = daten(s.id, z.user); return { ...s, erreicht: d.erreicht, gesamt: d.gesamt, faecher: d.faecher.map(({ fach, erreicht, liste }) => ({ fach, erreicht, gesamt: liste.length })) }; }) });
  });

  // Lehrkraft bestätigt (1), stellt zurück (-1) oder lässt wieder die Regel gelten (0)
  api.put('/classes/:id/kompetenzen/:schueler', auth.requireTeacher, (req, res) => {
    const z = zugriff(req, res);
    if (!z) return;
    if (!z.lehrkraft) return bad(res, 403, 'Nur Lehrkräfte der Klasse.');
    if (z.cls.archived) return bad(res, 409, 'Die Klasse ist im Archiv – nur lesen.');
    const urteil = Number(req.body?.urteil);
    if (![1, 0, -1].includes(urteil)) return bad(res, 400, 'Ungültige Daten.');
    const k = inKlasse(z.leute[0].id, z.cls, z.user).find((x) => x.key === String(req.body?.key));
    if (!k) return bad(res, 404, 'Diese Kompetenz gibt es in der Klasse nicht mehr. Bitte neu laden.');
    db.transaction(() => { for (const id of k.blaetter) db.prepare('UPDATE copies SET kompetenz = ? WHERE sheet_id = ? AND student_id = ?').run(urteil, id, z.leute[0].id); })();
    res.json({ ok: true });
  });

  api.get('/classes/:id/zertifikat.pdf', auth.requireUser, async (req, res) => {
    const z = zugriff(req, res);
    if (!z) return;
    const P = require('./printpdf');
    const einer = z.leute.length === 1;
    const fertig = z.leute.map((s) => ({ ...s, d: daten(s.id, z.user) })).filter((s) => s.d.erreicht);
    if (!fertig.length) return bad(res, 404, einer ? 'Noch keine Kompetenz erreicht. Das Zertifikat gibt es ab der ersten.' : 'In der Klasse hat noch niemand eine Kompetenz erreicht.');
    const ctx = await P.newDoc(einer ? `Kompetenz-Zertifikat ${fertig[0].name}` : `Kompetenz-Zertifikate ${z.cls.name}`);
    const teilweise = z.lehrkraft && !auth.leadsClass(req.user, z.cls.id) && !db.prepare("SELECT 1 FROM teacher_subjects WHERE user_id = ? AND class_id = ? AND fach = '*'").get(req.user.id, z.cls.id);
    for (const s of fertig) zertifikat(P, ctx, z.cls, s.name, s.d, dazu(s.id, z.user), teilweise);
    const datei = einer ? `Zertifikat ${fertig[0].name}.pdf` : `Zertifikate ${z.cls.name}.pdf`;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Zertifikat.pdf"; filename*=UTF-8''${encodeURIComponent(datei)}`, 'Cache-Control': 'no-store', 'X-Heft-No-Cache': '1' });
    res.send(Buffer.from(await ctx.doc.save()));
  });
}

module.exports = { register, daten, inKlasse, zuordnen, pruefbar, GUT, parse, zertifikat };
