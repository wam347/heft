// Zentrale Einstellungen, alle über Umgebungsvariablen steuerbar.
const path = require('path');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'heft.sqlite'),
  PDF_DIR: path.join(DATA_DIR, 'pdf'),
  IMG_DIR: path.join(DATA_DIR, 'bilder'),
  FILE_DIR: path.join(DATA_DIR, 'dateien'),

  // Material-Repo: entweder eine git-URL (wird nach DATA_DIR/material geklont)
  // oder ein lokaler Ordner (MATERIAL_DIR), z. B. zum Testen.
  MATERIAL_REPO_URL: process.env.MATERIAL_REPO_URL || '',
  MATERIAL_BRANCH: process.env.MATERIAL_BRANCH || 'main',
  // Ohne Repo und ohne eigenen Ordner wird das mitgelieferte Beispielmaterial verwendet.
  MATERIAL_DIR: path.resolve(
    process.env.MATERIAL_DIR ||
      (process.env.MATERIAL_REPO_URL ? path.join(DATA_DIR, 'material') : path.join(__dirname, '..', 'beispiel-material'))
  ),
  // KI-Vorschlag für Freitexte (OpenAI-Schnittstelle, z. B. IONOS AI Model Hub); ohne KI_URL ausgeschaltet
  KI_URL: /^(aus|off|none)$/i.test(process.env.KI_URL || '') ? '' : (process.env.KI_URL || '').trim().replace(/\/+$/, ''),
  KI_KEY: (process.env.KI_KEY || '').trim(),
  KI_MODELL: (process.env.KI_MODELL || 'Qwen/Qwen3.5-9B').trim(),
  // Anfragen zugleich (alle zusammen) und Antworten je Schüler und Tag, die von selbst verglichen werden
  KI_GLEICHZEITIG: Math.max(1, Number(process.env.KI_GLEICHZEITIG) || 6),
  KI_MAX_TAG: Math.max(1, Number(process.env.KI_MAX_TAG) || 100),
  KI_TIMEOUT: Math.max(5, Number(process.env.KI_TIMEOUT) || 60),
  SYNC_INTERVAL_MIN: Number(process.env.SYNC_INTERVAL_MIN || 5),
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET || '',

  // Gotenberg wandelt PPTX/DOCX in PDF um.
  GOTENBERG_URL: process.env.GOTENBERG_URL || 'http://gotenberg:3000',

  // Lösungsfarbe für die Selbstkontrolle in PowerPoint (RGB hex)
  LOESUNGSFARBE: (process.env.LOESUNGSFARBE || 'FF0000').replace('#', '').toUpperCase(),
  // Öffentliche Adresse, unter der Webapps Ergebnisse zurückschicken (sonst aus der Anfrage ermittelt)
  PUBLIC_URL: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Gültigkeit der Webapp-Tokens in Stunden
  TOKEN_HOURS: Number(process.env.TOKEN_HOURS || 8),

  ADMIN_USER: process.env.ADMIN_USER || 'admin',
  // Startpasswort des Admins ist "lehrer" (nach dem ersten Login ändern)
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'lehrer',
  // Zentrale Anmeldung für Lehrkräfte über LLDAP; "aus" oder leer = nur lokale Konten
  LLDAP_URL: /^(aus|off|none)$/i.test(process.env.LLDAP_URL || '') ? '' : (process.env.LLDAP_URL || '').replace(/\/+$/, ''),
  LLDAP_GROUP: (process.env.LLDAP_GROUP || 'lehrer').trim(),
  LLDAP_ADMIN_GROUP: (process.env.LLDAP_ADMIN_GROUP || '').trim(),
  // Prüfkonto (Gruppe lldap_strict_readonly): gelöschte Schulkonten werden sofort abgemeldet
  LLDAP_CHECK_USER: (process.env.LLDAP_CHECK_USER || '').trim(),
  LLDAP_CHECK_PASSWORD: process.env.LLDAP_CHECK_PASSWORD || '',
  LLDAP_CHECK_SECONDS: Math.max(1, Number(process.env.LLDAP_CHECK_SECONDS) || 60),
  // Für „Passwort ändern“: LDAP-Port von LLDAP und Base-DN (wie im Repo wam347/login)
  LLDAP_LDAP_URL: (process.env.LLDAP_LDAP_URL || 'ldap://lldap:3890').trim(),
  LLDAP_BASE_DN: (process.env.LLDAP_BASE_DN || 'dc=schule,dc=lokal').trim(),
  // Klasse, in der alle Lehrkräfte automatisch Teilnehmende sind (gemeinsamer Lehrerbereich); "aus" = keine
  LEHRER_KLASSE: /^(aus|off|none)$/i.test(process.env.LEHRER_KLASSE || '') ? '' : (process.env.LEHRER_KLASSE || 'Lehrer').trim(),
  // Löschfrist: so viele Tage nach dem Verlassen der Schule zeigt das Heft dem Admin ein Konto zum Löschen
  LOESCHFRIST_TAGE: /^[1-9]\d{0,3}$/.test(process.env.LOESCHFRIST_TAGE || '') ? Number(process.env.LOESCHFRIST_TAGE) : 30,
  SESSION_DAYS: Number(process.env.SESSION_DAYS || 30),
  // Automatische Sicherung: Ordner und Uhrzeit (HH:MM); BACKUP_TIME=aus schaltet sie ab
  BACKUP_DIR: path.resolve(process.env.BACKUP_DIR || (DATA_DIR === '/data' ? '/backup' : path.join(DATA_DIR, 'backup'))),
  BACKUP_TIME: /^\d{1,2}:\d{2}$|^(aus|off|none)$/i.test(process.env.BACKUP_TIME || '') ? process.env.BACKUP_TIME : '02:30',
  AUDIO_DIR: path.join(DATA_DIR, 'audio'),
  // Absender für Benachrichtigungen (Web Push), z. B. mailto:it@schule.de
  PUSH_CONTACT: process.env.PUSH_CONTACT || 'mailto:admin@example.org',
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true',
};
