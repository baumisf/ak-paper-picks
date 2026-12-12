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
 *                     | ID | Code | Runde | Status (aktiv/gelöscht) | Bestätigt (Runde) | Geändert am | Ansprechpartner
 *                     Ein Gesuch ist für alle sichtbar, solange es in dieser oder der Vorrunde bestätigt wurde.
 *                     Ab dem nächsten Quartal fragt die Seite die Einreichenden, ob es noch aktuell ist.
 *                     „Löschen“ setzt nur den Status – die Zeile bleibt fürs Archiv erhalten.
 *   Pruefung        – Kernteam-Check der Kandidaten (Markierung „raus“, Ersatz, Grund)
 *   Redaktion       – Newsletter-Entwurf: aktueller Text je Feld mit Version und letzter Änderung
 *   Kommentare      – Kommentare des Kernteams je Feld
 *   Freigaben       – Freigaben des Kernteams je Runde
 *   Kandidaten      – Stand der Kandidatenliste je Runde (schickt die Seite, wenn das Kernteam sie öffnet)
 *
 * Quartals-Archiv: Nach Fristende (und noch einmal, wenn die Phase auf „Fertig“ steht) legt der tägliche Auslöser
 *   „Paper Picks <Runde> Archiv“ als Google-Tabelle in <Export-Ordner>/Archiv an: Übersicht, Ergebnis mit Titeln,
 *   Kandidaten, anonyme Stimmzettel, Prüfung, Vorschläge, Studiengesuche, Newsletter-Entwurf. Keine Namen bei den Stimmen.
 *
 * Reihenfolge: Stimmen → bei Gleichstand Stimmen der Stichentscheid-Gruppe (3 Mitglieder je Quartal,
 *   Plan im Blatt „Stichentscheid“) → dann Rang der Vorauswahl.
 * Phasen (Einstellungen → Phase): Prüfung → Abstimmung → Redaktion → Fertig
 * Der Entwurf startet aus „Paper Picks <Runde> Entwurf.json“ im Export-Ordner (legt Claude dort ab).
 * Ein täglicher Auslöser (05 Uhr) exportiert Ergebnis, Einladungsliste (privat) und Entwurfsstand.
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
  Partnergesuche: ['Zeitstempel', 'Name', 'Titel', 'Beschreibung', 'Gesucht', 'Ethikvotum', 'Start', 'Studienleitung', 'E-Mail', 'ID', 'Code', 'Runde', 'Status', 'Bestätigt', 'Geändert am', 'Ansprechpartner'],
  Pruefung: ['Zeitstempel', 'Code', 'Name', 'Runde', 'ID', 'Markierung', 'Ersatz', 'Grund'],
  Redaktion: ['Runde', 'Feld', 'Text', 'Version', 'Geändert von', 'Geändert am'],
  Kommentare: ['Zeitstempel', 'Runde', 'Feld', 'Name', 'Text'],
  Freigaben: ['Zeitstempel', 'Runde', 'Code', 'Name'],
  Stichentscheid: ['Runde', 'Mitglied 1', 'Mitglied 2', 'Mitglied 3'],
  Kandidaten: ['Runde', 'ID', 'Nr', 'Kategorie', 'Liste', 'Titel', 'Zitation', 'Link', 'PMID', 'Design', 'Zitationen', 'MA-Score', 'Stand']
};
const CAT_NAMES = { A: 'Orthopädie', B: 'Traumatologie', C: 'Meistzitiert' };
// Jahresplan Stichentscheid-Gruppe (festgelegt von Sebastian, 10.12.2026): Kernteam je 2×, Christian 2×,
// Hans, Sabine, Natalia, Stefan je 1× → 7 eher Trauma / 5 eher Ortho; jede Gruppe gemischt. Gilt jedes Jahr wieder,
// solange im Blatt „Stichentscheid“ für ein Quartal nichts Neueres steht.
const TB_PLAN = [
  ['Q1/2027', 'Sebastian', 'Stefan', 'Christian'],
  ['Q2/2027', 'Sarah', 'Alex', 'Hans'],
  ['Q3/2027', 'Alex', 'Natalia', 'Sabine'],
  ['Q4/2027', 'Sebastian', 'Sarah', 'Christian']
];
const PHASES = ['Prüfung', 'Abstimmung', 'Redaktion', 'Fertig'];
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
      return { ok: true, name: m.name, role: m.role, round: st.round, deadline: st.deadlineIso, vote: vote_(m.code, st.round), phase: st.phase, need: st.need,
        tiebreak: tiebreakGroup_(st.round).some(x => x.code === m.code) };
    case 'vote': {
      if (req.round !== st.round) return { ok: false, error: 'Diese Runde ist nicht mehr aktiv' };
      if (st.closed) return { ok: false, error: 'Die Abstimmung ist beendet' };
      if (st.phase === 'Prüfung') return { ok: false, error: 'Die Abstimmung hat noch nicht begonnen' };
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
      partnerCols_();
      append_('Partnergesuche', [new Date(), m.name, clip_(req.title, 300), clip_(req.description, 2000), clip_(req.seeking, 500),
        clip_(req.ethics, 50), clip_(req.start, 50), clip_(req.lead, 300), clip_(req.email, 200),
        'g' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), m.code, st.round, 'aktiv', st.round, new Date(), clip_(req.contact || m.name, 200)]);
      return Object.assign({ ok: true }, partners_(m, st));
    case 'partners':
      return Object.assign({ ok: true }, partners_(m, st));
    case 'partneredit': {
      if (!req.title || !req.description || !req.email) return { ok: false, error: 'Bitte alle Pflichtfelder ausfüllen' };
      const ok = editPartner_(m, st, String(req.id || ''), req);
      if (!ok) return { ok: false, error: 'Dieses Gesuch gehört nicht zu deinem Link' };
      return Object.assign({ ok: true }, partners_(m, st));
    }
    case 'kandidaten':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      return { ok: true, changed: saveKandidaten_(st, req.data || {}) };
    case 'partnerkeep':
    case 'partnerdelete': {
      const ok = setPartnerStatus_(m, st, String(req.id || ''), req.action === 'partnerkeep');
      if (!ok) return { ok: false, error: 'Dieses Gesuch gehört nicht zu deinem Link' };
      return Object.assign({ ok: true }, partners_(m, st));
    }
    case 'results':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      {
        const r = results_(st.round);
        // Verblindung: Während der laufenden Abstimmung sieht auch das Kernteam keine Stimmenzahlen,
        // nur wer schon abgestimmt hat. Die Rangliste erscheint nach Fristende bzw. ab der Redaktion.
        const blind = st.phase === 'Abstimmung' && !st.closed;
        if (blind) { r.counts = {}; r.tb = {}; r.blind = true; }
        return Object.assign({ ok: true }, r, { participation: participation_(st) });
      }
    case 'checks':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      return Object.assign({ ok: true, phase: st.phase }, checksFor_(m, st));
    case 'checkdone':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      if (st.phase !== 'Prüfung') return { ok: false, error: 'Die Prüfung ist abgeschlossen' };
      saveCheck_(m, st.round, DONE_ID, 'fertig', '', '');
      return Object.assign({ ok: true, phase: st.phase }, checksFor_(m, st));
    case 'check': {
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      if (st.phase !== 'Prüfung') return { ok: false, error: 'Die Prüfung ist abgeschlossen' };
      if (checkDone_(m, st.round)) return { ok: false, error: 'Deine Prüfung ist bereits abgeschlossen' };
      const id = String(req.id || '');
      if (!/^[ABC]\d{1,2}$/.test(id)) return { ok: false, error: 'Ungültiges Paper' };
      const mark = req.mark === 'raus' ? 'raus' : '';
      const repl = /^[ABC]\d{1,2}$/.test(String(req.replacement || '')) ? String(req.replacement) : '';
      saveCheck_(m, st.round, id, mark, repl, clip_(req.reason, 300));
      return Object.assign({ ok: true, phase: st.phase }, checksFor_(m, st));
    }
    case 'draft':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      return Object.assign({ ok: true }, draft_(st));
    case 'save': {
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      if (st.phase !== 'Redaktion') return { ok: false, error: 'Der Entwurf ist nicht zur Bearbeitung freigeschaltet' };
      const d = draft_(st);
      if (d.locked) return { ok: false, error: 'Der Entwurf ist freigegeben und gesperrt' };
      const key = String(req.key || '');
      const f = d.fields.find(x => x.key === key);
      if (!f) return { ok: false, error: 'Unbekanntes Feld' };
      if (Number(req.version) !== f.version) return { ok: false, conflict: true, error: 'Inzwischen von ' + (f.by || 'jemand anderem') + ' geändert', current: f };
      const text = clip_(req.text, 4000);
      saveField_(st.round, key, text, f.version + 1, m.name);
      const reset = d.approvals.length > 0;
      if (reset) clearApprovals_(st.round);
      return { ok: true, version: f.version + 1, by: m.name, at: stamp_(new Date()), approvalsReset: reset };
    }
    case 'comment':
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      if (!req.text) return { ok: false, error: 'Bitte Text eingeben' };
      append_('Kommentare', [new Date(), st.round, String(req.key || ''), m.name, clip_(req.text, 1000)]);
      return Object.assign({ ok: true }, draft_(st));
    case 'approve': {
      if (m.role !== 'Kernteam') return { ok: false, error: 'Nur für das Kernteam' };
      if (st.phase !== 'Redaktion') return { ok: false, error: 'Der Entwurf ist nicht zur Freigabe freigeschaltet' };
      setApproval_(m, st.round, !!req.on);
      return Object.assign({ ok: true }, draft_(st));
    }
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
  const phase = PHASES.indexOf(String(map['Phase'] || '').trim()) >= 0 ? String(map['Phase']).trim() : 'Abstimmung';
  const need = Math.max(1, Number(map['Freigaben nötig']) || 2);
  return { round: String(map['Runde'] || '').trim(), deadlineIso, closed, phase, need, siteUrl: String(map['Seiten-URL'] || '').trim(), exportFolder: String(map['Export-Ordner-ID'] || '').trim(), privateFolder: String(map['Privat-Ordner-ID'] || '').trim(), exported: String(map['Exportiert'] || '').trim() };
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
  // Stichentscheid: Stimmen der rotierenden Dreiergruppe dieser Runde
  const grp = tiebreakGroup_(round, ms), gcodes = new Set(grp.map(m => m.code));
  const tb = {};
  votes.filter(r => gcodes.has(String(r[1]))).forEach(r => [r[4], r[5], r[6]].join(',').split(',').map(s => s.trim()).filter(Boolean)
    .forEach(id => { tb[id] = (tb[id] || 0) + 1; }));
  return { voters: voted.size, members: ms.length, counts, tb, group: grp.map(m => m.name), open: ms.filter(m => !voted.has(m.code)).map(m => m.name) };
}

