// Anmeldung über LLDAP (zentrale Benutzerverwaltung, Repo wam347/login).
// LLDAP prüft das Passwort und liefert die Gruppen des Nutzers mit.
const cfg = require('./config');

async function post(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

// Ergebnis: { ok: true, user, groups, name } | { ok: false, reason: 'denied' | 'offline' }
async function lldapLogin(username, password) {
  let r;
  try {
    r = await post(`${cfg.LLDAP_URL}/auth/simple/login`, { username, password });
  } catch (e) {
    console.warn('LLDAP nicht erreichbar:', e.message);
    return { ok: false, reason: 'offline' };
  }
  if (r.status >= 500) return { ok: false, reason: 'offline' };
  if (!r.ok) return { ok: false, reason: 'denied' };
  try {
    const { token } = await r.json();
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    let name = '';
    try {
      const g = await post(
        `${cfg.LLDAP_URL}/api/graphql`,
        { query: 'query($id:String!){user(userId:$id){displayName firstName lastName}}', variables: { id: claims.user } },
        { Authorization: `Bearer ${token}` }
      );
      const u = (await g.json())?.data?.user;
      name = (u?.displayName || [u?.firstName, u?.lastName].filter(Boolean).join(' ')).trim();
    } catch {
      /* Anzeigename darf fehlen */
    }
    return { ok: true, user: String(claims.user), groups: Array.isArray(claims.groups) ? claims.groups : [], name };
  } catch (e) {
    console.warn('LLDAP-Antwort unlesbar:', e.message);
    return { ok: false, reason: 'offline' };
  }
}

// Alle Konten mit Gruppen, gelesen mit dem Prüfkonto (siehe lldap-abgleich.js)
let readToken = null;
async function listUsers(username, password) {
  for (let again = 0; ; again++) {
    if (!readToken) {
      const l = await post(`${cfg.LLDAP_URL}/auth/simple/login`, { username, password });
      if (!l.ok) throw new Error(l.status >= 500 ? 'LLDAP ist nicht erreichbar.' : 'Das Prüfkonto wird von LLDAP abgelehnt (Name oder Passwort).');
      readToken = (await l.json()).token;
    }
    const r = await post(`${cfg.LLDAP_URL}/api/graphql`, { query: '{users{id groups{displayName}}}', variables: {} }, { Authorization: `Bearer ${readToken}` });
    if (r.status === 401 && !again) {
      readToken = null; // abgelaufen (nach einem Tag)
      continue;
    }
    const j = r.ok ? await r.json() : null;
    if (!Array.isArray(j?.data?.users) || j.errors?.length) {
      readToken = null;
      throw new Error('LLDAP liefert keine Kontenliste. Ist das Prüfkonto in der Gruppe lldap_strict_readonly?');
    }
    return j.data.users.map((u) => ({ id: String(u.id), groups: (u.groups || []).map((g) => g.displayName) }));
  }
}

module.exports = { lldapLogin, listUsers };
