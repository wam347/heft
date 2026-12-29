// Wochenrückblick (Schüler): Was habe ich diese Woche gemacht? Als Text zum Bearbeiten und Kopieren, z. B. fürs Berichtsheft.
const de = (s) => s.split('-').reverse().join('.');
const verschieben = (s, tage) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + tage)).toISOString().slice(0, 10);
};

export function alsText(w) {
  const out = [`Berufsschule, KW ${w.kw} (${de(w.montag)} bis ${de(w.sonntag)})`];
  const klassen = [...new Set(w.punkte.map((p) => p.className))];
  let kopf = null;
  for (const p of w.punkte) {
    const k = [klassen.length > 1 ? p.className : null, p.fach && p.fach !== p.lernfeld ? p.fach : null, p.lernfeld].filter(Boolean).join(', ') || 'Sonstiges';
    if (k !== kopf) out.push('', `${k}:`);
    kopf = k;
    out.push(`- ${p.titel} (${p.was})`);
  }
  return out.join('\n');
}

export async function weekView(montag, { api, h, toast, crumbs, $app }) {
  const w = await api(`/woche${/^\d{4}-\d{2}-\d{2}$/.test(montag || '') ? `?montag=${montag}` : ''}`);
  crumbs({ label: 'Wochenrückblick' });
  const text = h('textarea', { class: 'wtext', rows: Math.min(26, w.punkte.length * 2 + 6), 'aria-label': 'Wochenrückblick als Text' });
  text.value = alsText(w);
  const diese = w.montag <= w.heute && w.heute <= w.sonntag;
  const kopieren = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
    } catch {
      text.select(); // ohne https oder ohne Erlaubnis
      if (!document.execCommand('copy')) return toast('Kopieren geht hier nicht. Der Text ist markiert, bitte selbst kopieren.', true);
    }
    toast('Kopiert.');
  };
  $app.replaceChildren(h('div', { class: 'card woche' },
    h('h1', { style: 'margin-top:0' }, '🗓 Wochenrückblick'),
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: `#/woche/${verschieben(w.montag, -7)}`, 'aria-label': 'Woche davor' }, '◀'),
      h('b', {}, `KW ${w.kw} · ${de(w.montag)} bis ${de(w.sonntag)}`),
      diese ? null : h('a', { class: 'btn', href: `#/woche/${verschieben(w.montag, 7)}`, 'aria-label': 'Woche danach' }, '▶'),
      diese ? null : h('a', { href: '#/woche' }, 'Diese Woche')),
    w.punkte.length
      ? [h('p', {}, 'Das hast du in dieser Woche in JBS gemacht. Du kannst den Text ändern und dann in dein Berichtsheft kopieren.'), text,
        h('div', { class: 'row', style: 'margin-top:.6rem' }, h('button', { class: 'primary', onclick: kopieren }, '📋 Text kopieren')),
        h('p', { class: 'muted small' }, 'Diese Liste siehst nur du. Punkte stehen nicht darin. JBS kennt nur, was du hier gemacht hast. Ergänze selbst, was ihr sonst im Unterricht gemacht habt. Deine Änderungen am Text werden nicht gespeichert.')]
      : h('p', { class: 'muted' }, 'In dieser Woche hast du in JBS nichts bearbeitet.')));
  window.scrollTo(0, 0);
}