// Stichentscheid-Gruppe: 3 Mitglieder je Runde laut Blatt „Stichentscheid“ (Runde | Mitglied 1–3).
// Fehlt die Runde, gilt die neueste Zeile desselben Quartals (Q1–Q4) – der Jahresplan wiederholt sich.
// Namen dürfen abgekürzt sein (Vorname reicht), sie werden mit dem Blatt „Mitglieder“ abgeglichen.
function tiebreakGroup_(round, ms) {
  ms = ms || members_();
  const q = String(round).match(/Q(\d)\/(\d{4})/);
  if (!q || !ms.length) return [];
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Stichentscheid');
  const rows = (sh ? rows_('Stichentscheid') : TB_PLAN).filter(r => String(r[0]).trim());
  let row = rows.find(r => String(r[0]).trim() === round);
  if (!row) {
    const same = rows.filter(r => String(r[0]).trim().startsWith('Q' + q[1] + '/')).sort((a, b) => roundCmp_(a[0], b[0]));
    row = same[same.length - 1];
  }
  if (!row) return [];
  const norm = s => String(s).trim().toLowerCase();
  return row.slice(1, 4).map(n => norm(n)).filter(Boolean)
    .map(n => ms.find(m => norm(m.name) === n) || ms.find(m => norm(m.name).startsWith(n + ' ')) || ms.find(m => norm(m.name).startsWith(n)))
    .filter(Boolean);
}

