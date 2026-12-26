// Startseite: aktuelles Wetter am Standort (Open-Meteo, ohne Schlüssel) und Suchfeld für eine Suchmaschine
const FALLBACK = { lat: 47.984, lon: 10.181, name: 'Memmingen' }; // Schule, falls der Standort nicht freigegeben ist
const LS_PLACE = 'heft-wetter-ort';
const LS_DATA = 'heft-wetter';
const WMO = [
  [[0], '☀️', '🌙', 'klar'], [[1], '🌤️', '🌙', 'überwiegend klar'], [[2], '⛅', '☁️', 'teils bewölkt'], [[3], '☁️', '☁️', 'bedeckt'],
  [[45, 48], '🌫️', '🌫️', 'Nebel'], [[51, 53, 55, 56, 57], '🌦️', '🌧️', 'Nieselregen'], [[61, 63, 65, 66, 67], '🌧️', '🌧️', 'Regen'],
  [[71, 73, 75, 77], '🌨️', '🌨️', 'Schnee'], [[80, 81, 82], '🌦️', '🌧️', 'Regenschauer'], [[85, 86], '🌨️', '🌨️', 'Schneeschauer'], [[95, 96, 99], '⛈️', '⛈️', 'Gewitter'],
];
const wmo = (code, day = true) => {
  const e = WMO.find(([c]) => c.includes(code)) || [[], '🌡️', '🌡️', ''];
  return { icon: day ? e[1] : e[2], text: e[3] };
};
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

