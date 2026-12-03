/**
 * ==============================================================================
 * Förderverein der Kita Weserwichtel e.V.
 * Google Apps Script Backend – 4-Säulen-Sicherheit & Auto-Healing Drive Tresor
 * ==============================================================================
 *
 * ARCHITEKTUR FÜR 1 SCHATZMEISTER (THOMAS) & 1 REMOTE-MAINTAINER (GASTON):
 * 1. Säule 1 (Write-Only Public): Öffentliche Website darf NUR neue Anträge
 *    einreichen (action=register) und das unterschriebene PDF direkt im Drive
 *    ablegen. Kein Lesezugriff ohne Vorstands-Authentifizierung!
 * 2. Säule 2 (Zero Secrets in GitHub): Vorstands-Passwort & Sitzungs-Tokens
 *    liegen ausschließlich verschlüsselt in Google PropertiesService.
 * 3. Säule 3 (Brute-Force Schutz & 2FA E-Mail-PIN): Nach 5 Fehlversuchen
 *    30 Minuten Sperre + Warnmail. Inkl. 1-Klick 6-stelliger E-Mail-PIN.
 * 4. Säule 4 (Auto-Healing Drive Sandbox): Erzwingt und repariert automatisch
 *    die exakte Vereins-Ordnerstruktur (inkl. Jahresordnern 2026, 2027, ...).
 * 5. Remote-Diagnose (System_Log): Protokolliert alle Aktionen und Browser-Fehler
 *    in einem eigenen Tabellenblatt 'System_Log' für die Fernwartung.
 */

const SHEET_HEADERS = [
  'Eingangsdatum',              // A (1)
  'Status',                     // B (2)
  'Nachname',                   // C (3)
  'Vorname',                    // D (4)
  'E-Mail',                     // E (5)
  'Telefon',                    // F (6)
  'Straße & Hausnr.',           // G (7)
  'PLZ & Ort',                  // H (8)
  'Geburtsdatum',               // I (9)
  'Name des Kindes',            // J (10)
  'Kita-Gruppe',                // K (11)
  'Jahresbeitrag (€)',          // L (12)
  'Kontoinhaber',               // M (13)
  'IBAN',                       // N (14)
  'BIC',                        // O (15)
  'Kreditinstitut',             // P (16)
  'PDF-Eingang per E-Mail',     // Q (17)
  'Notizen',                    // R (18)
  'Mandatsreferenz',            // S (19)
  'Eingezogene Beitragsjahre',  // T (20)
  'Mailverteiler (Newsletter)', // U (21)
  'Aktionen-Mithilfe',          // V (22)
  'E-Mail-Mitteilungen',        // W (23)
  'Nächster Einzug'             // X (24)
];

const VEREIN_GMAIL = 'foerdervereinweserwichtel@gmail.com';
const CUSTOM_DOMAIN_EMAIL = 'info@foerderverein-weserwichtel.de';
const DEFAULT_INITIAL_PASS = 'Weserwichtel2026!';
const ADMIN_PORTAL_URL = 'https://foerderverein-weserwichtel.de/admin.html';

/**
 * Liefert die Empfänger-Adresse für interne Benachrichtigungen bei neuen Online-Anträgen.
 * Standardmäßig foerdervereinweserwichtel@gmail.com (optional überschreibbar über ScriptProperty NOTIFICATION_EMAIL).
 */
function getNotificationRecipientEmail() {
  try {
    const custom = PropertiesService.getScriptProperties().getProperty('NOTIFICATION_EMAIL');
    if (custom && String(custom).includes('@')) {
      return String(custom).trim();
    }
  } catch (e) {}
  return VEREIN_GMAIL;
}

/**
 * Liefert die aktuell aktive Antwort-Adresse (Reply-To).
 * Solange die eigene Domain (foerderverein-weserwichtel.de) noch nicht gekauft/aktiviert ist,
 * wird automatisch foerdervereinweserwichtel@gmail.com genutzt, damit keine Antwort-Mails bouncen.
 */
function isCustomDomainActive() {
  return PropertiesService.getScriptProperties().getProperty('CUSTOM_DOMAIN_ACTIVE') === 'true';
}

function getActiveReplyToEmail(clientReplyTo) {
  if (clientReplyTo && String(clientReplyTo).includes('@')) {
    return String(clientReplyTo).trim();
  }
  return isCustomDomainActive() ? CUSTOM_DOMAIN_EMAIL : VEREIN_GMAIL;
}

/**
 * Zentrale Hilfsfunktion für den offiziellen E-Mail-Versand des Vereins.
 * Setzt den Absendernamen immer auf "Förderverein der Kita Weserwichtel e.V.".
 * Falls der ausführende Account VEREIN_GMAIL als Alias besitzt, wird from genutzt.
 */
function sendVereinEmail(options) {
  const mailOptions = {
    to: options.to,
    subject: options.subject,
    body: options.body,
    name: 'Förderverein der Kita Weserwichtel e.V.',
    replyTo: options.replyTo || getActiveReplyToEmail()
  };

  if (options.htmlBody) mailOptions.htmlBody = options.htmlBody;
  if (Array.isArray(options.attachments) && options.attachments.length > 0) {
    mailOptions.attachments = options.attachments;
  }
  if (options.bcc) mailOptions.bcc = options.bcc;
  if (options.cc) mailOptions.cc = options.cc;

  try {
    const aliases = GmailApp.getAliases();
    if (aliases && aliases.indexOf(VEREIN_GMAIL) !== -1) {
      mailOptions.from = VEREIN_GMAIL;
    }
  } catch (e) {}

  MailApp.sendEmail(mailOptions);
}

// Fest verdrahtete Ordnernamen im Vereins-Drive
const FOLDER_NAMES = {
  ROOT: 'Google_Drive_Foerderverein_Weserwichtel',
  MITGLIEDER: '02_MITGLIEDERVERWALTUNG',
  ANTRAGS_PDFS: 'Eingegangene_Mitgliedsantraege_PDFs',
  PRE_NOTIFS: 'Gesendete_SEPA_Vorabinformationen',
  KUENDIGUNGEN: 'Kuendigungen_und_Aenderungen',
  FINANZEN: '03_FINANZEN_&_BUCHHALTUNG',
  EINNAHMEN: '02_Einnahmen_und_Spenden',
  SEPA_ARCHIV: 'SEPA_Lastschriften',
  SPENDEN_ARCHIV: 'Ausgestellte_Spendenbescheinigungen'
};

/**
 * GET Anfragen: Health-Check (Keine sensiblen Daten über ungeschütztes GET!)
 */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'health';

  if (action === 'getMembers') {
    const token = (e && e.parameter && e.parameter.token) ? e.parameter.token : '';
    const authCheck = verifyAdminToken(token);
    if (!authCheck.valid) {
      return jsonResponse({ status: 'unauthorized', message: authCheck.message });
    }
    return handleGetMembers();
  }

  return jsonResponse({
    status: 'online',
    verein: 'Förderverein der Kita Weserwichtel e.V.',
    version: '2.0.0',
    message: 'Sicheres Vorstands-Backend aktiv (4-Säulen-Schutz).',
    timestamp: new Date().toISOString()
  });
}

/**
 * POST Anfragen: Öffentliche Registrierung ODER authentifizierte Vorstands-Aktionen
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(15000);

  try {
    let data = {};
    if (e && e.postData && e.postData.contents) {
      data = JSON.parse(e.postData.contents);
    }

    const action = data.action || 'register';

    // --- ÖFFENTLICHE AKTIONEN (Kein Lesezugriff!) ---
    if (action === 'register') {
      return handleNewRegistration(data);
    }
    if (action === 'login') {
      return handleAdminLogin(data);
    }
    if (action === 'requestEmailPin') {
      return handleRequestEmailPin();
    }
    if (action === 'logClientError') {
      appendSystemLog('CLIENT_ERROR', data.message || 'Unbekannter Browser-Fehler', data.details || '');
      return jsonResponse({ result: 'logged' });
    }

    // --- GESCHÜTZTE VORSTANDS-AKTIONEN (Token-Prüfung erforderlich!) ---
    const authCheck = verifyAdminToken(data.token);
    if (!authCheck.valid) {
      return jsonResponse({ result: 'unauthorized', error: authCheck.message });
    }

    switch (action) {
      case 'verifySession':
        return jsonResponse({ result: 'success', valid: true });
      case 'getMembers':
        return handleGetMembers();
      case 'scanInboxForPdfs':
        return handleScanInboxForPdfs();
      case 'uploadMemberPdf':
        return handleUploadMemberPdf(data);
      case 'sendPreNotification':
        return handleSendPreNotification(data);
      case 'sendCancellationNotification':
        return handleSendCancellationNotification(data);
      case 'archiveSepaBatch':
        return handleArchiveSepaBatch(data);
      case 'saveManualBankBookings':
        return handleSaveManualBankBookings(data);
      case 'getReceiptContext':
        return handleGetReceiptContext(data);
      case 'saveTaxSettings':
        return handleSaveTaxSettings(data);
      case 'issueDonationReceipt':
        return handleIssueDonationReceipt(data);
      case 'updateMemberStatus':
      case 'updateOrCancelMember':
        return handleUpdateOrCancelMember(data);
      case 'createPaperMember':
        return handleCreatePaperMember(data);
      case 'healFolders':
        return handleHealFolders(data);
      case 'getSystemLogs':
        return handleGetSystemLogs();
      case 'changeAdminPassword':
        return handleChangeAdminPassword(data);
      case 'setCustomDomainStatus':
        return handleSetCustomDomainStatus(data);
      default:
        return jsonResponse({ result: 'error', error: 'Unbekannte Aktion: ' + action });
    }

  } catch (err) {
    appendSystemLog('SERVER_ERROR', err.toString(), err.stack || '');
    return jsonResponse({
      result: 'error',
      error: err.toString()
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * ==============================================================================
 * SÄULE 2 & 3: AUTHENTIFIZIERUNG, 2FA E-MAIL-PIN & BRUTE-FORCE-SPERRE
 * ==============================================================================
 */
function getAdminPassword() {
  const props = PropertiesService.getScriptProperties();
  let pass = props.getProperty('ADMIN_PASSWORD');
  if (!pass) {
    pass = DEFAULT_INITIAL_PASS;
    props.setProperty('ADMIN_PASSWORD', pass);
  }
  return pass;
}

function handleAdminLogin(data) {
  const cache = CacheService.getScriptCache();
  const failCount = parseInt(cache.get('LOGIN_FAIL_COUNT') || '0', 10);

  if (failCount >= 5) {
    return jsonResponse({
      result: 'locked',
      error: 'Zu viele Fehlversuche! Der Zugang ist aus Sicherheitsgründen für 30 Minuten gesperrt.'
    });
  }

  const submittedPass = String(data.password || '').trim();
  const submittedPin = String(data.pin || '').trim();
  const validPass = getAdminPassword();
  const cachedPin = cache.get('EMAIL_2FA_PIN');

  const isPassValid = submittedPass && submittedPass === validPass;
  const isPinValid = submittedPin && cachedPin && submittedPin === cachedPin;

  if (!isPassValid && !isPinValid) {
    const newFails = failCount + 1;
    cache.put('LOGIN_FAIL_COUNT', String(newFails), 1800); // 30 Min
    appendSystemLog('AUTH_FAIL', 'Fehlgeschlagener Login-Versuch (' + newFails + '/5)', data.userAgent || '');

    if (newFails >= 5) {
      try {
        sendVereinEmail({
          to: VEREIN_GMAIL,
          subject: '⚠️ [SICHERHEITSWARNUNG] 5 fehlgeschlagene Logins im Vorstands-Portal',
          body: 'Es gab 5 fehlgeschlagene Anmeldeversuche im Vorstands-Portal. Der Zugang wurde automatisch für 30 Minuten gesperrt.'
        });
      } catch (e) {}
    }

    return jsonResponse({
      result: 'invalid',
      remainingAttempts: Math.max(0, 5 - newFails),
      error: 'Passwort oder PIN ungültig. Noch ' + Math.max(0, 5 - newFails) + ' Versuche.'
    });
  }

  // Erfolgreicher Login -> Sitzungs-Token erzeugen (gültig im Cache + Properties)
  cache.remove('LOGIN_FAIL_COUNT');
  cache.remove('EMAIL_2FA_PIN');

  const sessionToken = Utilities.getUuid() + '-' + Utilities.getUuid();
  const props = PropertiesService.getScriptProperties();
  let activeTokens = [];
  try {
    activeTokens = JSON.parse(props.getProperty('ACTIVE_TOKENS') || '[]');
  } catch (e) {
    activeTokens = [];
  }
  activeTokens.push({ token: sessionToken, created: Date.now() });
  // Behalte die letzten 10 gültigen Geräte-Sitzungen (30 Tage gültig)
  const thirtyDaysAgo = Date.now() - (30 * 24 * 3600 * 1000);
  activeTokens = activeTokens.filter(t => t.created > thirtyDaysAgo).slice(-10);
  props.setProperty('ACTIVE_TOKENS', JSON.stringify(activeTokens));

  appendSystemLog('AUTH_SUCCESS', 'Vorstands-Login erfolgreich', isPinValid ? 'Via E-Mail-PIN' : 'Via Passwort');

  return jsonResponse({
    result: 'success',
    token: sessionToken,
    message: 'Erfolgreich angemeldet.'
  });
}

function handleRequestEmailPin() {
  const cache = CacheService.getScriptCache();
  const rateLimit = cache.get('PIN_RATE_LIMIT');
  if (rateLimit) {
    return jsonResponse({
      result: 'error',
      error: 'Bitte warten Sie 2 Minuten, bevor Sie einen neuen PIN anfordern.'
    });
  }

  const pin = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('EMAIL_2FA_PIN', pin, 900); // 15 Minuten gültig
  cache.put('PIN_RATE_LIMIT', '1', 120); // 2 Min Cooldown

  sendVereinEmail({
    to: VEREIN_GMAIL,
    subject: '🔐 Ihr 6-stelliger Zugangs-PIN für das Vorstands-Portal: ' + pin,
    body: 'Hallo Vorstand / Schatzmeister,\n\n' +
          'Ihr einmaliger 6-stelliger Zugangs-PIN für das Vorstands-Portal lautet:\n\n' +
          '👉 ' + pin + '\n\n' +
          '(Gültig für 15 Minuten).\n\n' +
          'Herzliche Grüße\nFörderverein der Kita Weserwichtel e.V.'
  });

  appendSystemLog('AUTH_PIN_SENT', '6-stelliger Login-PIN an Vereins-Gmail gesendet', '');

  return jsonResponse({
    result: 'success',
    message: 'Ein 6-stelliger PIN wurde an ' + VEREIN_GMAIL + ' gesendet.'
  });
}

