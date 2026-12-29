// Wetter für die Startseite. Der Server fragt Open-Meteo, nicht das Gerät: So erfährt der Dienst weder die Adresse des
// Schülergeräts noch dessen Standort. Ohne Angabe gilt Memmingen; einen anderen Ort wählt man von Hand.
const MEMMINGEN = { lat: 47.98, lon: 10.18, name: 'Memmingen' };
const FRISCH_MS = 20 * 60e3;
const cache = new Map(); // Adresse → { at, data }

async function holen(url, dauer) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < dauer) return hit.data;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Status ${r.status}`);
  const data = await r.json();
  cache.delete(url);
  cache.set(url, { at: Date.now(), data });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return data;
}

function register(api, auth) {
  api.get('/wetter', auth.requireUser, async (req, res) => {
    // auf zwei Stellen gerundet (etwa 1 km), damit gleiche Orte nur einmal gefragt werden
    const zahl = (v, max, sonst) => (v !== undefined && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= max ? Math.round(Number(v) * 100) / 100 : sonst);
    const lat = zahl(req.query.lat, 90, MEMMINGEN.lat);
    const lon = zahl(req.query.lon, 180, MEMMINGEN.lon);
    res.set('Cache-Control', 'private, no-store');
    try {
      res.json(await holen(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
          '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day' +
          '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
          '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=2&timezone=auto',
        FRISCH_MS
      ));
    } catch {
      res.status(502).json({ error: 'Wetter gerade nicht erreichbar.' });
    }
  });

  api.get('/wetter/ort', auth.requireUser, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (!q) return res.status(400).json({ error: 'Bitte einen Ort angeben.' });
    try {
      const g = (await holen(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=de`, 24 * 3600e3)).results?.[0];
      if (!g) return res.status(404).json({ error: 'Ort nicht gefunden.' });
      res.json({ lat: g.latitude, lon: g.longitude, name: g.name });
    } catch {
      res.status(502).json({ error: 'Ort konnte nicht gesucht werden.' });
    }
  });
}

module.exports = { register, MEMMINGEN };
