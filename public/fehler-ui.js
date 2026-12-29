// Fehlerübersicht eines Blatts: Welche Aufgaben waren oft falsch? Liste nach Aufgaben und Markierungen auf dem Blatt, ohne Namen.
import { loadPdfjs } from './live-ui.js';

const farbe = (p) => (p >= 60 ? 'rot' : p >= 35 ? 'gelb' : 'gruen');
const prozent = (n, von) => (von ? Math.round((n / von) * 100) : 0);

// Überschriften „Aufgabe 3: …“ mit ihrer Lage aus dem PDF lesen
async function ueberschriften(doc) {
  const out = [];
  for (let p = 0; p < doc.numPages; p++) {
    const page = await doc.getPage(p + 1);
    const vp = page.getViewport({ scale: 1 });
    const zeilen = [];
    for (const it of (await page.getTextContent()).items) {
      if (!it.str?.trim()) continue;
      const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
      const z = zeilen.find((l) => Math.abs(l.y - y) < 4);
      if (z) z.teile.push({ x, s: it.str });
      else zeilen.push({ y, teile: [{ x, s: it.str }] });
    }
    for (const z of zeilen) {
      const text = z.teile.sort((a, b) => a.x - b.x).map((t) => t.s).join(' ').replace(/\s+/g, ' ');
      const m = /^(?:\S{1,3} )?Aufgabe\s*(\d+\s?[a-z]?)\b\s*[:.–-]?\s*([^★☆]*)/.exec(text.trim());
      if (m) out.push({ page: p, y: z.y - 14, name: `Aufgabe ${m[1].trim()}`, titel: m[2].trim().slice(0, 70) });
    }
  }
  return out.sort((a, b) => a.page - b.page || a.y - b.y);
}