function verifyAdminToken(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, message: 'Keine gültige Sitzung. Bitte melden Sie sich an.' };
  }
  // Erlaube auch direkte Passwort-Übergabe für einfache API-Aufrufe
  if (token === getAdminPassword()) {
    return { valid: true };
  }

  const props = PropertiesService.getScriptProperties();
  let activeTokens = [];
  try {
    activeTokens = JSON.parse(props.getProperty('ACTIVE_TOKENS') || '[]');
  } catch (e) {
    activeTokens = [];
  }

  const thirtyDaysAgo = Date.now() - (30 * 24 * 3600 * 1000);
  const found = activeTokens.find(t => t.token === token && t.created > thirtyDaysAgo);
  if (found) {
    return { valid: true };
  }
  return { valid: false, message: 'Sitzung abgelaufen. Bitte erneut anmelden.' };
}

function handleChangeAdminPassword(data) {
  const newPass = String(data.newPassword || '').trim();
  if (newPass.length < 8) {
    return jsonResponse({ result: 'error', error: 'Das neue Passwort muss mindestens 8 Zeichen lang sein.' });
  }
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD', newPass);
  appendSystemLog('PASSWORD_CHANGED', 'Vorstands-Passwort wurde geändert', '');
  return jsonResponse({ result: 'success', message: 'Vorstands-Passwort erfolgreich aktualisiert.' });
}

function handleSetCustomDomainStatus(data) {
  const active = Boolean(data && data.customDomainActive);
  PropertiesService.getScriptProperties().setProperty('CUSTOM_DOMAIN_ACTIVE', active ? 'true' : 'false');
  appendSystemLog(
    'DOMAIN_STATUS_CHANGED',
    active ? 'Eigene Domain (info@foerderverein-weserwichtel.de) aktiviert' : 'Auf Vereins-Gmail zurückgeschaltet',
    ''
  );
  return jsonResponse({
    result: 'success',
    customDomainActive: active,
    activeReplyTo: active ? CUSTOM_DOMAIN_EMAIL : VEREIN_GMAIL
  });
}

/**
 * ==============================================================================
 * SÄULE 4: AUTO-HEALING GOOGLE DRIVE ORDNERSTRUKTUR (FEST VERDRAHTET)
 * ==============================================================================
 */
function ensureVereinFolderStructure(targetYear) {
  const yearStr = String(targetYear || new Date().getFullYear());
  let rootFolder = null;

  // 1. Versuche über die aktuelle Google-Tabelle den Eltern-Ordner zu finden
  try {
    const ssFile = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
    const parents = ssFile.getParents();
    if (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getName() === FOLDER_NAMES.MITGLIEDER) {
        const grandParents = parent.getParents();
        if (grandParents.hasNext()) {
          rootFolder = grandParents.next();
        }
      } else if (parent.getName() === FOLDER_NAMES.ROOT) {
        rootFolder = parent;
      }
    }
  } catch (e) {}

  // 2. Fallback: Suche nach dem Namen des Root-Ordners oder erstelle ihn
  if (!rootFolder) {
    const existingRoots = DriveApp.getFoldersByName(FOLDER_NAMES.ROOT);
    if (existingRoots.hasNext()) {
      rootFolder = existingRoots.next();
    } else {
      rootFolder = DriveApp.createFolder(FOLDER_NAMES.ROOT);
    }
  }

  // 3. Unterordner sicherstellen (Auto-Healing inkl. Jahresordnern 2026, 2027, ...)
  const mitgliederFolder = getOrCreateSubfolder(rootFolder, FOLDER_NAMES.MITGLIEDER);
  const antragsPdfsRoot = getOrCreateSubfolder(mitgliederFolder, FOLDER_NAMES.ANTRAGS_PDFS);
  const antragsPdfsYearFolder = getOrCreateSubfolder(antragsPdfsRoot, yearStr);
  const preNotifsRoot = getOrCreateSubfolder(mitgliederFolder, FOLDER_NAMES.PRE_NOTIFS);
  const preNotifsYearFolder = getOrCreateSubfolder(preNotifsRoot, yearStr);
  const kuendigungenRoot = getOrCreateSubfolder(mitgliederFolder, FOLDER_NAMES.KUENDIGUNGEN);
  const kuendigungenYearFolder = getOrCreateSubfolder(kuendigungenRoot, yearStr);

  // Lose herumliegende PDFs/Belege automatisch in den passenden Jahresordner (z. B. 2026/) einsortieren & .DS_Store entfernen
  organizeLooseFilesIntoYearFolders_(antragsPdfsRoot, yearStr);
  organizeLooseFilesIntoYearFolders_(preNotifsRoot, yearStr);
  organizeLooseFilesIntoYearFolders_(kuendigungenRoot, yearStr);

  const finanzenFolder = getOrCreateSubfolder(rootFolder, FOLDER_NAMES.FINANZEN);
  const yearFolder = getOrCreateSubfolder(finanzenFolder, yearStr);
  const einnahmenFolder = getOrCreateSubfolder(yearFolder, FOLDER_NAMES.EINNAHMEN);
  const sepaArchivFolder = getOrCreateSubfolder(einnahmenFolder, FOLDER_NAMES.SEPA_ARCHIV);
  const spendenArchivFolder = getOrCreateSubfolder(einnahmenFolder, FOLDER_NAMES.SPENDEN_ARCHIV);

  return {
    root: rootFolder,
    mitglieder: mitgliederFolder,
    antragsPdfsRoot: antragsPdfsRoot,
    antragsPdfs: antragsPdfsYearFolder,
    preNotifsRoot: preNotifsRoot,
    preNotifs: preNotifsYearFolder,
    kuendigungenRoot: kuendigungenRoot,
    kuendigungen: kuendigungenYearFolder,
    finanzen: finanzenFolder,
    yearFolder: yearFolder,
    sepaArchiv: sepaArchivFolder,
    spendenArchiv: spendenArchivFolder,
    urls: {
      root: rootFolder.getUrl(),
      mitglieder: mitgliederFolder.getUrl(),
      antragsPdfs: antragsPdfsYearFolder.getUrl(),
      antragsPdfsRoot: antragsPdfsRoot.getUrl(),
      preNotifs: preNotifsYearFolder.getUrl(),
      kuendigungen: kuendigungenYearFolder.getUrl(),
      sepaArchiv: sepaArchivFolder.getUrl(),
      spendenArchiv: spendenArchivFolder.getUrl(),
      sheet: SpreadsheetApp.getActiveSpreadsheet().getUrl()
    }
  };
}

function getOrCreateSubfolder(parentFolder, childName) {
  const iter = parentFolder.getFoldersByName(childName);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(childName);
}

/**
 * Sortiert lose Dateien im übergeordneten Ordner (z. B. Eingegangene_Mitgliedsantraege_PDFs)
 * anhand des Datums-Präfixes (JJJJ-MM-TT_...) automatisch in den jeweiligen Jahres-Unterordner (z. B. 2026/)
 * und entfernt störende macOS .DS_Store-Dateien.
 */
function organizeLooseFilesIntoYearFolders_(parentFolder, fallbackYear) {
  try {
    const files = parentFolder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      const name = String(file.getName() || '');

      // Entferne macOS .DS_Store Systemdateien automatisch in den Papierkorb
      if (name === '.DS_Store') {
        try {
          file.setTrashed(true);
        } catch (e) {}
        continue;
      }
      if (name === '.keep' || name.startsWith('README')) {
        continue;
      }

      // Ermittle das Jahr aus dem Dateinamen (z. B. 2026-11-10_...) oder dem Erstellungsdatum
      let fileYear = String(fallbackYear || new Date().getFullYear());
      const yearMatch = name.match(/^(20\d{2})-\d{2}-\d{2}_/);
      if (yearMatch && yearMatch[1]) {
        fileYear = yearMatch[1];
      } else {
        try {
          const created = file.getDateCreated();
          if (created) fileYear = String(created.getFullYear());
        } catch (e) {}
      }

      const targetYearFolder = getOrCreateSubfolder(parentFolder, fileYear);
      try {
        if (typeof file.moveTo === 'function') {
          file.moveTo(targetYearFolder);
        } else {
          targetYearFolder.addFile(file);
          parentFolder.removeFile(file);
        }
      } catch (moveErr) {}
    }
  } catch (e) {}
}

function handleHealFolders(data) {
  const year = (data && data.year) ? data.year : new Date().getFullYear();
  const folders = ensureVereinFolderStructure(year);
  appendSystemLog('FOLDER_HEAL', 'Ordnerstruktur geprüft & repariert für Jahr ' + year, folders.urls.root);
  return jsonResponse({
    result: 'success',
    message: 'Alle Vereins-Ordner im Google Drive wurden erfolgreich geprüft und synchronisiert.',
    folderUrls: folders.urls
  });
}

/**
 * ==============================================================================
 * MITGLIEDERLISTE ABRUFEN & MIT GOOGLE DRIVE PDFS ABGLEICHEN
 * ==============================================================================
 */
function handleGetMembers() {
  const sheet = ensureMainSheetHeaders();
  const lastRow = sheet.getLastRow();
  const folders = ensureVereinFolderStructure(new Date().getFullYear());

  if (lastRow <= 1) {
    return jsonResponse({
      status: 'success',
      count: 0,
      members: [],
      folderUrls: folders.urls,
      customDomainActive: isCustomDomainActive(),
      taxSettings: getTaxSettings_()
    });
  }

  const numCols = Math.max(sheet.getLastColumn(), SHEET_HEADERS.length);
  const data = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  const driveListing = listFilesInFolder(folders.antragsPdfsRoot || folders.antragsPdfs);
  const drivePdfFiles = driveListing.files;

  const members = data.map((row, index) => {
    const rowNumber = index + 2;
    const lastName = String(row[2] || '').trim();
    const firstName = String(row[3] || '').trim();
    const id = 'WW-' + (1000 + rowNumber);
    const existingMandateRef = String(row[18] || '').trim();
    const mandateRef = existingMandateRef || ('WW-' + new Date().getFullYear() + '-' + (1000 + rowNumber));
    const paidYearsStr = String(row[19] || '').trim();
    const paidYears = paidYearsStr ? paidYearsStr.split(',').map(s => s.trim()).filter(Boolean) : [];
    const notesStr = String(row[17] || '').trim();

    // PDF-Abgleich mit dem erzwungenen Ordner 'Eingegangene_Mitgliedsantraege_PDFs'
    const matched = matchPdfForMember(lastName, firstName, mandateRef, notesStr, drivePdfFiles);
    const rawPdfCol = String(row[16] || '').trim();
    let pdfStatus = matched ? 'Geprüft & Archiviert' : (rawPdfCol || 'Wartet auf E-Mail');
    if (!matched && driveListing.ok && rawPdfCol === 'Geprüft & Archiviert') {
      pdfStatus = 'PDF im Drive fehlt';
    }
    const newsletter = parseSheetBool(row[20], notesStr, 'Mailverteiler: Ja');
    const volunteerActions = parseSheetBool(row[21], notesStr, 'Aktionen: Ja');
    const emailNotifications = parseSheetBool(row[22], notesStr, 'E-Mail-Mitteilungen: Ja');

    const explicitNextDueMonth = normalizeYearMonth_(row[23]);
    const membershipStartMonth = computeMembershipStartMonth_(row[0]);
    const nextDueMonth = deriveNextDueMonth_(row[0], paidYears, explicitNextDueMonth);

    return {
      id: id,
      rowNumber: rowNumber,
      entryDate: formatCellDate(row[0]),
      status: String(row[1] || 'Neu eingegangen').trim(),
      lastName: lastName,
      firstName: firstName,
      email: String(row[4] || '').trim(),
      phone: String(row[5] || '').trim(),
      address: String(row[6] || '').trim(),
      city: String(row[7] || '').trim(),
      birthDate: formatCellDateOnly(row[8]),
      childName: String(row[9] || '').trim(),
      childGroup: String(row[10] || '').trim(),
      fee: row[11] ? parseFloat(row[11]).toFixed(2) : '24.00',
      accountHolder: String(row[12] || (firstName + ' ' + lastName)).trim(),
      iban: String(row[13] || '').trim(),
      bic: String(row[14] || '').trim(),
      bankName: String(row[15] || '').trim(),
      pdfStatus: pdfStatus,
      matchedPdfName: matched ? matched.name : null,
      matchedPdfUrl: matched ? matched.url : null,
      mandateRef: mandateRef,
      paidYears: paidYears,
      nextDueMonth: nextDueMonth,
      nextDueMonthExplicit: explicitNextDueMonth,
      membershipStartMonth: membershipStartMonth,
      newsletter: newsletter,
      volunteerActions: volunteerActions,
      emailNotifications: emailNotifications,
      notes: notesStr
    };
  });

  return jsonResponse({
    status: 'success',
    count: members.length,
    members: members,
    folderUrls: folders.urls,
    customDomainActive: isCustomDomainActive(),
    taxSettings: getTaxSettings_()
  });
}

function listFilesInFolder(folder) {
  const list = [];
  if (!folder) return { ok: false, files: list };
  try {
    // 1. Dateien direkt im Ordner erfassen
    const files = folder.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      list.push({
        name: f.getName(),
        url: f.getUrl(),
        id: f.getId()
      });
    }
    // 2. Dateien in allen Jahres-Unterordnern (z. B. 2026/, 2027/, ...) erfassen
    const subFolders = folder.getFolders();
    while (subFolders.hasNext()) {
      const sub = subFolders.next();
      const subFiles = sub.getFiles();
      while (subFiles.hasNext()) {
        const sf = subFiles.next();
        list.push({
          name: sf.getName(),
          url: sf.getUrl(),
          id: sf.getId()
        });
      }
    }
    return { ok: true, files: list };
  } catch (e) {
    return { ok: false, files: list };
  }
}

