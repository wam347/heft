// Dateien auf iPhone und iPad im Lernportfolio zeigen statt im selben Fenster zu öffnen.
// Vom Home-Bildschirm gestartet hat die App nur ein Fenster und keinen Zurück-Knopf: Öffnet iOS dort eine PDF oder einen Download,
// kommt man nicht mehr zurück (WebKit-Fehler 236943). Deshalb lädt die App die Datei selbst: PDFs erscheinen in einer Ansicht mit
// „← Zurück“, alles andere bekommt dort den Knopf zum Sichern. Auf allen anderen Geräten bleibt es beim normalen Öffnen.
import { loadPdfjs } from './live-ui.js';

const IOS = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MAX = 250 * 1024 * 1024; // mehr verkraftet der Speicher auf dem iPhone nicht

let ctx = null;
let offen = null; // { zu() } der offenen Ansicht

// Eigene Datei des Servers (kein HTML-Arbeitsblatt: das hat einen eigenen Knopf zurück) oder im Browser erzeugter Download
function istDatei(url, download) {
  if (url.protocol === 'blob:') return !!download;
  return url.origin === location.origin && url.pathname.startsWith('/api/') && !url.pathname.endsWith('/sheet.html');
}

const groesse = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);

export function dateiName(disposition, url) {
  const d = disposition || '';
  const stern = /filename\*=UTF-8''([^;]+)/i.exec(d);
  if (stern) try { return decodeURIComponent(stern[1]); } catch {}
  return /filename="([^"]+)"/i.exec(d)?.[1] || decodeURIComponent(url.pathname.split('/').pop()) || 'Datei';
}