// ---------------------------------------------------------------- Beteiligung
function participation_(st) {
  const votes = rows_('Stimmen');
  const rounds = [];
  votes.forEach(r => { const x = String(r[3]); if (x && rounds.indexOf(x) < 0) rounds.push(x); });
  if (st.round && rounds.indexOf(st.round) < 0) rounds.push(st.round);
  rounds.sort(roundCmp_);
  // gezählt werden abgeschlossene Runden; die laufende nur, wenn ihre Frist vorbei ist
  const counted = rounds.filter(x => x !== st.round || st.closed);
  return members_().map(m => {
    const did = counted.filter(x => votes.some(r => String(r[1]) === m.code && String(r[3]) === x));
    const last2 = counted.slice(-2);
    return { name: m.name, role: m.role, voted: did.length, of: counted.length,
      current: votes.some(r => String(r[1]) === m.code && String(r[3]) === st.round),
      missedLast2: last2.length === 2 && last2.every(x => did.indexOf(x) < 0) };
  });
}

function roundCmp_(a, b) {
  const p = s => { const m = String(s).match(/Q(\d)\/(\d{4})/); return m ? Number(m[2]) * 10 + Number(m[1]) : 0; };
  return p(a) - p(b);
}

// ---------------------------------------------------------------- Studienpartner-Gesuche
const PG = { ts: 0, name: 1, title: 2, desc: 3, seek: 4, eth: 5, start: 6, lead: 7, mail: 8, id: 9, code: 10, round: 11, status: 12, conf: 13, changed: 14, contact: 15 };

