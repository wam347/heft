// Lernstand-Blatt: eine Seite A4 je Schüler für Gespräche mit Schüler oder Betrieb. Stärken, Lücken, offene Blätter,
// Platz für Notizen. Nur für Lehrkräfte und nur mit den Fächern, die sie sehen. Es wird nichts gespeichert.
const db = require('./db');
const auth = require('./auth');
const rollen = require('./rollen');
const { doneSql, scoreSql, maxSql, runsSql } = require('./selfcheck');
const { countsSql } = require('./themen');

const STARK = 80, LUECKE = 60; // Prozent
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const natural = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare;

// Zahlen eines Schülers: je Lernfeld und je Thema (Ordner). Prüfungen zählen erst, wenn sie freigegeben sind.
function daten(classId, studentId, user) {
  const rows = db.prepare(
    `SELECT s.title, s.sort, s.kind, s.due_date AS termin, c.status, ${scoreSql} score, ${maxSql} max, ${doneSql} fertig, ${runsSql} runs, sec.area, sec.title AS ordner, sec.sort AS secSort, ${rollen.fachSql('s')} AS fach
     FROM copies c JOIN sheets s ON s.id = c.sheet_id JOIN sections sec ON sec.id = s.section_id LEFT JOIN exams x ON x.sheet_id = s.id
     WHERE c.student_id = ? AND s.class_id = ? AND ${countsSql('s', 'c')} AND s.kind IN ('pdf', 'webapp') AND ${rollen.sichtSql(user)}
       AND (sec.area = 'bibliothek' OR (sec.area = 'pruefung' AND x.state = 'freigegeben' AND c.status IN ('abgegeben', 'korrigiert') AND c.started_at IS NOT NULL))`
  ).all(studentId, classId).sort((a, b) => (a.area === 'pruefung') - (b.area === 'pruefung') || natural(a.secSort, b.secSort) || natural(a.sort, b.sort));
  const felder = new Map(), themen = new Map(), offen = [];
  const heute = new Date().toLocaleDateString('sv');
  for (const r of rows) {
    const teile = r.area === 'pruefung' ? ['Leistungsnachweise'] : (r.ordner || 'Allgemein').split(' › ');
    const dazu = (map, key, name) => {
      if (!map.has(key)) map.set(key, { name, lernfeld: teile[0], fach: r.area === 'pruefung' ? '' : r.fach || '', fertig: 0, gesamt: 0, score: 0, max: 0 });
      const x = map.get(key);
      x.gesamt++;
      if (r.fertig) x.fertig++;
      if (r.score != null && r.max && (['abgegeben', 'korrigiert'].includes(r.status) || r.runs || r.kind === 'webapp')) { x.score += r.score; x.max += r.max; }
    };
    dazu(felder, teile[0], teile[0]);
    if (r.area === 'pruefung') continue;
    dazu(themen, teile.join('/'), teile.at(-1));
    if (!r.fertig) offen.push({ titel: r.title, termin: r.termin, spaet: !!r.termin && r.termin < heute, begonnen: r.status !== 'offen' });
  }
  const mitPunkten = [...themen.values()].map((x) => ({ ...x, punkte: pct(x.score, x.max) })).filter((x) => x.punkte != null);
  return {
    felder: [...felder.values()].map((x) => ({ ...x, punkte: pct(x.score, x.max) })),
    stark: mitPunkten.filter((x) => x.punkte >= STARK).sort((a, b) => b.punkte - a.punkte),
    luecken: mitPunkten.filter((x) => x.punkte < LUECKE).sort((a, b) => a.punkte - b.punkte),
    // zuerst, was am dringendsten ist: überfällig, dann begonnen
    offen: offen.sort((a, b) => b.spaet - a.spaet || b.begonnen - a.begonnen || String(a.termin || '9').localeCompare(b.termin || '9')),
  };
}