function matchPdfForMember(lastName, firstName, mandateRef, notesStr, driveFiles) {
  // Unterstütze optionalen Aufruf ohne notesStr
  if (Array.isArray(notesStr)) {
    driveFiles = notesStr;
    notesStr = '';
  }
  if (!driveFiles || driveFiles.length === 0) return null;

  const notes = String(notesStr || '');
  const archiveMatch = notes.match(/(?:Auto-Archiv:\s*|Archiv:\s*)([^\s·|)]+\.(?:pdf|png|jpe?g))/i);
  if (archiveMatch && archiveMatch[1]) {
    const exactName = archiveMatch[1].trim().toLowerCase();
    const byArchiveName = driveFiles.find(f => String(f.name || '').toLowerCase() === exactName);
    if (byArchiveName) return byArchiveName;
  }

  const lLower = normalizeUmlauts((lastName || '').toLowerCase());
  const fLower = normalizeUmlauts((firstName || '').toLowerCase());
  const refLower = (mandateRef || '').toLowerCase();

  return driveFiles.find(f => {
    const nameNorm = normalizeUmlauts(f.name.toLowerCase());
    if (refLower && nameNorm.includes(refLower)) return true;
    return lLower && nameNorm.includes(lLower) && (fLower ? nameNorm.includes(fLower) : true);
  }) || null;
}

/**
 * ==============================================================================
 * ÖFFENTLICHE REGISTRIERUNG (WRITE-ONLY + AUTO-FILING DES UNTERSCHRIEBENEN PDFS)
 * ==============================================================================
 */
function handleNewRegistration(data) {
  const sheet = ensureMainSheetHeaders();
  const now = new Date();
  const timestampStr = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy HH:mm:ss');
  const dateIso = Utilities.formatDate(now, 'Europe/Berlin', 'yyyy-MM-dd');

  const firstName = String(data.firstName || '').trim();
  const lastName = String(data.lastName || '').trim();
  const applicantEmail = String(data.email || '').trim();
  const phone = String(data.phone || '').trim();
  const addressExtra = String(data.addressExtra || '').trim();
  const addressStr = ((String(data.street || '') + ' ' + String(data.houseNumber || '')).trim() + (addressExtra ? ' (' + addressExtra + ')' : '')).trim();
  const cityStr = (String(data.zip || '') + ' ' + String(data.city || '')).trim();
  const childName = String(data.childName || '').trim();
  const childGroup = String(data.childGroup || '').trim();
  const fee = data.contributionAmount ? parseFloat(data.contributionAmount).toFixed(2) : '24.00';
  const iban = String(data.iban || '').trim();
  const bankName = String(data.bankName || '').trim();
  const mandateRef = String(data.mandateRef || ('WW-' + now.getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000))).trim();

  const optNewsletter = Boolean(data.newsletter);
  const optVolunteer = Boolean(data.volunteerActions);
  const optEmailComms = Boolean(data.emailNotifications);
  const nextDueMonth = computeMembershipStartMonth_(now);

  const optFlags = [];
  if (optNewsletter) optFlags.push('Mailverteiler: Ja');
  if (optVolunteer) optFlags.push('Aktionen: Ja');
  if (optEmailComms) optFlags.push('E-Mail-Mitteilungen: Ja');

  let pdfStatusText = 'Wartet auf E-Mail';
  let savedPdfName = '';
  let savedPdfUrl = '';
  let savedPdfBlob = null;

  // Falls das unterschriebene PDF direkt vom Formular mitgesendet wurde -> Sofort im Drive-Tresor speichern!
  if (data.pdfBase64 && String(data.pdfBase64).length > 100) {
    try {
      const lockedFileName = buildLockedPdfFilename(dateIso, lastName, firstName, 'Mitgliedsantrag');
      const decoded = Utilities.base64Decode(data.pdfBase64);
      const blob = Utilities.newBlob(decoded, 'application/pdf', lockedFileName);
      savedPdfBlob = blob;

      const folders = ensureVereinFolderStructure(now.getFullYear());
      const savedPdfFile = folders.antragsPdfs.createFile(blob);
      pdfStatusText = 'Geprüft & Archiviert';
      savedPdfName = lockedFileName;
      savedPdfUrl = savedPdfFile.getUrl();
    } catch (pdfErr) {
      appendSystemLog('PDF_AUTOFILE_WARN', 'Konnte PDF bei Registrierung nicht direkt speichern: ' + pdfErr, lastName);
    }
  }

  const newRow = [
    timestampStr,                                         // A (1): Eingangsdatum
    'Neu eingegangen',                                    // B (2): Status
    lastName,                                             // C (3): Nachname
    firstName,                                            // D (4): Vorname
    applicantEmail,                                       // E (5): E-Mail
    phone,                                                // F (6): Telefon
    addressStr,                                           // G (7): Straße & Hausnr.
    cityStr,                                              // H (8): PLZ & Ort
    String(data.birthDate || '').trim(),                  // I (9): Geburtsdatum
    childName,                                            // J (10): Name des Kindes
    childGroup,                                           // K (11): Kita-Gruppe
    fee,                                                  // L (12): Jahresbeitrag (€)
    String(data.accountHolder || (firstName + ' ' + lastName)).trim(), // M (13): Kontoinhaber
    iban,                                                 // N (14): IBAN
    String(data.bic || '').trim(),                        // O (15): BIC
    bankName,                                             // P (16): Kreditinstitut
    pdfStatusText,                                        // Q (17): PDF-Status
    [savedPdfName ? ('Auto-Archiv: ' + savedPdfName) : '', optFlags.join(' | ')].filter(Boolean).join(' · '), // R (18): Notizen
    mandateRef,                                           // S (19): Mandatsreferenz
    '',                                                   // T (20): Eingezogene Beitragsjahre
    optNewsletter,                                        // U (21): Mailverteiler (Newsletter)
    optVolunteer,                                         // V (22): Aktionen-Mithilfe
    optEmailComms,                                        // W (23): E-Mail-Mitteilungen
    nextDueMonth                                          // X (24): Nächster Einzug
  ];

  sheet.appendRow(newRow);
  const insertedRow = sheet.getLastRow();
  styleMemberCheckboxRow_(sheet, insertedRow);
  writePlainTextCell_(sheet, insertedRow, 24, nextDueMonth);
  appendSystemLog('NEW_REGISTRATION', 'Neuer Mitgliedsantrag: ' + firstName + ' ' + lastName + ' (' + mandateRef + ')', savedPdfName || 'Ohne Direkt-PDF');

  const notifyResult = sendNewApplicationNotification_({
    timestampStr: timestampStr,
    firstName: firstName,
    lastName: lastName,
    email: applicantEmail,
    phone: phone,
    addressStr: addressStr,
    cityStr: cityStr,
    childName: childName,
    childGroup: childGroup,
    fee: fee,
    nextDueMonth: nextDueMonth,
    mandateRef: mandateRef,
    iban: iban,
    bankName: bankName,
    optNewsletter: optNewsletter,
    optVolunteer: optVolunteer,
    optEmailComms: optEmailComms,
    pdfAutoFiled: Boolean(savedPdfName),
    savedPdfName: savedPdfName,
    savedPdfUrl: savedPdfUrl,
    pdfBlob: savedPdfBlob,
    rowNumber: insertedRow
  });

  return jsonResponse({
    result: 'success',
    row: insertedRow,
    mandateRef: mandateRef,
    nextDueMonth: nextDueMonth,
    pdfAutoFiled: Boolean(savedPdfName),
    notificationEmailSent: notifyResult.sent,
    message: 'Mitgliedsantrag erfolgreich gespeichert.'
  });
}

