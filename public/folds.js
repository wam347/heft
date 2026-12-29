// Aufklappbare Ordner (Lernportfolio, Aufträge, Lernkarten, Vokabeln): beim Start der App ist alles zugeklappt.
// Was man danach öffnet, bleibt offen, solange die App läuft – z. B. wenn man aus einem Blatt zurückkommt.
const opened = new Set();
export function foldable(el, key) {
  el.open = opened.has(key);
  el.addEventListener('toggle', () => (el.open ? opened.add(key) : opened.delete(key)));
  return el;
}
// Fach als feste Überschrift über seinen Lernfeldern (cls.lernfelder aus dem Reiter „Themen“).
// Gruppen in der Reihenfolge der Lernfelder; was kein Fach hat (z. B. Mathematik), steht am Ende ohne Überschrift.
const same = (s) => String(s ?? '').normalize('NFC');
export function subjectGroups(cls, items, namesOf) {
  const fachOf = new Map((cls.lernfelder || []).flatMap((l) => [[same(l.title), l.fach], [same(l.folder), l.fach]]));
  const groups = new Map();
  for (const it of items) {
    const fach = namesOf(it).map((n) => fachOf.get(same(n))).find(Boolean) || '';
    if (!groups.has(fach)) groups.set(fach, []);
    groups.get(fach).push(it);
  }
  const rest = groups.get('');
  groups.delete('');
  return [...[...groups].map(([fach, list]) => ({ fach, items: list })), ...(rest ? [{ fach: '', items: rest }] : [])];
}
export const underSubjects = (h, cls, items, namesOf, draw) =>
  subjectGroups(cls, items, namesOf).map((g) => h('div', { class: 'subject' }, g.fach ? h('h3', {}, g.fach) : null, ...g.items.map(draw)));
// früher dauerhaft gemerkte Zustände aufräumen
try {
  for (const k of Object.keys(localStorage)) if (/^(heft-ordner|karten-ordner|heft-auftraege|jbs-vokabeln-ordner):/.test(k)) localStorage.removeItem(k);
} catch {}
