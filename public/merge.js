// Zusammenführen zweier Stände einer Ebene (Drei-Wege-Abgleich), z. B. offline auf zwei Geräten bearbeitet.
// base   = Stand, von dem das Gerät ausgegangen ist (zuletzt vom Server bekannt)
// mine   = Stand auf diesem Gerät
// theirs = aktueller Stand auf dem Server
// Striche, Texte und Bilder beider Seiten bleiben erhalten; was auf diesem Gerät gelöscht wurde, bleibt gelöscht.
// Antworten: bei einem Feld, das beide geändert haben, gilt die neuere Eingabe (answersAt).

const KINDS = [
  ['strokes', 's'],
  ['texts', 't'],
  ['images', 'i'],
  ['tapes', 'b'],
];

function keyOf(kind, obj) {
  return obj && obj.id ? `${kind}:${obj.id}` : `${kind}#${JSON.stringify(obj)}`;
}

function itemsOf(layer) {
  const m = new Map();
  (layer?.pages || []).forEach((p, page) => {
    for (const [field, kind] of KINDS) {
      for (const obj of p?.[field] || []) m.set(keyOf(kind, obj), { page, field, obj, json: JSON.stringify(obj) });
    }
  });
  return m;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function mergeLayer(base, mine, theirs) {
  base = base || { pages: [] };
  mine = mine || { pages: [] };
  theirs = theirs || { pages: [] };
  const B = itemsOf(base);
  const M = itemsOf(mine);
  const T = itemsOf(theirs);
  const result = new Map(T);
  for (const [k, it] of M) {
    const b = B.get(k);
    if (!b) result.set(k, it); // auf diesem Gerät neu
    else if (b.json !== it.json) result.set(k, it); // auf diesem Gerät verändert (z. B. verschoben)
  }
  for (const k of B.keys()) if (!M.has(k)) result.delete(k); // auf diesem Gerät gelöscht

  const nPages = Math.max(mine.pages?.length || 0, theirs.pages?.length || 0, 1);
  // Seiteneigenschaften (Vorlage, Lesezeichen): hier geändert → meins, sonst der Serverstand
  const prop = (i, k) => (same(mine.pages?.[i]?.[k], base.pages?.[i]?.[k]) ? theirs.pages?.[i]?.[k] : mine.pages?.[i]?.[k]);
  const pages = Array.from({ length: nPages }, (_, i) => {
    const p = {
      strokes: [],
      texts: [],
      images: [],
      tapes: [],
      nw: Math.max(Number(mine.pages?.[i]?.nw) || 0, Number(theirs.pages?.[i]?.nw) || 0),
    };
    for (const k of ['tpl', 'bm']) {
      const v = prop(i, k);
      if (v) p[k] = v;
    }
    return p;
  });
  for (const it of result.values()) {
    const p = pages[Math.min(it.page, nPages - 1)];
    p[it.field].push(it.obj);
  }

  // Antworten der Selbstkontrolle
  const answers = { ...(theirs.answers || {}) };
  const answersAt = { ...(theirs.answersAt || {}) };
  const keys = new Set([...Object.keys(mine.answers || {}), ...Object.keys(base.answers || {})]);
  for (const k of keys) {
    const mv = mine.answers?.[k];
    if (same(mv, base.answers?.[k])) continue; // hier nicht geändert
    const theirsChanged = !same(theirs.answers?.[k], base.answers?.[k]);
    const mt = Number(mine.answersAt?.[k]) || 0;
    const tt = Number(theirs.answersAt?.[k]) || 0;
    if (!theirsChanged || mt >= tt) {
      if (mv === undefined) delete answers[k];
      else answers[k] = mv;
      if (mt) answersAt[k] = mt;
    }
  }
  const out = { ...theirs, ...mine, pages, answers, answersAt };
  return out;
}