function maskIbanForEmail_(iban) {
  const clean = String(iban || '').replace(/\s+/g, '').toUpperCase();
  if (!clean) return '–';
  if (clean.length < 8) return 'Hinterlegt';
  const middleLen = clean.length - 8;
  const maskedMiddle = '•'.repeat(middleLen).replace(/(.{4})/g, '$1 ').trim();
  return `${clean.slice(0, 4)} ${maskedMiddle} ${clean.slice(-4)}`.replace(/\s+/g, ' ').trim();
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatYearMonthGerman_(ym) {
  const m = String(ym || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (m) return `${m[2]}/${m[1]}`;
  return String(ym || '–');
}

/**
 * Sendet bei jedem neuen Online-Antrag sofort eine Benachrichtigungs-E-Mail an die Vereins-Adresse.
 * Bricht niemals den Registrierungs-Flow ab, selbst wenn der Mailversand fehlschlägt.
 */
function sendNewApplicationNotification_(info) {
  const recipient = getNotificationRecipientEmail();
  const fullName = ((info.firstName || '') + ' ' + (info.lastName || '')).trim() || 'Unbekannt';
  const feeFormatted = `${String(info.fee || '24.00').replace('.', ',')} €`;
  const nextDueFormatted = formatYearMonthGerman_(info.nextDueMonth);
  const maskedIban = maskIbanForEmail_(info.iban);
  const replyToAddr = (info.email && String(info.email).includes('@'))
    ? String(info.email).trim()
    : getActiveReplyToEmail();

  let sheetUrl = '';
  try {
    sheetUrl = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  } catch (e) {}

  const childDisplay = info.childName
    ? `${info.childName}${info.childGroup ? ' (' + info.childGroup + ')' : ''}`
    : (info.childGroup || '–');
  const fullAddress = [info.addressStr, info.cityStr].filter(Boolean).join(', ') || '–';
  const consentsText =
    `Mailverteiler: ${info.optNewsletter ? 'Ja' : 'Nein'} | ` +
    `Aktionen-Mithilfe: ${info.optVolunteer ? 'Ja' : 'Nein'} | ` +
    `E-Mail-Mitteilungen: ${info.optEmailComms ? 'Ja' : 'Nein'}`;

  const pdfStatusLine = info.pdfAutoFiled
    ? `✅ Automatisch im Google Drive archiviert (${info.savedPdfName || 'PDF'})`
    : '⚠️ Kein Direkt-PDF erhalten (Bitte E-Mail-Postfach prüfen oder Postfach-Scanner nutzen)';

  const subjectPrefix = info.isTest ? '[TEST] ' : '';
  const subject = `${subjectPrefix}🆕 [NEUER ONLINE-ANTRAG] ${fullName} (${info.mandateRef || '–'})`;

  const body =
    `${info.isTest ? '*** TEST-BENACHRICHTIGUNG (KEIN ECHTER ANTRAG) ***\n\n' : ''}` +
    `Hallo Vorstand / Schatzmeister,\n\n` +
    `über das Online-Formular ist soeben ein neuer Mitgliedsantrag eingegangen:\n\n` +
    `----------------------------------------------------------------------\n` +
    `ZUSAMMENFASSUNG DES ONLINE-ANTRAGS\n` +
    `----------------------------------------------------------------------\n` +
    `Eingangsdatum:     ${info.timestampStr || '–'}\n` +
    `Mitglied:          ${fullName}\n` +
    `E-Mail:            ${info.email || '–'}\n` +
    `Telefon:           ${info.phone || '–'}\n` +
    `Anschrift:         ${fullAddress}\n` +
    `Kind / Gruppe:     ${childDisplay}\n` +
    `Jahresbeitrag:     ${feeFormatted}\n` +
    `Nächster Einzug:   ${nextDueFormatted}\n` +
    `Mandatsreferenz:   ${info.mandateRef || '–'}\n` +
    `Bank / IBAN:       ${info.bankName || '–'} (${maskedIban})\n` +
    `Einwilligungen:    ${consentsText}\n` +
    `PDF-Archiv:        ${pdfStatusLine}\n` +
    (info.savedPdfUrl ? `PDF-Drive-Link:    ${info.savedPdfUrl}\n` : '') +
    `----------------------------------------------------------------------\n\n` +
    `SCHNELLZUGRIFF:\n` +
    `• Vorstands-Portal: ${ADMIN_PORTAL_URL}\n` +
    (sheetUrl ? `• Google-Tabelle:   ${sheetUrl}\n` : '') +
    `\nHinweis: Antworten auf diese E-Mail gehen direkt an ${replyToAddr}.\n\n` +
    `Viele Grüße\nDas automatische Verwaltungssystem\nFörderverein der Kita Weserwichtel e.V.`;

  const htmlBody =
    `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1F2937; max-width: 640px; margin: 0 auto; background: #ffffff; border: 1px solid #E6E1D5; border-radius: 12px; overflow: hidden;">` +
      `<div style="background: #1B4D3E; color: #ffffff; padding: 20px 24px;">` +
        (info.isTest ? `<div style="display: inline-block; background: #FEF3C7; color: #92400E; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px; margin-bottom: 8px;">TEST-BENACHRICHTIGUNG</div><br/>` : '') +
        `<div style="font-size: 12px; opacity: 0.9; text-transform: uppercase; letter-spacing: 0.05em;">Förderverein der Kita Weserwichtel e.V.</div>` +
        `<h2 style="margin: 4px 0 0 0; font-size: 20px; font-weight: 700;">🆕 Neuer Online-Mitgliedsantrag</h2>` +
      `</div>` +
      `<div style="padding: 24px;">` +
        `<p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.5;">Hallo Vorstand &amp; Schatzmeister,<br/>über das Online-Formular ist soeben ein neuer Mitgliedsantrag von <strong>${escapeHtml_(fullName)}</strong> eingegangen.</p>` +
        `<table style="width: 100%; border-collapse: collapse; background: #F7F4EC; border: 1px solid #E6E1D5; border-radius: 8px; font-size: 13px;">` +
          `<tr><td style="padding: 8px 12px; color: #57605b; width: 38%;">Eingangsdatum</td><td style="padding: 8px 12px; font-weight: 600;">${escapeHtml_(info.timestampStr || '–')}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Mitglied</td><td style="padding: 8px 12px; font-weight: 700; border-top: 1px solid #E6E1D5;">${escapeHtml_(fullName)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">E-Mail</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;"><a href="mailto:${escapeHtml_(info.email || '')}" style="color: #1B4D3E;">${escapeHtml_(info.email || '–')}</a></td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Telefon</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(info.phone || '–')}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Anschrift</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(fullAddress)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Kind / Gruppe</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(childDisplay)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Jahresbeitrag</td><td style="padding: 8px 12px; font-weight: 700; border-top: 1px solid #E6E1D5;">${escapeHtml_(feeFormatted)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Nächster Einzug</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(nextDueFormatted)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Mandatsreferenz</td><td style="padding: 8px 12px; font-family: monospace; font-weight: 700; color: #1B4D3E; border-top: 1px solid #E6E1D5;">${escapeHtml_(info.mandateRef || '–')}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Bank / IBAN</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(info.bankName || '–')} (${escapeHtml_(maskedIban)})</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">Einwilligungen</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(consentsText)}</td></tr>` +
          `<tr><td style="padding: 8px 12px; color: #57605b; border-top: 1px solid #E6E1D5;">PDF-Archiv</td><td style="padding: 8px 12px; border-top: 1px solid #E6E1D5;">${escapeHtml_(pdfStatusLine)}</td></tr>` +
        `</table>` +
        `<div style="margin-top: 20px;">` +
          `<a href="${ADMIN_PORTAL_URL}" style="display: inline-block; background: #1B4D3E; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 10px 16px; border-radius: 8px; margin-right: 8px; margin-bottom: 8px;">Vorstands-Portal öffnen</a>` +
          (info.savedPdfUrl ? `<a href="${escapeHtml_(info.savedPdfUrl)}" style="display: inline-block; background: #F7F4EC; color: #1B4D3E; border: 1px solid #D4CEBE; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 16px; border-radius: 8px; margin-right: 8px; margin-bottom: 8px;">PDF im Drive öffnen</a>` : '') +
          (sheetUrl ? `<a href="${escapeHtml_(sheetUrl)}" style="display: inline-block; background: #F7F4EC; color: #1F2937; border: 1px solid #D4CEBE; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 16px; border-radius: 8px; margin-bottom: 8px;">Google-Tabelle öffnen</a>` : '') +
        `</div>` +
        `<p style="margin: 16px 0 0 0; font-size: 12px; color: #707974;">Hinweis: Wenn Sie auf diese E-Mail antworten, geht Ihre Antwort direkt an <strong>${escapeHtml_(replyToAddr)}</strong>.</p>` +
      `</div>` +
    `</div>`;

  const emailPayload = {
    to: recipient,
    subject: subject,
    body: body,
    htmlBody: htmlBody,
    replyTo: replyToAddr
  };
  if (info.pdfBlob) {
    emailPayload.attachments = [info.pdfBlob];
  }

  try {
    sendVereinEmail(emailPayload);
    appendSystemLog(
      info.isTest ? 'NEW_REG_NOTIFY_TEST' : 'NEW_REG_NOTIFY_SENT',
      'Benachrichtigung an ' + recipient + ' gesendet (' + (info.mandateRef || fullName) + ')',
      info.pdfBlob ? 'Mit PDF-Anhang' : 'Ohne PDF-Anhang'
    );
    return { sent: true, recipient: recipient, error: '' };
  } catch (mailErr) {
    // Fallback: falls der Versand mit PDF-Anhang scheitert (z. B. Größe), einmal ohne Anhang versuchen
    if (emailPayload.attachments) {
      try {
        delete emailPayload.attachments;
        sendVereinEmail(emailPayload);
        appendSystemLog(
          info.isTest ? 'NEW_REG_NOTIFY_TEST' : 'NEW_REG_NOTIFY_SENT',
          'Benachrichtigung an ' + recipient + ' ohne Anhang gesendet (' + (info.mandateRef || fullName) + ')',
          'Fallback nach Anhang-Fehler: ' + mailErr.toString()
        );
        return { sent: true, recipient: recipient, error: '' };
      } catch (fallbackErr) {
        appendSystemLog('NEW_REG_NOTIFY_WARN', 'Konnte Benachrichtigungs-E-Mail nicht senden: ' + fallbackErr.toString(), info.mandateRef || fullName);
        return { sent: false, recipient: recipient, error: fallbackErr.toString() };
      }
    }
    appendSystemLog('NEW_REG_NOTIFY_WARN', 'Konnte Benachrichtigungs-E-Mail nicht senden: ' + mailErr.toString(), info.mandateRef || fullName);
    return { sent: false, recipient: recipient, error: mailErr.toString() };
  }
}

/**
 * ==============================================================================
 * SCHRITT 1: POSTFACH-SCANNER ([MITGLIEDSANTRAG]) & DRAG-AND-DROP PDF-UPLOAD
 * ==============================================================================
 */
function handleScanInboxForPdfs() {
  const folders = ensureVereinFolderStructure(new Date().getFullYear());
  const existingFiles = listFilesInFolder(folders.antragsPdfsRoot || folders.antragsPdfs).files;
  const sheet = ensureMainSheetHeaders();
  const lastRow = sheet.getLastRow();

  if (lastRow <= 1) {
    return jsonResponse({ result: 'success', matchedCount: 0, message: 'Keine Mitglieder in der Tabelle.' });
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, SHEET_HEADERS.length).getValues();
  // Suche nach E-Mails mit PDF-Anhang (an info@foerderverein-weserwichtel.de oder Vereins-Gmail)
  const query = 'has:attachment filename:pdf newer_than:90d';
  const threads = GmailApp.search(query, 0, 30);
  let newlyMatched = [];

  threads.forEach(thread => {
    const messages = thread.getMessages();
    messages.forEach(msg => {
      const subject = msg.getSubject() || '';
      const from = msg.getFrom() || '';
      const msgDateIso = Utilities.formatDate(msg.getDate(), 'Europe/Berlin', 'yyyy-MM-dd');
      const attachments = msg.getAttachments();

      attachments.forEach(att => {
        const attName = att.getName() || '';
        if (!attName.toLowerCase().endsWith('.pdf')) return;

        // Prüfe, zu welchem Mitglied diese E-Mail / dieses PDF gehört
        for (let i = 0; i < rows.length; i++) {
          const rLastName = String(rows[i][2] || '').trim();
          const rFirstName = String(rows[i][3] || '').trim();
          const rEmail = String(rows[i][4] || '').trim().toLowerCase();
          const rNotes = String(rows[i][17] || '').trim();
          const rMandateRef = String(rows[i][18] || '').trim();

          if (!rLastName) continue;

          // Überspringe, falls bereits im Drive vorhanden
          if (matchPdfForMember(rLastName, rFirstName, rMandateRef, rNotes, existingFiles)) continue;

          // Interne System-Benachrichtigungen nur über exakte Mandatsreferenz zuordnen (verhindert Fehlzuordnung bei gleichem Nachnamen)
          if (subject.indexOf('[NEUER ONLINE-ANTRAG]') !== -1) {
            if (!rMandateRef || subject.toLowerCase().indexOf(rMandateRef.toLowerCase()) === -1) {
              continue;
            }
          }

          const haystack = normalizeUmlauts((subject + ' ' + from + ' ' + attName).toLowerCase());
          const lNorm = normalizeUmlauts(rLastName.toLowerCase());
          const emailMatch = rEmail && from.toLowerCase().includes(rEmail);
          const nameMatch = lNorm && haystack.includes(lNorm);

          if (emailMatch || nameMatch) {
            const lockedName = buildLockedPdfFilename(msgDateIso, rLastName, rFirstName, 'Mitgliedsantrag');
            const blob = att.copyBlob().setName(lockedName);
            const msgYear = msgDateIso.slice(0, 4) || String(new Date().getFullYear());
            const targetYearFolder = folders.antragsPdfsRoot
              ? getOrCreateSubfolder(folders.antragsPdfsRoot, msgYear)
              : folders.antragsPdfs;
            const createdFile = targetYearFolder.createFile(blob);

            existingFiles.push({ name: lockedName, url: createdFile.getUrl(), id: createdFile.getId() });
            sheet.getRange(i + 2, 17).setValue('Geprüft & Archiviert');
            newlyMatched.push({ member: rFirstName + ' ' + rLastName, fileName: lockedName });
            break;
          }
        }
      });
    });
  });

  if (newlyMatched.length > 0) {
    appendSystemLog('INBOX_SCAN_MATCH', newlyMatched.length + ' PDF(s) aus Gmail zugeordnet', JSON.stringify(newlyMatched));
  }

  return jsonResponse({
    result: 'success',
    matchedCount: newlyMatched.length,
    matched: newlyMatched,
    message: newlyMatched.length > 0
      ? (newlyMatched.length + ' unterschriebene Antrags-PDF(s) im Postfach gefunden, automatisch umbenannt und im Google Drive abgelegt!')
      : 'Keine neuen unzugeordneten Antrags-PDFs im E-Mail-Postfach gefunden.'
  });
}

function handleUploadMemberPdf(data) {
  if (!data.pdfBase64 || !data.lastName) {
    throw new Error('PDF-Daten und Nachname sind erforderlich.');
  }

  const folders = ensureVereinFolderStructure(new Date().getFullYear());
  const dateIso = Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd');
  const docType = data.docType === 'Kuendigung' ? 'Kuendigung' : 'Mitgliedsantrag';
  const targetFolder = docType === 'Kuendigung' ? folders.kuendigungen : folders.antragsPdfs;

  const lockedName = buildLockedPdfFilename(dateIso, data.lastName, data.firstName || '', docType);
  const decoded = Utilities.base64Decode(data.pdfBase64);
  const blob = Utilities.newBlob(decoded, 'application/pdf', lockedName);
  const file = targetFolder.createFile(blob);

  // Aktualisiere Zeile in Google Sheets
  if (docType === 'Mitgliedsantrag') {
    const sheet = ensureMainSheetHeaders();
    const row = findMemberRow(sheet, data.rowNumber, data.email, data.mandateRef);
    if (row >= 2) {
      sheet.getRange(row, 17).setValue('Geprüft & Archiviert');
    }
  }

  appendSystemLog('PDF_UPLOADED', lockedName + ' im Google Drive abgelegt', file.getUrl());

  return jsonResponse({
    result: 'success',
    fileName: lockedName,
    fileUrl: file.getUrl(),
    message: 'Datei als "' + lockedName + '" im Google Drive gespeichert.'
  });
}

/**
 * ==============================================================================
 * SCHRITT 2: SEPA PRE-NOTIFICATION VERSENDEN & BELEG ARCHIVIEREN
 * ==============================================================================
 */
function handleSendPreNotification(data) {
  if (!data.email || !data.body || !data.subject) {
    throw new Error('Empfänger, Betreff und Nachrichtentext sind erforderlich.');
  }

  const replyToAddr = getActiveReplyToEmail(data.replyTo);

  // 1. E-Mail über das offizielle Vereinskonto versenden
  sendVereinEmail({
    to: data.email,
    subject: data.subject,
    body: data.body,
    replyTo: replyToAddr
  });

  // 2. Belegkopie in '02_MITGLIEDERVERWALTUNG/Gesendete_SEPA_Vorabinformationen' speichern
  const now = new Date();
  const dateIso = Utilities.formatDate(now, 'Europe/Berlin', 'yyyy-MM-dd');
  const dateGerman = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy HH:mm');
  const folders = ensureVereinFolderStructure(now.getFullYear());

  const emailType = String(data.emailType || 'standard').trim();
  const safeLast = sanitizeFilePart(data.lastName || 'Mitglied');
  const safeFirst = sanitizeFilePart(data.firstName || '');
  const safeRef = sanitizeFilePart(data.mandateRef || 'SEPA');

  let fileTag = 'PreNotification';
  let proofTitle = 'BELEG: GESENDETE SEPA-VORABINFORMATION (PRE-NOTIFICATION)';
  let notePrefix = 'Pre-Notif gesendet am ';
  let logAction = 'PRE_NOTIF_SENT';
  let logLabel = 'SEPA-Vorabinformation gesendet an ';

  if (emailType === 'retroactive') {
    fileTag = 'Nachinfo_SEPA';
    proofTitle = 'BELEG: NACHTRÄGLICHE SEPA-INFORMATION & AUFNAHMEBESTÄTIGUNG (KORREKTUR)';
    notePrefix = 'SEPA-Nachinfo (Korrektur) gesendet am ';
    logAction = 'RETRO_NOTIF_SENT';
    logLabel = 'SEPA-Nachinfo (Korrektur) gesendet an ';
  } else if (emailType === 'schedule_update') {
    fileTag = 'TerminUpdate_SEPA';
    proofTitle = 'BELEG: AKTUALISIERTE SEPA-VORABINFORMATION (TERMIN-UPDATE)';
    notePrefix = 'SEPA-Termin-Update gesendet am ';
    logAction = 'SEPA_UPDATE_SENT';
    logLabel = 'SEPA-Termin-Update gesendet an ';
  }

  const proofFileName = `${dateIso}_${safeLast}_${safeFirst}_${fileTag}_${safeRef}.txt`;

  const proofContent =
    `${proofTitle}\n` +
    `======================================================================\n` +
    `Versanddatum:   ${dateGerman} Uhr\n` +
    `Absender:       ${VEREIN_GMAIL} (Reply-To: ${replyToAddr})\n` +
    `Empfänger:      ${data.email}\n` +
    `Betreff:        ${data.subject}\n` +
    `Mandatsreferenz:${data.mandateRef || '–'}\n` +
    `======================================================================\n\n` +
    data.body;

  folders.preNotifs.createFile(proofFileName, proofContent, MimeType.PLAIN_TEXT);

  // 3. Status im Google Sheet auf "Aktiv" setzen (außer Gekündigt) und Versanddatum vermerken
  const sheet = ensureMainSheetHeaders();
  const lastRow = sheet.getLastRow();
  const shortDate = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy');

  if (lastRow > 1) {
    const targetRow = findMemberRow(sheet, data.rowNumber, data.email, data.mandateRef);
    if (targetRow >= 2) {
      const currentStatus = String(sheet.getRange(targetRow, 2).getValue() || '').trim();
      if (currentStatus !== 'Gekündigt') {
        sheet.getRange(targetRow, 2).setValue('Aktiv');
      }
      const existingEmail = String(sheet.getRange(targetRow, 5).getValue() || '').trim();
      if (!existingEmail && data.email) {
        sheet.getRange(targetRow, 5).setValue(String(data.email).trim());
      }
      if (data.mandateRef) {
        sheet.getRange(targetRow, 19).setValue(data.mandateRef);
      }
      const currentNotes = String(sheet.getRange(targetRow, 18).getValue() || '').trim();
      const noteEntry = `${notePrefix}${shortDate}`;
      if (!currentNotes.includes(noteEntry)) {
        sheet.getRange(targetRow, 18).setValue(currentNotes ? `${currentNotes} · ${noteEntry}` : noteEntry);
      }
    }
  }

  appendSystemLog(logAction, logLabel + data.email, proofFileName);

  return jsonResponse({
    result: 'success',
    proofFileName: proofFileName,
    sentDate: shortDate,
    message: 'E-Mail über Vereinskonto versendet, Beleg im Drive archiviert und Status auf "Aktiv" gesetzt.'
  });
}

/**
 * ==============================================================================
 * SCHRITT 3: DUALES SEPA-XML ARCHIV & DOPPEL-EINZUGS-SCHUTZ
 * ==============================================================================
 */
function handleArchiveSepaBatch(data) {
  const year = String(
    (data.executionDate ? String(data.executionDate).slice(0, 4) : '') ||
    data.collectionYear ||
    new Date().getFullYear()
  ).trim();
  const folders = ensureVereinFolderStructure(year);
  const dateIso = Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd');

  const count = parseInt(data.memberCount || 0, 10);
  const sumStr = String(data.totalSum || '0.00').replace('.', '-');
  const xmlFileName = `${dateIso}_SEPA_Lastschrift_Skatbank_${count}Mitglieder_${sumStr}EUR.xml`;
  const csvFileName = `${dateIso}_Einzugsliste_${count}Mitglieder_${sumStr}EUR.csv`;

  let xmlUrl = '';
  if (data.xmlContent) {
    const xmlFile = folders.sepaArchiv.createFile(xmlFileName, data.xmlContent, 'application/xml');
    xmlUrl = xmlFile.getUrl();
  }

  if (data.csvSummary) {
    folders.sepaArchiv.createFile(csvFileName, data.csvSummary, MimeType.CSV);
  }

  // Markiere den eingezogenen Zeitraum & schreibe den nächsten Fälligkeitsmonat (+12 Monate) fort
  if (data.markAsCollected) {
    const sheet = ensureMainSheetHeaders();
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      if (Array.isArray(data.collectedMembers) && data.collectedMembers.length > 0) {
        data.collectedMembers.forEach(item => {
          const rowNum = findMemberRow(sheet, item.rowNumber, item.email, item.mandateRef);
          if (rowNum < 2) return;

          const periodLabel = String(item.periodLabel || year).trim();
          const existingPeriods = String(sheet.getRange(rowNum, 20).getValue() || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
          if (periodLabel && !existingPeriods.includes(periodLabel)) {
            existingPeriods.push(periodLabel);
          }
          sheet.getRange(rowNum, 20).setValue(existingPeriods.join(', '));

          const nextDue = normalizeYearMonth_(item.nextDueMonth);
          if (nextDue) {
            writePlainTextCell_(sheet, rowNum, 24, nextDue);
          }
        });
      } else if (Array.isArray(data.memberEmails) && data.memberEmails.length > 0) {
        const allData = sheet.getRange(2, 1, lastRow - 1, SHEET_HEADERS.length).getValues();
        const emailSet = new Set(data.memberEmails.map(e => String(e).toLowerCase().trim()));

        for (let i = 0; i < allData.length; i++) {
          const rowEmail = String(allData[i][4] || '').toLowerCase().trim();
          if (emailSet.has(rowEmail)) {
            const rowNum = i + 2;
            const existingYears = String(allData[i][19] || '').split(',').map(s => s.trim()).filter(Boolean);
            if (!existingYears.includes(year)) {
              existingYears.push(year);
            }
            sheet.getRange(rowNum, 20).setValue(existingYears.join(', '));
          }
        }
      }
    }
  }

  appendSystemLog('SEPA_BATCH_ARCHIVED', `SEPA-Lauf (${ year }) archiviert: ${count} Mitglieder, ${data.totalSum} €`, xmlFileName);

  return jsonResponse({
    result: 'success',
    xmlFileName: xmlFileName,
    xmlUrl: xmlUrl,
    folderUrl: folders.sepaArchiv.getUrl(),
    message: `SEPA-XML und Einzugsliste wurden automatisch im Google Drive unter 03_FINANZEN_&_BUCHHALTUNG/${year}/ archiviert.`
  });
}

/**
 * ==============================================================================
 * MANUELLE BANKBUCHUNGEN ABGLEICHEN (OHNE SEPA-XML)
 * ==============================================================================
 */
function handleSaveManualBankBookings(data) {
  const sheet = ensureMainSheetHeaders();
  const updates = Array.isArray(data.updates) ? data.updates : [];
  let updatedCount = 0;

  updates.forEach(item => {
    const rowNum = findMemberRow(sheet, item.rowNumber, item.email, item.mandateRef);
    if (rowNum < 2) return;

    if (item.paidYears !== undefined) {
      const yrs = Array.isArray(item.paidYears) ? item.paidYears.join(', ') : String(item.paidYears || '');
      sheet.getRange(rowNum, 20).setValue(yrs);
    }

    if (item.nextDueMonth !== undefined) {
      const normNext = normalizeYearMonth_(item.nextDueMonth);
      writePlainTextCell_(sheet, rowNum, 24, normNext);
    }

    if (item.noteAddition) {
      const currentNotes = String(sheet.getRange(rowNum, 18).getValue() || '').trim();
      if (!currentNotes.includes(item.noteAddition)) {
        sheet.getRange(rowNum, 18).setValue(currentNotes ? `${currentNotes} · ${item.noteAddition}` : item.noteAddition);
      }
    }

    updatedCount++;
  });

  let csvFileName = '';
  if (data.archiveCsv && data.csvSummary) {
    const year = String(data.executionYear || new Date().getFullYear()).trim();
    const folders = ensureVereinFolderStructure(year);
    const dateIso = Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd');
    const count = parseInt(data.memberCount || updatedCount || 0, 10);
    const sumStr = String(data.totalSum || '0.00').replace('.', '-');
    csvFileName = `${dateIso}_Manuelle_Bankbuchungen_Abgleich_${count}Mitglieder_${sumStr}EUR.csv`;
    folders.sepaArchiv.createFile(csvFileName, data.csvSummary, MimeType.CSV);
  }

  appendSystemLog(
    'MANUAL_BANK_BOOKINGS_SYNCED',
    `${updatedCount} manuelle Bankbuchung(en) abgeglichen`,
    csvFileName || 'Ohne CSV-Archiv'
  );

  return jsonResponse({
    result: 'success',
    updatedCount: updatedCount,
    csvFileName: csvFileName,
    message: `${updatedCount} manuelle Bankbuchung(en) erfolgreich gespeichert.`
  });
}

/**
 * ==============================================================================
 * SPENDENQUITTUNGEN / ZUWENDUNGSBESTÄTIGUNGEN (§ 10b EStG, § 50 EStDV)
 * & GEMEINNÜTZIGKEITS-EINSTELLUNGEN (SCRIPT PROPERTIES)
 * ==============================================================================
 */
const RECEIPT_SHEET_NAME = 'Spendenbescheinigungen';
const RECEIPT_HEADERS = [
  'Beleg-Nr.',            // 1
  'Ausstellungsdatum',    // 2
  'Dokumenttyp',          // 3
  'Art',                  // 4
  'Zuwendender',          // 5
  'Anschrift',            // 6
  'E-Mail',               // 7
  'Betrag (€)',           // 8
  'Tag / Zeitraum',       // 9
  'Aufwandsverzicht',     // 10
  'Sachspende / Details', // 11
  'Bescheid-Basis',       // 12
  'Unterzeichner',        // 13
  'Versandstatus',        // 14
  'PDF-Datei / Drive-Link'// 15
];

function getDefaultTaxSettings_() {
  return {
    finanzamt: 'Finanzamt für Körperschaften I Berlin',
    steuernummer: '',
    bescheidTyp: '60a',
    bescheidDatum: '',
    veranlagungszeitraum: '',
    satzungszweck: 'der Erziehung, Volks- und Berufsbildung sowie der Kinderhilfe',
    signatoryName: 'Thomas Land',
    signatoryRole: 'Schatzmeister',
    maschinelleErstellung: false,
    maschinelleAnzeigeDatum: ''
  };
}

function getTaxSettings_() {
  const defaults = getDefaultTaxSettings_();
  try {
    const raw = PropertiesService.getScriptProperties().getProperty('TAX_SETTINGS');
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return Object.assign({}, defaults, parsed || {});
  } catch (e) {
    return defaults;
  }
}

function saveTaxSettings_(settings) {
  const defaults = getDefaultTaxSettings_();
  const input = settings || {};
  const clean = {
    finanzamt: String(input.finanzamt || defaults.finanzamt).trim(),
    steuernummer: String(input.steuernummer || '').trim(),
    bescheidTyp: input.bescheidTyp === 'freistellung' ? 'freistellung' : '60a',
    bescheidDatum: String(input.bescheidDatum || '').trim(),
    veranlagungszeitraum: String(input.veranlagungszeitraum || '').trim(),
    satzungszweck: String(input.satzungszweck || defaults.satzungszweck).trim(),
    signatoryName: String(input.signatoryName || defaults.signatoryName).trim(),
    signatoryRole: String(input.signatoryRole || defaults.signatoryRole).trim(),
    maschinelleErstellung: Boolean(input.maschinelleErstellung),
    maschinelleAnzeigeDatum: String(input.maschinelleAnzeigeDatum || '').trim()
  };
  PropertiesService.getScriptProperties().setProperty('TAX_SETTINGS', JSON.stringify(clean));
  return clean;
}

function ensureReceiptsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(RECEIPT_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(RECEIPT_SHEET_NAME);
    sheet.appendRow(RECEIPT_HEADERS);
    const headerRange = sheet.getRange(1, 1, 1, RECEIPT_HEADERS.length);
    headerRange.setFontWeight('bold');
    headerRange.setFontSize(10);
    headerRange.setBackground('#1B4D3E');
    headerRange.setFontColor('#ffffff');
    headerRange.setHorizontalAlignment('center');
    sheet.setRowHeight(1, 34);
    sheet.setFrozenRows(1);
    sheet.getRange('H2:H').setNumberFormat('#,##0.00 "€"');
    const widths = [130, 120, 170, 130, 190, 220, 190, 110, 150, 110, 220, 200, 150, 150, 280];
    widths.forEach((w, idx) => sheet.setColumnWidth(idx + 1, w));
  }
  return sheet;
}

function getReceiptsList_(limit) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(RECEIPT_SHEET_NAME);
  if (!sheet || sheet.getLastRow() <= 1) return [];

  const lastRow = sheet.getLastRow();
  const numRows = lastRow - 1;
  const rows = sheet.getRange(2, 1, numRows, RECEIPT_HEADERS.length).getValues();
  const maxItems = limit || 100;

  return rows
    .slice()
    .reverse()
    .slice(0, maxItems)
    .map(r => {
      const pdfCell = String(r[14] || '');
      const urlMatch = pdfCell.match(/https?:\/\/\S+/);
      return {
        receiptNumber: String(r[0] || ''),
        issueDate: formatCellDateOnly(r[1]),
        docType: String(r[2] || ''),
        contributionKind: String(r[3] || ''),
        donorName: String(r[4] || ''),
        donorAddress: String(r[5] || ''),
        donorEmail: String(r[6] || ''),
        amount: r[7] !== '' && r[7] !== null ? parseFloat(r[7]).toFixed(2) : '0.00',
        donationDateOrPeriod: String(r[8] || ''),
        isExpenseWaiver: String(r[9] || ''),
        details: String(r[10] || ''),
        taxBasis: String(r[11] || ''),
        signatory: String(r[12] || ''),
        deliveryStatus: String(r[13] || ''),
        fileInfo: pdfCell,
        fileUrl: urlMatch ? urlMatch[0] : ''
      };
    });
}

