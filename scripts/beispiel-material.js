// Erzeugt Beispiel-Arbeitsblätter im Ordner beispiel-material/ (zum Testen ohne eigenes Repo).
const fs = require('fs');
const path = require('path');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');

const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const OUT = path.join(__dirname, '..', 'beispiel-material');

async function sheet(file, title, tasks) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(path.join(FONT_DIR, 'DejaVuSans.ttf')), { subset: true });
  const bold = await doc.embedFont(fs.readFileSync(path.join(FONT_DIR, 'DejaVuSans-Bold.ttf')), { subset: true });
  const page = doc.addPage([595.28, 841.89]);
  const ink = rgb(0.1, 0.12, 0.16);
  const grey = rgb(0.75, 0.78, 0.82);
  page.drawRectangle({ x: 40, y: 780, width: 515, height: 36, color: rgb(0.18, 0.44, 0.86) });
  page.drawText('Arbeitsblatt', { x: 52, y: 793, size: 13, font: bold, color: rgb(1, 1, 1) });
  page.drawText('Name: ____________________   Datum: __________', { x: 250, y: 793, size: 10, font, color: rgb(1, 1, 1) });
  page.drawText(title, { x: 40, y: 745, size: 18, font: bold, color: ink });
  let y = 712;
  tasks.forEach((t, i) => {
    page.drawText(`${i + 1}. ${t.q}`, { x: 40, y, size: 11.5, font, color: ink });
    y -= 22;
    for (let l = 0; l < t.lines; l++) {
      page.drawLine({ start: { x: 56, y }, end: { x: 555, y }, thickness: 0.6, color: grey });
      y -= 24;
    }
    y -= 10;
  });
  page.drawText('Heft-Prototyp · Beispielmaterial', { x: 40, y: 30, size: 8, font, color: grey });
  const target = path.join(OUT, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, await doc.save());
  console.log('erstellt:', path.relative(process.cwd(), target));
}

(async () => {
  await sheet('TAI11/01_LF2 Betriebssysteme/01_Dateisysteme.pdf', 'Dateisysteme im Vergleich', [
    { q: 'Nenne drei Dateisysteme und je ein Betriebssystem, das sie nutzt.', lines: 3 },
    { q: 'Welche maximale Dateigröße erlaubt FAT32?', lines: 1 },
    { q: 'Warum eignet sich exFAT für USB-Sticks?', lines: 3 },
    { q: 'Erkläre den Begriff Journaling.', lines: 4 },
    { q: 'Externe Festplatte für Windows und macOS: Was empfiehlst du?', lines: 4 },
  ]);
  await sheet('TAI11/01_LF2 Betriebssysteme/02_Partitionierung.pdf', 'Partitionierung: MBR und GPT', [
    { q: 'Wie viele primäre Partitionen erlaubt MBR?', lines: 1 },
    { q: 'Nenne zwei Vorteile von GPT gegenüber MBR.', lines: 3 },
    { q: 'Zeichne eine Festplatte mit EFI-, System- und Datenpartition.', lines: 8 },
  ]);
  await sheet('TAI11/_Lehrer/Lösungen Dateisysteme.pdf', 'Lösungen: Dateisysteme im Vergleich', [
    { q: 'NTFS (Windows), APFS (macOS), ext4 (Linux)', lines: 0 },
    { q: '4 GiB minus 1 Byte', lines: 0 },
    { q: 'Wird von Windows, macOS und Linux gelesen, keine 4-GiB-Grenze', lines: 0 },
  ]);
})();
