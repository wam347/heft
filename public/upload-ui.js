// Material im Browser hochladen (Reiter „Themen“): Dialog, Zeile je hochgeladener Datei, Ersetzen und Löschen.
const mb = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);
const MAX = 200 * 1024 * 1024;

export function uploadUi(cls, { h, api, toast }, refresh) {
  const base = `/api/classes/${cls.id}/hochladen`;

  // XMLHttpRequest statt fetch: nur so gibt es eine Anzeige, wie weit die Datei ist
  const senden = (method, url, file, fortschritt) => new Promise((ok, nein) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => e.lengthComputable && fortschritt(e.loaded / e.total);
    x.onerror = () => nein(new Error('Die Verbindung ist abgebrochen. Die Datei wurde nicht gespeichert.'));
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* Antwort vom Proxy */ }
      if (x.status === 200) ok(d);
      else nein(new Error(d.error || (x.status === 413 ? 'Die Datei ist dem Server zu groß (Grenze im Proxy).' : `Fehler ${x.status}`)));
    };
    x.send(file);
  });
  const verteilen = async (srcs) => {
    const r = await api(`/classes/${cls.id}/hochladen/fertig`, { body: { srcs } });
    if (r.fehler.length) toast(`Hochgeladen, aber nicht umgewandelt: ${r.fehler[0]}`, true);
    else toast(r.fertig ? 'Hochgeladen.' : 'Hochgeladen. Die Blätter werden noch umgewandelt und verteilt.');
  };

  // t: Thema; ohne t ein neues Thema im Fach g
  function dialog(g, t) {
    const files = h('input', { type: 'file', multiple: '', required: '' });
    // LearningApps: Link statt Datei
    const link = h('input', { type: 'text', placeholder: 'https://learningapps.org/watch?v=…' });
    // Name im Lernportfolio: beim Link immer, bei einer einzelnen Übung (SCORM-Paket, H5P) statt des Dateinamens
    const titel = h('input', { maxlength: 100, placeholder: 'z. B. 2.4.9 PC Wartung' });
    const titelZeile = h('label', { hidden: true }, 'Name im Lernportfolio, am besten mit Nummer', titel);
    const einzeln = () => (files.files.length === 1 ? /\.(zip|h5p)$/i.exec(files.files[0].name)?.[0] || '' : '');
    const felder = () => {
      const l = link.value.trim();
      files.required = !l;
      files.disabled = !!l;
      link.disabled = files.files.length > 0;
      titelZeile.hidden = !(l || einzeln());
      titel.required = !!l || /^_*LearningApp_SCORM_/i.test(files.files[0]?.name || '') && files.files.length === 1;
    };
    link.oninput = felder;
    files.onchange = () => { titel.value = einzeln() && !/^_*LearningApp_SCORM_/i.test(files.files[0].name) ? files.files[0].name.slice(0, -einzeln().length) : ''; felder(); };
    const neu = t ? null : h('input', { required: '', maxlength: 80, placeholder: 'z. B. 3.10 Glasfaser' });
    const lehrer = h('input', { type: 'checkbox' });
    const stand = h('p', { class: 'small', 'aria-live': 'polite' });
    const los = h('button', { class: 'primary' }, 'Hochladen');
    const zu = h('button', { type: 'button', onclick: () => d.close() }, 'Abbrechen');
    const wer = h('p', { class: 'small' });
    const hinweis = () => {
      const { sofort = [], spaeter = [] } = t?.hoch || {};
      wer.textContent = !t ? 'Ein neues Thema bekommt noch keine Klasse. Setze danach das Kreuz in der Tabelle.'
        : lehrer.checked ? 'Lernende sehen diese Dateien nicht.'
          : [sofort.length ? `Diese Klassen bekommen die Dateien sofort: ${sofort.join(', ')}.` : 'Noch keine Klasse bekommt die Dateien sofort. Setze danach das Kreuz in der Tabelle.',
            spaeter.length ? `Hier setzt erst die Lehrkraft des Fachs ein Kreuz: ${spaeter.join(', ')}.` : ''].filter(Boolean).join(' ');
    };
    lehrer.onchange = hinweis;
    hinweis();
    let laeuft = false;
    const d = h('dialog', { class: 'vdlg', oncancel: (e) => { if (laeuft) e.preventDefault(); } }, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const list = link.value.trim() ? [{ name: titel.value.trim(), size: 0, link: link.value.trim() }] : [...files.files];
      const gross = list.find((f) => f.size > MAX);
      if (gross) { stand.textContent = `„${gross.name}“ ist zu groß (höchstens 200 MB).`; return; }
      laeuft = los.disabled = zu.disabled = true;
      const fertig = [];
      const fehler = [];
      let thema = t?.src || null;
      for (const [i, f] of list.entries()) {
        const name = !f.link && einzeln() && titel.value.trim() ? titel.value.trim() + einzeln() : f.name;
        const q = new URLSearchParams({ name, ...(f.link ? { link: f.link } : {}), lehrer: lehrer.checked ? '1' : '0', ...(thema ? { thema } : { fach: g.key, neu: neu.value }) });
        const text = (p) => { stand.textContent = `${i + 1} von ${list.length}: ${f.name} (${Math.round(p * 100)} %)`; };
        text(0);
        try {
          const r = await senden('POST', `${base}?${q}`, f.link ? null : f, text);
          thema = r.thema;
          fertig.push(r.src);
        } catch (x) { fehler.push(x.message.includes(f.name) ? x.message : `${f.name}: ${x.message}`); }
      }
      if (fertig.length) {
        stand.textContent = 'Wird umgewandelt und verteilt …';
        try { await verteilen(fertig); } catch (x) { fehler.push(x.message); }
        await refresh(thema, g.key).catch((x) => fehler.push(x.message));
      }
      laeuft = zu.disabled = false;
      if (!fehler.length) { d.close(); return; }
      zu.textContent = 'Schließen';
      los.disabled = false;
      if (!list[0].link) { files.value = ''; titel.value = ''; }
      felder();
      stand.replaceChildren(...fehler.map((x) => h('div', { class: 'error' }, x)));
    } },
    h('h3', {}, t ? `Hochladen in „${t.title}“` : `Neues Thema in „${g.title}“`),
    neu ? h('label', {}, 'Name des Themas, am besten mit Nummer', neu) : null,
    h('label', {}, 'Dateien (PowerPoint, Word, PDF, H5P, SCORM-Paket aus LearningApps und andere, je höchstens 200 MB)', files),
    h('label', {}, 'Oder Link zu einer Übung auf LearningApps', link),
    titelZeile,
    h('label', { class: 'chk', style: 'margin-top:.6rem' }, lehrer, ' Nur für Lehrkräfte, zum Beispiel Präsentation oder Lösung'),
    wer, stand,
    h('div', { class: 'row', style: 'margin-top:.9rem;justify-content:flex-end' }, zu, los)));
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  }

  async function linkAendern(u) {
    const link = prompt(`Neuer Link zu LearningApps für „${u.name.replace(/\.webapp$/, '')}“:\n\nAlle bekommen die neue Übung. Punkte bleiben.`);
    if (!link) return;
    try {
      const r = await senden('PUT', `${base}/${u.id}?${new URLSearchParams({ link })}`, null, () => {});
      await verteilen([r.src]);
      await refresh();
    } catch (x) { toast(x.message, true); }
  }

  function ersetzen(u) {
    const ext = /\.[^.]+$/.exec(u.name)[0];
    if (ext === '.webapp') return void linkAendern(u);
    const inp = h('input', { type: 'file', accept: ext, onchange: async () => {
      const f = inp.files[0];
      if (!f || !confirm(`„${u.name}“ durch „${f.name}“ ersetzen?\n\nDer Name bleibt. ${ext === '.h5p' ? 'Alle bekommen die neue Fassung. Punkte bleiben.' : 'Wer noch nicht angefangen hat, bekommt die neue Fassung. Alle anderen behalten ihre und sehen einen Hinweis.'}`)) return;
      try {
        toast('Wird hochgeladen …');
        const r = await senden('PUT', `${base}/${u.id}?${new URLSearchParams({ name: f.name })}`, f, () => {});
        await verteilen([r.src]);
        await refresh();
      } catch (x) { toast(x.message, true); }
    } });
    inp.click();
  }

  async function loeschen(u) {
    const wer = u.bearbeitet ? `${u.bearbeitet === 1 ? '1 Schüler hat' : `${u.bearbeitet} Schüler haben`} schon daran gearbeitet und ${u.bearbeitet === 1 ? 'behält' : 'behalten'} Blatt und Punkte. ` : '';
    if (!confirm(u.verdeckt ? `„${u.name}“ löschen?\n\nEs geht nur um die hochgeladene Datei. Die aus dem Material-Repo bleibt.`
      : `„${u.name}“ löschen?\n\nDie Datei verschwindet aus allen Klassen. ${wer}Lädst du sie später mit demselben Namen wieder in dieses Thema hoch, ist alles wieder da.`)) return;
    try {
      await api(`/classes/${cls.id}/hochladen/${u.id}`, { method: 'DELETE' });
      toast('Gelöscht.');
      await refresh();
    } catch (x) { toast(x.message, true); }
  }

  const knoepfe = (u) => h('span', { class: 'hoch-tasten' },
    u.fehlt ? null : h('a', { class: 'btn', href: `${base}/${u.id}/original`, title: `Original herunterladen (${mb(u.bytes)})`, 'aria-label': `Original herunterladen: ${u.name}` }, '⬇ Original'),
    u.darf ? h('button', { onclick: () => ersetzen(u), 'aria-label': `Ersetzen: ${u.name}` }, u.name.endsWith('.webapp') ? 'Link ändern' : 'Ersetzen') : null,
    u.darf ? h('button', { class: 'danger', onclick: () => loeschen(u), 'aria-label': `Löschen: ${u.name}` }, 'Löschen') : null);
  const info = (u) => h('small', {}, [u.von ? `hochgeladen von ${u.von}` : 'hochgeladen', u.lehrer ? 'nur für Lehrkräfte' : '', u.verdeckt ? 'es gilt die Datei aus dem Material-Repo' : '', u.fehlt ? 'Datei fehlt auf dem Server' : ''].filter(Boolean).join(' · '));
  return { dialog, knoepfe, info };
}
