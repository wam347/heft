// Gelöschte Schulkonten sofort abmelden: Das Heft fragt LLDAP jede Minute nach der Liste aller Konten.
// Dafür braucht es ein eigenes Konto in der LLDAP-Gruppe „lldap_strict_readonly“ (darf nur lesen).
// Wer in LLDAP fehlt oder als Lehrkraft nicht mehr in der Lehrergruppe ist, verliert alle Sitzungen.
// Ist LLDAP nicht erreichbar oder die Antwort unvollständig, bleibt alles, wie es ist.
const cfg = require('./config');
const db = require('./db');
const { listUsers } = require('./lldap');

db.addColumn('users', 'ldap_fehlt_seit', 'TEXT'); // in LLDAP gelöscht (für die Löschfrist)

const stand = { eingerichtet: !!(cfg.LLDAP_URL && cfg.LLDAP_CHECK_USER && cfg.LLDAP_CHECK_PASSWORD), zuletzt: null, fehler: null };
const klein = (s) => String(s).toLowerCase();

async function pruefen() {
  if (!stand.eingerichtet) return stand;
  try {
    const list = await listUsers(cfg.LLDAP_CHECK_USER, cfg.LLDAP_CHECK_PASSWORD);
    const da = new Map(list.map((u) => [klein(u.id), u.groups]));
    // Das eigene Konto muss dabei sein, sonst ist die Liste nicht vollständig
    if (!da.has(klein(cfg.LLDAP_CHECK_USER))) throw new Error('Die Kontenliste ist unvollständig. Ist das Prüfkonto in der Gruppe lldap_strict_readonly?');
    const { endSessions } = require('./auth');
    for (const u of db.prepare('SELECT id, username, role, ldap_fehlt_seit FROM users WHERE ldap = 1').all()) {
      const gruppen = da.get(klein(u.username));
      if (gruppen) {
        if (u.ldap_fehlt_seit) db.prepare('UPDATE users SET ldap_fehlt_seit = NULL WHERE id = ?').run(u.id);
        if (u.role !== 'student' && !gruppen.includes(cfg.LLDAP_GROUP)) endSessions(u.id);
      } else {
        if (!u.ldap_fehlt_seit) db.prepare("UPDATE users SET ldap_fehlt_seit = datetime('now') WHERE id = ?").run(u.id);
        endSessions(u.id);
      }
    }
    stand.zuletzt = new Date().toISOString();
    stand.fehler = null;
  } catch (e) {
    if (stand.fehler !== e.message) console.warn('LLDAP-Abgleich:', e.message);
    stand.fehler = e.message;
  }
  return stand;
}

function schedule() {
  if (!stand.eingerichtet) return;
  let laeuft = false;
  const tick = async () => {
    if (laeuft) return;
    laeuft = true;
    try { await pruefen(); } finally { laeuft = false; }
  };
  tick();
  setInterval(tick, cfg.LLDAP_CHECK_SECONDS * 1000).unref();
}

module.exports = { pruefen, schedule, stand };
