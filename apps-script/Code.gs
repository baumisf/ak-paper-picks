/**
 * Hans & Ich · AK Paper Picks Abstimmung – Backend (Google Apps Script)
 * D.A.F. Arbeitskreis Wissenschaft
 *
 * Dieses Skript gehört in ein Google Sheet (Erweiterungen → Apps Script).
 * Es speichert Stimmen, Paper-Vorschläge und Studienpartner-Gesuche im Sheet
 * und beantwortet die Anfragen der Abstimmungsseite (GitHub Pages).
 *
 * Tabellenblätter (legt "Einrichten" automatisch an):
 *   Einstellungen   – Runde, Frist, Seiten-URL, Export-Ordner-ID, Exportiert
 *   Mitglieder      – Name | E-Mail | Code | Rolle (Mitglied/Kernteam) | Link
 *   Stimmen         – Zeitstempel | Code | Name | Runde | A | B | C
 *   Vorschlaege     – Zeitstempel | Name | Runde | Kategorie | DOI/Link | Begründung
 *   Partnergesuche  – Zeitstempel | Name | Titel | Beschreibung | Gesucht | Ethikvotum | Start | Studienleitung | E-Mail
 *
 * Das Sheet selbst gehört NICHT in einen geteilten Ordner (es enthält alle persönlichen Codes).
 * Das Ergebnis wird als CSV in den Export-Ordner (DAF_AK_Wissenschaft) geschrieben.
 */

const TZ = 'Europe/Berlin';
const SHEETS = {
  Einstellungen: ['Schlüssel', 'Wert'],
  Mitglieder: ['Name', 'E-Mail', 'Code', 'Rolle', 'Link'],
  Stimmen: ['Zeitstempel', 'Code', 'Name', 'Runde', 'A', 'B', 'C'],
  Vorschlaege: ['Zeitstempel', 'Name', 'Runde', 'Kategorie', 'DOI/Link', 'Begründung'],
  Partnergesuche: ['Zeitstempel', 'Name', 'Titel', 'Beschreibung', 'Gesucht', 'Ethikvotum', 'Start', 'Studienleitung', 'E-Mail']
};
const NEED = 4;

// ---------------------------------------------------------------- Web-App
function doGet() {
  return json_({ ok: true, service: 'AK Paper Picks' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const req = JSON.parse(e.postData.contents);
    return json_(handle_(req));
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function handle_(req) {
  const m = member_(req.k);
  if (!m) return { ok: false, error: 'Ungültiger Link' };
  const st = settings_();
  switch (req.action) {
    case 'me':
      return { ok: true, name: m.name, role: m.role, round: st.round, deadline: st.deadlineIso, vote: vote_(m.code, st.round) };
    case 'vote': {
      if (req.round !== st.round) return { ok: false, error: 'Diese Runde ist nicht mehr aktiv' };
      if (st.closed) return { ok: false, error: 'Die Abstimmung ist beendet' };
      const ids = (req.ids || []).map(String);
      if (!ids.every(id => /^[ABC]\d{1,2}$/.test(id))) return { ok: false, error: 'Ungültige Auswahl' };
      for (const c of ['A', 'B', 'C']) {
        if (ids.filter(id => id[0] === c).length !== NEED) return { ok: false, error: 'Bitte je Kategorie genau ' + NEED + ' wählen' };
      }
      saveVote_(m, st.round, ids);
      return { ok: true };
    }
    case 'paper':
      if (!req.doi || !/^[ABC]$/.test(req.category || '')) return { ok: false, error: 'Bitte DOI und Kategorie angeben' };
      append_('Vorschlaege', [new Date(), m.name, st.round, req.category, clip_(req.doi, 300), clip_(req.reason, 500)]);
      return { ok: true };
    case 'partner':
      if (!req.title || !req.description || !req.email) return { ok: false, error: 'Bitte alle Pflichtfelder ausfüllen' };
      append_('Partnergesuche', [new Date(), m.name, clip_(req.title, 300), clip_(req.description, 2000), clip_(req.seeking, 500),
        clip_(req.ethics, 50), clip_(req.start, 50), clip_(req.lead, 300), clip_(req.email, 200)]);
      return { ok: true };
    case 'results':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      return Object.assign({ ok: true }, results_(st.round));
    default:
      return { ok: false, error: 'Unbekannte Aktion' };
  }
}

// ---------------------------------------------------------------- Daten
function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function rows_(name) {
  const sh = sheet_(name);
  const v = sh.getDataRange().getValues();
  return v.slice(1);
}

function append_(name, row) {
  sheet_(name).appendRow(row);
}

function clip_(s, n) {
  // verhindert Formel-Injektion und überlange Eingaben
  let t = String(s || '').slice(0, n);
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

function settings_() {
  const map = {};
  rows_('Einstellungen').forEach(r => { if (r[0]) map[String(r[0]).trim()] = r[1]; });
  const d = map['Frist'] instanceof Date ? map['Frist'] : new Date(map['Frist']);
  const deadlineIso = isNaN(d) ? '' : Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
  let closed = false;
  if (deadlineIso) {
    const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    closed = today > deadlineIso;
  }
  return { round: String(map['Runde'] || '').trim(), deadlineIso, closed, siteUrl: String(map['Seiten-URL'] || '').trim(), exportFolder: String(map['Export-Ordner-ID'] || '').trim(), exported: String(map['Exportiert'] || '').trim() };
}

function setSetting_(key, value) {
  const sh = sheet_('Einstellungen');
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][0]).trim() === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

function members_() {
  return rows_('Mitglieder').filter(r => r[0] && r[2]).map(r => ({
    name: String(r[0]).trim(), email: String(r[1]).trim(), code: String(r[2]).trim(),
    role: String(r[3]).trim() === 'Kernteam' ? 'Kernteam' : 'Mitglied'
  }));
}

function member_(code) {
  code = String(code || '').trim();
  if (code.length < 8) return null;
  return members_().find(m => m.code === code) || null;
}

function vote_(code, round) {
  const r = rows_('Stimmen').find(r => String(r[1]) === code && String(r[3]) === round);
  if (!r) return null;
  return [r[4], r[5], r[6]].join(',').split(',').map(s => s.trim()).filter(Boolean);
}

function saveVote_(m, round, ids) {
  const sh = sheet_('Stimmen');
  const v = sh.getDataRange().getValues();
  const row = [new Date(), m.code, m.name, round,
    ids.filter(i => i[0] === 'A').join(','), ids.filter(i => i[0] === 'B').join(','), ids.filter(i => i[0] === 'C').join(',')];
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][1]) === m.code && String(v[i][3]) === round) {
      sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return;
    }
  }
  sh.appendRow(row);
}