function prevRound_(round) {
  const mm = String(round).match(/Q([1-4])\/(\d{4})/);
  if (!mm) return '';
  const q = Number(mm[1]), y = Number(mm[2]);
  return q === 1 ? 'Q4/' + (y - 1) : 'Q' + (q - 1) + '/' + y;
}

// ergänzt fehlende Spalten und füllt ältere Zeilen (ID, Code über den Namen, Runde, Status) einmalig auf
function partnerCols_() {
  const sh = sheet_('Partnergesuche');
  const head = SHEETS.Partnergesuche;
  if (sh.getLastColumn() < head.length || String(sh.getRange(1, head.length).getValue()) !== head[head.length - 1]) {
    sh.getRange(1, 1, 1, head.length).setValues([head]);
  }
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const v = sh.getRange(2, 1, n, head.length).getValues();
  const ms = members_(), round = settings_().round;
  let dirty = false;
  v.forEach(r => {
    if (!r[PG.title] && !r[PG.name]) return;
    if (!String(r[PG.id]).trim()) { r[PG.id] = 'g' + Utilities.getUuid().replace(/-/g, '').slice(0, 10); dirty = true; }
    if (!String(r[PG.code]).trim()) { const m = ms.find(x => x.name === String(r[PG.name]).trim()); if (m) { r[PG.code] = m.code; dirty = true; } }
    if (!String(r[PG.round]).trim()) { r[PG.round] = round; dirty = true; }
    if (!String(r[PG.status]).trim()) { r[PG.status] = 'aktiv'; dirty = true; }
    if (!String(r[PG.conf]).trim()) { r[PG.conf] = r[PG.round]; dirty = true; }
    if (!String(r[PG.contact]).trim()) { r[PG.contact] = r[PG.name]; dirty = true; }
  });
  if (dirty) sh.getRange(2, 1, n, head.length).setValues(v);
}

function partners_(m, st) {
  partnerCols_();
  const prev = prevRound_(st.round);
  const day = d => d instanceof Date ? Utilities.formatDate(d, TZ, 'dd.MM.yyyy') : String(d || '');
  const all = rows_('Partnergesuche').filter(r => r[PG.title] && String(r[PG.status]).trim() !== 'gelöscht').map(r => {
    const conf = String(r[PG.conf]).trim();
    return {
      id: String(r[PG.id]), title: String(r[PG.title]), description: String(r[PG.desc]), seeking: String(r[PG.seek]),
      ethics: String(r[PG.eth]), start: String(r[PG.start]), lead: String(r[PG.lead]), email: String(r[PG.mail]),
      name: String(r[PG.name]), contact: String(r[PG.contact] || r[PG.name]), since: day(r[PG.ts]), confirmed: conf,
      visible: conf === st.round || conf === prev,
      mine: String(r[PG.code]) === m.code
    };
  });
  const active = all.filter(g => g.visible).map(g => Object.assign({}, g, { mine: undefined }));
  const mine = all.filter(g => g.mine).map(g => Object.assign({}, g, { needsConfirm: g.confirmed !== st.round }));
  return { round: st.round, active: active, mine: mine };
}

function editPartner_(m, st, id, req) {
  partnerCols_();
  const sh = sheet_('Partnergesuche');
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][PG.id]) === id && String(v[i][PG.code]) === m.code) {
      sh.getRange(i + 1, PG.title + 1, 1, 7).setValues([[clip_(req.title, 300), clip_(req.description, 2000), clip_(req.seeking, 500),
        clip_(req.ethics, 50), clip_(req.start, 50), clip_(req.lead, 300), clip_(req.email, 200)]]);
      sh.getRange(i + 1, PG.status + 1, 1, 4).setValues([['aktiv', st.round, new Date(), clip_(req.contact || m.name, 200)]]);
      return true;
    }
  }
  return false;
}

