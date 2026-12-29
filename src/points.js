// Punkte einer Klasse als Excel-Datei: ein Reiter pro Lernfeld (oberste Ordnerebene), dazu eine Übersicht.
const ExcelJS = require('exceljs');
const db = require('./db');
const { scoreSql, maxSql, runsSql } = require('./selfcheck');
const { workedSql } = require('./themen');
const { sichtSql } = require('./rollen');

// Abgewählte Blätter (Reiter „Themen“) bleiben in der Liste, wenn jemand daran gearbeitet hat
const SHOWN = `(s.removed = 0 OR (s.removed = 2 AND EXISTS (SELECT 1 FROM copies k WHERE k.sheet_id = s.id AND ${workedSql('k')})))`;

const BLAU = 'FF004494';
const HELL = 'FFE5ECF5';

function collect(classId, user) {
  const students = db
    .prepare("SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? AND m.role = 'student' ORDER BY u.display_name COLLATE NOCASE")
    .all(classId);
  const sheets = db
    .prepare(
      `SELECT s.id, s.title, s.kind, s.due_date, sec.title AS secTitle, sec.sort, sec.area, s.sort AS ssort,
        (SELECT MAX(c.max_score) FROM copies c WHERE c.sheet_id = s.id) AS maxSeen,
        (SELECT COALESCE(SUM(CAST(json_extract(f.value, '$.points') AS REAL)), 0) FROM versions v, json_each(v.fields_json) f WHERE v.id = s.current_version_id) AS maxFields
       FROM sheets s JOIN sections sec ON sec.id = s.section_id
       WHERE s.class_id = ? AND ${SHOWN} AND sec.area IN ('bibliothek', 'pruefung') AND s.kind IN ('pdf', 'webapp') AND ${user ? sichtSql(user) : '1'}
       ORDER BY sec.sort, s.sort, s.title`
    )
    .all(classId)
    .filter((s) => (s.maxSeen || 0) > 0 || (s.maxFields || 0) > 0);
  const copies = db
    .prepare(
      `SELECT c.sheet_id, c.student_id, c.status, ${scoreSql} AS score, ${maxSql} AS max_score, ${runsSql} AS runs FROM copies c JOIN sheets s ON s.id = c.sheet_id WHERE s.class_id = ?`
    )
    .all(classId);
  const byKey = new Map(copies.map((c) => [`${c.sheet_id}:${c.student_id}`, c]));
  const groups = new Map();
  for (const s of sheets) {
    const lf = (s.area === 'pruefung' ? 'Prüfungen' : (s.secTitle || 'Allgemein').split(' › ')[0]).trim() || 'Allgemein';
    if (!groups.has(lf)) groups.set(lf, []);
    groups.get(lf).push({ ...s, max: s.maxSeen || s.maxFields });
  }
  return { students, groups, byKey };
}

// Excel-Reitername: max. 31 Zeichen, ohne : \ / ? * [ ]
const sheetName = (n, used) => {
  let base = n.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Reiter';
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
  used.add(name.toLowerCase());
  return name;
};