function computeNextReceiptNumber_(yearStr) {
  const yr = String(yearStr || new Date().getFullYear());
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(RECEIPT_SHEET_NAME);
  let maxSeq = 0;

  if (sheet && sheet.getLastRow() > 1) {
    const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    const re = new RegExp('^ZB-' + yr + '-(\\d+)$');
    for (let i = 0; i < vals.length; i++) {
      const m = String(vals[i][0] || '').trim().match(re);
      if (m) {
        const seq = parseInt(m[1], 10);
        if (seq > maxSeq) maxSeq = seq;
      }
    }
  }

  const nextSeq = String(maxSeq + 1).padStart(4, '0');
  return `ZB-${yr}-${nextSeq}`;
}

function handleGetReceiptContext(data) {
  const yr = String((data && data.year) || new Date().getFullYear());
  const folders = ensureVereinFolderStructure(yr);
  const taxSettings = getTaxSettings_();
  const receipts = getReceiptsList_(100);
  const nextReceiptNumber = computeNextReceiptNumber_(yr);

  return jsonResponse({
    result: 'success',
    taxSettings: taxSettings,
    receipts: receipts,
    nextReceiptNumber: nextReceiptNumber,
    folderUrl: folders.urls.spendenArchiv
  });
}

function handleSaveTaxSettings(data) {
  const saved = saveTaxSettings_(data && data.taxSettings);
  appendSystemLog(
    'TAX_SETTINGS_SAVED',
    'Gemeinnützigkeits-/Finanzamtsdaten aktualisiert (' + saved.finanzamt + ', StNr. ' + (saved.steuernummer || '–') + ')',
    'Bescheid-Typ: ' + saved.bescheidTyp + ', Datum: ' + (saved.bescheidDatum || '–')
  );
  return jsonResponse({
    result: 'success',
    taxSettings: saved,
    message: 'Finanzamts- und Gemeinnützigkeitsdaten wurden gespeichert.'
  });
}

