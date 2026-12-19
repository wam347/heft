// Test für src/ldap-passwd.js gegen einen kleinen LDAP-Nachbau (prüft die BER-Kodierung wie ein echter Server)
const net = require('net');
const assert = require('assert');
const { changePassword } = require('../src/ldap-passwd');

function parse(buf, i = 0) {
  const tag = buf[i];
  let l = buf[i + 1];
  let p = i + 2;
  if (l & 0x80) {
    const n = l & 0x7f;
    l = 0;
    for (let k = 0; k < n; k++) l = (l << 8) | buf[p + k];
    p += n;
  }
  return { tag, start: p, end: p + l, value: buf.subarray(p, p + l) };
}
function children(node, buf) {
  const out = [];
  let i = node.start;
  while (i < node.end) {
    const c = parse(buf, i);
    out.push(c);
    i = c.end;
  }
  return out;
}
const enc = (tag, b) => Buffer.concat([Buffer.from([tag, b.length]), b]);
const result = (id, opTag, code, text = '') =>
  enc(0x30, Buffer.concat([enc(0x02, Buffer.from([id])), enc(opTag, Buffer.concat([enc(0x0a, Buffer.from([code])), enc(0x04, Buffer.alloc(0)), enc(0x04, Buffer.from(text))]))]));

let password = 'altesPasswort1';
const seen = [];
const server = net.createServer((sock) => {
  let bound = null;
  sock.on('data', (buf) => {
    let i = 0;
    while (i < buf.length) {
      const m = parse(buf, i);
      i = m.end;
      const [idN, op] = children(m, buf);
      const id = buf[idN.start];
      if (op.tag === 0x60) {
        const [ver, dn, auth] = children(op, buf);
        assert.equal(buf[ver.start], 3);
        assert.equal(auth.tag, 0x80);
        const ok = dn.value.toString() === 'uid=olena,ou=people,dc=schule,dc=lokal' && auth.value.toString() === password;
        bound = ok ? dn.value.toString() : null;
        sock.write(result(id, 0x61, ok ? 0 : 49, ok ? '' : 'Invalid credentials'));
      } else if (op.tag === 0x77) {
        const [name, val] = children(op, buf);
        assert.equal(name.value.toString(), '1.3.6.1.4.1.4203.1.11.1');
        const inner = parse(val.value, 0);
        const f = Object.fromEntries(children(inner, val.value).map((c) => [c.tag, c.value.toString()]));
        seen.push(f);
        assert.equal(f[0x80], bound);
        password = f[0x82];
        sock.write(result(id, 0x78, 0));
      } else if (op.tag === 0x42) sock.end();
    }
  });
});

server.listen(0, async () => {
  const url = `ldap://127.0.0.1:${server.address().port}`;
  const base = { url, baseDn: 'dc=schule,dc=lokal', username: 'olena' };
  await assert.rejects(changePassword({ ...base, oldPassword: 'falsch', newPassword: 'neuesPasswort2' }), /bisherige Passwort/);
  assert.equal(await changePassword({ ...base, oldPassword: 'altesPasswort1', newPassword: 'neuesPasswort2' }), true);
  assert.equal(password, 'neuesPasswort2');
  assert.equal(seen[0][0x81], 'altesPasswort1');
  await assert.rejects(changePassword({ ...base, url: 'ldap://127.0.0.1:1', oldPassword: 'a', newPassword: 'b' }), /nicht erreichbar/);
  console.log('✓ LDAP-Passwortänderung: Bind, Password Modify (RFC 3062), falsches Passwort, nicht erreichbar');
  server.close();
});
