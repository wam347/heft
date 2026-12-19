// Passwort in LLDAP ändern: LDAP-Bind als der Benutzer, dann „Password Modify“ (RFC 3062).
// Ohne zusätzliche Pakete; spricht LDAP direkt über TCP (im Docker-Netz "login", unverschlüsselt intern).
const net = require('net');

const PASSWD_MODIFY_OID = '1.3.6.1.4.1.4203.1.11.1';

// ---- BER ----
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag, content) => Buffer.concat([Buffer.from([tag]), len(content.length), content]);
const str = (tag, s) => tlv(tag, Buffer.from(String(s), 'utf8'));
const int = (n) => tlv(0x02, Buffer.from([n]));
const seq = (...parts) => tlv(0x30, Buffer.concat(parts));
const msg = (id, op) => seq(int(id), op);

function bindRequest(id, dn, password) {
  return msg(id, tlv(0x60, Buffer.concat([int(3), str(0x04, dn), str(0x80, password)])));
}

function passwdModifyRequest(id, dn, oldPw, newPw) {
  const value = seq(str(0x80, dn), str(0x81, oldPw), str(0x82, newPw));
  return msg(id, tlv(0x77, Buffer.concat([str(0x80, PASSWD_MODIFY_OID), tlv(0x81, value)])));
}

const unbind = (id) => msg(id, Buffer.from([0x42, 0x00]));

// Eine vollständige LDAPMessage aus dem Puffer lesen → { id, tag, resultCode, message } oder null
function readMessage(buf) {
  if (buf.length < 2 || buf[0] !== 0x30) return null;
  const readLen = (b, i) => {
    const first = b[i];
    if (first < 0x80) return [first, i + 1];
    const n = first & 0x7f;
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 8) | b[i + 1 + k];
    return [v, i + 1 + n];
  };
  if (buf.length < 2) return null;
  const [total, start] = readLen(buf, 1);
  if (buf.length < start + total) return null;
  let i = start;
  // messageID
  const [idLen, idStart] = readLen(buf, i + 1);
  let id = 0;
  for (let k = 0; k < idLen; k++) id = (id << 8) | buf[idStart + k];
  i = idStart + idLen;
  const tag = buf[i];
  const [, opStart] = readLen(buf, i + 1);
  // resultCode ENUMERATED
  const [rcLen, rcStart] = readLen(buf, opStart + 1);
  const resultCode = buf[rcStart + rcLen - 1];
  let j = rcStart + rcLen;
  const [mdLen, mdStart] = readLen(buf, j + 1); // matchedDN
  j = mdStart + mdLen;
  const [dmLen, dmStart] = readLen(buf, j + 1); // diagnosticMessage
  const message = buf.subarray(dmStart, dmStart + dmLen).toString('utf8');
  return { id, tag, resultCode, message, size: start + total };
}

function changePassword({ url, baseDn, username, oldPassword, newPassword, timeoutMs = 8000 }) {
  const u = new URL(url);
  const dn = `uid=${username},ou=people,${baseDn}`;
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: u.hostname, port: Number(u.port || 389) });
    let buf = Buffer.alloc(0);
    let step = 'bind';
    const done = (err, val) => {
      clearTimeout(timer);
      try {
        sock.write(unbind(3));
      } catch {
        /* egal */
      }
      sock.destroy();
      err ? reject(err) : resolve(val);
    };
    const timer = setTimeout(() => done(new Error('LLDAP antwortet nicht.')), timeoutMs);
    sock.on('error', (e) => done(new Error(`LLDAP nicht erreichbar (${e.code || e.message}).`)));
    sock.on('connect', () => sock.write(bindRequest(1, dn, oldPassword)));
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const m = readMessage(buf);
        if (!m) return;
        buf = buf.subarray(m.size);
        if (step === 'bind' && m.tag === 0x61) {
          if (m.resultCode !== 0) return done(Object.assign(new Error('Das bisherige Passwort stimmt nicht.'), { code: 'wrong' }));
          step = 'modify';
          sock.write(passwdModifyRequest(2, dn, oldPassword, newPassword));
        } else if (step === 'modify' && m.tag === 0x78) {
          if (m.resultCode !== 0) return done(new Error(`LLDAP hat das neue Passwort abgelehnt${m.message ? `: ${m.message}` : ''}.`));
          return done(null, true);
        }
      }
    });
  });
}

module.exports = { changePassword, _ber: { bindRequest, passwdModifyRequest, readMessage, tlv, str, seq, int, msg } };