function setPartnerStatus_(m, st, id, keep) {
  partnerCols_();
  const sh = sheet_('Partnergesuche');
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][PG.id]) === id && String(v[i][PG.code]) === m.code) {
      if (keep) sh.getRange(i + 1, PG.status + 1, 1, 3).setValues([['aktiv', st.round, new Date()]]);
      else { sh.getRange(i + 1, PG.status + 1).setValue('gelöscht'); sh.getRange(i + 1, PG.changed + 1).setValue(new Date()); }
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- Kandidaten-Stand und Quartals-Archiv
function ensureSheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(SHEETS[name]);
    sh.getRange(1, 1, 1, SHEETS[name].length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// speichert die Kandidatenliste der laufenden Runde (nur wenn sie sich geändert hat)
function saveKandidaten_(st, data) {
  const meta = data.meta || {};
  if (String(meta.round || '') !== st.round) return false;
  const clean = p => ({ id: String(p.id || ''), cat: String(p.cat || ''), title: clip_(p.title, 500), cite: clip_(p.cite, 300), link: clip_(p.link, 300),
    pmid: clip_(p.pmid, 20), design: clip_(p.design, 500), cites: p.cites == null ? '' : clip_(p.cites, 20), ma: p.ma == null ? '' : clip_(p.ma, 100) });
  const lists = [['Abstimmung', (data.papers || []).map(clean)], ['Warteliste', (data.warteliste || []).map(clean)]];
  if (!lists[0][1].length || !lists[0][1].every(p => /^[ABC]\d{1,2}$/.test(p.id))) return false;
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(lists)));
  const key = st.round + '|' + hash;
  if (String(settings_raw_()['Kandidaten-Stand'] || '') === key) return false;
  const sh = ensureSheet_('Kandidaten');
  const keep = rows_('Kandidaten').filter(r => String(r[0]) !== st.round);
  const now = new Date(), out = [];
  lists.forEach(([liste, arr]) => ['A', 'B', 'C'].forEach(c => arr.filter(p => p.cat === c).forEach((p, i) =>
    out.push([st.round, p.id, i + 1, CAT_NAMES[c], liste, p.title, p.cite, p.link, p.pmid, p.design, p.cites, p.ma, now]))));
  const all = keep.concat(out), w = SHEETS.Kandidaten.length;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, w).clearContent();
  if (all.length) sh.getRange(2, 1, all.length, w).setValues(all.map(r => r.slice(0, w)));
  setSetting_('Kandidaten-Stand', key);
  return true;
}

// Rangliste je Kategorie: Stimmen → Stichentscheid-Gruppe → Rang der Vorauswahl
function ranking_(round) {
  const r = results_(round);
  const cand = rows_('Kandidaten').filter(x => String(x[0]) === round && String(x[4]) === 'Abstimmung');
  const out = {};
  ['A', 'B', 'C'].forEach(c => {
    const list = cand.filter(x => String(x[1])[0] === c).map(x => ({ id: String(x[1]), nr: Number(x[2]), title: String(x[5]), cite: String(x[6]), link: String(x[7]),
      v: r.counts[String(x[1])] || 0, t: r.tb[String(x[1])] || 0 }));
    Object.keys(r.counts).filter(id => id[0] === c && !list.some(p => p.id === id))
      .forEach(id => list.push({ id: id, nr: 99, title: '', cite: '', link: '', v: r.counts[id] || 0, t: r.tb[id] || 0 }));
    list.sort((a, b) => b.v - a.v || b.t - a.t || a.nr - b.nr);
    out[c] = list;
  });
  return { r: r, cats: out, hasCand: cand.length > 0 };
}

