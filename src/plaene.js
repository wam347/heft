// Unterrichtsverteilungspläne 2026/2027: Lernfelder je Klasse und die Nummern der Themen darin.
// Startwerte, die Heft einmal je Klasse einträgt. Danach gilt nur, was im Reiter „Themen“ steht.
//
// spalten: [Überschrift, Lernfeld]
// nummern: Fach im Material → { Nummer im Ordner- oder Dateinamen: Nummer in dieser Klasse }.
//          Die zweite Stelle ist der Platz im Plan. Eine Themennummer gilt auch für die Blätter darin (2.10 → 2.3: 2.10.1 → 2.3.1).
// ziehtUm: Steht ein angekreuztes Thema noch in einem anderen Lernfeld als im Plan, zieht das Kreuz einmal mit um.
const PLAENE = [
  {
    klasse: /^IT10[a-z]?$/i,
    ergaenzen: true,
    spalten: [
      ['Betriebs- und Gesamtwirtschaftliche Prozesse', 'LF1 Das Unternehmen und die eigene Rolle im Betrieb beschreiben'],
      ['IT-Technik', 'LF2 Arbeitsplätze nach Kundenwunsch ausstatten'],
      ['IT-Technik', 'LF4 Schutzbedarfsanalyse im eigenen Arbeitsbereich durchführen'],
      ['IT-Systeme', 'LF3 Clients in Netzwerke einbinden'],
      ['Anwendungsentwicklung und Programmierung', 'LF5 Software zur Verwaltung von Daten anpassen'],
    ],
  },
  {
    klasse: /^TAI11[a-z]?$/i,
    spalten: [
      ['Betriebssysteme', 'LF1 Betriebssysteme und Hardware'],
      ['Betriebssysteme', 'LF2 Lokale Administration von Betriebssystemen'],
      ['Netzwerktechnik', 'LF3 Netzwerke planen und realisieren'],
      ['Computersysteme', 'LF4 Computersysteme bereitstellen'],
      ['Anwendungsentwicklung', 'LF5 Entwicklung von Anwendungen'],
      ['Anwendungsentwicklung', 'LF6 Datenbankanwendungen'],
      ['', 'Mathematik'], ['', 'Deutsch'], ['', 'Englisch'], ['', 'Religion/Ethik'], ['', 'Politik und Gesellschaft'],
    ],
    ziehtUm: true,
    nummern: {
      // 2.3 und 2.6 sowie 3.1, 3.2 und 3.9 stehen nicht im Plan: davor (3.0) oder dahinter einsortiert
      'Informatik/Betriebssysteme': { '2.1': '1.1', '2.2': '1.10', '2.3': '1.12', '2.4': '1.3', '2.5': '1.6', '2.6': '2.14', '2.7': '2.1', '2.8': '2.2', '2.9': '2.9', '2.10': '2.3', '2.11': '2.6', '2.12': '2.12' },
      'Informatik/IT-Technik': { '2.4': '4.3' },
      'Informatik/Netzwerktechnik': { '3.1': '3.0', '3.2': '3.0.1', '3.3': '3.7', '3.4': '3.1', '3.5': '3.9', '3.6': '3.10', '3.7': '3.4', '3.8': '3.12', '3.9': '3.13' },
    },
  },
  {
    klasse: /^TAI12[a-z]?$/i,
    ergaenzen: true,
    spalten: [
      ['Betriebssysteme', 'LF1 Betriebssysteme im Servereinsatz'],
      ['Betriebssysteme', 'LF2 Betriebssysteme von Mobilgeräten'],
      ['Betriebssysteme', 'LF3 Scripting von Betriebssystemen'],
      ['Netzwerktechnik', 'LF4 Netzwerke administrieren und erweitern'],
      ['Netzwerktechnik', 'LF5 Öffentliche Netze'],
      ['Computersysteme', 'LF6 IT-Sicherheit'],
      ['Computersysteme', 'LF7 Computersysteme warten'],
      ['Anwendungsentwicklung', 'LF8 Entwicklung komplexer Anwendungen'],
    ],
    nummern: {
      'Informatik/Betriebssysteme': { '2.5': '1.10', '2.7': '1.4', '2.9.3': '6.9.1', '2.9.6': '6.9.2', '2.10': '3.1', '2.10.5': '3.8.1' },
      'Informatik/Netzwerktechnik': { '3.3.3': '4.4.1', '3.4.4.3': '6.3.1', '3.5.2': '6.6.1', '3.6': '4.1', '3.8.1': '6.8.1', '3.8.2': '6.7.1', '3.8.3': '6.4.1', '3.9.1b': '6.2.1' },
    },
  },
];

module.exports = { planFor: (name) => PLAENE.find((p) => p.klasse.test(String(name).trim())) || null };