function seite(P, ctx, cls, name, d, faecher) {
  const { doc, fonts } = ctx;
  const { A4, C } = P;
  const page = doc.addPage([A4.w, A4.h]);
  const L = 36, B = A4.w - 72;
  const schreib = (t, x, y, size = 10.5, font = fonts.regular, color = C.ink) => page.drawText(P.safe(font, t), { x, y, size, font, color });
  const kurz = (t, font, size, breite) => { const z = P.wrap(t, font, size, breite); return z.length > 1 ? `${P.wrap(t, font, size, breite - 10)[0]} …` : z[0]; };
  let y = P.header(page, ctx, name, [`Lernstand · Klasse ${cls.name}`, cls.school_year, `Stand ${P.stamp()}`].filter(Boolean).join(' · '));
  const titel = (t, x = L) => schreib(t, x, y, 12.5, fonts.bold, C.blue);

  // Lernfelder als Balken
  y -= 24;
  titel('Lernfelder');
  schreib('Punkte', L + 280, y, 8.5, fonts.regular, C.quiet);
  schreib('erledigte Blätter', L + B - 78, y, 8.5, fonts.regular, C.quiet);
  y -= 19;
  const zeige = d.felder.slice(0, 12);
  for (const f of zeige) {
    const gr = P.wrap(f.name, fonts.regular, 10.5, 270).length > 1 ? 9 : 10.5; // lange Namen etwas kleiner
    schreib(kurz(f.name, fonts.regular, gr, 270), L, y, gr);
    page.drawRectangle({ x: L + 280, y: y - 1, width: 100, height: 9, color: C.light });
    if (f.punkte) page.drawRectangle({ x: L + 280, y: y - 1, width: Math.min(100, f.punkte), height: 9, color: C.blue });
    if (f.punkte == null) schreib('noch keine', L + 388, y, 9, fonts.regular, C.quiet);
    else schreib(`${f.punkte} %`, L + 388, y, 10.5, fonts.bold);
    schreib(`${f.fertig} von ${f.gesamt}`, L + B - 78, y);
    y -= 17;
  }
  if (d.felder.length > zeige.length) { schreib(`und ${d.felder.length - zeige.length} weitere Lernfelder`, L, y, 9, fonts.regular, C.quiet); y -= 15; }
  if (!zeige.length) { schreib('Noch keine Blätter.', L, y, 10.5, fonts.regular, C.quiet); y -= 17; }

  // Stärken und Lücken nebeneinander
  y -= 14;
  const halb = B / 2 - 10;
  const oben = y;
  let tief = y;
  const spalte = (x, kopf, list, leer) => {
    y = oben;
    titel(kopf, x);
    y -= 18;
    if (!list.length) schreib(leer, x, y, 10, fonts.regular, C.quiet);
    for (const t of list.slice(0, 6)) {
      schreib(`${t.punkte} %`, x, y, 10, fonts.bold);
      schreib(kurz(t.name, fonts.regular, 10, halb - 40), x + 38, y, 10);
      y -= 15;
    }
    if (!list.length) y -= 15;
    tief = Math.min(tief, y);
  };
  spalte(L, `Das klappt gut (ab ${STARK} %)`, d.stark, 'Noch kein Thema.');
  spalte(L + B / 2 + 10, `Das braucht Übung (unter ${LUECKE} %)`, d.luecken, 'Kein Thema.');
  y = tief - 14;

  // Offene Blätter
  const spaet = d.offen.filter((o) => o.spaet).length;
  titel(d.offen.length ? `Offene Blätter: ${d.offen.length}${spaet ? `, davon ${spaet} nach dem Termin` : ''}` : 'Offene Blätter: keine');
  y -= 18;
  const platz = Math.max(3, Math.min(10, Math.floor((y - 215) / 15)));
  for (const o of d.offen.slice(0, platz)) {
    schreib('•', L, y, 10);
    schreib(kurz(o.titel, fonts.regular, 10, B - 170), L + 12, y, 10);
    const info = o.spaet ? `Termin war ${o.termin.split('-').reverse().join('.')}` : o.begonnen ? 'begonnen' : o.termin ? `bis ${o.termin.split('-').reverse().join('.')}` : '';
    schreib(info, L + B - 130, y, 9, fonts.regular, o.spaet ? C.ink : C.quiet);
    y -= 15;
  }
  if (d.offen.length > platz) schreib(`und ${d.offen.length - platz} weitere`, L + 12, y, 9, fonts.regular, C.quiet);

  // Platz zum Schreiben, immer an derselben Stelle
  y = 186;
  titel('Notizen und Vereinbarung');
  for (let i = 1; i <= 3; i++) page.drawLine({ start: { x: L, y: y - 26 * i }, end: { x: L + B, y: y - 26 * i }, thickness: 0.6, color: C.line });
  for (const [x, t] of [[L, 'Datum'], [L + 120, 'Schüler/in'], [L + 330, 'Lehrkraft']]) {
    page.drawLine({ start: { x, y: 58 }, end: { x: x + (x === L ? 100 : 190), y: 58 }, thickness: 0.6, color: C.ink });
    schreib(t, x, 47, 8, fonts.regular, C.quiet);
  }
  schreib(kurz(`${faecher ? `Nur ${faecher}. ` : ''}Punkte aus Selbstkontrolle, Lern-Apps und freigegebenen Leistungsnachweisen. Keine Note.`, fonts.regular, 7.5, B - 40), L, 32, 7.5, fonts.regular, C.quiet);
}

async function pdf(cls, leute, user) {
  const P = require('./printpdf');
  const ctx = await P.newDoc(leute.length === 1 ? `Lernstand ${leute[0].name}` : `Lernstand Klasse ${cls.name}`);
  // Sieht die Lehrkraft nicht alles, steht dabei, welche Fächer enthalten sind
  const voll = auth.leadsClass(user, cls.id) || db.prepare("SELECT 1 FROM teacher_subjects WHERE user_id = ? AND class_id = ? AND fach = '*'").get(user.id, cls.id);
  for (const s of leute) {
    const d = daten(cls.id, s.id, user);
    seite(P, ctx, cls, s.name, d, voll ? '' : [...new Set(d.felder.map((f) => f.fach).filter(Boolean))].join(', '));
  }
  return Buffer.from(await ctx.doc.save());
}

function register(api) {
  api.get('/classes/:id/lernstand.pdf', auth.requireUser, async (req, res) => {
    const id = Number(req.params.id);
    const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(id);
    if (!cls || !auth.teachesClass(req.user, id)) return res.status(403).json({ error: 'Nur Lehrkräfte der Klasse.' });
    const einer = req.query.schueler ? Number(req.query.schueler) : null;
    const leute = db.prepare("SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name COLLATE NOCASE").all(id).filter((s) => !einer || s.id === einer);
    if (!leute.length) return res.status(404).json({ error: 'Kein Schüler gefunden.' });
    const buf = await pdf(cls, leute, req.user);
    const datei = `Lernstand ${einer ? leute[0].name : cls.name}.pdf`;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Lernstand.pdf"; filename*=UTF-8''${encodeURIComponent(datei)}`, 'Cache-Control': 'no-store', 'X-Heft-No-Cache': '1' });
    res.send(buf);
  });
}

module.exports = { register, daten };
