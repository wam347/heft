// Aufklappbare Ordner (Lernportfolio, Aufträge, Lernkarten, Vokabeln): beim Start der App ist alles zugeklappt.
// Was man danach öffnet, bleibt offen, solange die App läuft – z. B. wenn man aus einem Blatt zurückkommt.
const opened = new Set();
export function foldable(el, key) {
  el.open = opened.has(key);
  el.addEventListener('toggle', () => (el.open ? opened.add(key) : opened.delete(key)));
  return el;
}
// früher dauerhaft gemerkte Zustände aufräumen
try {
  for (const k of Object.keys(localStorage)) if (/^(heft-ordner|karten-ordner|heft-auftraege|jbs-vokabeln-ordner):/.test(k)) localStorage.removeItem(k);
} catch {}