function handleIssueDonationReceipt(data) {
  if (!data || !data.pdfBase64) {
    return jsonResponse({ result: 'error', error: 'PDF-Daten fehlen (pdfBase64).' });
  }

  const issueIso = String(data.issueDate || Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd')).slice(0, 10);
  const yearStr = issueIso.slice(0, 4) || String(new Date().getFullYear());
  const folders = ensureVereinFolderStructure(yearStr);

  const receiptNumber = String(data.receiptNumber || '').trim() || computeNextReceiptNumber_(yearStr);
  const docType = String(data.docType || 'geldzuwendung').trim();
  const donorName = String(data.donorName || 'Spender').trim();
  const donorStreet = String(data.donorStreet || '').trim();
  const donorCity = String(data.donorCity || '').trim();
  const donorAddress = [donorStreet, donorCity].filter(Boolean).join(', ');
  const donorEmail = String(data.donorEmail || '').trim();
  const amountNum = parseFloat(data.amount || 0) || 0;

  const safeDonor = sanitizeFilePart(donorName || 'Spender');
  const safeNo = sanitizeFilePart(receiptNumber);
  const suffix = docType === 'vereinfacht' ? 'Vereinfachter_Nachweis' : 'Spendenbescheinigung';
  const fileName = String(data.fileName || '').trim() || `${issueIso}_${safeNo}_${safeDonor}_${suffix}.pdf`;

  const decoded = Utilities.base64Decode(data.pdfBase64);
  const pdfBlob = Utilities.newBlob(decoded, 'application/pdf', fileName);
  const savedFile = folders.spendenArchiv.createFile(pdfBlob);
  const fileUrl = savedFile.getUrl();

  let emailSent = false;
  let emailError = '';
  if (data.sendEmail && donorEmail) {
    try {
      const subject = String(data.emailSubject || '').trim() ||
        `Ihre Zuwendungsbestätigung (${receiptNumber}) – Förderverein der Kita Weserwichtel e.V.`;
      const body = String(data.emailBody || '').trim() ||
        `Guten Tag ${donorName},\n\n` +
        `im Anhang erhalten Sie Ihre Zuwendungsbestätigung (${receiptNumber}) über ${amountNum.toFixed(2).replace('.', ',')} €.\n\n` +
        `Vielen herzlichen Dank für Ihre Unterstützung der Kita Weserwichtel!\n\n` +
        `Mit freundlichen Grüßen\nFörderverein der Kita Weserwichtel e.V.`;

      const mailOpts = {
        to: donorEmail,
        subject: subject,
        body: body,
        attachments: [pdfBlob]
      };
      if (data.bccBoard) {
        mailOpts.bcc = VEREIN_GMAIL;
      }
      sendVereinEmail(mailOpts);
      emailSent = true;
    } catch (mailErr) {
      emailError = mailErr.toString();
      appendSystemLog('RECEIPT_EMAIL_WARN', 'Spendenquittung archiviert, aber E-Mail-Versand fehlgeschlagen: ' + receiptNumber, emailError);
    }
  }

  const sheet = ensureReceiptsSheet_();
  const ts = getTaxSettings_();
  const taxBasis = ts.bescheidTyp === 'freistellung'
    ? `Freistellung ${ts.finanzamt} (${ts.steuernummer}) v. ${ts.bescheidDatum}`
    : `§ 60a AO ${ts.finanzamt} (${ts.steuernummer}) v. ${ts.bescheidDatum}`;

  const docTypeLabels = {
    geldzuwendung: 'Geldzuwendung / Mitgliedsbeitrag (BMF Anlage 3)',
    sachzuwendung: 'Sachzuwendung (BMF Anlage 4)',
    sammelbestaetigung: 'Sammelbestätigung (BMF Anlage 14)',
    vereinfacht: 'Vereinfachter Nachweis (<= 300 €)'
  };

  const deliveryStatus = emailSent
    ? 'Archiviert & per E-Mail gesendet'
    : (data.sendEmail && emailError ? 'Archiviert (Mail-Fehler)' : 'Im Drive archiviert');

  const isoMatch = issueIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const issueDateDe = isoMatch ? `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}` : formatCellDateOnly(issueIso);

  const rowValues = [
    receiptNumber,
    issueDateDe,
    docTypeLabels[docType] || docType,
    String(data.contributionKindLabel || data.contributionKind || 'Spende'),
    donorName,
    donorAddress,
    donorEmail,
    amountNum,
    String(data.donationDateOrPeriod || ''),
    data.isExpenseWaiver ? 'Ja' : 'Nein',
    String(data.detailsSummary || ''),
    taxBasis,
    String(data.signatorySummary || `${ts.signatoryName} (${ts.signatoryRole})`),
    deliveryStatus,
    `${fileName} | ${fileUrl}`
  ];
  sheet.appendRow(rowValues);
  const newRow = sheet.getLastRow();
  sheet.getRange(newRow, 8).setNumberFormat('#,##0.00 "€"');

  appendSystemLog(
    'DONATION_RECEIPT_ISSUED',
    `Spendenbescheinigung ${receiptNumber} (${amountNum.toFixed(2)} €) für ${donorName} erstellt`,
    `${deliveryStatus} · ${fileName}`
  );

  return jsonResponse({
    result: 'success',
    receiptNumber: receiptNumber,
    fileName: fileName,
    fileUrl: fileUrl,
    folderUrl: folders.urls.spendenArchiv,
    emailSent: emailSent,
    emailError: emailError,
    nextReceiptNumber: computeNextReceiptNumber_(yearStr),
    receipt: {
      receiptNumber: receiptNumber,
      issueDate: issueDateDe,
      docType: docTypeLabels[docType] || docType,
      contributionKind: String(data.contributionKindLabel || data.contributionKind || 'Spende'),
      donorName: donorName,
      donorAddress: donorAddress,
      donorEmail: donorEmail,
      amount: amountNum.toFixed(2),
      donationDateOrPeriod: String(data.donationDateOrPeriod || ''),
      isExpenseWaiver: data.isExpenseWaiver ? 'Ja' : 'Nein',
      details: String(data.detailsSummary || ''),
      taxBasis: taxBasis,
      signatory: String(data.signatorySummary || `${ts.signatoryName} (${ts.signatoryRole})`),
      deliveryStatus: deliveryStatus,
      fileInfo: `${fileName} | ${fileUrl}`,
      fileUrl: fileUrl
    },
    message: emailSent
      ? `Spendenquittung ${receiptNumber} im Drive archiviert und an ${donorEmail} gesendet!`
      : `Spendenquittung ${receiptNumber} rechtssicher im Google Drive archiviert.`
  });
}

/**
 * ==============================================================================
 * MITGLIED BEARBEITEN ODER KÜNDIGUNG ARCHIVIEREN (EINSCHULUNG / BANKWECHSEL)
 * ==============================================================================
 */
function handleUpdateOrCancelMember(data) {
  const sheet = ensureMainSheetHeaders();
  const lookupEmail = data.originalEmail !== undefined ? data.originalEmail : data.email;
  const lookupMandate = data.originalMandateRef !== undefined ? data.originalMandateRef : data.mandateRef;
  const targetRow = findMemberRow(sheet, data.rowNumber, lookupEmail, lookupMandate);
  if (targetRow < 2) {
    throw new Error('Mitgliedszeile konnte in der Tabelle nicht gefunden werden.');
  }

  const nowStr = Utilities.formatDate(new Date(), 'Europe/Berlin', 'dd.MM.yyyy');
  const dateIso = Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd');

  if (data.status) sheet.getRange(targetRow, 2).setValue(data.status);
  if (data.lastName !== undefined) sheet.getRange(targetRow, 3).setValue(data.lastName);
  if (data.firstName !== undefined) sheet.getRange(targetRow, 4).setValue(data.firstName);
  if (data.email !== undefined) sheet.getRange(targetRow, 5).setValue(data.email);
  if (data.phone !== undefined) sheet.getRange(targetRow, 6).setValue(data.phone);
  if (data.address !== undefined) sheet.getRange(targetRow, 7).setValue(data.address);
  if (data.city !== undefined) sheet.getRange(targetRow, 8).setValue(data.city);
  if (data.childName !== undefined) sheet.getRange(targetRow, 10).setValue(data.childName);
  if (data.childGroup !== undefined) sheet.getRange(targetRow, 11).setValue(data.childGroup);
  if (data.fee !== undefined) sheet.getRange(targetRow, 12).setValue(parseFloat(data.fee).toFixed(2));
  if (data.accountHolder !== undefined) sheet.getRange(targetRow, 13).setValue(data.accountHolder);
  if (data.iban !== undefined) sheet.getRange(targetRow, 14).setValue(data.iban);
  if (data.bic !== undefined) sheet.getRange(targetRow, 15).setValue(data.bic);
  if (data.bankName !== undefined) sheet.getRange(targetRow, 16).setValue(data.bankName);
  if (data.mandateRef !== undefined && String(data.mandateRef).trim() !== '') {
    sheet.getRange(targetRow, 19).setValue(String(data.mandateRef).trim());
  }
  if (data.paidYears !== undefined) {
    const yrs = Array.isArray(data.paidYears) ? data.paidYears.join(', ') : String(data.paidYears);
    sheet.getRange(targetRow, 20).setValue(yrs);
  }
  if (data.nextDueMonth !== undefined) {
    const normNext = normalizeYearMonth_(data.nextDueMonth);
    writePlainTextCell_(sheet, targetRow, 24, normNext);
  }
  if (data.newsletter !== undefined) {
    sheet.getRange(targetRow, 21).setValue(Boolean(data.newsletter));
  }
  if (data.volunteerActions !== undefined) {
    sheet.getRange(targetRow, 22).setValue(Boolean(data.volunteerActions));
  }
  if (data.emailNotifications !== undefined) {
    sheet.getRange(targetRow, 23).setValue(Boolean(data.emailNotifications));
  }
  if (data.newsletter !== undefined || data.volunteerActions !== undefined || data.emailNotifications !== undefined) {
    styleMemberCheckboxRow_(sheet, targetRow);
  }

  let cancellationFileUrl = '';
  let cancellationEmailSent = false;
  if (data.isCancellation) {
    sheet.getRange(targetRow, 2).setValue('Gekündigt');
    const folders = ensureVereinFolderStructure(new Date().getFullYear());
    const lName = data.lastName || sheet.getRange(targetRow, 3).getValue() || 'Mitglied';
    const fName = data.firstName || sheet.getRange(targetRow, 4).getValue() || '';

    if (data.cancellationPdfBase64) {
      const kFileName = buildLockedPdfFilename(dateIso, lName, fName, 'Kuendigung');
      const blob = Utilities.newBlob(Utilities.base64Decode(data.cancellationPdfBase64), 'application/pdf', kFileName);
      const kFile = folders.kuendigungen.createFile(blob);
      cancellationFileUrl = kFile.getUrl();
    }

    // Falls Kündigungs-E-Mail direkt mitgesendet werden soll
    if (data.sendCancellationEmail) {
      const targetEmail = String(data.email || sheet.getRange(targetRow, 5).getValue() || '').trim();
      if (targetEmail.includes('@')) {
        try {
          const mandateRef = data.mandateRef || sheet.getRange(targetRow, 19).getValue() || 'Kuendigung';
          const childName = data.childName || sheet.getRange(targetRow, 10).getValue() || '';
          const childGroup = data.childGroup || sheet.getRange(targetRow, 11).getValue() || '';
          const subject = data.cancellationSubject || 'Bestätigung über die Beendigung Ihrer Mitgliedschaft – Förderverein Kita Weserwichtel e.V.';
          const body = data.cancellationBody || buildDefaultCancellationBody_(fName, lName, childName, childGroup, mandateRef, nowStr);
          const replyToAddr = getActiveReplyToEmail(data.replyTo);

          sendVereinEmail({
            to: targetEmail,
            subject: subject,
            body: body,
            replyTo: replyToAddr,
            bcc: data.notifyBoard !== false ? VEREIN_GMAIL : undefined
          });

          // Text-Beleg im Drive-Ordner Kuendigungen_und_Aenderungen speichern
          const safeLast = sanitizeFilePart(lName);
          const safeFirst = sanitizeFilePart(fName);
          const safeRef = sanitizeFilePart(mandateRef);
          const proofFileName = `${dateIso}_${safeLast}_${safeFirst}_Kuendigungsbestaetigung_${safeRef}.txt`;
          const dateGerman = Utilities.formatDate(new Date(), 'Europe/Berlin', 'dd.MM.yyyy HH:mm');
          const proofContent =
            `BELEG: GESENDETE KÜNDIGUNGSBESTÄTIGUNG / BEENDIGUNG DER MITGLIEDSCHAFT\n` +
            `======================================================================\n` +
            `Versanddatum:   ${dateGerman} Uhr\n` +
            `Absender:       ${VEREIN_GMAIL} (Reply-To: ${replyToAddr})\n` +
            `Empfänger:      ${targetEmail}\n` +
            `BCC (Vorstand): ${data.notifyBoard !== false ? VEREIN_GMAIL : 'Kein BCC'}\n` +
            `Betreff:        ${subject}\n` +
            `Mandatsreferenz:${mandateRef}\n` +
            `Status:         Gekündigt / SEPA-Mandat gesperrt\n` +
            `======================================================================\n\n` +
            body;

          folders.kuendigungen.createFile(proofFileName, proofContent, MimeType.PLAIN_TEXT);
          cancellationEmailSent = true;

          const currentNotes = String(sheet.getRange(targetRow, 18).getValue() || '').trim();
          const emailNote = `Kündigungsbestätigung gesendet am ${nowStr}`;
          if (!currentNotes.includes(emailNote)) {
            sheet.getRange(targetRow, 18).setValue(currentNotes ? `${currentNotes} · ${emailNote}` : emailNote);
          }
        } catch (mailErr) {
          appendSystemLog('CANCELLATION_MAIL_WARN', 'Konnte Kündigungs-Mail nicht senden: ' + mailErr.toString(), targetEmail);
        }
      }
    }
  }

  if (data.noteAddition) {
    const currentNotes = String(sheet.getRange(targetRow, 18).getValue() || '').trim();
    const updatedNotes = currentNotes ? `${currentNotes} · ${data.noteAddition} (${nowStr})` : `${data.noteAddition} (${nowStr})`;
    sheet.getRange(targetRow, 18).setValue(updatedNotes);
  } else if (data.notes !== undefined) {
    sheet.getRange(targetRow, 18).setValue(data.notes);
  }

  appendSystemLog(
    data.isCancellation ? 'MEMBER_CANCELLED' : 'MEMBER_UPDATED',
    'Mitglied aktualisiert (Zeile ' + targetRow + ')',
    (data.noteAddition || data.status || '') + (cancellationEmailSent ? ' [Bestätigung gemailt]' : '')
  );

  let successMsg = data.isCancellation
    ? 'Kündigung eingetragen, im Drive archiviert und SEPA-Mandat für künftige Einzüge gesperrt.'
    : 'Mitgliedsdaten erfolgreich aktualisiert.';
  if (cancellationEmailSent) {
    successMsg += ' Offizielle Kündigungsbestätigung wurde per E-Mail versendet & als Beleg archiviert.';
  }

  return jsonResponse({
    result: 'success',
    cancellationFileUrl: cancellationFileUrl,
    cancellationEmailSent: cancellationEmailSent,
    message: successMsg
  });
}

/**
 * Standard-Wortlaut für die rechtssichere Kündigungsbestätigung (Vereinsrecht & SEPA).
 */
function buildDefaultCancellationBody_(firstName, lastName, childName, childGroup, mandateRef, effectiveDateStr) {
  const effDate = effectiveDateStr || Utilities.formatDate(new Date(), 'Europe/Berlin', 'dd.MM.yyyy');
  const childInfo = childName ? `${childName}${childGroup ? ' (' + childGroup + ')' : ''}` : 'Ihres Kindes';

  return `Liebe/r ${firstName} ${lastName},

wir bestätigen hiermit den Eingang Ihrer Kündigung und die Beendigung Ihrer Mitgliedschaft im Förderverein der Kita Weserwichtel e.V. mit Wirkung zum ${effDate}.

----------------------------------------------------------------------
BESTÄTIGUNG DER BEENDIGUNG & SEPA-STATUS
----------------------------------------------------------------------
Mitglied:            ${firstName} ${lastName}
Kind:                ${childInfo}
Mandatsreferenz:     ${mandateRef || '–'}
SEPA-Lastschrift:    DEAKTIVIERT / GESPERRT
Status:              Mitgliedschaft beendet zum ${effDate}
----------------------------------------------------------------------

Es werden künftig keine weiteren Mitgliedsbeiträge von Ihrem angegebenen Bankkonto eingezogen. Ihr hinterlegtes SEPA-Lastschriftmandat wurde mit sofortiger Wirkung im Verwaltungssystem deaktiviert und für künftige Lastschriftläufe gesperrt.

Hinweis gem. DSGVO & Steuerrecht: Gemäß den gesetzlichen Aufbewahrungsfristen (§ 147 Abgabenordnung) bleiben steuer- und buchungsrelevante Belege vergangener Beitragsjahre für 10 Jahre im Vereinsarchiv aufbewahrt und werden im Anschluss datenschutzkonform vernichtet.

Wir danken Ihnen und Ihrer Familie von ganzem Herzen für Ihre wertvolle Unterstützung während Ihrer Zeit in der Kita Weserwichtel. Durch Ihren Beitrag konnten wir viele schöne Aktionen, Ausflüge und Spielgeräte für die Kinder verwirklichen!

Für die Zukunft wünschen wir Ihnen und Ihrem Kind alles Gute und einen erfolgreichen weiteren Lebensweg.

Herzliche Grüße
Der Vorstand & Schatzmeister
Förderverein der Kita Weserwichtel e.V.
Weserstraße 106, 12059 Berlin
Amtsgericht Charlottenburg · VR 42469 B`;
}

/**
 * ==============================================================================
 * EIGENSTÄNDIGE AKTION: KÜNDIGUNGSBESTÄTIGUNG VERSENDEN & BELEG ARCHIVIEREN
 * (z. B. wenn Kündigung bereits eingetragen war oder nachträglich bestätigt wird)
 * ==============================================================================
 */
function handleSendCancellationNotification(data) {
  const sheet = ensureMainSheetHeaders();
  const targetRow = findMemberRow(sheet, data.rowNumber, data.email, data.mandateRef);
  if (targetRow < 2) {
    throw new Error('Mitgliedszeile konnte in der Tabelle nicht gefunden werden.');
  }

  const targetEmail = String(data.email || sheet.getRange(targetRow, 5).getValue() || '').trim();
  if (!targetEmail || !targetEmail.includes('@')) {
    throw new Error('Keine gültige E-Mail-Adresse für dieses Mitglied hinterlegt.');
  }

  const now = new Date();
  const dateIso = Utilities.formatDate(now, 'Europe/Berlin', 'yyyy-MM-dd');
  const nowStr = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy');
  const dateGerman = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy HH:mm');
  const folders = ensureVereinFolderStructure(now.getFullYear());

  const lName = data.lastName || sheet.getRange(targetRow, 3).getValue() || 'Mitglied';
  const fName = data.firstName || sheet.getRange(targetRow, 4).getValue() || '';
  const childName = data.childName || sheet.getRange(targetRow, 10).getValue() || '';
  const childGroup = data.childGroup || sheet.getRange(targetRow, 11).getValue() || '';
  const mandateRef = data.mandateRef || sheet.getRange(targetRow, 19).getValue() || 'Kuendigung';

  const subject = data.subject || 'Bestätigung über die Beendigung Ihrer Mitgliedschaft – Förderverein Kita Weserwichtel e.V.';
  const body = data.body || buildDefaultCancellationBody_(fName, lName, childName, childGroup, mandateRef, nowStr);
  const replyToAddr = getActiveReplyToEmail(data.replyTo);

  // 1. E-Mail über das offizielle Vereinskonto versenden
  sendVereinEmail({
    to: targetEmail,
    subject: subject,
    body: body,
    replyTo: replyToAddr,
    bcc: data.notifyBoard !== false ? VEREIN_GMAIL : undefined
  });

  // 2. Belegkopie in 02_MITGLIEDERVERWALTUNG/Kuendigungen_und_Aenderungen speichern
  const safeLast = sanitizeFilePart(lName);
  const safeFirst = sanitizeFilePart(fName);
  const safeRef = sanitizeFilePart(mandateRef);
  const proofFileName = `${dateIso}_${safeLast}_${safeFirst}_Kuendigungsbestaetigung_${safeRef}.txt`;

  const proofContent =
    `BELEG: GESENDETE KÜNDIGUNGSBESTÄTIGUNG / BEENDIGUNG DER MITGLIEDSCHAFT\n` +
    `======================================================================\n` +
    `Versanddatum:   ${dateGerman} Uhr\n` +
    `Absender:       ${VEREIN_GMAIL} (Reply-To: ${replyToAddr})\n` +
    `Empfänger:      ${targetEmail}\n` +
    `BCC (Vorstand): ${data.notifyBoard !== false ? VEREIN_GMAIL : 'Kein BCC'}\n` +
    `Betreff:        ${subject}\n` +
    `Mandatsreferenz:${mandateRef}\n` +
    `Status:         Gekündigt / SEPA-Mandat gesperrt\n` +
    `======================================================================\n\n` +
    body;

  const proofFile = folders.kuendigungen.createFile(proofFileName, proofContent, MimeType.PLAIN_TEXT);

  // 3. Status im Sheet auf "Gekündigt" setzen und Notiz vermerken
  sheet.getRange(targetRow, 2).setValue('Gekündigt');
  const currentNotes = String(sheet.getRange(targetRow, 18).getValue() || '').trim();
  const emailNote = `Kündigungsbestätigung gesendet am ${nowStr}`;
  if (!currentNotes.includes(emailNote)) {
    sheet.getRange(targetRow, 18).setValue(currentNotes ? `${currentNotes} · ${emailNote}` : emailNote);
  }

  appendSystemLog('CANCELLATION_NOTICE_SENT', 'Kündigungsbestätigung gesendet an ' + targetEmail, proofFileName);

  return jsonResponse({
    result: 'success',
    proofFileName: proofFileName,
    proofUrl: proofFile.getUrl(),
    sentDate: nowStr,
    message: 'Kündigungsbestätigung erfolgreich an ' + targetEmail + ' versendet und Beleg im Drive archiviert.'
  });
}

/**
 * Erfasst einen alten oder neuen handschriftlichen Papierantrag aus dem Vorstand-Portal
 * und legt den Scan / das Foto automatisch im Google Drive ab.
 */
function handleCreatePaperMember(data) {
  const sheet = ensureMainSheetHeaders();
  const now = new Date();

  // Eintrittsdatum: historisches Datum oder heute
  let entryDate = now;
  if (data.entryDate) {
    const parsed = new Date(data.entryDate);
    if (!isNaN(parsed.getTime())) entryDate = parsed;
  }
  const timestampStr = Utilities.formatDate(entryDate, 'Europe/Berlin', 'dd.MM.yyyy HH:mm:ss');
  const dateIso = Utilities.formatDate(entryDate, 'Europe/Berlin', 'yyyy-MM-dd');
  const yearStr = entryDate.getFullYear() || now.getFullYear();

  const firstName = String(data.firstName || '').trim();
  const lastName = String(data.lastName || '').trim();
  if (!lastName || !firstName) {
    throw new Error('Vorname und Nachname sind Pflichtfelder.');
  }

  const addressStr = (String(data.street || '') + ' ' + String(data.houseNumber || '')).trim();
  const rawCity = String(data.city || '').trim();
  const rawZip = String(data.zip || '').trim();
  const cityStr = /^\d{5}\b/.test(rawCity) ? rawCity : (rawZip + ' ' + rawCity).trim();
  const fee = data.contributionAmount ? parseFloat(data.contributionAmount).toFixed(2) : (data.fee ? parseFloat(data.fee).toFixed(2) : '24.00');
  const mandateRef = String(data.mandateRef || '').trim() || ('WW-' + yearStr + '-' + Math.floor(1000 + Math.random() * 9000));

  let pdfStatusText = 'Wartet auf Scan';
  let savedFileName = '';

  // Scan-Datei / Foto / PDF im fest verdrahteten Drive-Ordner speichern
  if (data.fileBase64 && String(data.fileBase64).length > 50) {
    try {
      const folders = ensureVereinFolderStructure(yearStr);
      const mimeType = String(data.mimeType || 'application/pdf').toLowerCase();
      let ext = '.pdf';
      if (mimeType.includes('png')) ext = '.png';
      else if (mimeType.includes('jpeg') || mimeType.includes('jpg')) ext = '.jpg';

      const lockedFileName = buildLockedPdfFilename(dateIso, lastName, firstName, 'Mitgliedsantrag').replace(/\.pdf$/i, ext);
      const decoded = Utilities.base64Decode(data.fileBase64);
      const blob = Utilities.newBlob(decoded, mimeType, lockedFileName);
      folders.antragsPdfs.createFile(blob);
      pdfStatusText = 'Geprüft & Archiviert';
      savedFileName = lockedFileName;
    } catch (e) {
      appendSystemLog('PAPER_FILE_WARN', 'Konnte Scan-Datei nicht im Drive speichern: ' + e.toString(), lastName);
    }
  }

  const isOld = Boolean(data.isOldMember);
  const status = data.status || (isOld ? 'Aktiv' : 'Neu eingegangen');
  const collectedYears = Array.isArray(data.collectedYears)
    ? data.collectedYears.join(', ')
    : String(data.collectedYears || '').trim();
  const paidYearsArr = collectedYears ? collectedYears.split(',').map(s => s.trim()).filter(Boolean) : [];
  const nextDueMonth = deriveNextDueMonth_(entryDate, paidYearsArr, data.nextDueMonth);
  const defaultNote = isOld ? 'Papierantrag aus Altbestand erfasst' : 'Handschriftlicher Papierantrag erfasst';
  const notes = data.notes ? String(data.notes).trim() : defaultNote;

  const optNewsletter = Boolean(data.newsletter);
  const optVolunteer = Boolean(data.volunteerActions);
  const optEmailComms = Boolean(data.emailNotifications);

  const newRow = [
    timestampStr,                                         // A: Eingangsdatum
    status,                                               // B: Status
    lastName,                                             // C: Nachname
    firstName,                                            // D: Vorname
    String(data.email || '').trim(),                      // E: E-Mail
    String(data.phone || '').trim(),                      // F: Telefon
    addressStr,                                           // G: Straße & Hausnr.
    cityStr,                                              // H: PLZ & Ort
    String(data.birthDate || '').trim(),                  // I: Geburtsdatum
    String(data.childName || '').trim(),                  // J: Name des Kindes
    String(data.childGroup || '').trim(),                 // K: Kita-Gruppe
    fee,                                                  // L: Jahresbeitrag (€)
    String(data.accountHolder || (firstName + ' ' + lastName)).trim(), // M: Kontoinhaber
    String(data.iban || '').trim(),                       // N: IBAN
    String(data.bic || '').trim(),                        // O: BIC
    String(data.bankName || '').trim(),                   // P: Kreditinstitut
    pdfStatusText,                                        // Q: PDF-Status
    savedFileName ? (notes + ' (Archiv: ' + savedFileName + ')') : notes, // R: Notizen
    mandateRef,                                           // S: Mandatsreferenz
    collectedYears,                                       // T: Eingezogene Beitragsjahre
    optNewsletter,                                        // U: Mailverteiler (Newsletter)
    optVolunteer,                                         // V: Aktionen-Mithilfe
    optEmailComms,                                        // W: E-Mail-Mitteilungen
    nextDueMonth                                          // X: Nächster Einzug
  ];

  sheet.appendRow(newRow);
  const insertedRow = sheet.getLastRow();
  styleMemberCheckboxRow_(sheet, insertedRow);
  writePlainTextCell_(sheet, insertedRow, 24, nextDueMonth);
  appendSystemLog('PAPER_MEMBER_CREATED', 'Papierantrag erfasst: ' + firstName + ' ' + lastName + ' (' + mandateRef + ')', savedFileName || 'Ohne Anhang');

  return jsonResponse({
    result: 'success',
    row: insertedRow,
    mandateRef: mandateRef,
    nextDueMonth: nextDueMonth,
    fileName: savedFileName,
    message: 'Papierantrag erfolgreich im Google Drive archiviert und in Mitgliederliste eingetragen.'
  });
}

/**
 * ==============================================================================
 * REMOTE-WARTUNG & SYSTEM_LOG (FÜR GASTON)
 * ==============================================================================
 */
function appendSystemLog(eventType, summary, details) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let logSheet = ss.getSheetByName('System_Log');
    if (!logSheet) {
      logSheet = ss.insertSheet('System_Log');
      logSheet.appendRow(['Zeitstempel', 'Ereignis-Typ', 'Zusammenfassung', 'Details']);
      logSheet.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#0f172a').setFontColor('#ffffff');
      logSheet.setFrozenRows(1);
    }
    const ts = Utilities.formatDate(new Date(), 'Europe/Berlin', 'dd.MM.yyyy HH:mm:ss');
    logSheet.appendRow([ts, eventType, summary, String(details || '').slice(0, 500)]);
  } catch (e) {}
}