function buildArchive_(st, stage) {
  const root = DriveApp.getFolderById(st.exportFolder);
  const it = root.getFoldersByName('Archiv');
  const folder = it.hasNext() ? it.next() : root.createFolder('Archiv');
  const name = 'Paper Picks ' + st.round.replace(/[^0-9A-Za-z]+/g, '-') + ' Archiv';
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  const ss = SpreadsheetApp.create(name);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  const tab = (title, head, rows, first) => {
    const sh = first ? ss.getSheets()[0].setName(title) : ss.insertSheet(title);
    const data = [head].concat(rows.length ? rows : [head.map((_, i) => i ? '' : '–')]);
    const w = head.length;
    sh.getRange(1, 1, data.length, w).setValues(data.map(r => { const x = r.slice(0, w); while (x.length < w) x.push(''); return x.map(c => c == null ? '' : c); }));
    sh.getRange(1, 1, 1, w).setFontWeight('bold'); sh.setFrozenRows(1);
    sh.autoResizeColumns(1, w);
    for (let c = 1; c <= w; c++) if (sh.getColumnWidth(c) > 420) { sh.setColumnWidth(c, 420); sh.getRange(1, c, data.length, 1).setWrap(true); }
    return sh;
  };
  const rk = ranking_(st.round), r = rk.r;
  // Verblindung: Solange die Abstimmung läuft, enthält das Archiv keine Stimmen (der Ordner ist geteilt).
  const blind = st.phase === 'Abstimmung' && !st.closed;
  // Übersicht
  tab('Übersicht', ['Angabe', 'Wert'], [
    ['Runde', st.round], ['Frist', st.deadlineIso], ['Phase beim Erstellen', st.phase], ['Stand', stage === 'Fertig' ? 'Endstand (Phase Fertig)' : stage === 'Frist' ? 'nach Fristende' : 'Zwischenstand (manuell erstellt)'],
    ['Abgestimmt', r.voters + ' von ' + r.members], ['Stichentscheid-Gruppe', r.group.join('; ')],
    ['Erstellt am', stamp_(new Date())],
    ['Hinweis', 'Stimmen sind anonym (keine Namen). Vollständige Rohdaten: Google-Tabelle „Hans & Ich · AK Paper Picks Abstimmung (Daten)“ (nur Sebastian).'],
    ['Kandidatenliste', rk.hasCand ? 'enthalten' : 'fehlt – Seite einmal als Kernteam öffnen und Archiv neu erstellen']
  ], true);
  // Ergebnis
  const res = [];
  if (blind) res.push(['Verblindet', 'Stimmen erscheinen erst nach Fristende (' + st.deadlineIso + ').']);
  else ['A', 'B', 'C'].forEach(c => rk.cats[c].forEach((p, i) => res.push([CAT_NAMES[c], i + 1, i < NEED ? 'ja' : '', p.nr === 99 ? '' : p.nr, p.id, p.title, p.cite, p.link, p.v, p.t])));
  tab('Ergebnis', ['Kategorie', 'Platz', 'Paper Pick', 'Nr', 'ID', 'Titel', 'Zitation', 'Link', 'Stimmen', 'Stimmen Stichentscheid-Gruppe'], res);
  // Kandidaten
  tab('Kandidaten', SHEETS.Kandidaten.slice(1, 12), rows_('Kandidaten').filter(x => String(x[0]) === st.round).map(x => x.slice(1, 12)));
  // anonyme Stimmzettel (sortiert, damit die Reihenfolge nichts verrät)
  const ballots = blind ? [['Verblindet bis Fristende']] : rows_('Stimmen').filter(x => String(x[3]) === st.round).map(x => [String(x[4]), String(x[5]), String(x[6])])
    .sort((a, b) => a.join('|').localeCompare(b.join('|'))).map((b, i) => ['Stimmzettel ' + (i + 1)].concat(b));
  tab('Stimmzettel anonym', ['Stimmzettel', 'Orthopädie', 'Traumatologie', 'Meistzitiert'], ballots);
  // Prüfung
  const title = id => { const k = rows_('Kandidaten').find(x => String(x[0]) === st.round && String(x[1]) === id); return k ? String(k[5]) : ''; };
  tab('Prüfung Kernteam', ['Name', 'ID', 'Titel', 'Markierung', 'Ersatz', 'Grund', 'Zeitpunkt'],
    rows_('Pruefung').filter(x => String(x[3]) === st.round && String(x[4]) !== DONE_ID).map(x => [x[2], x[4], title(String(x[4])), x[5], x[6], x[7], stamp_(x[0])]));
  // Vorschläge
  tab('Paper-Vorschläge', ['Zeitpunkt', 'Name', 'Kategorie', 'DOI/Link', 'Begründung'],
    rows_('Vorschlaege').filter(x => String(x[2]) === st.round).map(x => [stamp_(x[0]), x[1], CAT_NAMES[String(x[3])] || x[3], x[4], x[5]]));
  // Studiengesuche (ohne Codes)
  partnerCols_();
  tab('Studiengesuche', ['Eingereicht', 'Eingereicht von', 'Ansprechpartner/in', 'Titel', 'Beschreibung', 'Gesucht', 'Ethikvotum', 'Start', 'Studienleitung', 'E-Mail', 'Runde', 'Status', 'Bestätigt für', 'Geändert am'],
    rows_('Partnergesuche').filter(x => x[PG.title]).map(x => [stamp_(x[PG.ts]), x[PG.name], x[PG.contact], x[PG.title], x[PG.desc], x[PG.seek], x[PG.eth], x[PG.start], x[PG.lead], x[PG.mail], x[PG.round], x[PG.status], x[PG.conf], stamp_(x[PG.changed])]));
  // Newsletter-Entwurf
  tab('Newsletter-Entwurf', ['Feld', 'Text', 'Version', 'Geändert von', 'Geändert am'],
    rows_('Redaktion').filter(x => String(x[0]) === st.round).map(x => [x[1], x[2], x[3], x[4], stamp_(x[5])]));
  tab('Kommentare und Freigaben', ['Art', 'Zeitpunkt', 'Feld', 'Name', 'Text'],
    rows_('Kommentare').filter(x => String(x[1]) === st.round).map(x => ['Kommentar', stamp_(x[0]), x[2], x[3], x[4]])
      .concat(rows_('Freigaben').filter(x => String(x[1]) === st.round).map(x => ['Freigabe', stamp_(x[0]), '', x[3], ''])));
  if (stage === 'Frist' || stage === 'Fertig') setSetting_('Archiv', st.round + ':' + stage);
  return ss.getUrl();
}