function locate() {
  return new Promise((resolve) => {
    const saved = read(LS_PLACE);
    if (saved?.manual) return resolve(saved);
    if (!navigator.geolocation) return resolve(saved || FALLBACK);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const p = { lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100 };
        // gleicher Ort wie zuletzt: Namen weiterverwenden
        if (saved && !saved.manual && Math.abs(saved.lat - p.lat) < 0.02 && Math.abs(saved.lon - p.lon) < 0.02) return resolve(saved);
        try {
          const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${p.lat}&longitude=${p.lon}&localityLanguage=de`);
          const j = await r.json();
          p.name = j.city || j.locality || j.principalSubdivision || 'Mein Standort';
        } catch {
          p.name = 'Mein Standort';
        }
        write(LS_PLACE, p);
        resolve(p);
      },
      () => resolve(saved || FALLBACK),
      { timeout: 8000, maximumAge: 30 * 60 * 1000 }
    );
  });
}

async function fetchWeather(p) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}` +
    '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day' +
    '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=2&timezone=auto';
  const r = await fetch(url);
  if (!r.ok) throw new Error('Wetter nicht erreichbar');
  return r.json();
}

export function weatherBox(h) {
  const el = h('div', { class: 'weather', 'aria-live': 'polite' }, h('span', { class: 'wx-load' }, '⏳ Wetter …'));
  const render = (d, place, stale) => {
    const c = d.current;
    const w = wmo(c.weather_code, !!c.is_day);
    const now = new Date(c.time).getTime();
    const next = [];
    for (let i = 0; i < d.hourly.time.length && next.length < 4; i++) {
      const t = new Date(d.hourly.time[i]).getTime();
      if (t > now && new Date(t).getHours() % 3 === 0) next.push(i);
    }
    el.replaceChildren(
      h('div', { class: 'wx-now' },
        h('span', { class: 'wx-icon', title: w.text }, w.icon),
        h('span', { class: 'wx-temp' }, `${Math.round(c.temperature_2m)}°`),
        h('div', { class: 'wx-info' },
          h('button', { class: 'wx-place', title: 'Ort ändern', onclick: choosePlace }, '📍 ', place.name || 'Standort'),
          h('div', {}, w.text, ` · gefühlt ${Math.round(c.apparent_temperature)}°`),
          h('div', { class: 'wx-small' }, `↑ ${Math.round(d.daily.temperature_2m_max[0])}° ↓ ${Math.round(d.daily.temperature_2m_min[0])}° · 💧 ${d.daily.precipitation_probability_max[0] ?? 0} % · 💨 ${Math.round(c.wind_speed_10m)} km/h`))),
      h('div', { class: 'wx-next' }, next.map((i) => {
        const hw = wmo(d.hourly.weather_code[i], !!d.hourly.is_day[i]);
        return h('div', { title: hw.text }, h('span', {}, `${new Date(d.hourly.time[i]).getHours()} Uhr`), h('b', {}, hw.icon), h('span', {}, `${Math.round(d.hourly.temperature_2m[i])}°`));
      })),
      stale ? h('div', { class: 'wx-small', style: 'opacity:.8' }, 'Stand von vorhin (ohne Verbindung)') : '');
  };
  async function load(force = false) {
    const cached = read(LS_DATA);
    if (cached) render(cached.data, cached.place, false);
    if (!force && cached && Date.now() - cached.at < 20 * 60 * 1000) return;
    try {
      const place = await locate();
      const data = await fetchWeather(place);
      write(LS_DATA, { at: Date.now(), place, data });
      render(data, place, false);
    } catch {
      if (cached) render(cached.data, cached.place, true);
      else el.replaceChildren(h('span', { class: 'wx-load' }, 'Wetter gerade nicht erreichbar'));
    }
  }
  async function choosePlace() {
    const q = prompt('Ort für das Wetter (leer lassen = Standort des Geräts):', read(LS_PLACE)?.manual ? read(LS_PLACE).name : '');
    if (q === null) return;
    if (!q.trim()) {
      localStorage.removeItem(LS_PLACE);
      return load(true);
    }
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q.trim())}&count=1&language=de`);
      const j = await r.json();
      const g = j.results?.[0];
      if (!g) return alert('Ort nicht gefunden.');
      write(LS_PLACE, { lat: g.latitude, lon: g.longitude, name: g.name, manual: true });
      load(true);
    } catch {
      alert('Ort konnte nicht gesucht werden (keine Verbindung?).');
    }
  }
  load();
  return el;
}

const ENGINES = [
  ['google', 'Google', 'https://www.google.com/search?q='],
  ['ecosia', 'Ecosia', 'https://www.ecosia.org/search?q='],
  ['duckduckgo', 'DuckDuckGo', 'https://duckduckgo.com/?q='],
  ['bing', 'Bing', 'https://www.bing.com/search?q='],
  ['startpage', 'Startpage', 'https://www.startpage.com/sp/search?query='],
  ['qwant', 'Qwant', 'https://www.qwant.com/?q='],
  ['wikipedia', 'Wikipedia', 'https://de.wikipedia.org/w/index.php?search='],
  ['youtube', 'YouTube', 'https://www.youtube.com/results?search_query='],
];

export function webSearch(h) {
  let engine = 'google';
  try { engine = localStorage.getItem('heft-suchmaschine') || 'google'; } catch {}
  const sel = h('select', { 'aria-label': 'Suchmaschine', onchange: (e) => { try { localStorage.setItem('heft-suchmaschine', e.target.value); } catch {} input.placeholder = `Mit ${ENGINES.find((x) => x[0] === e.target.value)[1]} im Internet suchen …`; } },
    ENGINES.map(([k, l]) => h('option', { value: k, selected: k === engine }, l)));
  const input = h('input', { type: 'search', name: 'w', placeholder: `Mit ${(ENGINES.find((x) => x[0] === engine) || ENGINES[0])[1]} im Internet suchen …`, 'aria-label': 'Im Internet suchen', enterkeyhint: 'search', autocomplete: 'off' });
  const f = h('form', { class: 'websearch', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    const en = ENGINES.find((x) => x[0] === sel.value) || ENGINES[0];
    window.open(en[2] + encodeURIComponent(q), '_blank', 'noopener');
    input.value = '';
  } }, sel, input, h('button', { 'aria-label': 'Im Internet suchen' }, '↗'));
  return f;
}
