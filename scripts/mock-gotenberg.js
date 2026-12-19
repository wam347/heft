// Nur für Tests: ahmt die Gotenberg-Schnittstelle /forms/libreoffice/convert mit einem lokalen LibreOffice nach.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

function start(port) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/forms/libreoffice/convert') {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
    const file = form.get('files');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gotenberg-'));
    const input = path.join(dir, file.name);
    fs.writeFileSync(input, Buffer.from(await file.arrayBuffer()));
    execFile('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', dir, input], { timeout: 120e3 }, (err) => {
      const out = input.replace(/\.[^.]+$/, '.pdf');
      if (err || !fs.existsSync(out)) {
        res.writeHead(500).end(String(err));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/pdf' }).end(fs.readFileSync(out));
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { start };
if (require.main === module) start(Number(process.argv[2] || 3001)).then(() => console.log('Mock-Gotenberg läuft'));