async function laden(url, signal, fortschritt) {
  let res;
  try {
    res = await fetch(url, { credentials: 'same-origin', signal });
  } catch (x) {
    if (x.name === 'AbortError') throw x;
    throw new Error('Keine Verbindung – das geht nur online.');
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Fehler ${res.status}`);
  const zuGross = () => new Error('Diese Datei ist für iPhone und iPad zu groß. Bitte am Computer herunterladen.');
  if (Number(res.headers.get('Content-Length')) > MAX) throw zuGross();
  const teile = [];
  let n = 0;
  for (const r = res.body.getReader(); ;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > MAX) { r.cancel().catch(() => null); throw zuGross(); }
    teile.push(value);
    fortschritt(n);
  }
  const type = (res.headers.get('Content-Type') || 'application/octet-stream').split(';')[0];
  return { blob: new Blob(teile, { type }), name: dateiName(res.headers.get('Content-Disposition'), url) };
}

// Seiten erst zeichnen, wenn sie in die Nähe kommen, und danach wieder freigeben (iOS begrenzt den Speicher für Zeichenflächen)
async function pdfZeigen(blob, $inhalt, startSeite, h, beimSchliessen) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  beimSchliessen(() => task.destroy());
  const doc = await task.promise;
  const erste = (await doc.getPage(1)).getViewport({ scale: 1 });
  const seiten = Array.from({ length: doc.numPages }, (_, i) =>
    h('div', { class: 'dseite', 'data-nr': i + 1, style: `aspect-ratio:${erste.width}/${erste.height}`, 'aria-label': `Seite ${i + 1} von ${doc.numPages}` }));
  const zeichnen = async (el) => {
    if (el.dataset.da) return;
    el.dataset.da = '1';
    try {
      const page = await doc.getPage(Number(el.dataset.nr));
      const v1 = page.getViewport({ scale: 1 });
      el.style.aspectRatio = `${v1.width}/${v1.height}`;
      const breite = Math.min(1800, el.clientWidth * Math.min(3, Math.max(2, devicePixelRatio || 1)));
      const viewport = page.getViewport({ scale: breite / v1.width });
      const canvas = h('canvas', { width: Math.round(viewport.width), height: Math.round(viewport.height) });
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      if (el.dataset.da) el.replaceChildren(canvas);
      else canvas.width = 0;
    } catch (x) {
      if (el.isConnected) el.replaceChildren(h('p', { class: 'error' }, 'Diese Seite lässt sich nicht anzeigen.'));
    }
  };
  const sicht = new IntersectionObserver((list) => {
    for (const e of list) {
      if (e.isIntersecting) zeichnen(e.target);
      else if (e.target.dataset.da) {
        delete e.target.dataset.da;
        const c = e.target.querySelector('canvas');
        if (c) c.width = 0;
        e.target.replaceChildren();
      }
    }
  }, { root: $inhalt, rootMargin: '150% 0px' });
  beimSchliessen(() => sicht.disconnect());
  $inhalt.replaceChildren(...seiten);
  if (startSeite > 1) seiten[startSeite - 1]?.scrollIntoView();
  seiten.forEach((s) => sicht.observe(s));
}

async function zeigen(url, download) {
  const { h, toast } = ctx;
  offen?.zu();
  const abbruch = new AbortController();
  const aufraeumen = [() => abbruch.abort()];
  const $name = h('span', { class: 'dname' }, download || '');
  const $sichern = h('button', { class: 'primary', hidden: true }, '⬆ Teilen / Sichern');
  // Zurück läuft über den Verlauf, damit auch das Wischen vom Rand nur diese Ansicht schließt
  const $zurueck = h('button', { onclick: () => history.back() }, '← Zurück');
  const $inhalt = h('div', { class: 'dinhalt' }, h('p', { class: 'dinfo' }, '⏳ Datei wird geladen …'));
  const box = h('div', { class: 'dateiansicht', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Datei', onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Escape') history.back(); } },
    h('div', { class: 'dleiste' }, $zurueck, $name, $sichern), $inhalt);
  const zu = () => {
    if (offen !== ansicht) return;
    offen = null;
    box.remove();
    for (const f of aufraeumen) try { f(); } catch {}
  };
  const ansicht = { zu };
  offen = ansicht;
  if (!history.state?.datei) history.pushState({ datei: 1 }, '');
  document.body.append(box);
  $zurueck.focus({ preventScroll: true });

  try {
    const { blob, name: vomServer } = await laden(url, abbruch.signal, (n) => { $inhalt.firstChild.textContent = `⏳ Datei wird geladen … ${groesse(n)}`; });
    if (offen !== ansicht) return;
    const name = download || vomServer;
    $name.textContent = name;
    const file = new File([blob], name, { type: blob.type });
    const teilbar = !!navigator.canShare?.({ files: [file] });
    $sichern.hidden = !teilbar;
    $sichern.addEventListener('click', () => navigator.share({ files: [file] }).catch((x) => { if (x.name !== 'AbortError') toast('Teilen ging nicht. Bitte noch einmal versuchen.', true); }));
    const hinweis = teilbar
      ? 'Tippe oben auf „Teilen / Sichern“. Dort kannst du die Datei in einer App öffnen, drucken oder mit „In Dateien sichern“ speichern.'
      : 'Dieses Gerät kann die Datei hier nicht sichern. Bitte öffne das Lernportfolio dafür am Computer.';
    if (blob.type === 'application/pdf') {
      try {
        const seite = Number(/page=(\d+)/.exec(url.hash)?.[1]) || 1;
        await pdfZeigen(blob, $inhalt, seite, h, (f) => (offen === ansicht ? aufraeumen.push(f) : f()));
        return;
      } catch (x) {
        if (offen !== ansicht) return;
        console.warn('PDF-Ansicht', x);
        $inhalt.replaceChildren(h('p', { class: 'dinfo' }, 'Die PDF lässt sich hier nicht anzeigen. ', hinweis));
        return;
      }
    }
    $inhalt.replaceChildren(h('div', { class: 'dinfo' }, h('p', {}, h('b', {}, name), ` · ${groesse(blob.size)}`), h('p', {}, hinweis)));
  } catch (x) {
    if (offen === ansicht) $inhalt.replaceChildren(h('p', { class: 'dinfo error' }, x.message));
  }
}

// Für Stellen, die eine Datei per Skript öffnen; neuesFenster gilt nur außerhalb von iPhone und iPad
export function oeffneDatei(adresse, { neuesFenster = false } = {}) {
  if (IOS) zeigen(new URL(adresse, location.href));
  else if (neuesFenster) window.open(adresse, '_blank', 'noopener');
  else location.href = adresse;
}

// Einmal beim Start: fängt alle Links auf Dateien ab, auch künftige
export function dateienAbfangen(c) {
  ctx = c;
  if (!IOS) return;
  window.addEventListener('popstate', () => offen?.zu());
  window.addEventListener('hashchange', () => offen?.zu());
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    const url = new URL(a.href, location.href);
    if (!istDatei(url, a.download)) return;
    e.preventDefault();
    a.closest('details.printmenu')?.removeAttribute('open');
    zeigen(url, a.download);
  });
}