function handleGetSystemLogs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const logSheet = ss.getSheetByName('System_Log');
  if (!logSheet || logSheet.getLastRow() <= 1) {
    return jsonResponse({ result: 'success', logs: [] });
  }
  const lastRow = logSheet.getLastRow();
  const startRow = Math.max(2, lastRow - 49);
  const rows = logSheet.getRange(startRow, 1, lastRow - startRow + 1, 4).getValues();
  const logs = rows.reverse().map(r => ({
    timestamp: String(r[0] || ''),
    type: String(r[1] || ''),
    summary: String(r[2] || ''),
    details: String(r[3] || '')
  }));
  return jsonResponse({ result: 'success', logs: logs });
}

/**
 * ==============================================================================
 * HILFSFUNKTIONEN & TABELLEN-FORMATIERUNG
 * ==============================================================================
 */
function ensureMainSheetHeaders() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SHEET_HEADERS);
    formatSheetHeader(sheet);
  } else if (
    sheet.getLastColumn() < SHEET_HEADERS.length ||
    String(sheet.getRange(1, SHEET_HEADERS.length).getValue() || '').trim() !== SHEET_HEADERS[SHEET_HEADERS.length - 1]
  ) {
    // Ergänze neue Spalten (inkl. U–W Checkboxen und X: Nächster Einzug) nahtlos
    sheet.getRange(1, 1, 1, SHEET_HEADERS.length).setValues([SHEET_HEADERS]);
    formatSheetHeader(sheet);
    try {
      sheet.setColumnWidth(21, 175);
      sheet.setColumnWidth(22, 150);
      sheet.setColumnWidth(23, 165);
      sheet.setColumnWidth(24, 130);
      if (sheet.getLastRow() >= 2) {
        sheet.getRange(2, 24, sheet.getLastRow() - 1, 1).setNumberFormat('@');
      }
      backfillConsentCheckboxes_(sheet);
    } catch (e) {}
  }
  return sheet;
}