export async function errorsView(sheetId, { api, h, crumbs, $app }) {
  const d = await api(`/sheets/${sheetId}/fehler`);
  crumbs({ label: d.sheet.className, href: `#/klasse/${d.sheet.classId}` }, { label: d.sheet.title, href: `#/vorschau/${d.sheet.id}` }, { label: 'Fehlerübersicht' });
  let art = 'erst';
  const kopf = h('div');
  const liste = h('div', { class: 'fliste' });
  const seiten = h('div', { class: 'fseiten' });
  const marken = new Map(); // Feld → Markierung auf dem Blatt
  $app.replaceChildren(h('h1', {}, '📊 ', d.sheet.title), kopf, h('div', { class: 'fehler' }, liste, seiten));
  if (!d.units.length) return kopf.replaceChildren(h('p', { class: 'muted' }, 'Dieses Blatt hat keine Felder, die Heft automatisch prüft.'));

  let doc = null, heads = [];
  try {
    doc = await (await loadPdfjs()).getDocument({ url: `/api/versions/${d.sheet.versionId}/file.pdf`, withCredentials: true }).promise;
    heads = await ueberschriften(doc);
  } catch {}
  const gruppen = [];
  d.units.forEach((u, i) => {
    const k = heads.findLast((x) => x.page < u.page || (x.page === u.page && x.y <= u.y + u.h / 2));
    const name = k?.name || `Seite ${u.page + 1}`;
    // Dieselbe Nummer kann auf einem Blatt zweimal vorkommen: Es zählt die Überschrift, nicht der Name
    let g = gruppen.find((x) => (k ? x.kopf === k : !x.kopf && x.name === name));
    if (!g) gruppen.push((g = { kopf: k, name, titel: k?.titel || '', felder: [] }));
    g.felder.push(i);
  });

  const zeigen = (i) => {
    const m = marken.get(i);
    if (!m) return;
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    m.classList.remove('blink');
    void m.offsetWidth;
    m.classList.add('blink');
  };
  function render() {
    const rows = d[art];
    const feld = d.units.map((u, i) => {
      const f = rows.filter((r) => r[i] === 'f').length;
      const n = f + rows.filter((r) => r[i] === 'r').length;
      return { i, u, f, n, leer: rows.length - n, p: prozent(f, n) };
    });
    const zaehl = rows.length;
    kopf.replaceChildren(...[
      h('p', {}, zaehl ? `${zaehl} von ${d.schueler} Schülern haben das Blatt schon ${d.sheet.exam ? 'abgegeben' : 'kontrolliert oder abgegeben'}. Namen stehen hier nicht.` : `Noch hat niemand dieses Blatt ${d.sheet.exam ? 'abgegeben' : 'kontrolliert oder abgegeben'}.`),
      d.andere ? h('p', { class: 'muted small' }, `${d.andere} ${d.andere === 1 ? 'Schüler arbeitet' : 'Schüler arbeiten'} noch mit einer älteren Fassung des Blatts und ${d.andere === 1 ? 'zählt' : 'zählen'} hier nicht mit.`) : null,
      zaehl && !d.sheet.exam ? h('div', { class: 'row', role: 'group', 'aria-label': 'Welcher Stand?' },
        h('button', { class: art === 'erst' ? 'primary' : '', 'aria-pressed': String(art === 'erst'), title: 'So gut saß es, bevor die Schüler ihre Fehler gesehen haben', onclick: () => { art = 'erst'; render(); } }, 'Erster Versuch'),
        h('button', { class: art === 'letzt' ? 'primary' : '', 'aria-pressed': String(art === 'letzt'), title: 'Letzte Kontrolle, bevor die Lösung angesehen wurde', onclick: () => { art = 'letzt'; render(); } }, 'Letzter Stand')) : null].filter(Boolean));
    if (!zaehl) return;
    const g = gruppen.map((x) => {
      const fs = x.felder.map((i) => feld[i]);
      const f = fs.reduce((a, b) => a + b.f, 0), n = fs.reduce((a, b) => a + b.n, 0);
      return { ...x, fs, f, n, p: prozent(f, n), mit: rows.filter((r) => x.felder.some((i) => r[i] === 'f')).length, dran: rows.filter((r) => x.felder.some((i) => r[i])).length };
    }).sort((a, b) => b.p - a.p);
    liste.replaceChildren(h('p', { class: 'muted small' }, 'Oben steht, was am häufigsten falsch war. Ein Klick zeigt die Stelle auf dem Blatt.'), ...g.map((x) => h('details', { class: 'fgruppe' },
      h('summary', {},
        h('div', {}, h('b', {}, x.name), x.titel ? ` ${x.titel}` : ''),
        x.n ? h('div', { class: 'fbar', 'aria-hidden': 'true' }, h('i', { class: farbe(x.p), style: `width:${x.p}%` })) : null,
        h('div', { class: 'small' }, x.n ? `${x.p} % der Antworten falsch · ${x.mit} von ${x.dran} Schülern mit Fehler` : 'noch nicht bearbeitet')),
      x.fs.filter((s) => s.n || s.leer).sort((a, b) => b.p - a.p).map((s) => {
        const oft = d.falsch[art][s.i];
        return h('button', { class: 'ffeld', onclick: () => zeigen(s.i) },
          h('span', { class: `fz ${s.n ? farbe(s.p) : ''}` }, s.n ? `${s.f} von ${s.n} falsch` : 'leer'),
          h('span', {}, s.u.art === 'check' ? 'Ankreuzen' : `Lösung: ${String(s.u.loesung).slice(0, 80)}`,
            oft.length ? h('span', { class: 'muted small' }, `Oft geschrieben: ${oft.map((o) => `„${o.text}“${o.n > 1 ? ` (${o.n}×)` : ''}`).join(', ')}`) : null,
            s.leer ? h('span', { class: 'muted small' }, `${s.leer} ohne Antwort`) : null));
      }))));
    for (const s of feld) {
      const m = marken.get(s.i);
      if (!m) continue;
      m.className = `fmarke ${s.n ? farbe(s.p) : 'leer'}`;
      m.textContent = s.n ? `${s.f}/${s.n}` : '';
      m.title = s.n ? `${s.f} von ${s.n} falsch` : 'noch keine Antwort';
    }
  }
  d.sheet.pages.forEach((p, k) => {
    const canvas = h('canvas');
    const blatt = h('div', { class: 'fblatt', style: `aspect-ratio:${p.w}/${p.h}` }, canvas);
    d.units.forEach((u, i) => {
      if (u.page !== k) return;
      const m = h('div', { style: `left:${(u.x / p.w) * 100}%;top:${(u.y / p.h) * 100}%;width:${(u.w / p.w) * 100}%;height:${(u.h / p.h) * 100}%` });
      marken.set(i, m);
      blatt.append(m);
    });
    seiten.append(blatt);
    doc?.getPage(k + 1).then((pg) => {
      const vp = pg.getViewport({ scale: 2 });
      canvas.width = vp.width;
      canvas.height = vp.height;
      return pg.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }).catch(() => {});
  });
  render();
}