// manuell (Menü): erstellt/ersetzt das Archiv mit dem aktuellen Stand; der automatische Lauf nach Fristende kommt trotzdem
function archiveNow() {
  buildArchive_(settings_(), 'manuell');
}

// ---------------------------------------------------------------- Kernteam-Prüfung
const DONE_ID = '_fertig';
function checks_(round) {
  return rows_('Pruefung').filter(r => String(r[3]) === round && String(r[4]) !== DONE_ID)
    .map(r => ({ name: String(r[2]), id: String(r[4]), mark: String(r[5]), replacement: String(r[6]), reason: String(r[7]) }));
}

function checkDone_(m, round) {
  return rows_('Pruefung').some(r => String(r[3]) === round && String(r[4]) === DONE_ID && String(r[1]) === m.code);
}

// Verblindete Prüfung: Solange die Prüfung läuft, sieht jede/r nur die eigenen Markierungen –
// die der anderen erst nach „Prüfung abschließen“. Danach sind die eigenen Markierungen gesperrt.
function checksFor_(m, st) {
  const all = checks_(st.round);
  const done = checkDone_(m, st.round);
  const doneNames = rows_('Pruefung').filter(r => String(r[3]) === st.round && String(r[4]) === DONE_ID).map(r => String(r[2]));
  const open = st.phase === 'Prüfung' && !done;
  return { marks: open ? all.filter(x => x.name === m.name) : all, done, doneNames, blind: open };
}

function saveCheck_(m, round, id, mark, repl, reason) {
  const sh = sheet_('Pruefung');
  const v = sh.getDataRange().getValues();
  const row = [new Date(), m.code, m.name, round, id, mark, repl, reason];
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][1]) === m.code && String(v[i][3]) === round && String(v[i][4]) === id) {
      sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return;
    }
  }
  sh.appendRow(row);
}

// ---------------------------------------------------------------- Redaktion
function stamp_(d) {
  return d instanceof Date ? Utilities.formatDate(d, TZ, 'dd.MM.yyyy HH:mm') : String(d || '');
}

function seed_(st) {
  const name = 'Paper Picks ' + st.round.replace(/[^0-9A-Za-z]+/g, '-') + ' Entwurf.json';
  const cache = CacheService.getScriptCache();
  const hit = cache.get('seed:' + name);
  if (hit) return JSON.parse(hit);
  let seed = { title: '', fields: [] };
  try {
    const folder = DriveApp.getFolderById(st.exportFolder);
    const it = folder.getFilesByName(name);
    if (it.hasNext()) seed = JSON.parse(it.next().getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/, ''));
  } catch (e) {}
  try { cache.put('seed:' + name, JSON.stringify(seed), 300); } catch (e) {}
  return seed;
}

function draft_(st) {
  const seed = seed_(st);
  const saved = {};
  rows_('Redaktion').filter(r => String(r[0]) === st.round).forEach(r => {
    saved[String(r[1])] = { text: String(r[2]), version: Number(r[3]) || 0, by: String(r[4]), at: stamp_(r[5]) };
  });
  const fields = (seed.fields || []).map(f => {
    const s = saved[f.key];
    return { key: f.key, group: f.group || '', label: f.label || f.key, hint: f.hint || '', link: f.link || '', rows: f.rows || 3,
      text: s ? s.text : (f.text || ''), version: s ? s.version : 0, by: s ? s.by : '', at: s ? s.at : '' };
  });
  const comments = rows_('Kommentare').filter(r => String(r[1]) === st.round)
    .map(r => ({ key: String(r[2]), name: String(r[3]), text: String(r[4]), at: stamp_(r[0]) }));
  const approvals = rows_('Freigaben').filter(r => String(r[1]) === st.round).map(r => ({ name: String(r[3]), at: stamp_(r[0]) }));
  return { title: seed.title || ('Paper Picks ' + st.round), phase: st.phase, need: st.need, fields, comments, approvals,
    locked: approvals.length >= st.need || st.phase === 'Fertig' };
}

function saveField_(round, key, text, version, name) {
  const sh = sheet_('Redaktion');
  const v = sh.getDataRange().getValues();
  const row = [round, key, text, version, name, new Date()];
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][0]) === round && String(v[i][1]) === key) {
      sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return;
    }
  }
  sh.appendRow(row);
}