function results_(round) {
  const votes = rows_('Stimmen').filter(r => String(r[3]) === round);
  const counts = {};
  votes.forEach(r => [r[4], r[5], r[6]].join(',').split(',').map(s => s.trim()).filter(Boolean)
    .forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
  const voted = new Set(votes.map(r => String(r[1])));
  const ms = members_();
  return { voters: voted.size, members: ms.length, counts, open: ms.filter(m => !voted.has(m.code)).map(m => m.name) };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------- Menü & Verwaltung
function onOpen() {
  SpreadsheetApp.getUi().createMenu('AK Paper Picks')
    .addItem('1 · Einrichten', 'setup')
    .addItem('2 · Codes und Links erzeugen', 'generateCodes')
    .addItem('3 · Ergebnis jetzt exportieren', 'exportResults')
    .addToUi();
}

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.appendRow(SHEETS[name]);
      sh.getRange(1, 1, 1, SHEETS[name].length).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  const st = sheet_('Einstellungen');
  if (st.getLastRow() === 1) {
    st.appendRow(['Runde', 'Q1/2027']);
    st.appendRow(['Frist', '2026-12-18']);
    st.appendRow(['Seiten-URL', 'https://baumisf.github.io/ak-paper-picks/']);
    st.appendRow(['Export-Ordner-ID', '1YJiBP0WhuLHL-O0S1-BqzBztcWEggmVG']);
    st.appendRow(['Exportiert', '']);
  }
  const def = ss.getSheetByName('Tabellenblatt1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  // tägliche Prüfung: nach Fristende Ergebnis automatisch exportieren
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'autoExport')) {
    ScriptApp.newTrigger('autoExport').timeBased().everyDays(1).atHour(6).inTimezone(TZ).create();
  }
}

function generateCodes() {
  const sh = sheet_('Mitglieder');
  const v = sh.getDataRange().getValues();
  const url = settings_().siteUrl;
  for (let i = 1; i < v.length; i++) {
    if (!v[i][0]) continue;
    if (!String(v[i][2]).trim()) {
      sh.getRange(i + 1, 3).setValue('ak' + Utilities.getUuid().replace(/-/g, '').slice(0, 14));
    }
    if (!String(v[i][3]).trim()) sh.getRange(i + 1, 4).setValue('Mitglied');
  }
  const v2 = sh.getDataRange().getValues();
  for (let i = 1; i < v2.length; i++) {
    if (v2[i][0] && url) sh.getRange(i + 1, 5).setValue(url.replace(/\/?$/, '/') + '?k=' + v2[i][2]);
  }
}

function autoExport() {
  const st = settings_();
  if (st.closed && st.exported !== st.round) exportResults();
}

function exportResults() {
  const st = settings_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const folder = st.exportFolder ? DriveApp.getFolderById(st.exportFolder) : DriveApp.getFileById(ss.getId()).getParents().next();
  const safe = st.round.replace(/[^0-9A-Za-z]+/g, '-');
  const r = results_(st.round);
  const res = [['Runde', 'ID', 'Stimmen']].concat(Object.keys(r.counts).sort().map(id => [st.round, id, r.counts[id]]));
  res.push([]); res.push(['Abgestimmt', r.voters, 'von ' + r.members]); res.push(['Offen', r.open.join('; ')]);
  writeCsv_(folder, 'Paper Picks ' + safe + ' Ergebnis.csv', res);
  writeCsv_(folder, 'Paper Picks ' + safe + ' Vorschlaege.csv', [SHEETS.Vorschlaege].concat(rows_('Vorschlaege').filter(x => String(x[2]) === st.round)));
  writeCsv_(folder, 'Paper Picks ' + safe + ' Partnergesuche.csv', [SHEETS.Partnergesuche].concat(rows_('Partnergesuche')));
  setSetting_('Exportiert', st.round);
}

function writeCsv_(folder, name, rows) {
  const csv = rows.map(r => r.map(c => {
    const s = c instanceof Date ? Utilities.formatDate(c, TZ, 'yyyy-MM-dd HH:mm') : String(c == null ? '' : c);
    return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n');
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  folder.createFile(name, '﻿' + csv, MimeType.CSV);
}
