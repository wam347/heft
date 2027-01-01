// Infoseite „Datenschutz“, auch ohne Anmeldung zu lesen. Der Link steht ganz unten auf jeder Seite (index.html, #fuss).
// Bei Änderungen an Fristen oder Diensten hier und in den Datenschutzhinweisen der Schule anpassen.
const TEXT = [
  ['Wer ist verantwortlich?', [
    'Die Johann-Bierwirth-Schule, Bodenseestraße 45, 87700 Memmingen.',
  ]],
  ['Was speichert JBS über dich?', [
    'Deinen Namen, deinen Benutzernamen und deine Klasse.',
    'Deine Blätter: Antworten, Zeichnungen, Bilder und eigene Seiten.',
    'Punkte, Korrekturen und Rückmeldungen von Lehrkräften, auch Sprachnachrichten.',
    'Wann du ein Blatt begonnen, geändert und abgegeben hast.',
    'Deine Lernkarten, Vokabeln, Aufgaben, Termine und Fragen.',
    'Bei Aufträgen: deine Gruppe, eure Doku und wer da war.',
    'Falls du bei Prüfungen mehr Zeit bekommst: wie viel mehr.',
  ]],
  ['Wofür braucht die Schule das?', [
    'Für den Unterricht: Du bearbeitest Blätter, und die Lehrkraft kann dir helfen und korrigieren.',
    'Grundlage sind Artikel 85 BayEUG und § 46 BaySchO mit Anlage 1.',
    'JBS schlägt Punkte vor. Über Noten entscheidet immer deine Lehrkraft.',
    'Es gibt keine Werbung. Die Daten werden nicht verkauft.',
  ]],
  ['Wer sieht deine Daten?', [
    'Du selbst.',
    'Die Lehrkräfte deiner Fächer. Klassenleitung, Fachbereichsleitung und Admin sehen alle Fächer.',
    'Klassenleitung, Fachbereichsleitung und Admin können auch eigene Seiten sehen, die du nicht geteilt hast.',
    'Lehrkräfte sehen live, welches Blatt und welche Seite du gerade offen hast.',
    'Lehrkräfte können im Gruppen-Chat mitlesen, solange die Nachrichten da sind.',
    'Den Zeitzuschlag bei Prüfungen sehen alle Lehrkräfte deiner Klasse.',
    'Deine Mitschüler sehen nur, was du teilst oder was ihr zusammen macht.',
    'Umfragen sind anonym. JBS speichert nur, wie oft eine Antwort gewählt wurde.',
    'Spielst du beim Live-Quiz mit, sieht die Klasse deinen Namen am Beamer. Dort stehen auch die Punkte der ersten fünf. Mitspielen ist freiwillig. JBS speichert davon nichts, und es zählt nicht für die Note.',
    'Bei der Kartenabfrage sieht niemand, von wem eine Karte ist, auch die Lehrkraft nicht. Nur wenn die Lehrkraft es vorher einstellt, steht dein Name auf der Karte. Das siehst du beim Schreiben.',
    'Die Zielscheibe ist anonym.',
    'Beim Lerntempoduett steht am Beamer, wer auf einen Partner wartet, wer gerade vergleicht und wer fertig ist. Beim Helfersystem stehen dort nur die Helfer. Wer Hilfe braucht, sehen nur mögliche Helfer und die Lehrkraft.',
    'Karten, Zielscheibe, Lerntempoduett und Helfersystem werden nicht gespeichert. Sie verschwinden nach dem Beenden, spätestens nach 12 Stunden.',
    '„Das habe ich verpasst“ siehst nur du. Du erfährst dort nicht, wer aus der Klasse ein Blatt bearbeitet hat.',
    'Lehrkräfte können ein Blatt mit deinem Lernstand drucken, zum Beispiel für ein Gespräch mit dir. Darauf stehen Punkte, Stärken, Lücken und offene Blätter.',
    'JBS zeigt dir und deinen Lehrkräften, welche Kompetenzen du erreicht hast. Dafür gelten feste Regeln, keine KI. Deine Lehrkraft kann eine Kompetenz bestätigen oder zurückstellen. Das Zertifikat könnt ihr beide drucken.',
    'Die Lehrkraft sieht, welche Aufgaben in der Klasse oft falsch sind. Namen stehen nicht dabei.',
    'Den Wochenrückblick siehst nur du.',
    'Die Klassen-Pizza zeigt, wie viele Blätter die ganze Klasse geschafft hat. Wer wie viel gemacht hat, steht dort nicht.',
  ]],
  ['Gehen Daten an andere?', [
    'Deine Blätter liegen auf dem Server von JBS.',
    'Benachrichtigungen sind freiwillig. Sie kommen über den Dienst deines Geräts, zum Beispiel von Apple oder Google. Der Inhalt ist auf dem Weg verschlüsselt. Du kannst sie unter „Konto“ ausschalten.',
    'Das Wetter holt der Server. Der Wetterdienst erfährt nichts über dich.',
    'Andere Lern-Apps, die du in JBS öffnest, bekommen deinen Vornamen, deine Klasse und eine Kennnummer. Außerdem sehen sie, ob du Schüler oder Lehrkraft bist.',
    'Übungen von LearningApps lädt dein Gerät direkt von learningapps.org. Die Seite erfährt deine IP-Adresse, setzt ein Cookie und nutzt die Dienste Matomo (Statistik) und Cloudflare. Deinen Namen und deine Klasse gibt JBS nicht weiter. Deine Punkte speichert JBS.',
    'H5P-Übungen laufen auf dem Server von JBS. Sie bekommen keine Daten über dich.',
    'In manchen H5P-Übungen gibt es ein Video von YouTube. Es lädt erst, wenn du auf „Video laden“ klickst. Dann erfährt Google die IP-Adresse deines Geräts und die Adresse von JBS. Deinen Namen und deine Klasse gibt JBS nicht weiter.',
    'Die Schule kann für Übungsblätter eine KI einschalten. Kontrollierst du ein Blatt oder gibst es ab, gehen dann die Aufgabe, die Musterlösung und deine getippten Freitexte an einen KI-Dienst. Dein Name und deine Klasse gehen nicht mit. Schreibe deshalb keine persönlichen Dinge in die Felder. Die KI vergleicht deinen Text mit der Lösung und gibt dir einen Hinweis. Sie kann sich irren und vergibt keine Punkte. Das Urteil deiner Lehrkraft geht vor. Bei Prüfungen gibt es keine KI.',
    'Öffnest du einen Link zu einer fremden Seite, gelten deren Regeln.',
  ]],
  ['Wie lange bleiben die Daten?', [
    'Verlässt du die Schule, löscht die Schule dein Konto nach 30 Tagen. Verlässt du sie im Sommer, kann es bis Anfang Oktober dauern.',
    'Prüfungen sichert die Lehrkraft als PDF und löscht sie dann in JBS. Leistungsnachweise muss die Schule zwei Jahre aufheben.',
    'Kommst du in eine andere Klasse oder ins nächste Schuljahr, behältst du deine Sachen aus der alten Klasse.',
    'Nachrichten im Gruppen-Chat werden nicht gespeichert. Sie verschwinden, wenn der Auftrag fertig ist, spätestens nach 12 Stunden.',
    'In Sicherungskopien bleiben gelöschte Daten noch rund sechs Monate.',
    'Auf deinem Gerät liegen Kopien, damit du offline arbeiten kannst. Meldest du dich ab, löscht JBS die Kopien. Nur was noch nicht übertragen ist, bleibt bis zur nächsten Anmeldung.',
  ]],
  ['Welche Rechte hast du?', [
    'Du kannst fragen, was über dich gespeichert ist.',
    'Du kannst falsche Daten berichtigen lassen.',
    'Du kannst verlangen, dass Daten gelöscht werden, wenn die Schule sie nicht mehr braucht.',
    'Fragen beantwortet der Datenschutzbeauftragte der Schule: Reimar Franke, datenschutz@jbs-mm.de.',
    'Du kannst dich auch beim Bayerischen Landesbeauftragten für den Datenschutz beschweren.',
  ]],
  ['Für Lehrkräfte', [
    'JBS speichert deinen Namen, deine Klassen und Fächer, deine Korrekturen, Rückmeldungen und Textbausteine. Deine Textbausteine siehst nur du.',
    'Ein Protokoll hält fest, wer Daten löscht, Sicherungen einspielt, Passwörter zurücksetzt oder Rechte ändert. Nur Admins sehen es. Einträge werden nach 90 Tagen gelöscht.',
  ]],
];

export function privacyView({ h, crumbs, $app, me }) {
  crumbs({ label: 'Datenschutz' });
  $app.replaceChildren(h('article', { class: 'card privacy' },
    h('h1', {}, 'Datenschutz in JBS'),
    h('p', {}, 'JBS ist das digitale Lernportfolio der Schule. Hier steht kurz, was mit deinen Daten passiert.'),
    TEXT.map(([t, items]) => [h('h2', {}, t), h('ul', {}, items.map((x) => h('li', {}, x)))]).flat(),
    h('p', {}, h('a', { href: 'https://www.datenschutz-bayern.de/', target: '_blank', rel: 'noopener' }, 'Landesbeauftragter für den Datenschutz in Bayern')),
    h('p', {}, h('a', { href: me ? '#/' : '#/login' }, me ? 'Zur Startseite' : 'Zur Anmeldung'))));
  window.scrollTo(0, 0);
}