function setApproval_(m, round, on) {
  const sh = sheet_('Freigaben');
  const v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) {
    if (String(v[i][1]) === round && String(v[i][2]) === m.code) sh.deleteRow(i + 1);
  }
  if (on) sh.appendRow([new Date(), round, m.code, m.name]);
}

function clearApprovals_(round) {
  const sh = sheet_('Freigaben');
  const v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][1]) === round) sh.deleteRow(i + 1);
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
    .addItem('4 · Einladungsliste (privat) exportieren', 'exportPrivate')
    .addItem('5 · Entwurfsstand exportieren', 'exportDraft')
    .addItem('6 · Quartals-Archiv jetzt erstellen', 'archiveNow')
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
  const tbs = sheet_('Stichentscheid');
  if (tbs.getLastRow() === 1) TB_PLAN.forEach(r => tbs.appendRow(r));
  const have = settings_raw_();
  if (!('Phase' in have)) st.appendRow(['Phase', 'Abstimmung']);
  if (!('Freigaben nötig' in have)) st.appendRow(['Freigaben nötig', 2]);
  if (!('Privat-Ordner-ID' in have)) st.appendRow(['Privat-Ordner-ID', '']);
  const def = ss.getSheetByName('Tabellenblatt1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  // tägliche Prüfung: nach Fristende Ergebnis automatisch exportieren
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'autoExport').forEach(t => ScriptApp.deleteTrigger(t));
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'dailyJobs')) {
    ScriptApp.newTrigger('dailyJobs').timeBased().everyDays(1).atHour(5).inTimezone(TZ).create();
  }
}

function settings_raw_() {
  const map = {};
  rows_('Einstellungen').forEach(r => { if (r[0]) map[String(r[0]).trim()] = r[1]; });
  return map;
}

// täglich 05 Uhr: Ergebnis nach Fristende, Einladungsliste während Prüfung/Abstimmung, Entwurf während Redaktion
function dailyJobs() {
  autoExport();
  const st = settings_();
  const arch = String(settings_raw_()['Archiv'] || '');
  if (st.phase === 'Fertig' && arch !== st.round + ':Fertig') buildArchive_(st, 'Fertig');
  else if (st.closed && arch !== st.round + ':Frist' && arch !== st.round + ':Fertig') buildArchive_(st, 'Frist');
  if (st.phase === 'Prüfung' || st.phase === 'Abstimmung') exportPrivate();
  if (st.phase === 'Redaktion' || st.phase === 'Fertig') exportDraft();
}

// Name, E-Mail, persönlicher Link, abgestimmt?, Beteiligung – NUR in den privaten Ordner (enthält alle Codes)
function exportPrivate() {
  const st = settings_();
  let folder;
  if (st.privateFolder) folder = DriveApp.getFolderById(st.privateFolder);
  else {
    folder = DriveApp.createFolder('AK Paper Picks privat');
    setSetting_('Privat-Ordner-ID', folder.getId());
  }
  const url = st.siteUrl.replace(/\/?$/, '/');
  const part = participation_(st);
  const rows = [['Name', 'E-Mail', 'Rolle', 'Link', 'Abgestimmt ' + st.round, 'Beteiligung', 'Zweimal in Folge nicht abgestimmt']];
  members_().forEach((m, i) => {
    const p = part[i];
    rows.push([m.name, m.email, m.role, url + '?k=' + m.code, p.current ? 'ja' : 'nein', p.voted + ' von ' + p.of, p.missedLast2 ? 'ja' : '']);
  });
  writeCsv_(folder, 'AK Paper Picks Einladungsliste (privat).csv', rows);
}

// aktueller Entwurf (Texte, Kommentare, Freigaben) als JSON in den Export-Ordner – daraus erstellt Claude die Endfassung
function exportDraft() {
  const st = settings_();
  const folder = DriveApp.getFolderById(st.exportFolder);
  const name = 'Paper Picks ' + st.round.replace(/[^0-9A-Za-z]+/g, '-') + ' Entwurf Stand.json';
  const d = draft_(st);
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  folder.createFile(name, JSON.stringify(Object.assign({ round: st.round, exportedAt: stamp_(new Date()) }, d), null, 1), MimeType.PLAIN_TEXT);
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
  const res = [['Runde', 'ID', 'Stimmen', 'Stimmen Stichentscheid-Gruppe']].concat(Object.keys(r.counts).sort().map(id => [st.round, id, r.counts[id], r.tb[id] || 0]));
  res.push([]); res.push(['Abgestimmt', r.voters, 'von ' + r.members]); res.push(['Offen', r.open.join('; ')]);
  res.push(['Stichentscheid-Gruppe', r.group.join('; ')]);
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
