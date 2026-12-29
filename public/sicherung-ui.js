// Karte „Datensicherung“: Passwort festlegen und beim Einspielen danach fragen.
const getippt = []; // in dieser Sitzung eingegebene Passwörter, nur im Speicher
const kopf = () => (getippt.length ? { 'x-sicherung-passwort': btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(getippt.slice(-5))))) } : {});

function dialog(h, inhalt, fertig) {
  const d = h('dialog', { class: 'vdlg' }, inhalt);
  d.addEventListener('close', () => { d.remove(); fertig?.(); });
  document.body.append(d);
  d.showModal();
  return d;
}
const zeigen = (h, ...felder) => h('label', { class: 'chk small' }, h('input', { type: 'checkbox', onchange: (e) => felder.forEach((f) => { f.type = e.target.checked ? 'text' : 'password'; }) }), ' Passwort anzeigen');

function fragen(h, text) {
  return new Promise((ok) => {
    let wert = null;
    const feld = h('input', { type: 'password', autocomplete: 'off', required: '' });
    const d = dialog(h, h('form', { onsubmit: (e) => { e.preventDefault(); wert = feld.value.trim().normalize('NFC'); d.close(); } },
      h('h3', {}, '🔒 Passwort der Sicherung'),
      h('p', { class: 'small' }, text),
      h('label', {}, 'Passwort', feld), zeigen(h, feld),
      h('div', { class: 'row', style: 'margin-top:.9rem;justify-content:flex-end' }, h('button', { type: 'button', onclick: () => d.close() }, 'Abbrechen'), h('button', { class: 'primary' }, 'Öffnen'))), () => ok(wert));
    feld.focus();
  });
}

// send(headers) schickt die Anfrage; passt kein bekanntes Passwort, wird gefragt und noch einmal geschickt
export async function mitPasswort(h, send) {
  for (;;) {
    const r = await send(kopf());
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if (!j.passwort) throw new Error(j.error || `Fehler ${r.status}`);
    const p = await fragen(h, `${j.error} Bitte gib das Passwort ein, das galt, als die Sicherung entstanden ist.`);
    if (!p) throw new Error('abgebrochen, es fehlt das Passwort.');
    getippt.push(p);
  }
}

export function passwortBereich({ h, api, toast, seit, fmt, onDone }) {
  const festlegen = () => {
    const a = h('input', { type: 'password', autocomplete: 'new-password', required: '', minlength: 12, maxlength: 99 });
    const b = h('input', { type: 'password', autocomplete: 'new-password', required: '' });
    const ok = h('input', { type: 'checkbox', required: '' });
    const los = h('button', { class: 'primary' }, 'Festlegen und sichern');
    const fehler = h('p', { class: 'error small', role: 'alert' });
    const d = dialog(h, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      los.disabled = true;
      los.textContent = 'Verschlüsselt …';
      try {
        const r = await api('/backup/passwort', { body: { passwort: a.value, wiederholung: b.value, aufgehoben: ok.checked } });
        toast(r.gesichert ? 'Passwort festgelegt, neue Sicherung ist verschlüsselt.' : `Passwort festgelegt, aber die Sicherung ist fehlgeschlagen: ${r.error}`, !r.gesichert);
        d.close();
        onDone();
      } catch (x) {
        fehler.textContent = x.message;
        los.disabled = false;
        los.textContent = 'Festlegen und sichern';
      }
    } },
    h('h3', {}, seit ? '🔒 Passwort für Sicherungen ändern' : '🔒 Passwort für Sicherungen festlegen'),
    h('p', { class: 'small' }, h('b', {}, 'Ohne dieses Passwort lässt sich keine Sicherung mehr öffnen. '), 'Niemand kann es wiederherstellen. Schreib es in einen Passwort-Manager und leg es zusätzlich in einem verschlossenen Umschlag in den Schultresor.'),
    seit ? h('p', { class: 'small' }, 'Ältere Sicherungen öffnest du weiter mit dem bisherigen Passwort. Heb es noch auf.') : null,
    h('p', { class: 'small' }, 'Gut sind vier zufällige Wörter hintereinander.'),
    h('label', {}, 'Passwort (mindestens 12 Zeichen, ohne Umlaute und ß)', a), h('label', {}, 'Passwort wiederholen', b), zeigen(h, a, b),
    h('label', { class: 'chk small wrap', style: 'margin-top:.6rem' }, ok, ' Ich habe das Passwort sicher aufgehoben.'), fehler,
    h('div', { class: 'row', style: 'margin-top:.9rem;justify-content:flex-end' }, h('button', { type: 'button', onclick: () => d.close() }, 'Abbrechen'), los)));
    a.focus();
  };
  if (!seit) return h('div', { class: 'banner error', style: 'margin:.6rem 0' }, h('b', {}, '🔓 Sicherungen sind nicht verschlüsselt. '), 'Wer eine Datei bekommt, kann alles lesen. ', h('button', { class: 'primary', style: 'margin-left:.4rem', onclick: festlegen }, 'Passwort festlegen …'));
  return h('div', {},
    h('div', { class: 'row', style: 'align-items:center;gap:.6rem' }, h('span', {}, `🔒 Neue Sicherungen sind verschlüsselt (Passwort vom ${fmt(seit.replace('T', ' ').slice(0, 19))}).`), h('button', { onclick: festlegen }, 'Passwort ändern …')),
    h('details', { class: 'small', style: 'margin:.5rem 0' }, h('summary', {}, 'Sicherung am Windows-PC ohne JBS öffnen'),
      h('ol', {}, [
        'Lade die Sicherung herunter. Es ist eine normale ZIP-Datei mit Passwort.',
        'Klick sie mit der rechten Maustaste an und wähle „7-Zip“ und dann „Öffnen“ oder „Hier entpacken“. WinRAR geht auch.',
        'Gib das Passwort der Sicherung ein. Fertig.',
        'Der Windows-Explorer allein öffnet diese sichere Art von ZIP-Dateien nicht. 7-Zip ist kostenlos (7-zip.org).',
      ].map((t) => h('li', {}, t)))));
}