// user: Lehrkraft, die nur ihre Fächer sieht (ohne Angabe: alles)
async function buildWorkbook(cls, user = null) {
  const { students, groups, byKey } = collect(cls.id, user);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'JBS Memmingen';
  wb.created = new Date();
  const used = new Set();
  const overview = wb.addWorksheet(sheetName('Übersicht', used), { views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }] });
  const lfTotals = new Map(); // lf -> studentId -> {s, m}

  for (const [lf, list] of groups) {
    const ws = wb.addWorksheet(sheetName(lf, used), { views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }] });
    ws.getCell(1, 1).value = `${cls.name} – ${lf}`;
    ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: BLAU } };
    ws.getCell(2, 1).value = 'Schüler/in';
    ws.getCell(3, 1).value = 'max. Punkte';
    list.forEach((s, i) => {
      const col = 2 + i;
      ws.getCell(2, col).value = s.title;
      ws.getCell(2, col).alignment = { textRotation: 60, vertical: 'bottom', horizontal: 'center' };
      ws.getCell(3, col).value = Number(s.max) || null;
      ws.getColumn(col).width = 7;
    });
    const sumCol = 2 + list.length;
    ['Summe', 'max.', '%'].forEach((t, k) => {
      ws.getCell(2, sumCol + k).value = t;
      ws.getColumn(sumCol + k).width = 9;
    });
    ws.getColumn(1).width = 28;
    ws.getRow(2).height = 110;
    const tot = new Map();
    students.forEach((st, r) => {
      const row = 4 + r;
      ws.getCell(row, 1).value = st.name;
      let sum = 0, max = 0;
      list.forEach((s, i) => {
        const c = byKey.get(`${s.id}:${st.id}`);
        const cell = ws.getCell(row, 2 + i);
        if (c && c.score != null && (s.kind === 'webapp' || c.runs || ['abgegeben', 'korrigiert'].includes(c.status))) {
          cell.value = Math.round(c.score * 10) / 10;
          sum += c.score;
          max += c.max_score || s.max || 0;
        } else {
          cell.value = c ? '–' : '';
          cell.font = { color: { argb: 'FF9C9E9F' } };
        }
        cell.alignment = { horizontal: 'center' };
      });
      ws.getCell(row, sumCol).value = max ? Math.round(sum * 10) / 10 : null;
      ws.getCell(row, sumCol + 1).value = max ? Math.round(max * 10) / 10 : null;
      ws.getCell(row, sumCol + 2).value = max ? Math.round((sum / max) * 1000) / 10 : null;
      tot.set(st.id, { s: sum, m: max });
    });
    lfTotals.set(lf, tot);
    for (const r of [2, 3]) {
      ws.getRow(r).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: r === 2 ? 'FFFFFFFF' : BLAU } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r === 2 ? BLAU : HELL } };
      });
    }
    ws.addConditionalFormatting({
      ref: `${ws.getColumn(sumCol + 2).letter}4:${ws.getColumn(sumCol + 2).letter}${3 + students.length}`,
      rules: [{ type: 'colorScale', cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 50 }, { type: 'num', value: 100 }], color: [{ argb: 'FFF8B4B4' }, { argb: 'FFFFF1C2' }, { argb: 'FFC9EFD3' }] }],
    });
  }

  // Übersicht: Prozent je Lernfeld
  overview.getCell(1, 1).value = `${cls.name} – Punkte (Stand ${new Date().toLocaleDateString('de-DE')})`;
  overview.getCell(1, 1).font = { bold: true, size: 14, color: { argb: BLAU } };
  overview.getCell(2, 1).value = 'Schüler/in';
  overview.getCell(3, 1).value = 'Anteil der erreichten Punkte in %';
  const lfs = [...lfTotals.keys()];
  lfs.forEach((lf, i) => {
    overview.getCell(2, 2 + i).value = lf;
    overview.getColumn(2 + i).width = 16;
  });
  overview.getCell(2, 2 + lfs.length).value = 'Gesamt';
  overview.getColumn(1).width = 30;
  students.forEach((st, r) => {
    overview.getCell(4 + r, 1).value = st.name;
    let s = 0, m = 0;
    lfs.forEach((lf, i) => {
      const t = lfTotals.get(lf).get(st.id) || { s: 0, m: 0 };
      s += t.s;
      m += t.m;
      overview.getCell(4 + r, 2 + i).value = t.m ? Math.round((t.s / t.m) * 1000) / 10 : null;
    });
    overview.getCell(4 + r, 2 + lfs.length).value = m ? Math.round((s / m) * 1000) / 10 : null;
  });
  overview.getRow(2).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLAU } };
  });
  overview.getCell(3, 1).font = { italic: true, color: { argb: 'FF6B6C70' } };
  if (!lfs.length) overview.getCell(5, 1).value = 'Noch keine Blätter mit Punkten (Selbstkontrolle oder Webapps).';
  return wb;
}

module.exports = { buildWorkbook };