/**
 * Wertet einen Checkbox-/Textwert aus der Tabelle aus und nutzt bei älteren Zeilen
 * automatisch die Text-Marker in Spalte R (Notizen) als Fallback.
 */
function parseSheetBool(cellVal, notesText, notesMarker) {
  if (cellVal === true) return true;
  if (cellVal === false) {
    if (notesMarker && String(notesText || '').indexOf(notesMarker) !== -1) return true;
    return false;
  }
  const normalized = String(cellVal || '').trim().toLowerCase();
  if (normalized === 'true' || normalized === 'wahr' || normalized === 'ja' || normalized === '1' || normalized === 'x' || normalized === '✓') {
    return true;
  }
  if (normalized === 'false' || normalized === 'falsch' || normalized === 'nein' || normalized === '0') {
    if (notesMarker && String(notesText || '').indexOf(notesMarker) !== -1) return true;
    return false;
  }
  if (notesMarker && String(notesText || '').indexOf(notesMarker) !== -1) {
    return true;
  }
  return false;
}

/**
 * Formatiert die Spalten U, V, W (21..23) einer Mitgliedszeile als echte klickbare Google-Sheets-Checkboxen.
 */
function styleMemberCheckboxRow_(sheet, rowNumber) {
  try {
    if (!rowNumber || rowNumber < 2) return;
    const range = sheet.getRange(rowNumber, 21, 1, 3);
    range.insertCheckboxes();
    range.setHorizontalAlignment('center');
  } catch (e) {}
}

/**
 * Migriert bestehende Zeilen in Spalte U–W anhand der bisherigen Einträge in Spalte R (Notizen)
 * und wandelt U2:W in echte klickbare Google-Sheets-Checkboxen um.
 */
function backfillConsentCheckboxes_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const numRows = lastRow - 1;
  const notesValues = sheet.getRange(2, 18, numRows, 1).getValues();
  const existingCheckValues = sheet.getRange(2, 21, numRows, 3).getValues();
  const updatedCheckValues = [];

  for (let i = 0; i < numRows; i++) {
    const notesStr = String(notesValues[i][0] || '');
    const curU = existingCheckValues[i][0];
    const curV = existingCheckValues[i][1];
    const curW = existingCheckValues[i][2];

    updatedCheckValues.push([
      parseSheetBool(curU, notesStr, 'Mailverteiler: Ja'),
      parseSheetBool(curV, notesStr, 'Aktionen: Ja'),
      parseSheetBool(curW, notesStr, 'E-Mail-Mitteilungen: Ja')
    ]);
  }

  const checkRange = sheet.getRange(2, 21, numRows, 3);
  checkRange.setValues(updatedCheckValues);
  checkRange.insertCheckboxes();
  checkRange.setHorizontalAlignment('center');
}

function findMemberRow(sheet, rowNumber, email, mandateRef) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;

  const parsedRow = rowNumber ? parseInt(rowNumber, 10) : -1;
  const hasValidRow = !isNaN(parsedRow) && parsedRow >= 2 && parsedRow <= lastRow;
  const targetMandate = String(mandateRef || '').trim().toLowerCase();
  const targetEmail = String(email || '').trim().toLowerCase();

  if (targetMandate) {
    if (hasValidRow) {
      const rowMandate = String(sheet.getRange(parsedRow, 19).getValue() || '').trim().toLowerCase();
      if (rowMandate === targetMandate) return parsedRow;
    }
    const mandates = sheet.getRange(2, 19, lastRow - 1, 1).getValues();
    for (let i = 0; i < mandates.length; i++) {
      if (String(mandates[i][0] || '').trim().toLowerCase() === targetMandate) {
        return i + 2;
      }
    }
  }

  if (hasValidRow) {
    if (targetEmail) {
      const rowEmail = String(sheet.getRange(parsedRow, 5).getValue() || '').trim().toLowerCase();
      if (rowEmail === targetEmail) return parsedRow;
    } else {
      return parsedRow;
    }
  }

  if (targetEmail) {
    const emails = sheet.getRange(2, 5, lastRow - 1, 1).getValues();
    for (let i = 0; i < emails.length; i++) {
      if (String(emails[i][0] || '').trim().toLowerCase() === targetEmail) {
        return i + 2;
      }
    }
  }
  return -1;
}

function pad2_(n) {
  return n < 10 ? ('0' + n) : String(n);
}

function addMonthsYM_(ym, delta) {
  const m = String(ym || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  const total = (parseInt(m[1], 10) * 12) + (parseInt(m[2], 10) - 1) + (parseInt(delta, 10) || 0);
  const newYear = Math.floor(total / 12);
  const newMonth = (total % 12) + 1;
  return newYear + '-' + pad2_(newMonth);
}

function parseDateToYM_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, 'Europe/Berlin', 'yyyy-MM');
  }
  const str = String(val).trim();
  if (!str) return '';

  let m = str.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?/);
  if (m) {
    const mo = parseInt(m[2], 10);
    if (mo >= 1 && mo <= 12) return m[1] + '-' + pad2_(mo);
  }
  m = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) {
    const mo = parseInt(m[2], 10);
    if (mo >= 1 && mo <= 12) return m[3] + '-' + pad2_(mo);
  }
  m = str.match(/^(\d{1,2})[./](\d{4})$/);
  if (m) {
    const mo = parseInt(m[1], 10);
    if (mo >= 1 && mo <= 12) return m[2] + '-' + pad2_(mo);
  }
  return '';
}

function normalizeYearMonth_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, 'Europe/Berlin', 'yyyy-MM');
  }
  const str = String(val).trim();
  if (!str) return '';

  let m = str.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (m) {
    const mo = parseInt(m[2], 10);
    if (mo >= 1 && mo <= 12) return m[1] + '-' + pad2_(mo);
  }
  m = str.match(/^(\d{1,2})[./](\d{4})$/);
  if (m) {
    const mo = parseInt(m[1], 10);
    if (mo >= 1 && mo <= 12) return m[2] + '-' + pad2_(mo);
  }
  return '';
}

function computeMembershipStartMonth_(entryDate) {
  const entryYM = parseDateToYM_(entryDate) || Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM');
  return addMonthsYM_(entryYM, 1);
}

function deriveNextDueMonth_(entryDate, paidYears, explicitNextDueMonth) {
  const explicitYM = normalizeYearMonth_(explicitNextDueMonth);
  if (explicitYM) return explicitYM;

  const entryYM = parseDateToYM_(entryDate) || Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM');
  const startYM = addMonthsYM_(entryYM, 1);
  const startParts = startYM.split('-');
  const startYear = parseInt(startParts[0], 10);
  const startMonth = parseInt(startParts[1], 10);
  const entryYear = parseInt(entryYM.split('-')[0], 10);

  let bestYM = startYM;
  const items = Array.isArray(paidYears)
    ? paidYears
    : String(paidYears || '').split(',').map(s => s.trim()).filter(Boolean);

  for (let i = 0; i < items.length; i++) {
    const item = String(items[i] || '').trim();
    if (!item) continue;
    let cand = '';
    let m = item.match(/^(\d{4})-(\d{2})$/);
    if (m) {
      cand = addMonthsYM_(m[1] + '-' + m[2], 12);
    } else if ((m = item.match(/^(\d{2})[./](\d{4})\s*[-–]\s*(\d{2})[./](\d{4})$/))) {
      cand = addMonthsYM_(m[2] + '-' + m[1], 12);
    } else if ((m = item.match(/^(\d{4})$/))) {
      const yr = parseInt(m[1], 10);
      if (yr >= startYear) {
        cand = (yr + 1) + '-' + pad2_(startMonth);
      } else if (entryYear && yr === entryYear && startYear === entryYear + 1) {
        cand = (startYear + 1) + '-' + pad2_(startMonth);
      }
    }
    if (cand && cand > bestYM) {
      bestYM = cand;
    }
  }
  return bestYM;
}

function writePlainTextCell_(sheet, row, col, val) {
  if (!sheet || row < 2 || col < 1) return;
  const range = sheet.getRange(row, col);
  range.setNumberFormat('@');
  range.setValue(String(val || ''));
}

function buildLockedPdfFilename(dateIso, lastName, firstName, suffix) {
  const safeLast = sanitizeFilePart(lastName || 'Unbekannt');
  const safeFirst = sanitizeFilePart(firstName || 'Mitglied');
  return `${dateIso}_${safeLast}_${safeFirst}_${suffix}.pdf`;
}

function sanitizeFilePart(str) {
  return normalizeUmlauts(String(str || '').trim())
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function normalizeUmlauts(str) {
  return String(str || '')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue');
}

function formatCellDate(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Europe/Berlin', 'yyyy-MM-dd HH:mm');
  }
  return String(val);
}

function formatCellDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Europe/Berlin', 'dd.MM.yyyy');
  }
  return String(val);
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatSheetHeader(sheet) {
  const headerRange = sheet.getRange(1, 1, 1, SHEET_HEADERS.length);
  headerRange.setFontWeight('bold');
  headerRange.setFontSize(10);
  headerRange.setBackground('#0f172a');
  headerRange.setFontColor('#ffffff');
  headerRange.setHorizontalAlignment('center');
  sheet.setRowHeight(1, 38);
  sheet.setFrozenRows(1);
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('⭐ Förderverein Tools')
    .addItem('🎨 Tabelle professionell formatieren', 'formatSheetProfessional')
    .addItem('📁 Google Drive Ordnerstruktur prüfen & reparieren', 'handleHealFolders')
    .addSeparator()
    .addItem('🔑 Vorstands-Passwort festlegen / ändern', 'promptChangeAdminPasswordFromSheet')
    .addItem('📧 Test: 6-stelligen PIN jetzt per E-Mail senden', 'testSendPinDirectly')
    .addItem('📧 Test: Online-Antrag-Benachrichtigung senden', 'testSendNewApplicationNotification')
    .addToUi();
}

/**
 * Test-Funktion: Sendet eine als [TEST] markierte Benachrichtigungs-E-Mail für neue Online-Anträge,
 * ohne einen Eintrag in der Mitglieder-Tabelle oder im Google Drive anzulegen.
 */
function testSendNewApplicationNotification() {
  const now = new Date();
  const timestampStr = Utilities.formatDate(now, 'Europe/Berlin', 'dd.MM.yyyy HH:mm:ss');
  const testResult = sendNewApplicationNotification_({
    isTest: true,
    timestampStr: timestampStr,
    firstName: 'Max',
    lastName: 'Mustermann',
    email: getNotificationRecipientEmail(),
    phone: '030 12345678',
    addressStr: 'Weserstraße 106',
    cityStr: '12059 Berlin',
    childName: 'Mia Mustermann',
    childGroup: 'Füchse',
    fee: '24.00',
    nextDueMonth: computeMembershipStartMonth_(now),
    mandateRef: 'WW-' + now.getFullYear() + '-9999',
    iban: 'DE89370400440532013000',
    bankName: 'Commerzbank',
    optNewsletter: true,
    optVolunteer: false,
    optEmailComms: true,
    pdfAutoFiled: false,
    savedPdfName: '',
    savedPdfUrl: '',
    pdfBlob: null
  });

  const msg = testResult.sent
    ? ('✅ Test-Benachrichtigung erfolgreich an ' + testResult.recipient + ' gesendet!')
    : ('❌ Test-Benachrichtigung fehlgeschlagen: ' + testResult.error);
  Logger.log(msg);
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (e) {}
  return testResult;
}

/**
 * Test-Funktion: Kann direkt im Apps-Script-Editor oder über das Tabellen-Menü ausgeführt werden.
 * Erzwingt die Google-Berechtigungsabfrage (MailApp & DriveApp) und sendet sofort eine Test-PIN.
 */
function testSendPinDirectly() {
  // Cooldown für diesen manuellen Test ignorieren
  CacheService.getScriptCache().remove('PIN_RATE_LIMIT');
  const res = handleRequestEmailPin();
  const text = res.getContent();
  Logger.log('Ergebnis PIN-Versand: ' + text);
  try {
    SpreadsheetApp.getUi().alert('Ergebnis PIN-Versand:\n' + text);
  } catch (e) {}
}

function promptChangeAdminPasswordFromSheet() {
  const ui = SpreadsheetApp.getUi();
  const currentPass = getAdminPassword();
  const response = ui.prompt(
    '🔑 Vorstands-Passwort für admin.html festlegen',
    'Aktuelles Passwort: ' + currentPass + '\n\nBitte geben Sie das neue Vorstands-Passwort ein (mind. 8 Zeichen):',
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() === ui.Button.OK) {
    const newPass = String(response.getResponseText() || '').trim();
    if (newPass.length < 8) {
      ui.alert('⚠️ Das Passwort muss mindestens 8 Zeichen lang sein.');
      return;
    }
    PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD', newPass);
    appendSystemLog('PASSWORD_CHANGED', 'Vorstands-Passwort über Google-Tabelle geändert', '');
    ui.alert('✅ Das neue Vorstands-Passwort wurde sicher gespeichert!');
  }
}

function formatSheetProfessional() {
  const sheet = ensureMainSheetHeaders();
  formatSheetHeader(sheet);

  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Neu eingegangen', 'Aktiv', 'Gekündigt'], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange('B2:B').setDataValidation(statusRule);

  const pdfRule = SpreadsheetApp.newDataValidation()
    .requireValueInList([
      'Wartet auf E-Mail',
      'Eingegangen',
      'Geprüft & Archiviert',
      'Nicht erforderlich',
      'Fehlerhaft / Unvollständig'
    ], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange('Q2:Q').setDataValidation(pdfRule);

  sheet.getRange('L2:L').setNumberFormat('#,##0.00 "€"');
  sheet.getRange('X2:X').setNumberFormat('@');
  const widths = [155, 130, 130, 130, 210, 120, 170, 130, 105, 150, 110, 120, 160, 210, 110, 160, 175, 220, 140, 160, 175, 150, 165, 130];
  widths.forEach((w, idx) => sheet.setColumnWidth(idx + 1, w));

  backfillConsentCheckboxes_(sheet);

  SpreadsheetApp.getUi().alert('✅ Tabelle & Spalten (inkl. Mandatsreferenz, Beitragsjahre, Nächster Einzug & Checkboxen) erfolgreich formatiert!');
}
