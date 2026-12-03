/**
 * ==============================================================================
 * Förderverein der Kita Weserwichtel e.V.
 * Vorstands- & Schatzmeister-Portal (v2.0.0)
 * ==============================================================================
 *
 * ARCHITEKTUR FÜR 1 SCHATZMEISTER (THOMAS) & 1 REMOTE-MAINTAINER (GASTON):
 * - 4-Säulen-Sicherheit: Login über Server-Passwort oder 6-stelligen E-Mail-PIN.
 * - Idiotensichere 3-Schritt-Leitplanken:
 *   [1. PDF im Drive] ➔ [2. Vorab-Mail über Vereinskonto] ➔ [3. SEPA-Einzug]
 * - Rollierendes Beitragsjahr (ab Folgemonat nach Antrag) & Doppel-Einzugs-Schutz.
 * - Duales SEPA-XML (pain.008.001.08): Lokaler Download für Deutsche Skatbank +
 *   automatische Archivierung im Google Drive inkl. CSV-Einzugsliste.
 * - Zero-Touch Fernwartung: Automatischer Versions-Check (version.json) &
 *   Remote-Fehlerprotokollierung in das Tabellenblatt 'System_Log'.
 */

(function () {
  'use strict';

  const config = window.APP_CONFIG || {
    ASSOCIATION_NAME: "Förderverein der Kita Weserwichtel e.V.",
    CREDITOR_ID: "DE83ZZZ00002910027",
    BANK_NAME: "Deutsche Skatbank (VR-Bank Altenburger Land eG)",
    BANK_IBAN: "DE67 8306 5408 0007 0069 93",
    BANK_BIC: "GENODEF1SLR",
    REGISTER_COURT: "Amtsgericht Charlottenburg (Berlin)",
    REGISTER_NUMBER: "VR 42469 B",
    CUSTOM_DOMAIN_ACTIVE: false,
    CUSTOM_DOMAIN_NAME: "foerderverein-weserwichtel.de",
    CUSTOM_DOMAIN_EMAIL: "info@foerderverein-weserwichtel.de",
    VEREIN_GMAIL: "foerdervereinweserwichtel@gmail.com",
    RECIPIENT_EMAIL: "foerdervereinweserwichtel@gmail.com",
    DATABASE_WEBHOOK_URL: "",
    VERSION: "2.0.0"
  };

  const CURRENT_YEAR = String(new Date().getFullYear());
  const GERMAN_MONTH_NAMES = [
    'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
    'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'
  ];

  function pad2(n) {
    return n < 10 ? ('0' + n) : String(n);
  }

  function getCurrentYM() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }

  function addMonthsYM(ym, delta) {
    const m = String(ym || '').trim().match(/^(\d{4})-(\d{2})$/);
    if (!m) return '';
    const total = (parseInt(m[1], 10) * 12) + (parseInt(m[2], 10) - 1) + (parseInt(delta, 10) || 0);
    const newYear = Math.floor(total / 12);
    const newMonth = (total % 12) + 1;
    return `${newYear}-${pad2(newMonth)}`;
  }

  function parseDateToYM(val) {
    if (!val) return '';
    if (val instanceof Date && !isNaN(val.getTime())) {
      return `${val.getFullYear()}-${pad2(val.getMonth() + 1)}`;
    }
    const str = String(val).trim();
    if (!str) return '';

    let m = str.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?/);
    if (m) {
      const mo = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12) return `${m[1]}-${pad2(mo)}`;
    }
    m = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (m) {
      const mo = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12) return `${m[3]}-${pad2(mo)}`;
    }
    m = str.match(/^(\d{1,2})[./](\d{4})$/);
    if (m) {
      const mo = parseInt(m[1], 10);
      if (mo >= 1 && mo <= 12) return `${m[2]}-${pad2(mo)}`;
    }
    return '';
  }

  function normalizeYearMonth(val) {
    if (!val) return '';
    if (val instanceof Date && !isNaN(val.getTime())) {
      return `${val.getFullYear()}-${pad2(val.getMonth() + 1)}`;
    }
    const str = String(val).trim();
    if (!str) return '';

    let m = str.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
    if (m) {
      const mo = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12) return `${m[1]}-${pad2(mo)}`;
    }
    m = str.match(/^(\d{1,2})[./](\d{4})$/);
    if (m) {
      const mo = parseInt(m[1], 10);
      if (mo >= 1 && mo <= 12) return `${m[2]}-${pad2(mo)}`;
    }
    return '';
  }

  function computeMembershipStartMonth(entryDate) {
    const entryYM = parseDateToYM(entryDate) || getCurrentYM();
    return addMonthsYM(entryYM, 1);
  }

  function deriveNextDueMonth(entryDate, paidYears, explicitNextDueMonth) {
    const explicitYM = normalizeYearMonth(explicitNextDueMonth);
    if (explicitYM) return explicitYM;

    const entryYM = parseDateToYM(entryDate) || getCurrentYM();
    const startYM = addMonthsYM(entryYM, 1);
    const startParts = startYM.split('-');
    const startYear = parseInt(startParts[0], 10);
    const startMonth = parseInt(startParts[1], 10);
    const entryYear = parseInt(entryYM.split('-')[0], 10);

    let bestYM = startYM;
    const items = Array.isArray(paidYears)
      ? paidYears
      : String(paidYears || '').split(',').map(s => s.trim()).filter(Boolean);

    items.forEach(rawItem => {
      const item = String(rawItem || '').trim();
      if (!item) return;
      let cand = '';
      let m = item.match(/^(\d{4})-(\d{2})$/);
      if (m) {
        cand = addMonthsYM(`${m[1]}-${m[2]}`, 12);
      } else if ((m = item.match(/^(\d{2})[./](\d{4})\s*[-–]\s*(\d{2})[./](\d{4})$/))) {
        cand = addMonthsYM(`${m[2]}-${m[1]}`, 12);
      } else if ((m = item.match(/^(\d{4})$/))) {
        const yr = parseInt(m[1], 10);
        if (yr >= startYear) {
          cand = `${yr + 1}-${pad2(startMonth)}`;
        } else if (entryYear && yr === entryYear && startYear === entryYear + 1) {
          cand = `${startYear + 1}-${pad2(startMonth)}`;
        }
      }
      if (cand && cand > bestYM) {
        bestYM = cand;
      }
    });

    return bestYM;
  }

  function getMemberStartMonth(member) {
    if (!member) return computeMembershipStartMonth('');
    return normalizeYearMonth(member.membershipStartMonth) || computeMembershipStartMonth(member.entryDate);
  }

  function getMemberNextDueMonth(member) {
    if (!member) return getCurrentYM();
    const explicit = normalizeYearMonth(member.nextDueMonth);
    if (explicit) return explicit;
    return deriveNextDueMonth(member.entryDate, member.paidYears, '');
  }

  function getDefaultCollectionCutoffYM() {
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 14);
    return `${targetDate.getFullYear()}-${pad2(targetDate.getMonth() + 1)}`;
  }

  function formatYMShort(ym) {
    const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return ym || '–';
    return `${m[2]}/${m[1]}`;
  }

  function formatPeriodAscii(startYM) {
    const endYM = addMonthsYM(startYM, 11);
    return `${formatYMShort(startYM)}-${formatYMShort(endYM)}`;
  }

  function formatFirstOfMonthDe(ym) {
    const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return '01.01.' + CURRENT_YEAR;
    return `01.${m[2]}.${m[1]}`;
  }

  function formatPeriodGermanDates(startYM) {
    const endYM = addMonthsYM(startYM, 11);
    const mEnd = String(endYM || '').match(/^(\d{4})-(\d{2})$/);
    if (!mEnd) return formatFirstOfMonthDe(startYM);
    const lastDay = new Date(parseInt(mEnd[1], 10), parseInt(mEnd[2], 10), 0).getDate();
    return `${formatFirstOfMonthDe(startYM)} – ${pad2(lastDay)}.${mEnd[2]}.${mEnd[1]}`;
  }

  function getGermanMonthName(ymOrMonth) {
    const m = String(ymOrMonth || '').match(/^(\d{4})-(\d{2})$/);
    const idx = m ? (parseInt(m[2], 10) - 1) : (parseInt(ymOrMonth, 10) - 1);
    return GERMAN_MONTH_NAMES[idx] || 'Monat';
  }

  function formatIsoDateGerman(isoStr) {
    const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${m[3]}.${m[2]}.${m[1]}`;
  }

  function resolveRetroBillingDates(member) {
    const startYM = getMemberStartMonth(member);
    const nextDueYM = getMemberNextDueMonth(member);
    const paidYears = Array.isArray(member && member.paidYears)
      ? member.paidYears.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const hasPaidHistory = paidYears.length > 0;
    const latestPaid = hasPaidHistory ? paidYears[paidYears.length - 1] : '';
    const periodMatch = latestPaid.match(/^(\d{2})[./](\d{4})\s*[-–]\s*(\d{2})[./](\d{4})$/);

    let coveredStartYM = '';
    let nextRegularDueYM = '';
    let needsSheetUpdate = false;

    if (periodMatch) {
      coveredStartYM = `${periodMatch[2]}-${periodMatch[1]}`;
      nextRegularDueYM = (nextDueYM && nextDueYM > coveredStartYM)
        ? nextDueYM
        : addMonthsYM(coveredStartYM, 12);
    } else if (hasPaidHistory || (nextDueYM && startYM && nextDueYM > startYM)) {
      coveredStartYM = addMonthsYM(nextDueYM, -12) || startYM;
      nextRegularDueYM = nextDueYM;
    } else {
      coveredStartYM = nextDueYM || startYM;
      nextRegularDueYM = addMonthsYM(coveredStartYM, 12);
      needsSheetUpdate = true;
    }

    return {
      coveredStartYM,
      coveredPeriodDe: `${formatPeriodGermanDates(coveredStartYM)} (12 Monate)`,
      nextRegularDueYM,
      needsSheetUpdate
    };
  }

  function isMemberCurrentlyCovered(member) {
    if (!member) return false;
    const startYM = getMemberStartMonth(member);
    const nextDueYM = getMemberNextDueMonth(member);
    const currentYM = getCurrentYM();
    const hasPaidHistory = Array.isArray(member.paidYears) && member.paidYears.length > 0;
    return Boolean((hasPaidHistory || (nextDueYM && startYM && nextDueYM > startYM)) && nextDueYM > currentYM);
  }

  function buildManualBookingDraft(member) {
    const origBooked = isMemberCurrentlyCovered(member);
    const origPaidYears = Array.isArray(member && member.paidYears)
      ? member.paidYears.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const origNextDueYM = getMemberNextDueMonth(member);
    const origStartYM = origBooked
      ? resolveRetroBillingDates(member).coveredStartYM
      : (origNextDueYM || getMemberStartMonth(member));
    return {
      origBooked,
      origStartYM,
      origPaidYears,
      origNextDueYM,
      booked: origBooked,
      startYM: origStartYM
    };
  }

  function computeManualBookingOutcome(member, draft) {
    if (!member || !draft) {
      return { changed: false, paidYears: [], nextDueMonth: '', periodLabel: '', actionType: 'none' };
    }
    const startYM = normalizeYearMonth(draft.startYM) || draft.origStartYM || getMemberStartMonth(member);
    const changed = (draft.booked !== draft.origBooked) || (draft.booked && startYM !== draft.origStartYM);
    if (!changed) {
      return {
        changed: false,
        paidYears: [...draft.origPaidYears],
        nextDueMonth: draft.origNextDueYM,
        periodLabel: formatPeriodAscii(startYM),
        actionType: 'none'
      };
    }

    if (draft.booked) {
      const periodLabel = formatPeriodAscii(startYM);
      const newNextDueYM = addMonthsYM(startYM, 12);
      const newPaidYears = [...draft.origPaidYears];
      if (draft.origBooked && draft.origStartYM && draft.origStartYM !== startYM) {
        const oldPeriodLabel = formatPeriodAscii(draft.origStartYM);
        const oldIdx = newPaidYears.indexOf(oldPeriodLabel);
        if (oldIdx !== -1) {
          newPaidYears.splice(oldIdx, 1);
        } else if (newPaidYears.length > 0) {
          const last = newPaidYears[newPaidYears.length - 1];
          if (/^\d{2}[./]\d{4}\s*[-–]\s*\d{2}[./]\d{4}$/.test(last) || /^\d{4}$/.test(last)) {
            newPaidYears.pop();
          }
        }
      }
      if (!newPaidYears.includes(periodLabel)) {
        newPaidYears.push(periodLabel);
      }
      return {
        changed: true,
        paidYears: newPaidYears,
        nextDueMonth: newNextDueYM,
        periodLabel,
        actionType: draft.origBooked ? 'adjusted' : 'marked_paid'
      };
    }

    const remaining = [...draft.origPaidYears];
    const oldPeriodLabel = formatPeriodAscii(draft.origStartYM);
    const matchIdx = remaining.lastIndexOf(oldPeriodLabel);
    if (matchIdx !== -1) {
      remaining.splice(matchIdx, 1);
    } else if (remaining.length > 0) {
      remaining.pop();
    }
    const resetNextDueYM = deriveNextDueMonth(member.entryDate, remaining, '');
    return {
      changed: true,
      paidYears: remaining,
      nextDueMonth: resetNextDueYM,
      periodLabel: '',
      actionType: 'marked_unpaid'
    };
  }

  function generateMandateRef(yearStr) {
    const yr = String(yearStr || CURRENT_YEAR).replace(/[^0-9]/g, '').slice(0, 4) || CURRENT_YEAR;
    const existingRefs = new Set(
      (state.members || []).map(m => String(m.mandateRef || '').trim().toUpperCase()).filter(Boolean)
    );
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate = `WW-${yr}-${Math.floor(1000 + Math.random() * 9000)}`;
      if (!existingRefs.has(candidate)) return candidate;
    }
    return `WW-${yr}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  // Fallback Demo Data (Only used when Gaston clicks "Offline-Testansicht")
  const DEMO_MEMBERS = [
    {
      id: "WW-1001",
      rowNumber: 2,
      entryDate: "2026-11-02 14:15",
      status: "Neu eingegangen",
      lastName: "Musterfrau",
      firstName: "Erika",
      email: "erika.musterfrau@beispiel.de",
      phone: "030 12345678",
      address: "Weserstraße 100",
      city: "12059 Berlin",
      birthDate: "15.05.1988",
      childName: "Lina Musterfrau",
      childGroup: "Wichtelgruppe",
      fee: "24.00",
      accountHolder: "Erika Musterfrau",
      iban: "DE67 8306 5408 0007 0069 93",
      bic: "GENODEF1SLR",
      bankName: "Deutsche Skatbank (VR-Bank Altenburger Land eG)",
      pdfStatus: "Wartet auf E-Mail",
      matchedPdfName: null,
      matchedPdfUrl: null,
      mandateRef: "WW-2026-1001",
      paidYears: [],
      nextDueMonth: "2026-12",
      notes: "Wartet auf Schritt 1 (Antrags-PDF)"
    },
    {
      id: "WW-1002",
      rowNumber: 3,
      entryDate: "2026-11-04 11:20",
      status: "Neu eingegangen",
      lastName: "Weber",
      firstName: "Michael",
      email: "m.weber@beispiel.de",
      phone: "030 55443322",
      address: "Donaustraße 78",
      city: "12043 Berlin",
      birthDate: "03.07.1982",
      childName: "Clara Weber",
      childGroup: "Wichtelgruppe",
      fee: "60.00",
      accountHolder: "Michael Weber",
      iban: "DE06 1007 0024 0555 4443 32",
      bic: "DEUTDEDBBER",
      bankName: "Deutsche Bank",
      pdfStatus: "Geprüft & Archiviert",
      matchedPdfName: "2026-11-04_Weber_Michael_Mitgliedsantrag.pdf",
      matchedPdfUrl: "#pdf-preview",
      mandateRef: "WW-2026-1002",
      paidYears: [],
      nextDueMonth: "2026-12",
      notes: "Auto-Archiv: PDF liegt vor, bereit für Schritt 2 (Vorab-Mail)"
    },
    {
      id: "WW-1003",
      rowNumber: 4,
      entryDate: "2026-10-28 09:30",
      status: "Aktiv",
      lastName: "Schmidt",
      firstName: "Alexander",
      email: "alex.schmidt@beispiel.de",
      phone: "0176 98765432",
      address: "Sonnenallee 45",
      city: "12045 Berlin",
      birthDate: "22.09.1984",
      childName: "Noah Schmidt",
      childGroup: "Räuberhöhle",
      fee: "36.00",
      accountHolder: "Alexander Schmidt",
      iban: "DE17 1005 0000 0123 4567 89",
      bic: "BELADEB1BRL",
      bankName: "Berliner Sparkasse",
      pdfStatus: "Geprüft & Archiviert",
      matchedPdfName: "2026-10-28_Schmidt_Alexander_Mitgliedsantrag.pdf",
      matchedPdfUrl: "#pdf-preview",
      mandateRef: "WW-2026-1003",
      paidYears: [],
      nextDueMonth: "2026-11",
      notes: "Pre-Notif gesendet am 29.10.2026"
    },
    {
      id: "WW-1004",
      rowNumber: 5,
      entryDate: "2026-10-15 17:45",
      status: "Aktiv",
      lastName: "Yilmaz",
      firstName: "Fatma",
      email: "fatma.yilmaz@beispiel.de",
      phone: "0172 11223344",
      address: "Pannierstraße 12",
      city: "12047 Berlin",
      birthDate: "11.02.1990",
      childName: "Emir Yilmaz",
      childGroup: "Zwergenstube",
      fee: "24.00",
      accountHolder: "Fatma Yilmaz",
      iban: "DE29 1001 0010 0987 6543 21",
      bic: "PBNKDEFF",
      bankName: "Postbank",
      pdfStatus: "Geprüft & Archiviert",
      matchedPdfName: "2026-10-15_Yilmaz_Fatma_Mitgliedsantrag.pdf",
      matchedPdfUrl: "#pdf-preview",
      mandateRef: "WW-2026-1004",
      paidYears: ["11/2026-10/2027"],
      nextDueMonth: "2027-11",
      notes: "Pre-Notif gesendet am 16.10.2026 · Beitrag 11/2026-10/2027 bereits eingezogen"
    }
  ];

  // Portal State
  const state = {
    isAuthenticated: false,
    isDemoMode: false,
    sessionToken: localStorage.getItem('ww_admin_session_token') || '',
    members: [],
    folderUrls: {},
    filter: 'ALL',
    searchQuery: '',
    selectedMemberForEmail: null,
    emailModalMode: 'standard',
    selectedMemberForPdfUpload: null,
    selectedMemberForManage: null,
    unmaskedIbans: new Set(),
    sepaCutoffMonth: getDefaultCollectionCutoffYM(),
    sepaSelectedIds: new Set(),
    manualBookingDrafts: {},
    manualBookingsFilter: 'ALL',
    manualBookingsSearch: '',
    manualBookingsFocusedMemberId: null,
    bankCompareResult: null,
    bankCompareTab: 'NEW_IN_BANK',
    bankCompareSearch: '',
    bankCompareSelectedKeys: new Set(),
    bankCompareStartMonths: {},
    bankCompareUnmatchedSelectedKeys: new Set(),
    bankCompareUnmatchedStartMonths: {},
    bankCompareReturnAfterPaperSave: false,
    bankCompareLastParsed: null,
    bankCompareLastFileName: '',
    lastFetchedAt: 0,
    paperMandateManuallyEdited: false,
    paperNextDueManuallyEdited: false,
    customDomainActive: Boolean(config.CUSTOM_DOMAIN_ACTIVE || localStorage.getItem('ww_custom_domain_active') === 'true'),
    taxSettings: null,
    receipts: [],
    nextReceiptNumber: '',
    receiptFolderUrl: '',
    receiptModalTab: 'create',
    receiptDocType: 'geldzuwendung',
    receiptBatchItems: [],
    receiptPrefillSource: null,
    receiptEmailManuallyEdited: false
  };

  function getActiveContactEmail() {
    return state.customDomainActive
      ? (config.CUSTOM_DOMAIN_EMAIL || 'info@foerderverein-weserwichtel.de')
      : (config.VEREIN_GMAIL || 'foerdervereinweserwichtel@gmail.com');
  }

  // DOM References
  const el = {
    loginOverlay: document.getElementById('loginOverlay'),
    loginForm: document.getElementById('loginForm'),
    loginPasswordInput: document.getElementById('loginPasswordInput'),
    loginSubmitBtn: document.getElementById('loginSubmitBtn'),
    loginErrorBox: document.getElementById('loginErrorBox'),
    loginInfoBox: document.getElementById('loginInfoBox'),
    requestEmailPinBtn: document.getElementById('requestEmailPinBtn'),
    enterDemoModeBtn: document.getElementById('enterDemoModeBtn'),
    loginThemeToggleBtn: document.getElementById('loginThemeToggleBtn'),

    connectionStatusBadge: document.getElementById('connectionStatusBadge'),
    connectionStatusDot: document.getElementById('connectionStatusDot'),
    connectionStatusLabel: document.getElementById('connectionStatusLabel'),
    headerMenuContainer: document.getElementById('headerMenuContainer'),
    headerMenuBtn: document.getElementById('headerMenuBtn'),
    headerMenuChevron: document.getElementById('headerMenuChevron'),
    headerMenuDropdown: document.getElementById('headerMenuDropdown'),
    openGuideBtn: document.getElementById('openGuideBtn'),
    scanInboxBtn: document.getElementById('scanInboxBtn'),
    mobileScanInboxBtn: document.getElementById('mobileScanInboxBtn'),
    mobileScanInboxLabel: document.getElementById('mobileScanInboxLabel'),
    mobileOpenPaperScanBtn: document.getElementById('mobileOpenPaperScanBtn'),
    openFoldersModalBtn: document.getElementById('openFoldersModalBtn'),
    openMaintainerModalBtn: document.getElementById('openMaintainerModalBtn'),
    installAppBtn: document.getElementById('installAppBtn'),
    refreshDataBtn: document.getElementById('refreshDataBtn'),
    themeLightBtn: document.getElementById('themeLightBtn'),
    themeDarkBtn: document.getElementById('themeDarkBtn'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    themeToggleIcon: document.getElementById('themeToggleIcon'),
    themeToggleLabel: document.getElementById('themeToggleLabel'),
    logoutBtn: document.getElementById('logoutBtn'),

    kpiActiveCount: document.getElementById('kpiActiveCount'),
    kpiAnnualSum: document.getElementById('kpiAnnualSum'),
    kpiPendingCount: document.getElementById('kpiPendingCount'),
    kpiCurrentMonthLabel: document.getElementById('kpiCurrentMonthLabel'),
    kpiReadyForSepaCount: document.getElementById('kpiReadyForSepaCount'),

    memberSearchInput: document.getElementById('memberSearchInput'),
    filterButtonGroup: document.getElementById('filterButtonGroup'),
    countFilterAll: document.getElementById('countFilterAll'),
    countFilterPending: document.getElementById('countFilterPending'),
    countFilterActive: document.getElementById('countFilterActive'),
    countFilterCancelled: document.getElementById('countFilterCancelled'),

    membersTableBody: document.getElementById('membersTableBody'),
    emptyState: document.getElementById('emptyState'),
    displayedCount: document.getElementById('displayedCount'),
    totalCount: document.getElementById('totalCount'),
    hiddenPdfFileInput: document.getElementById('hiddenPdfFileInput'),

    // Email Modal
    emailModal: document.getElementById('emailModal'),
    emailModalTitle: document.getElementById('emailModalTitle'),
    emailModalSubtitle: document.getElementById('emailModalSubtitle'),
    emailModalInfoBanner: document.getElementById('emailModalInfoBanner'),
    emailModalInfoText: document.getElementById('emailModalInfoText'),
    emailTemplateTabs: document.getElementById('emailTemplateTabs'),
    emailRetroOptionsBox: document.getElementById('emailRetroOptionsBox'),
    emailRetroDebitDate: document.getElementById('emailRetroDebitDate'),
    emailRetroCoveredPeriod: document.getElementById('emailRetroCoveredPeriod'),
    emailModalWarningBox: document.getElementById('emailModalWarningBox'),
    closeEmailModalBtn: document.getElementById('closeEmailModalBtn'),
    emailModalRecipient: document.getElementById('emailModalRecipient'),
    emailModalReplyTo: document.getElementById('emailModalReplyTo'),
    emailModalSubject: document.getElementById('emailModalSubject'),
    emailModalBody: document.getElementById('emailModalBody'),
    openMailAppBtn: document.getElementById('openMailAppBtn'),
    copyEmailTextBtn: document.getElementById('copyEmailTextBtn'),
    sendViaVereinAccountBtn: document.getElementById('sendViaVereinAccountBtn'),
    sendViaVereinAccountBtnLabel: document.getElementById('sendViaVereinAccountBtnLabel'),

    // Cancellation Email Modal
    cancellationEmailModal: document.getElementById('cancellationEmailModal'),
    closeCancellationEmailModalBtn: document.getElementById('closeCancellationEmailModalBtn'),
    cancelEmailModalRecipient: document.getElementById('cancelEmailModalRecipient'),
    cancelEmailModalReplyTo: document.getElementById('cancelEmailModalReplyTo'),
    cancelEmailModalSubject: document.getElementById('cancelEmailModalSubject'),
    cancelEmailModalBody: document.getElementById('cancelEmailModalBody'),
    cancelEmailNotifyBoardCheck: document.getElementById('cancelEmailNotifyBoardCheck'),
    openCancelMailAppBtn: document.getElementById('openCancelMailAppBtn'),
    copyCancelEmailTextBtn: document.getElementById('copyCancelEmailTextBtn'),
    sendCancelViaVereinAccountBtn: document.getElementById('sendCancelViaVereinAccountBtn'),

    // SEPA Modal
    openSepaModalBtn: document.getElementById('openSepaModalBtn'),
    sepaModal: document.getElementById('sepaModal'),
    closeSepaModalBtn: document.getElementById('closeSepaModalBtn'),
    cancelSepaModalBtn: document.getElementById('cancelSepaModalBtn'),
    sepaCutoffMonth: document.getElementById('sepaCutoffMonth'),
    sepaExecutionDate: document.getElementById('sepaExecutionDate'),
    sepaSelectedCount: document.getElementById('sepaSelectedCount'),
    sepaTotalSum: document.getElementById('sepaTotalSum'),
    sepaMemberList: document.getElementById('sepaMemberList'),
    selectAllSepaBtn: document.getElementById('selectAllSepaBtn'),
    deselectAllSepaBtn: document.getElementById('deselectAllSepaBtn'),
    sepaMarkCollectedCheck: document.getElementById('sepaMarkCollectedCheck'),
    downloadSepaXmlBtn: document.getElementById('downloadSepaXmlBtn'),

    // Manual Bank Bookings Modal
    openManualBookingsModalBtn: document.getElementById('openManualBookingsModalBtn'),
    manualBookingsModal: document.getElementById('manualBookingsModal'),
    manualBookingsModalTitle: document.getElementById('manualBookingsModalTitle'),
    manualBookingsModalSubtitle: document.getElementById('manualBookingsModalSubtitle'),
    closeManualBookingsModalBtn: document.getElementById('closeManualBookingsModalBtn'),
    cancelManualBookingsModalBtn: document.getElementById('cancelManualBookingsModalBtn'),
    manualBookingsSearchInput: document.getElementById('manualBookingsSearchInput'),
    manualBookingsShowAllBtn: document.getElementById('manualBookingsShowAllBtn'),
    manualBookingDefaultDate: document.getElementById('manualBookingDefaultDate'),
    manualBookingsSummaryText: document.getElementById('manualBookingsSummaryText'),
    manualBookingsFilterGroup: document.getElementById('manualBookingsFilterGroup'),
    manualBookingsList: document.getElementById('manualBookingsList'),
    manualBookingsArchiveCsvCheck: document.getElementById('manualBookingsArchiveCsvCheck'),
    saveManualBookingsBtn: document.getElementById('saveManualBookingsBtn'),

    // Skatbank CSV Compare Modal
    openBankCompareModalBtn: document.getElementById('openBankCompareModalBtn'),
    bankCompareModal: document.getElementById('bankCompareModal'),
    closeBankCompareModalBtn: document.getElementById('closeBankCompareModalBtn'),
    cancelBankCompareModalBtn: document.getElementById('cancelBankCompareModalBtn'),
    bankCompareDropzone: document.getElementById('bankCompareDropzone'),
    bankCompareFileInput: document.getElementById('bankCompareFileInput'),
    bankCompareSelectFileBtn: document.getElementById('bankCompareSelectFileBtn'),
    bankCompareFileMeta: document.getElementById('bankCompareFileMeta'),
    bankCompareFileMetaText: document.getElementById('bankCompareFileMetaText'),
    bankCompareResetBtn: document.getElementById('bankCompareResetBtn'),
    bankCompareResultsArea: document.getElementById('bankCompareResultsArea'),
    bankCompareTabs: document.getElementById('bankCompareTabs'),
    bcCountNew: document.getElementById('bcCountNew'),
    bcCountMatched: document.getElementById('bcCountMatched'),
    bcCountChargeback: document.getElementById('bcCountChargeback'),
    bcCountUnmatched: document.getElementById('bcCountUnmatched'),
    bcCountMissing: document.getElementById('bcCountMissing'),
    bcCountExpenses: document.getElementById('bcCountExpenses'),
    bankCompareSearchInput: document.getElementById('bankCompareSearchInput'),
    bankCompareSelectionControls: document.getElementById('bankCompareSelectionControls'),
    bcSelectAllNewBtn: document.getElementById('bcSelectAllNewBtn'),
    bcDeselectAllNewBtn: document.getElementById('bcDeselectAllNewBtn'),
    bankCompareList: document.getElementById('bankCompareList'),
    bankCompareArchiveBox: document.getElementById('bankCompareArchiveBox'),
    bankCompareArchiveCsvCheck: document.getElementById('bankCompareArchiveCsvCheck'),
    downloadBankCompareReportBtn: document.getElementById('downloadBankCompareReportBtn'),
    createUnmatchedMembersBtn: document.getElementById('createUnmatchedMembersBtn'),
    applyBankCompareMatchesBtn: document.getElementById('applyBankCompareMatchesBtn'),

    // Manage / Cancel Member Modal
    manageMemberModal: document.getElementById('manageMemberModal'),
    closeManageMemberModalBtn: document.getElementById('closeManageMemberModalBtn'),
    cancelManageMemberBtn: document.getElementById('cancelManageMemberBtn'),
    manageMemberForm: document.getElementById('manageMemberForm'),
    manageMemberTitle: document.getElementById('manageMemberTitle'),
    editFirstName: document.getElementById('editFirstName'),
    editLastName: document.getElementById('editLastName'),
    editChildName: document.getElementById('editChildName'),
    editChildGroup: document.getElementById('editChildGroup'),
    editFee: document.getElementById('editFee'),
    editEmail: document.getElementById('editEmail'),
    editPhone: document.getElementById('editPhone'),
    editAddress: document.getElementById('editAddress'),
    editCity: document.getElementById('editCity'),
    editIban: document.getElementById('editIban'),
    editMandateRef: document.getElementById('editMandateRef'),
    editNextDueMonth: document.getElementById('editNextDueMonth'),
    editPaidYears: document.getElementById('editPaidYears'),
    quickMarkPaidInManageBtn: document.getElementById('quickMarkPaidInManageBtn'),
    quickUndoPaidInManageBtn: document.getElementById('quickUndoPaidInManageBtn'),
    editNotes: document.getElementById('editNotes'),
    editNewsletterCheck: document.getElementById('editNewsletterCheck'),
    editVolunteerCheck: document.getElementById('editVolunteerCheck'),
    editEmailCommsCheck: document.getElementById('editEmailCommsCheck'),
    editCancelCheck: document.getElementById('editCancelCheck'),
    editCancellationPdfInput: document.getElementById('editCancellationPdfInput'),
    manageCancelEmailPrompt: document.getElementById('manageCancelEmailPrompt'),
    manageSendCancelEmailCheck: document.getElementById('manageSendCancelEmailCheck'),
    previewCancelEmailFromManageBtn: document.getElementById('previewCancelEmailFromManageBtn'),
    manageCancelAlreadySentNotice: document.getElementById('manageCancelAlreadySentNotice'),
    manageCorrectionEmailBox: document.getElementById('manageCorrectionEmailBox'),
    openRetroEmailFromManageBtn: document.getElementById('openRetroEmailFromManageBtn'),
    openScheduleUpdateEmailFromManageBtn: document.getElementById('openScheduleUpdateEmailFromManageBtn'),

    // Folders & Maintainer Modal
    foldersModal: document.getElementById('foldersModal'),
    closeFoldersModalBtn: document.getElementById('closeFoldersModalBtn'),
    linkFolderSheet: document.getElementById('linkFolderSheet'),
    linkFolderAntraege: document.getElementById('linkFolderAntraege'),
    linkFolderPreNotifs: document.getElementById('linkFolderPreNotifs'),
    linkFolderKuendigungen: document.getElementById('linkFolderKuendigungen'),
    linkFolderSepaArchiv: document.getElementById('linkFolderSepaArchiv'),
    linkFolderSpenden: document.getElementById('linkFolderSpenden'),
    healFoldersBtn: document.getElementById('healFoldersBtn'),
    loadSystemLogsBtn: document.getElementById('loadSystemLogsBtn'),
    domainStatusText: document.getElementById('domainStatusText'),
    toggleCustomDomainBtn: document.getElementById('toggleCustomDomainBtn'),
    newAdminPasswordInput: document.getElementById('newAdminPasswordInput'),
    saveAdminPasswordBtn: document.getElementById('saveAdminPasswordBtn'),
    systemLogsBox: document.getElementById('systemLogsBox'),

    // PWA Install Modal
    installModal: document.getElementById('installModal'),
    closeInstallModalBtn: document.getElementById('closeInstallModalBtn'),
    dismissInstallModalBtn: document.getElementById('dismissInstallModalBtn'),
    triggerNativeInstallBtn: document.getElementById('triggerNativeInstallBtn'),

    // Druckvorlage & Papierantrag-Scanner
    printBlankFormBtn: document.getElementById('printBlankFormBtn'),
    openPaperScanModalBtn: document.getElementById('openPaperScanModalBtn'),
    quickAddPaperMemberBtn: document.getElementById('quickAddPaperMemberBtn'),
    paperScanModal: document.getElementById('paperScanModal'),
    closePaperScanModalBtn: document.getElementById('closePaperScanModalBtn'),
    cancelPaperScanBtn: document.getElementById('cancelPaperScanBtn'),
    paperScanForm: document.getElementById('paperScanForm'),
    paperFileInput: document.getElementById('paperFileInput'),
    triggerPaperFileBtn: document.getElementById('triggerPaperFileBtn'),
    paperDropzone: document.getElementById('paperDropzone'),
    paperUploadPrompt: document.getElementById('paperUploadPrompt'),
    paperFileLoadedContainer: document.getElementById('paperFileLoadedContainer'),
    paperFileNameLabel: document.getElementById('paperFileNameLabel'),
    paperFileSizeLabel: document.getElementById('paperFileSizeLabel'),
    removePaperFileBtn: document.getElementById('removePaperFileBtn'),
    paperPreviewArea: document.getElementById('paperPreviewArea'),
    paperZoomHint: document.getElementById('paperZoomHint'),
    rotatePaperLeftBtn: document.getElementById('rotatePaperLeftBtn'),
    rotatePaperRightBtn: document.getElementById('rotatePaperRightBtn'),
    paperTypeNew: document.getElementById('paperTypeNew'),
    paperTypeOld: document.getElementById('paperTypeOld'),
    labelPaperTypeNew: document.getElementById('labelPaperTypeNew'),
    labelPaperTypeOld: document.getElementById('labelPaperTypeOld'),
    paperFirstName: document.getElementById('paperFirstName'),
    paperLastName: document.getElementById('paperLastName'),
    paperEmail: document.getElementById('paperEmail'),
    paperPhone: document.getElementById('paperPhone'),
    paperAddress: document.getElementById('paperAddress'),
    paperCity: document.getElementById('paperCity'),
    paperChildName: document.getElementById('paperChildName'),
    paperChildGroup: document.getElementById('paperChildGroup'),
    paperAccountHolder: document.getElementById('paperAccountHolder'),
    paperFee: document.getElementById('paperFee'),
    paperIban: document.getElementById('paperIban'),
    paperIbanFeedback: document.getElementById('paperIbanFeedback'),
    paperBankName: document.getElementById('paperBankName'),
    paperBic: document.getElementById('paperBic'),
    paperMandateRef: document.getElementById('paperMandateRef'),
    regeneratePaperMandateBtn: document.getElementById('regeneratePaperMandateBtn'),
    paperEntryDate: document.getElementById('paperEntryDate'),
    paperNextDueMonth: document.getElementById('paperNextDueMonth'),
    paperPaidYears: document.getElementById('paperPaidYears'),
    paperNotes: document.getElementById('paperNotes'),
    paperNewsletterCheck: document.getElementById('paperNewsletterCheck'),
    paperVolunteerCheck: document.getElementById('paperVolunteerCheck'),
    paperEmailCommsCheck: document.getElementById('paperEmailCommsCheck'),
    savePaperMemberBtn: document.getElementById('savePaperMemberBtn'),

    // Donation Receipt Modal (Spendenquittung)
    openDonationReceiptModalBtn: document.getElementById('openDonationReceiptModalBtn'),
    menuOpenDonationReceiptBtn: document.getElementById('menuOpenDonationReceiptBtn'),
    openReceiptFromManageBtn: document.getElementById('openReceiptFromManageBtn'),
    donationReceiptModal: document.getElementById('donationReceiptModal'),
    closeDonationReceiptModalBtn: document.getElementById('closeDonationReceiptModalBtn'),
    cancelDonationReceiptBtn: document.getElementById('cancelDonationReceiptBtn'),
    receiptHistoryCount: document.getElementById('receiptHistoryCount'),
    toggleTaxSettingsBtn: document.getElementById('toggleTaxSettingsBtn'),
    taxSettingsStatusPill: document.getElementById('taxSettingsStatusPill'),
    receiptTaxSettingsBox: document.getElementById('receiptTaxSettingsBox'),
    taxValiditySummaryBadge: document.getElementById('taxValiditySummaryBadge'),
    taxBescheidTyp: document.getElementById('taxBescheidTyp'),
    taxFinanzamt: document.getElementById('taxFinanzamt'),
    taxSteuernummer: document.getElementById('taxSteuernummer'),
    taxBescheidDatum: document.getElementById('taxBescheidDatum'),
    taxVeranlagungszeitraumWrap: document.getElementById('taxVeranlagungszeitraumWrap'),
    taxVeranlagungszeitraum: document.getElementById('taxVeranlagungszeitraum'),
    taxSatzungszweckWrap: document.getElementById('taxSatzungszweckWrap'),
    taxSatzungszweck: document.getElementById('taxSatzungszweck'),
    taxSignatoryName: document.getElementById('taxSignatoryName'),
    taxSignatoryRole: document.getElementById('taxSignatoryRole'),
    taxMaschinelleCheck: document.getElementById('taxMaschinelleCheck'),
    taxMaschinelleDatum: document.getElementById('taxMaschinelleDatum'),
    saveTaxSettingsBtn: document.getElementById('saveTaxSettingsBtn'),
    receiptCreateTabPanel: document.getElementById('receiptCreateTabPanel'),
    receiptHistoryTabPanel: document.getElementById('receiptHistoryTabPanel'),
    receiptDocTypeGrid: document.getElementById('receiptDocTypeGrid'),
    receiptLegalNoticeBox: document.getElementById('receiptLegalNoticeBox'),
    receiptMemberPrefillSelect: document.getElementById('receiptMemberPrefillSelect'),
    receiptDonorName: document.getElementById('receiptDonorName'),
    receiptDonorEmail: document.getElementById('receiptDonorEmail'),
    receiptDonorStreet: document.getElementById('receiptDonorStreet'),
    receiptDonorCity: document.getElementById('receiptDonorCity'),
    receiptNumberInput: document.getElementById('receiptNumberInput'),
    receiptIssueDate: document.getElementById('receiptIssueDate'),
    receiptKindWrap: document.getElementById('receiptKindWrap'),
    receiptContributionKind: document.getElementById('receiptContributionKind'),
    receiptSingleFieldsBox: document.getElementById('receiptSingleFieldsBox'),
    receiptAmountLabel: document.getElementById('receiptAmountLabel'),
    receiptAmountInput: document.getElementById('receiptAmountInput'),
    receiptDonationDate: document.getElementById('receiptDonationDate'),
    receiptExpenseWaiverWrap: document.getElementById('receiptExpenseWaiverWrap'),
    receiptExpenseWaiverCheck: document.getElementById('receiptExpenseWaiverCheck'),
    receiptAmountWordsPreview: document.getElementById('receiptAmountWordsPreview'),
    receiptBatchSection: document.getElementById('receiptBatchSection'),
    receiptPeriodStart: document.getElementById('receiptPeriodStart'),
    receiptPeriodEnd: document.getElementById('receiptPeriodEnd'),
    addReceiptBatchItemBtn: document.getElementById('addReceiptBatchItemBtn'),
    receiptBatchItemsList: document.getElementById('receiptBatchItemsList'),
    receiptSachSection: document.getElementById('receiptSachSection'),
    receiptItemDescription: document.getElementById('receiptItemDescription'),
    receiptValuationDocsCheck: document.getElementById('receiptValuationDocsCheck'),
    receiptSignatoryRow: document.getElementById('receiptSignatoryRow'),
    receiptIssuePlace: document.getElementById('receiptIssuePlace'),
    receiptSignatoryName: document.getElementById('receiptSignatoryName'),
    receiptSignatoryRole: document.getElementById('receiptSignatoryRole'),
    receiptBccBoardCheck: document.getElementById('receiptBccBoardCheck'),
    receiptEmailSubject: document.getElementById('receiptEmailSubject'),
    receiptEmailBody: document.getElementById('receiptEmailBody'),
    receiptHistorySearchInput: document.getElementById('receiptHistorySearchInput'),
    receiptHistoryFolderLink: document.getElementById('receiptHistoryFolderLink'),
    receiptHistoryList: document.getElementById('receiptHistoryList'),
    receiptCreateFooterActions: document.getElementById('receiptCreateFooterActions'),
    previewDonationReceiptBtn: document.getElementById('previewDonationReceiptBtn'),
    archiveDonationReceiptBtn: document.getElementById('archiveDonationReceiptBtn'),
    sendDonationReceiptBtn: document.getElementById('sendDonationReceiptBtn'),

    // Toast
    toastNotification: document.getElementById('toastNotification'),
    toastMessage: document.getElementById('toastMessage'),
    toastIcon: document.getElementById('toastIcon')
  };

  state.paperFile = null;

  let deferredPrompt = null;

  const THEME_STORAGE_KEY = 'ww_admin_theme';

  function getPreferredTheme() {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'dark' || stored === 'light') return stored;
    } catch (e) {}
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  function applyTheme(theme, persist = false) {
    const isDark = theme === 'dark';
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.toggle('dark', isDark);
    }
    const metaTheme = typeof document.querySelector === 'function'
      ? document.querySelector('meta[name="theme-color"]')
      : null;
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0c1412' : '#1B4D3E');
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
      } catch (e) {}
    }
    syncThemeUi(isDark);
  }

  function syncThemeUi(isDarkOverride) {
    const isDark = typeof isDarkOverride === 'boolean'
      ? isDarkOverride
      : Boolean(document.documentElement && document.documentElement.classList && document.documentElement.classList.contains('dark'));
    if (el.themeToggleIcon) el.themeToggleIcon.textContent = isDark ? '☀️' : '🌙';
    if (el.themeToggleLabel) el.themeToggleLabel.textContent = isDark ? 'Hell' : 'Dunkel';
    if (el.themeToggleBtn) {
      el.themeToggleBtn.title = isDark ? 'Zum Hellmodus wechseln' : 'Zum Dunkelmodus wechseln';
      el.themeToggleBtn.setAttribute('aria-pressed', String(isDark));
    }
    if (el.themeLightBtn) {
      el.themeLightBtn.classList.toggle('is-active', !isDark);
      el.themeLightBtn.setAttribute('aria-pressed', String(!isDark));
    }
    if (el.themeDarkBtn) {
      el.themeDarkBtn.classList.toggle('is-active', isDark);
      el.themeDarkBtn.setAttribute('aria-pressed', String(isDark));
    }
    if (el.loginThemeToggleBtn) {
      el.loginThemeToggleBtn.textContent = isDark ? '☀️ Hellmodus' : '🌙 Dunkelmodus';
      el.loginThemeToggleBtn.setAttribute('aria-pressed', String(isDark));
    }
  }

  function openHeaderMenu() {
    if (!el.headerMenuDropdown || !el.headerMenuBtn) return;
    el.headerMenuDropdown.classList.remove('hidden');
    el.headerMenuBtn.setAttribute('aria-expanded', 'true');
    if (el.headerMenuChevron) el.headerMenuChevron.classList.add('rotate-180');
  }

  function closeHeaderMenu() {
    if (!el.headerMenuDropdown || !el.headerMenuBtn) return;
    el.headerMenuDropdown.classList.add('hidden');
    el.headerMenuBtn.setAttribute('aria-expanded', 'false');
    if (el.headerMenuChevron) el.headerMenuChevron.classList.remove('rotate-180');
  }

  function toggleHeaderMenu() {
    if (!el.headerMenuDropdown) return;
    if (el.headerMenuDropdown.classList.contains('hidden')) {
      openHeaderMenu();
    } else {
      closeHeaderMenu();
    }
  }

  function toggleTheme() {
    const isCurrentlyDark = Boolean(
      document.documentElement &&
      document.documentElement.classList &&
      document.documentElement.classList.contains('dark')
    );
    applyTheme(isCurrentlyDark ? 'light' : 'dark', true);
  }

  function setupThemeSync() {
    applyTheme(getPreferredTheme(), false);

    window.addEventListener('storage', (e) => {
      if (e && e.key === THEME_STORAGE_KEY && (e.newValue === 'dark' || e.newValue === 'light')) {
        applyTheme(e.newValue, false);
      }
    });

    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onOsThemeChange = (e) => {
        let hasOverride = false;
        try {
          const s = localStorage.getItem(THEME_STORAGE_KEY);
          hasOverride = (s === 'dark' || s === 'light');
        } catch (err) {}
        if (!hasOverride) {
          applyTheme(e.matches ? 'dark' : 'light', false);
        }
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onOsThemeChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onOsThemeChange);
    }
  }

  /**
   * Initialize Portal
   */
  function init() {
    setupThemeSync();
    setupGlobalErrorTelemetry();
    setupEventListeners();
    registerServiceWorker();
    setupPwaInstall();
    checkRemoteVersionUpdate();

    // Update year & month labels
    const defaultCutoff = getDefaultCollectionCutoffYM();
    if (el.kpiCurrentMonthLabel) el.kpiCurrentMonthLabel.textContent = formatYMShort(defaultCutoff);
    document.querySelectorAll('.kpiYearText').forEach(node => {
      node.textContent = CURRENT_YEAR;
    });

    // If a saved session token exists, automatically attempt live login
    if (state.sessionToken) {
      el.loginOverlay.classList.add('hidden');
      state.isAuthenticated = true;
      fetchMembers();
    } else if (sessionStorage.getItem('ww_admin_demo_active') === 'true') {
      enterDemoMode();
    }
  }

  /**
   * Zero-Touch Remote Auto-Updater:
   * Checks version.json on GitHub whenever the Treasurer opens or focuses the app.
   */
  async function checkRemoteVersionUpdate() {
    if (window.location.protocol === 'file:') return;
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const storedVersion = localStorage.getItem('ww_app_build_version');
      if (data && data.version) {
        if (storedVersion && storedVersion !== data.version) {
          localStorage.setItem('ww_app_build_version', data.version);
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map(k => caches.delete(k)));
          }
          window.location.reload();
          return;
        }
        localStorage.setItem('ww_app_build_version', data.version);
      }
    } catch (e) {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkRemoteVersionUpdate();
      if (state.isAuthenticated && !state.isDemoMode && (Date.now() - state.lastFetchedAt > 60000)) {
        fetchMembers({ silent: true });
      }
    }
  });

  /**
   * Remote Error Telemetry (Logs unexpected browser errors on the Treasurer's computer to Google Sheets)
   */
  function setupGlobalErrorTelemetry() {
    window.addEventListener('error', (event) => {
      reportClientError(event.message || 'JS Error', `${event.filename || ''}:${event.lineno || ''}`);
    });
  }

  function reportClientError(message, details) {
    if (!config.DATABASE_WEBHOOK_URL || state.isDemoMode) return;
    fetch(config.DATABASE_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'logClientError',
        message: message,
        details: `${details} | UA: ${navigator.userAgent}`
      })
    }).catch(() => {});
  }

  /**
   * Backend API Caller
   */
  async function callBackendApi(payload) {
    if (!config.DATABASE_WEBHOOK_URL) {
      throw new Error('Keine DATABASE_WEBHOOK_URL in config.js hinterlegt.');
    }
    const bodyObj = Object.assign({}, payload, { token: state.sessionToken });
    const response = await fetch(config.DATABASE_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bodyObj)
    });
    if (!response.ok) {
      throw new Error('Server-Antwort: HTTP ' + response.status);
    }
    const rawText = await response.text();
    let result;
    try {
      result = JSON.parse(rawText);
    } catch (e) {
      if (rawText.includes('<html') || rawText.includes('<!DOCTYPE')) {
        throw new Error('Google Apps Script Zugriff gesperrt: Bitte Bereitstellung prüfen (Einstellung "Wer hat Zugriff" muss auf "Jeder" stehen).');
      }
      throw new Error('Ungültige Antwort vom Server: ' + rawText.slice(0, 100));
    }
    if (result && (result.result === 'unauthorized' || result.status === 'unauthorized')) {
      handleLogout('Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.');
      throw new Error('Nicht autorisiert');
    }
    return result;
  }

  /**
   * Authentication Handlers
   */
  async function handleLoginSubmit(e) {
    e.preventDefault();
    const inputVal = (el.loginPasswordInput.value || '').trim();
    if (!inputVal) return;

    el.loginErrorBox.classList.add('hidden');
    el.loginInfoBox.classList.add('hidden');
    el.loginSubmitBtn.disabled = true;
    el.loginSubmitBtn.textContent = 'Prüfe Zugangsberechtigung...';

    try {
      const isSixDigitPin = /^\d{6}$/.test(inputVal);
      const res = await callBackendApi({
        action: 'login',
        password: isSixDigitPin ? '' : inputVal,
        pin: isSixDigitPin ? inputVal : '',
        userAgent: navigator.userAgent
      });

      if (res.result === 'success' && res.token) {
        state.sessionToken = res.token;
        state.isAuthenticated = true;
        state.isDemoMode = false;
        localStorage.setItem('ww_admin_session_token', res.token);
        try { sessionStorage.removeItem('ww_admin_demo_active'); } catch (e) {}
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('next') === 'anleitung') {
          window.location.href = 'admin-anleitung.html';
          return;
        }
        el.loginPasswordInput.value = '';
        el.loginOverlay.classList.add('hidden');
        showToast('Erfolgreich mit Vereins-Tresor verbunden!', 'success');
        await fetchMembers();
      } else if (res.row !== undefined && !res.token) {
        el.loginErrorBox.innerHTML =
          '⚠️ <strong>Google Apps Script muss noch aktualisiert werden (läuft noch auf v1.0):</strong><br/>' +
          'Bitte kopieren Sie den neuen Code aus <code>integrations/google-sheets/Code.gs</code> in Ihre Google-Tabelle (<em>Erweiterungen ➔ Apps Script</em>) und wählen Sie <em>Bereitstellen ➔ Bereitstellungen verwalten ➔ ✏️ Bearbeiten ➔ Neue Version</em>.';
        el.loginErrorBox.classList.remove('hidden');
      } else {
        el.loginErrorBox.textContent = res.error || 'Anmeldung fehlgeschlagen.';
        el.loginErrorBox.classList.remove('hidden');
      }
    } catch (err) {
      el.loginErrorBox.textContent = 'Verbindungsfehler zum Google-Script. Nutzen Sie zum Offline-Testen unten die "Offline-Testansicht". (' + err.message + ')';
      el.loginErrorBox.classList.remove('hidden');
    } finally {
      el.loginSubmitBtn.disabled = false;
      el.loginSubmitBtn.innerHTML = '<span>🔓 Sicher anmelden & Mitgliederdaten laden</span>';
    }
  }

  async function handleRequestEmailPin() {
    el.loginErrorBox.classList.add('hidden');
    el.loginInfoBox.classList.add('hidden');
    el.requestEmailPinBtn.disabled = true;
    el.requestEmailPinBtn.textContent = 'Sende 6-stelligen PIN...';

    try {
      const res = await callBackendApi({ action: 'requestEmailPin' });
      if (res.row !== undefined) {
        el.loginErrorBox.innerHTML =
          '⚠️ <strong>Es wurde keine E-Mail gesendet, weil in Google Sheets noch das alte Script (v1.0) aktiv ist!</strong><br/>' +
          '1. Öffnen Sie die Google-Tabelle ➔ <em>Erweiterungen ➔ Apps Script</em>.<br/>' +
          '2. Ersetzen Sie den Code durch die neue Datei <code>integrations/google-sheets/Code.gs</code>.<br/>' +
          '3. Klicken Sie oben rechts auf <em>Bereitstellen ➔ Bereitstellungen verwalten ➔ ✏️ Bearbeiten ➔ Version: „Neue Version“ ➔ Bereitstellen</em> und bestätigen Sie einmalig die Google-Berechtigung für Mail & Drive.';
        el.loginErrorBox.classList.remove('hidden');
      } else if (res.result === 'success') {
        el.loginInfoBox.textContent = res.message + ' Bitte geben Sie den 6-stelligen Code oben in das Feld ein.';
        el.loginInfoBox.classList.remove('hidden');
      } else {
        el.loginErrorBox.textContent = res.error || 'Konnte PIN nicht senden.';
        el.loginErrorBox.classList.remove('hidden');
      }
    } catch (err) {
      el.loginErrorBox.textContent = 'Fehler beim Senden des PINs: ' + err.message;
      el.loginErrorBox.classList.remove('hidden');
    } finally {
      el.requestEmailPinBtn.disabled = false;
      el.requestEmailPinBtn.textContent = '📧 6-stelligen Einmal-PIN an Vereins-E-Mail senden';
    }
  }

  function enterDemoMode() {
    state.isDemoMode = true;
    state.isAuthenticated = true;
    try { sessionStorage.setItem('ww_admin_demo_active', 'true'); } catch (e) {}
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('next') === 'anleitung') {
      window.location.href = 'admin-anleitung.html';
      return;
    }
    const saved = localStorage.getItem('ww_admin_demo_members_v2');
    if (saved) {
      try {
        state.members = JSON.parse(saved);
      } catch (e) {
        state.members = JSON.parse(JSON.stringify(DEMO_MEMBERS));
      }
    } else {
      state.members = JSON.parse(JSON.stringify(DEMO_MEMBERS));
    }
    loadDemoReceiptState();
    el.loginOverlay.classList.add('hidden');
    renderAll();
    showToast('Offline-Testansicht geladen.', 'info');
  }

  function handleLogout(reasonMsg) {
    closeHeaderMenu();
    state.sessionToken = '';
    state.isAuthenticated = false;
    state.isDemoMode = false;
    localStorage.removeItem('ww_admin_session_token');
    try { sessionStorage.removeItem('ww_admin_demo_active'); } catch (e) {}
    el.loginOverlay.classList.remove('hidden');
    if (reasonMsg && typeof reasonMsg === 'string') {
      el.loginErrorBox.textContent = reasonMsg;
      el.loginErrorBox.classList.remove('hidden');
    }
  }

  function saveDemoState() {
    if (state.isDemoMode) {
      localStorage.setItem('ww_admin_demo_members_v2', JSON.stringify(state.members));
    }
  }

  /**
   * Fetch Members & Locked Folder Links
   */
  async function fetchMembers(options) {
    const opts = options || {};
    const silent = Boolean(opts.silent);

    if (state.isDemoMode) {
      renderAll();
      return true;
    }

    try {
      if (!silent) {
        showToast('Synchronisiere mit Google Sheets & Google Drive...', 'info');
      }
      const res = await callBackendApi({ action: 'getMembers' });
      if (res && Array.isArray(res.members)) {
        state.members = res.members;
        state.lastFetchedAt = Date.now();
        if (res.folderUrls) {
          state.folderUrls = res.folderUrls;
          updateFolderModalLinks();
        }
        if (typeof res.customDomainActive === 'boolean') {
          state.customDomainActive = res.customDomainActive;
          localStorage.setItem('ww_custom_domain_active', String(res.customDomainActive));
        }
        if (res.taxSettings) {
          state.taxSettings = res.taxSettings;
        }
        renderAll();
        if (!silent) {
          showToast('Mitglieder & Drive-PDFs erfolgreich abgeglichen!', 'success');
        }
        return true;
      }
      return false;
    } catch (err) {
      console.warn('Fehler beim Abruf:', err);
      showToast('Verbindungsproblem: ' + err.message, 'warning');
      return false;
    }
  }

  function updateFolderModalLinks() {
    const u = state.folderUrls || {};
    if (el.linkFolderSheet && u.sheet) el.linkFolderSheet.href = u.sheet;
    if (el.linkFolderAntraege && u.antragsPdfs) el.linkFolderAntraege.href = u.antragsPdfs;
    if (el.linkFolderPreNotifs && u.preNotifs) el.linkFolderPreNotifs.href = u.preNotifs;
    if (el.linkFolderKuendigungen && u.kuendigungen) el.linkFolderKuendigungen.href = u.kuendigungen;
    if (el.linkFolderSepaArchiv && u.sepaArchiv) el.linkFolderSepaArchiv.href = u.sepaArchiv;
    if (el.linkFolderSpenden && u.spendenArchiv) el.linkFolderSpenden.href = u.spendenArchiv;
  }

  /**
   * Step 1 Helper: Check if Member has Signed PDF on File
   */
  function memberHasPdf(member) {
    const s = String(member.pdfStatus || '').toLowerCase();
    return Boolean(
      member.matchedPdfName ||
      s.includes('geprüft') ||
      s.includes('archiviert') ||
      s.includes('erhalten') ||
      s === 'eingegangen'
    );
  }

  /**
   * Helper: Check if Member has been sent a Cancellation Confirmation
   */
  function memberHasCancellationNotice(member) {
    const notes = String(member.notes || '');
    return notes.includes('Kündigungsbestätigung') || notes.includes('Bestätigung gemailt');
  }

  /**
   * Step 2 Helper: Check if Member is Active / Pre-Notified
   */
  function memberIsActive(member) {
    return member.status === 'Aktiv';
  }

  /**
   * Step 3 Helper: Check if Member is due on or before cutoffYM ('YYYY-MM')
   */
  function memberIsDueForMonth(member, cutoffYM) {
    const nextDue = getMemberNextDueMonth(member);
    return Boolean(nextDue && cutoffYM && nextDue <= cutoffYM);
  }

  /**
   * Render All UI Elements
   */
  function renderAll() {
    updateConnectionBadge();
    updateDomainStatusUi();
    renderKpis();
    renderFilterCounts();
    renderTable();
  }

  function updateDomainStatusUi() {
    const activeEmail = getActiveContactEmail();
    if (el.emailModalReplyTo) {
      el.emailModalReplyTo.value = activeEmail;
    }
    if (el.domainStatusText) {
      el.domainStatusText.textContent = state.customDomainActive
        ? `Eigene Domain aktiv (${activeEmail})`
        : `Wartet auf Domain-Kauf – Aktuell aktiv: ${activeEmail}`;
    }
    if (el.toggleCustomDomainBtn) {
      el.toggleCustomDomainBtn.textContent = state.customDomainActive
        ? 'Auf Gmail zurückschalten'
        : 'Auf info@foerderverein-weserwichtel.de umschalten';
    }
  }

  function updateConnectionBadge() {
    if (!el.connectionStatusBadge || !el.connectionStatusLabel) return;
    if (state.isDemoMode) {
      el.connectionStatusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300 w-fit max-w-full min-w-0';
      if (el.connectionStatusDot) el.connectionStatusDot.className = 'w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0';
      el.connectionStatusLabel.textContent = 'Offline-Testansicht (Lokale Demo-Daten)';
    } else {
      el.connectionStatusBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 w-fit max-w-full min-w-0';
      if (el.connectionStatusDot) el.connectionStatusDot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0';
      el.connectionStatusLabel.textContent = 'Live verbunden mit Google Drive & Sheets';
    }
  }

  function renderKpis() {
    const active = state.members.filter(m => m.status === 'Aktiv');
    const pending = state.members.filter(m => m.status !== 'Aktiv' && m.status !== 'Gekündigt');
    const totalSum = active.reduce((sum, m) => sum + parseFloat(m.fee || 24), 0);
    const cutoffYM = getDefaultCollectionCutoffYM();
    const readyForSepa = active.filter(m => memberHasPdf(m) && isValidIbanChecksum(m.iban) && memberIsDueForMonth(m, cutoffYM));

    if (el.kpiActiveCount) el.kpiActiveCount.textContent = active.length;
    if (el.kpiAnnualSum) el.kpiAnnualSum.textContent = formatCurrency(totalSum);
    if (el.kpiPendingCount) el.kpiPendingCount.textContent = pending.length;
    if (el.kpiCurrentMonthLabel) el.kpiCurrentMonthLabel.textContent = formatYMShort(cutoffYM);
    if (el.kpiReadyForSepaCount) el.kpiReadyForSepaCount.textContent = readyForSepa.length;
  }

  function renderFilterCounts() {
    if (el.countFilterAll) el.countFilterAll.textContent = state.members.length;
    if (el.countFilterPending) el.countFilterPending.textContent = state.members.filter(m => m.status !== 'Aktiv' && m.status !== 'Gekündigt').length;
    if (el.countFilterActive) el.countFilterActive.textContent = state.members.filter(m => m.status === 'Aktiv').length;
    if (el.countFilterCancelled) el.countFilterCancelled.textContent = state.members.filter(m => m.status === 'Gekündigt').length;
  }

  function getFilteredMembers() {
    return state.members.filter(member => {
      if (state.filter === 'PENDING' && (member.status === 'Aktiv' || member.status === 'Gekündigt')) return false;
      if (state.filter === 'ACTIVE' && member.status !== 'Aktiv') return false;
      if (state.filter === 'CANCELLED' && member.status !== 'Gekündigt') return false;

      if (state.searchQuery) {
        const q = state.searchQuery;
        const haystack = [
          member.firstName,
          member.lastName,
          member.childName,
          member.childGroup,
          member.email,
          member.iban,
          member.mandateRef,
          member.notes
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  /**
   * Render Main Table with Strict 3-Step Guardrails
   */
  function renderTable() {
    const list = getFilteredMembers();
    if (el.displayedCount) el.displayedCount.textContent = list.length;
    if (el.totalCount) el.totalCount.textContent = state.members.length;

    if (!el.membersTableBody) return;
    el.membersTableBody.innerHTML = '';

    if (list.length === 0) {
      if (el.emptyState) el.emptyState.classList.remove('hidden');
      return;
    }
    if (el.emptyState) el.emptyState.classList.add('hidden');

    list.forEach(member => {
      const tr = document.createElement('tr');
      tr.className = member.status === 'Gekündigt'
        ? 'bg-slate-50/60 opacity-60 transition-colors'
        : 'hover:bg-slate-50/90 transition-colors';

      const isIbanUnmasked = state.unmaskedIbans.has(member.id);
      const displayIban = isIbanUnmasked ? member.iban : maskIban(member.iban);
      const ibanValid = isValidIbanChecksum(member.iban);

      const hasPdf = memberHasPdf(member);
      const isActive = memberIsActive(member);
      const isCancelled = member.status === 'Gekündigt';
      const nextDueYM = getMemberNextDueMonth(member);
      const startYM = getMemberStartMonth(member);
      const currentYM = getCurrentYM();
      const hasPaidHistory = Array.isArray(member.paidYears) && member.paidYears.length > 0;

      // --- SCHRITT 1 HTML: Antrags-PDF im Google Drive ---
      let step1Html = '';
      if (hasPdf) {
        const fileName = member.matchedPdfName || 'Antrags-PDF im Drive';
        const openLink = member.matchedPdfUrl && member.matchedPdfUrl !== '#'
          ? `<a href="${escapeHtml(member.matchedPdfUrl)}" target="_blank" rel="noopener" class="text-[11px] font-bold text-[#1B4D3E] hover:underline">Öffnen ↗</a>`
          : '';
        step1Html = `
          <div class="space-y-1">
            <div class="flex items-center gap-1.5">
              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">
                🟢 1. PDF im Drive
              </span>
              ${openLink}
            </div>
            <div class="text-[10px] text-slate-500 font-mono truncate max-w-[180px]" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
          </div>
        `;
      } else {
        step1Html = `
          <div class="pdf-dropzone p-2 rounded-xl border border-dashed border-amber-400 bg-amber-50/60 space-y-1" data-id="${member.id}">
            <div class="text-[10px] font-bold text-amber-900">🔴 1. Unterschriebenes PDF fehlt</div>
            <button type="button" class="upload-pdf-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-bold shadow-2xs transition-colors" data-id="${member.id}">
              📄 PDF auswählen / hierher ziehen
            </button>
          </div>
        `;
      }

      // --- SCHRITT 2 HTML: Aufnahme & SEPA-Vorab-Mail (Guardrail: Erst wenn Schritt 1 🟢!) ---
      let step2Html = '';
      if (isCancelled) {
        const hasNotice = memberHasCancellationNotice(member);
        if (hasNotice) {
          step2Html = `
            <div class="space-y-1">
              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">
                🚪 Beendet & bestätigt
              </span>
              <div>
                <button type="button" class="open-cancellation-email-btn text-[10px] text-slate-500 hover:text-rose-700 underline" data-id="${member.id}">
                  Kündigungsbeleg / E-Mail ansehen
                </button>
              </div>
            </div>
          `;
        } else {
          step2Html = `
            <div class="space-y-1">
              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-900">
                🚪 Gekündigt / SEPA gesperrt
              </span>
              <div>
                <button type="button" class="open-cancellation-email-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[10px] font-bold shadow-2xs transition-colors" data-id="${member.id}">
                  <span>✉️ Bestätigung jetzt senden</span>
                </button>
              </div>
            </div>
          `;
        }
      } else if (!hasPdf) {
        step2Html = `
          <div class="space-y-1">
            <div class="text-[11px] text-slate-400 flex items-center gap-1" title="Sicherheitssperre: Bitte ordnen Sie zuerst in Schritt 1 das unterschriebene SEPA-Mandats-PDF zu.">
              <span>🔒</span>
              <span>Wartet auf Schritt 1 (PDF)</span>
            </div>
            <div>
              <button type="button" class="open-correction-email-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
                🔄 Korrektur- / Nachinfo-Mail
              </button>
            </div>
          </div>
        `;
      } else if (!isActive) {
        step2Html = `
          <div class="space-y-1">
            <button type="button" class="open-email-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1B4D3E] hover:bg-[#003629] text-white text-[11px] font-bold shadow-xs transition-colors animate-pulse" data-id="${member.id}">
              <span>✉️ 2. Vorab-Mail prüfen & senden</span>
            </button>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] text-amber-700 font-medium">Nächster Pflichtschritt!</span>
              <button type="button" class="open-correction-email-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
                🔄 Korrektur- / Nachinfo-Mail
              </button>
            </div>
          </div>
        `;
      } else {
        step2Html = `
          <div class="space-y-1">
            <div class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">
              🟢 2. Aktiv & Vorab-Mail gesendet
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" class="open-email-btn text-[10px] text-slate-500 hover:text-[#1B4D3E] underline" data-id="${member.id}">
                Beleg / E-Mail erneut ansehen
              </button>
              <button type="button" class="open-correction-email-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
                🔄 Korrektur- / Nachinfo-Mail
              </button>
            </div>
          </div>
        `;
      }

      // --- SCHRITT 3 HTML: Rollierender Jahresbeitrag SEPA-Einzug ---
      let step3Html = '';
      const isCurrentlyPaid = isMemberCurrentlyCovered(member);
      if (isCancelled) {
        step3Html = `<span class="text-[11px] text-rose-700 font-bold">⛔ SEPA-Mandat gesperrt</span>`;
      } else if (isCurrentlyPaid) {
        const coveredUntilYM = addMonthsYM(nextDueYM, -1);
        step3Html = `
          <div class="space-y-0.5">
            <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900">
              ✅ Bezahlt bis ${formatYMShort(coveredUntilYM)}
            </span>
            <div class="text-[10px] text-slate-400">Nächster Einzug: ${formatYMShort(nextDueYM)}</div>
            ${(!isActive || !hasPdf) ? `<div class="text-[10px] text-amber-700 font-medium">⚠️ Schritt 1/2 noch offen</div>` : ''}
            <div>
              <button type="button" class="open-manual-booking-btn text-[10px] font-semibold text-slate-500 hover:text-[#1B4D3E] underline" data-id="${member.id}">
                ✏️ Buchung anpassen
              </button>
            </div>
          </div>
        `;
      } else if (!isActive || !hasPdf) {
        step3Html = `
          <div class="space-y-0.5">
            <span class="text-[11px] text-slate-400 block">🔒 Erst nach Schritt 2</span>
            <button type="button" class="open-manual-booking-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
              💳 Manuell gebucht?
            </button>
          </div>
        `;
      } else if (nextDueYM <= currentYM) {
        step3Html = `
          <div class="space-y-0.5">
            <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-100 text-sky-900">
              ⏳ Fällig (${formatYMShort(nextDueYM)})
            </span>
            <div class="text-[10px] text-slate-500">Wird im SEPA-XML berücksichtigt</div>
            <button type="button" class="open-manual-booking-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
              💳 Als manuell gebucht markieren
            </button>
          </div>
        `;
      } else {
        step3Html = `
          <div class="space-y-0.5">
            <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-900">
              🗓️ Einzug ab ${formatYMShort(nextDueYM)}
            </span>
            <div class="text-[10px] text-slate-500">Mitgliedschaft ab ${formatFirstOfMonthDe(nextDueYM)}</div>
            <button type="button" class="open-manual-booking-btn text-[10px] font-semibold text-amber-800 hover:text-amber-950 underline" data-id="${member.id}">
              💳 Als manuell gebucht markieren
            </button>
          </div>
        `;
      }

      const consents = resolveMemberConsents(member);
      const consentBadges = [];
      if (consents.newsletter) {
        consentBadges.push('<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-semibold" title="Mailverteiler / Newsletter gewünscht (Spalte U)">📬 Newsletter</span>');
      }
      if (consents.volunteerActions) {
        consentBadges.push('<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold" title="Hilft gerne bei Festen & Aktionen (Spalte V)">🤝 Aktionen</span>');
      }
      if (consents.emailNotifications) {
        consentBadges.push('<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-medium" title="Vereinsmitteilungen per E-Mail (Spalte W)">✉️ E-Mail-Infos</span>');
      }

      tr.innerHTML = `
        <td class="py-3.5 px-4">
          <div class="font-bold text-slate-900 text-xs">${escapeHtml(member.lastName)}, ${escapeHtml(member.firstName)}</div>
          <div class="text-[11px] text-slate-600">Kind: <strong>${escapeHtml(member.childName || '–')}</strong> (${escapeHtml(member.childGroup || 'Kita')})</div>
          <div class="text-[10px] text-slate-400 font-mono mt-0.5">${escapeHtml(member.email)}</div>
          ${consentBadges.length ? `<div class="flex flex-wrap gap-1 mt-1">${consentBadges.join('')}</div>` : ''}
        </td>
        <td class="py-3.5 px-4">
          <div class="font-extrabold text-slate-900">${formatCurrency(member.fee)} <span class="text-[10px] font-normal text-slate-500">/ Jahr</span></div>
          <div class="flex items-center gap-1 mt-0.5">
            <span class="font-mono text-[11px] ${ibanValid ? 'text-slate-700' : 'text-red-600 font-bold'}">${escapeHtml(displayIban)}</span>
            <button type="button" class="toggle-iban-btn text-slate-400 hover:text-slate-700 px-1" data-id="${member.id}" title="IBAN zeigen/verbergen">
              ${isIbanUnmasked ? '🙈' : '👁️'}
            </button>
          </div>
          <div class="text-[10px] text-slate-400 font-mono">Mandat: ${escapeHtml(member.mandateRef || member.id)}</div>
        </td>
        <td class="py-3.5 px-4">${step1Html}</td>
        <td class="py-3.5 px-4">${step2Html}</td>
        <td class="py-3.5 px-4">${step3Html}</td>
        <td class="py-3.5 px-4 text-right">
          <button type="button" class="manage-member-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors" data-id="${member.id}">
            <span>✏️ Bearbeiten / Kündigung</span>
          </button>
          ${member.notes ? `<div class="text-[10px] text-slate-400 mt-1 truncate max-w-[160px] ml-auto" title="${escapeHtml(member.notes)}">${escapeHtml(member.notes)}</div>` : ''}
        </td>
      `;

      el.membersTableBody.appendChild(tr);
    });

    attachRowListeners();
  }

  function attachRowListeners() {
    // IBAN Toggle
    el.membersTableBody.querySelectorAll('.toggle-iban-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (state.unmaskedIbans.has(id)) state.unmaskedIbans.delete(id);
        else state.unmaskedIbans.add(id);
        renderTable();
      });
    });

    // Step 1: Upload PDF button & Drag-and-Drop
    el.membersTableBody.querySelectorAll('.upload-pdf-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        state.selectedMemberForPdfUpload = state.members.find(m => m.id === id) || null;
        if (el.hiddenPdfFileInput) {
          el.hiddenPdfFileInput.value = '';
          el.hiddenPdfFileInput.click();
        }
      });
    });

    el.membersTableBody.querySelectorAll('.pdf-dropzone').forEach(zone => {
      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('bg-emerald-50', 'border-[#1B4D3E]');
      });
      zone.addEventListener('dragleave', () => {
        zone.classList.remove('bg-emerald-50', 'border-[#1B4D3E]');
      });
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('bg-emerald-50', 'border-[#1B4D3E]');
        const id = zone.getAttribute('data-id');
        const member = state.members.find(m => m.id === id);
        if (member && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          uploadPdfFileForMember(member, e.dataTransfer.files[0]);
        }
      });
    });

    // Step 2: Open Pre-Notification Email Modal
    el.membersTableBody.querySelectorAll('.open-email-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openEmailModal(id, 'standard');
      });
    });

    // Phase 4: Open Correction / Retroactive SEPA Email Modal
    el.membersTableBody.querySelectorAll('.open-correction-email-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openEmailModal(id, 'retroactive');
      });
    });

    // Step 2 (Cancelled): Open Cancellation Email Modal
    el.membersTableBody.querySelectorAll('.open-cancellation-email-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openCancellationEmailModal(id);
      });
    });

    // Step 3: Open Manual Bank Bookings Modal for member
    el.membersTableBody.querySelectorAll('.open-manual-booking-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openManualBookingsModal(id);
      });
    });

    // Manage / Cancel Member Modal
    el.membersTableBody.querySelectorAll('.manage-member-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openManageMemberModal(id);
      });
    });
  }

  /**
   * Step 1 Execution: Upload & Auto-Rename PDF into Locked Google Drive Folder
   */
  async function uploadPdfFileForMember(member, file) {
    if (!file || !member) return;
    const dateIso = new Date().toISOString().slice(0, 10);
    const lockedName = `${dateIso}_${member.lastName}_${member.firstName}_Mitgliedsantrag.pdf`;

    try {
      showToast(`Speichere "${lockedName}" im Google Drive...`, 'info');
      const base64 = await fileToBase64(file);

      if (!state.isDemoMode) {
        const res = await callBackendApi({
          action: 'uploadMemberPdf',
          rowNumber: member.rowNumber,
          email: member.email,
          mandateRef: member.mandateRef || member.id,
          lastName: member.lastName,
          firstName: member.firstName,
          docType: 'Mitgliedsantrag',
          pdfBase64: base64
        });
        member.matchedPdfName = res.fileName || lockedName;
        member.matchedPdfUrl = res.fileUrl || '#';
      } else {
        member.matchedPdfName = lockedName;
        member.matchedPdfUrl = '#demo-pdf';
      }

      member.pdfStatus = 'Geprüft & Archiviert';
      saveDemoState();
      renderAll();
      showToast(`Schritt 1 erledigt: "${member.matchedPdfName}" im Drive abgelegt!`, 'success');
    } catch (err) {
      alert('Fehler beim Speichern des PDFs im Google Drive: ' + err.message);
    }
  }

  /**
   * 1-Click Gmail Inbox Scanner for Signed PDFs
   */
  async function handleScanInbox() {
    if (state.isDemoMode) {
      const missing = state.members.find(m => !memberHasPdf(m));
      if (missing) {
        missing.matchedPdfName = `2026-11-05_${missing.lastName}_${missing.firstName}_Mitgliedsantrag.pdf`;
        missing.matchedPdfUrl = '#demo-pdf';
        missing.pdfStatus = 'Geprüft & Archiviert';
        saveDemoState();
        renderAll();
        showToast(`[Demo] 1 Antrags-PDF im Postfach gefunden und automatisch für ${missing.firstName} ${missing.lastName} im Drive abgelegt!`, 'success');
      } else {
        showToast('[Demo] Alle Mitglieder haben bereits ihr Antrags-PDF im Drive.', 'info');
      }
      return;
    }

    if (el.scanInboxBtn) el.scanInboxBtn.disabled = true;
    if (el.mobileScanInboxBtn) el.mobileScanInboxBtn.disabled = true;
    const origText = el.scanInboxBtn ? el.scanInboxBtn.innerHTML : '';
    const origMobileLabel = el.mobileScanInboxLabel ? el.mobileScanInboxLabel.textContent : '';
    if (el.scanInboxBtn) el.scanInboxBtn.innerHTML = '<span>⏳ Scanne Postfach…</span>';
    if (el.mobileScanInboxLabel) el.mobileScanInboxLabel.textContent = '⏳ Durchsuche Postfach…';
    showToast('Durchsuche Vereins-Postfach nach neuen PDFs…', 'info');

    try {
      const res = await callBackendApi({ action: 'scanInboxForPdfs' });
      showToast(res.message || 'Postfach-Scan abgeschlossen.', res.matchedCount > 0 ? 'success' : 'info');
      if (res.matchedCount > 0) {
        await fetchMembers();
      }
    } catch (err) {
      showToast('Fehler beim Postfach-Scan: ' + err.message, 'warning');
    } finally {
      if (el.scanInboxBtn) {
        el.scanInboxBtn.disabled = false;
        el.scanInboxBtn.innerHTML = origText;
      }
      if (el.mobileScanInboxBtn) el.mobileScanInboxBtn.disabled = false;
      if (el.mobileScanInboxLabel) el.mobileScanInboxLabel.textContent = origMobileLabel;
    }
  }

  /**
   * Step 2 Execution: Pre-Notification Email Preview & Central Verein Dispatch
   */
  function buildPreNotificationEmail(member, mode, options) {
    const opts = options || {};
    const emailMode = (mode === 'retroactive' || mode === 'schedule_update') ? mode : 'standard';
    const mandateRef = member.mandateRef || member.id;
    const feeStr = formatCurrency(member.fee || 24);
    const maskedIban = maskIban(member.iban);
    const accountHolder = member.accountHolder || `${member.firstName || ''} ${member.lastName || ''}`.trim();
    const bankLabel = member.bankName || 'Bank';
    const contactEmail = getActiveContactEmail();

    if (emailMode === 'retroactive') {
      const retro = resolveRetroBillingDates(member);
      const debitDateDe = formatIsoDateGerman(opts.debitDateIso || '');
      const debitLine = debitDateDe
        ? `Bereits eingezogen am:          ${debitDateDe}`
        : `Bereits eingezogen:             Bereits erfolgt (laut Kontoauszug)`;
      const coveredPeriodText = String(opts.coveredPeriod || '').trim() || retro.coveredPeriodDe;
      const nextDueDe = formatFirstOfMonthDe(retro.nextRegularDueYM);
      const nextDueMonthName = getGermanMonthName(retro.nextRegularDueYM);

      const subject = `Bestätigung Ihrer Mitgliedschaft & SEPA-Information – Förderverein Kita Weserwichtel e.V. (${mandateRef})`;
      const body = `Liebe/r ${member.firstName} ${member.lastName},

herzlichen Dank für Ihre Mitgliedschaft im Förderverein der Kita Weserwichtel e.V. und Ihre wertvolle Unterstützung unserer Kita-Kinder!

Im Zuge der Umstellung auf unser neues, digitales Verwaltungssystem haben wir festgestellt, dass Ihr erster Jahresbeitrag bereits von Ihrem Konto eingezogen wurde, ohne dass Sie zuvor unsere schriftliche SEPA-Vorabinformation per E-Mail erhalten haben. Dafür bitten wir herzlich um Entschuldigung!

Zu Ihrer vollständigen Übersicht und für Ihre Unterlagen senden wir Ihnen hiermit die offizielle Bestätigung Ihrer Aufnahme sowie alle SEPA-Mandatsdaten:

----------------------------------------------------------------------
MITGLIEDSCHAFTS- & SEPA-ÜBERSICHT (PRE-NOTIFICATION FÜR FOLGEEINZÜGE)
----------------------------------------------------------------------
Gläubiger-Identifikationsnummer: ${config.CREDITOR_ID}
Ihre Mandatsreferenz:           ${mandateRef}
Zahlungspflichtige/r:           ${accountHolder}
Bankverbindung (IBAN):          ${maskedIban} (${bankLabel})
Jahresbeitrag:                  ${feeStr}
${debitLine}
Abgedeckter Zeitraum:           ${coveredPeriodText}
Nächster regulärer Einzug:      Ab ${nextDueDe} (bzw. nächster Bankarbeitstag), danach jährlich im ${nextDueMonthName}

Selbstverständlich wird für den laufenden 12-Monats-Zeitraum kein weiterer Beitrag abgebucht. Künftig erfolgt der Einzug regulär einmal jährlich im oben genannten Monat.

Bei Fragen, Änderungswünschen oder Rückmeldungen erreichen Sie uns jederzeit unter:
${contactEmail}

Herzliche Grüße
Der Vorstand & Schatzmeister
Förderverein der Kita Weserwichtel e.V.
Weserstraße 106, 12059 Berlin
Amtsgericht Charlottenburg · ${config.REGISTER_NUMBER}`;

      return { subject, body, retro };
    }

    const dueYM = getMemberNextDueMonth(member);
    const periodDe = formatPeriodGermanDates(dueYM);
    const firstDueDe = formatFirstOfMonthDe(dueYM);
    const dueMonthName = getGermanMonthName(dueYM);

    if (emailMode === 'schedule_update') {
      const subject = `Aktualisierte SEPA-Vorabinformation – Förderverein Kita Weserwichtel e.V. (${mandateRef})`;
      const body = `Liebe/r ${member.firstName} ${member.lastName},

herzlichen Dank für Ihre Mitgliedschaft im Förderverein der Kita Weserwichtel e.V.!

Wir haben unsere Beitragserhebung so umgestellt, dass ein Mitgliedsjahr nun einheitlich 12 Monate ab dem Folgemonat nach Ihrem Antrag läuft (statt eines festen Einzugs zum 15. März). Damit erhalten Sie diese aktualisierte SEPA-Vorabinformation für Ihren regulären Beitragseinzug:

----------------------------------------------------------------------
AKTUALISIERTE SEPA-VORABINFORMATION (PRE-NOTIFICATION)
----------------------------------------------------------------------
Gläubiger-Identifikationsnummer: ${config.CREDITOR_ID}
Ihre Mandatsreferenz:           ${mandateRef}
Zahlungspflichtige/r:           ${accountHolder}
Bankverbindung (IBAN):          ${maskedIban} (${bankLabel})
Jahresbeitrag:                  ${feeStr}
Mitgliedschaftszeitraum:        ${periodDe} (jährliche Verlängerung)
Neuer Einzugstermin:            Ab ${firstDueDe} (bzw. nächster Bankarbeitstag), danach jährlich im ${dueMonthName}

Hinweis: Diese Mitteilung ersetzt den zuvor genannten Termin (15. März). Der Mitgliedsbeitrag wird im Rahmen des SEPA-Basislastschriftverfahrens von Ihrem angegebenen Konto eingezogen. Bitte sorgen Sie zum Fälligkeitstag für ausreichende Kontodeckung.

Bei Fragen oder Änderungen erreichen Sie uns jederzeit unter:
${contactEmail}

Herzliche Grüße
Der Vorstand & Schatzmeister
Förderverein der Kita Weserwichtel e.V.
Weserstraße 106, 12059 Berlin
Amtsgericht Charlottenburg · ${config.REGISTER_NUMBER}`;

      return { subject, body, retro: null };
    }

    const subject = `Willkommen im Förderverein der Kita Weserwichtel e.V. – Aufnahmebestätigung & SEPA-Information (${mandateRef})`;
    const body = `Liebe/r ${member.firstName} ${member.lastName},

wir freuen uns sehr, Sie als neues Mitglied im Förderverein der Kita Weserwichtel e.V. begrüßen zu dürfen! Gemeinsam unterstützen wir Ausflüge, Spielgeräte und Projekte für unsere Kita-Kinder.

Der Vorstand hat Ihren Mitgliedsantrag geprüft und bestätigt hiermit herzlich Ihre Aufnahme.

----------------------------------------------------------------------
GESETZLICHE SEPA-VORABINFORMATION (PRE-NOTIFICATION)
----------------------------------------------------------------------
Gläubiger-Identifikationsnummer: ${config.CREDITOR_ID}
Ihre Mandatsreferenz:           ${mandateRef}
Zahlungspflichtige/r:           ${accountHolder}
Bankverbindung (IBAN):          ${maskedIban} (${bankLabel})
Jahresbeitrag:                  ${feeStr}
Mitgliedschaftszeitraum:        ${periodDe} (jährliche Verlängerung)
Einzugstermin:                  Ab ${firstDueDe} (bzw. nächster Bankarbeitstag), danach jährlich im ${dueMonthName}

Hinweis: Der Mitgliedsbeitrag wird im Rahmen des SEPA-Basislastschriftverfahrens von Ihrem angegebenen Konto eingezogen. Bitte sorgen Sie zum Fälligkeitstag für ausreichende Kontodeckung.

Bei Fragen oder Änderungen erreichen Sie uns jederzeit unter:
${contactEmail}

Herzliche Grüße
Der Vorstand & Schatzmeister
Förderverein der Kita Weserwichtel e.V.
Weserstraße 106, 12059 Berlin
Amtsgericht Charlottenburg · ${config.REGISTER_NUMBER}`;

    return { subject, body, retro: null };
  }

  function updateEmailTemplateTabsUi(activeMode) {
    if (!el.emailTemplateTabs) return;
    el.emailTemplateTabs.querySelectorAll('.email-template-tab').forEach(btn => {
      const m = btn.getAttribute('data-email-mode');
      if (m === activeMode) {
        btn.className = 'email-template-tab px-3 py-2 rounded-xl border border-[#1B4D3E] bg-[#1B4D3E] text-white text-xs font-bold text-left transition-colors';
      } else {
        btn.className = 'email-template-tab px-3 py-2 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold text-left transition-colors';
      }
    });
  }

  function applyEmailModalMode(mode, resetRetroInputs = false) {
    const member = state.selectedMemberForEmail;
    if (!member) return;

    const emailMode = (mode === 'retroactive' || mode === 'schedule_update') ? mode : 'standard';
    state.emailModalMode = emailMode;
    updateEmailTemplateTabsUi(emailMode);

    if (el.emailRetroOptionsBox) {
      el.emailRetroOptionsBox.classList.toggle('hidden', emailMode !== 'retroactive');
    }

    const retroDates = resolveRetroBillingDates(member);
    if (emailMode === 'retroactive' && resetRetroInputs) {
      if (el.emailRetroDebitDate) el.emailRetroDebitDate.value = '';
      if (el.emailRetroCoveredPeriod) el.emailRetroCoveredPeriod.value = retroDates.coveredPeriodDe;
    }

    const debitDateIso = el.emailRetroDebitDate ? el.emailRetroDebitDate.value : '';
    const coveredPeriod = el.emailRetroCoveredPeriod ? el.emailRetroCoveredPeriod.value : '';
    const { subject, body } = buildPreNotificationEmail(member, emailMode, {
      debitDateIso,
      coveredPeriod
    });

    if (emailMode === 'retroactive') {
      if (el.emailModalTitle) el.emailModalTitle.textContent = '🔄 Phase 4 (Fall A): Nachträgliche SEPA-Info & Bestätigung senden';
      if (el.emailModalSubtitle) el.emailModalSubtitle.textContent = 'Für bereits abgebuchte Anträge ohne vorherige E-Mail – alle Antragsdaten werden übernommen';
      if (el.emailModalInfoBanner) el.emailModalInfoBanner.className = 'px-6 py-3 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex items-start gap-2.5';
      if (el.emailModalInfoText) {
        el.emailModalInfoText.innerHTML = '<strong>Korrektur / Nachinfo (Fall A):</strong> Bestätigt dem Mitglied die Aufnahme, den bereits erfolgten Einzug (bitte ggf. Skatbank-Datum oben eintragen) sowie den nächsten regulären Einzugstermin und archiviert den Beleg in <code>02_MITGLIEDERVERWALTUNG/Gesendete_SEPA_Vorabinformationen/</code>.';
      }
      if (el.sendViaVereinAccountBtnLabel) el.sendViaVereinAccountBtnLabel.textContent = '✉️ Nachinfo-Mail senden & Beleg archivieren';
    } else if (emailMode === 'schedule_update') {
      if (el.emailModalTitle) el.emailModalTitle.textContent = '📅 Phase 4 (Fall B/C): Aktualisierte SEPA-Vorabinformation senden';
      if (el.emailModalSubtitle) el.emailModalSubtitle.textContent = 'Informiert über den neuen Einzugsmonat bei Umstellung von 15. März auf rollierendes Jahr';
      if (el.emailModalInfoBanner) el.emailModalInfoBanner.className = 'px-6 py-3 bg-sky-50 border-b border-sky-200 text-xs text-sky-950 flex items-start gap-2.5';
      if (el.emailModalInfoText) {
        el.emailModalInfoText.innerHTML = '<strong>Termin-Update (Fall B/C):</strong> Ersetzt eine frühere Vorabinfo („15. März“). Bitte mindestens <strong>14 Kalendertage</strong> vor dem neuen Einzugstag über das Vereinskonto versenden.';
      }
      if (el.sendViaVereinAccountBtnLabel) el.sendViaVereinAccountBtnLabel.textContent = '✉️ Termin-Update senden & Beleg archivieren';
    } else {
      if (el.emailModalTitle) el.emailModalTitle.textContent = '✉️ Schritt 2: Aufnahmebestätigung & SEPA-Vorabinformation senden';
      if (el.emailModalSubtitle) el.emailModalSubtitle.textContent = 'Wird offiziell über das Vereinskonto versendet & automatisch als Beleg im Google Drive gespeichert';
      if (el.emailModalInfoBanner) el.emailModalInfoBanner.className = 'px-6 py-3 bg-emerald-50 border-b border-emerald-100 text-xs text-emerald-950 flex items-start gap-2.5';
      if (el.emailModalInfoText) {
        el.emailModalInfoText.innerHTML = '<strong>Warum dieser Schritt wichtig ist:</strong> Nach Art. 4 SEPA-Regelwerk muss das Mitglied vor dem ersten Bankeinzug über die Mandatsreferenz und Gläubiger-ID informiert werden. Wenn Sie unten auf <em>„Jetzt über Vereinskonto senden“</em> klicken, verschickt das System diese E-Mail direkt vom offiziellen Vereinskonto (erscheint im „Gesendet“-Ordner des Vereins) und legt eine Belegkopie in <code>02_MITGLIEDERVERWALTUNG/Gesendete_SEPA_Vorabinformationen/</code> ab.';
      }
      if (el.sendViaVereinAccountBtnLabel) el.sendViaVereinAccountBtnLabel.textContent = '✉️ Jetzt über Vereinskonto senden & Mitglied aktivieren';
    }

    if (el.emailModalWarningBox) {
      const warnings = [];
      if (!memberHasPdf(member)) {
        warnings.push('⚠️ <strong>Schritt 1 (Antrags-PDF) fehlt noch im Drive:</strong> Bitte das unterschriebene Mandat noch in Schritt 1 hochladen.');
      }
      if (emailMode === 'retroactive' && retroDates.needsSheetUpdate) {
        warnings.push('⚠️ <strong>Hinweis Doppel-Einzugs-Schutz:</strong> In der Tabelle ist noch kein eingezogener Zeitraum / zukünftiger <em>Nächster Einzug</em> eingetragen. Bitte unter <em>✏️ Bearbeiten</em> den bezahlten Zeitraum (z. B. <code>11/2026-10/2027</code>) und <em>Nächster Einzug</em> (+12 Monate) nachtragen.');
      }
      if (!member.email || !member.email.trim()) {
        warnings.push('⚠️ <strong>Keine E-Mail-Adresse hinterlegt:</strong> Bitte die Empfänger-Adresse unten direkt eintragen (wird beim Senden im Sheet gespeichert).');
      }
      if (warnings.length > 0) {
        el.emailModalWarningBox.innerHTML = warnings.map(w => `<div>${w}</div>`).join('');
        el.emailModalWarningBox.classList.remove('hidden');
      } else {
        el.emailModalWarningBox.innerHTML = '';
        el.emailModalWarningBox.classList.add('hidden');
      }
    }

    el.emailModalSubject.value = subject;
    el.emailModalBody.value = body;
  }

  function openEmailModal(memberId, initialMode = 'standard') {
    const member = state.members.find(m => m.id === memberId);
    if (!member) return;

    const requestedMode = (initialMode === 'retroactive' || initialMode === 'schedule_update') ? initialMode : 'standard';
    if (requestedMode === 'standard' && !memberHasPdf(member)) {
      alert('Bitte schließen Sie zuerst Schritt 1 ab (Unterschriebenes Antrags-PDF zuordnen), bevor Sie die SEPA-Vorabinformation versenden.');
      return;
    }

    state.selectedMemberForEmail = member;
    const hasEmail = Boolean(member.email && member.email.trim());
    el.emailModalRecipient.value = member.email || '';
    el.emailModalRecipient.readOnly = hasEmail;
    el.emailModalRecipient.classList.toggle('bg-slate-50', hasEmail);
    el.emailModalRecipient.classList.toggle('bg-white', !hasEmail);
    if (el.emailModalReplyTo) el.emailModalReplyTo.value = getActiveContactEmail();

    applyEmailModalMode(requestedMode, true);
    el.emailModal.classList.remove('hidden');
  }

  function closeEmailModal() {
    el.emailModal.classList.add('hidden');
    state.selectedMemberForEmail = null;
  }

  async function handleSendViaVereinAccount() {
    const member = state.selectedMemberForEmail;
    if (!member) return;

    const to = (el.emailModalRecipient.value || '').trim();
    if (!to || !to.includes('@')) {
      alert('Bitte geben Sie eine gültige E-Mail-Adresse des Mitglieds ein.');
      if (el.emailModalRecipient) el.emailModalRecipient.focus();
      return;
    }

    const emailType = state.emailModalMode || 'standard';
    const subject = el.emailModalSubject.value;
    const body = el.emailModalBody.value;
    const replyTo = getActiveContactEmail();

    el.sendViaVereinAccountBtn.disabled = true;
    const origHtml = el.sendViaVereinAccountBtn.innerHTML;
    el.sendViaVereinAccountBtn.innerHTML = '<span>⏳ Sende über Vereinskonto & archiviere Beleg...</span>';

    try {
      const todayStr = new Date().toLocaleDateString('de-DE');
      if (!state.isDemoMode) {
        await callBackendApi({
          action: 'sendPreNotification',
          emailType: emailType,
          rowNumber: member.rowNumber,
          email: to,
          replyTo: replyTo,
          firstName: member.firstName,
          lastName: member.lastName,
          mandateRef: member.mandateRef || member.id,
          subject: subject,
          body: body
        });
      }

      if (!member.email || !member.email.trim()) {
        member.email = to;
      }
      if (member.status !== 'Gekündigt') {
        member.status = 'Aktiv';
      }

      let noteEntry = `Pre-Notif gesendet am ${todayStr}`;
      if (emailType === 'retroactive') {
        noteEntry = `SEPA-Nachinfo (Korrektur) gesendet am ${todayStr}`;
      } else if (emailType === 'schedule_update') {
        noteEntry = `SEPA-Termin-Update gesendet am ${todayStr}`;
      }
      if (!String(member.notes || '').includes(noteEntry)) {
        member.notes = member.notes ? `${member.notes} · ${noteEntry}` : noteEntry;
      }

      saveDemoState();
      renderAll();
      closeEmailModal();

      const toastMsg = emailType === 'retroactive'
        ? `SEPA-Nachinfo (Fall A) an ${to} gesendet & Beleg im Drive archiviert!`
        : emailType === 'schedule_update'
          ? `SEPA-Termin-Update (Fall B/C) an ${to} gesendet & Beleg im Drive archiviert!`
          : `Schritt 2 erledigt: E-Mail an ${to} gesendet, Beleg im Drive gespeichert & Mitglied aktiviert!`;
      showToast(toastMsg, 'success');
    } catch (err) {
      alert('Fehler beim E-Mail-Versand: ' + err.message);
    } finally {
      el.sendViaVereinAccountBtn.disabled = false;
      el.sendViaVereinAccountBtn.innerHTML = origHtml;
      el.sendViaVereinAccountBtnLabel = document.getElementById('sendViaVereinAccountBtnLabel');
    }
  }

  /**
   * Cancellation Email Preview & Central Verein Dispatch
   */
  function buildCancellationEmailText(member) {
    const todayStr = new Date().toLocaleDateString('de-DE');
    const childInfo = member.childName ? `${member.childName}${member.childGroup ? ' (' + member.childGroup + ')' : ''}` : 'Ihres Kindes';
    const mandateRef = member.mandateRef || member.id;

    const subject = `Bestätigung über die Beendigung Ihrer Mitgliedschaft – Förderverein Kita Weserwichtel e.V. (${mandateRef})`;
    const body = `Liebe/r ${member.firstName} ${member.lastName},

wir bestätigen hiermit den Eingang Ihrer Kündigung und die Beendigung Ihrer Mitgliedschaft im Förderverein der Kita Weserwichtel e.V. mit Wirkung zum ${todayStr}.

----------------------------------------------------------------------
BESTÄTIGUNG DER BEENDIGUNG & SEPA-STATUS
----------------------------------------------------------------------
Mitglied:            ${member.firstName} ${member.lastName}
Kind:                ${childInfo}
Mandatsreferenz:     ${mandateRef}
SEPA-Lastschrift:    DEAKTIVIERT / GESPERRT
Status:              Mitgliedschaft beendet zum ${todayStr}
----------------------------------------------------------------------

Es werden künftig keine weiteren Mitgliedsbeiträge von Ihrem angegebenen Bankkonto eingezogen. Ihr hinterlegtes SEPA-Lastschriftmandat wurde mit sofortiger Wirkung im Verwaltungssystem deaktiviert und für künftige Lastschriftläufe gesperrt.

Hinweis gem. DSGVO & Steuerrecht: Gemäß den gesetzlichen Aufbewahrungsfristen (§ 147 Abgabenordnung) bleiben steuer- und buchungsrelevante Belege vergangener Beitragsjahre für 10 Jahre im Vereinsarchiv aufbewahrt und werden im Anschluss datenschutzkonform vernichtet.

Wir danken Ihnen und Ihrer Familie von ganzem Herzen für Ihre wertvolle Unterstützung während Ihrer Zeit in der Kita Weserwichtel. Durch Ihren Beitrag konnten wir viele schöne Aktionen, Ausflüge und Spielgeräte für die Kinder verwirklichen!

Für die Zukunft wünschen wir Ihnen und Ihrem Kind alles Gute und einen erfolgreichen weiteren Lebensweg.

Herzliche Grüße
Der Vorstand & Schatzmeister
Förderverein der Kita Weserwichtel e.V.
Weserstraße 106, 12059 Berlin
Amtsgericht Charlottenburg · ${config.REGISTER_NUMBER}`;

    return { subject, body };
  }

  function openCancellationEmailModal(memberId) {
    const member = state.members.find(m => m.id === memberId);
    if (!member) return;

    state.selectedMemberForCancellationEmail = member;
    const { subject, body } = buildCancellationEmailText(member);

    if (el.cancelEmailModalRecipient) el.cancelEmailModalRecipient.value = member.email || '';
    if (el.cancelEmailModalReplyTo) el.cancelEmailModalReplyTo.value = getActiveContactEmail();
    if (el.cancelEmailModalSubject) el.cancelEmailModalSubject.value = subject;
    if (el.cancelEmailModalBody) el.cancelEmailModalBody.value = body;
    if (el.cancelEmailNotifyBoardCheck) el.cancelEmailNotifyBoardCheck.checked = true;

    if (el.cancellationEmailModal) el.cancellationEmailModal.classList.remove('hidden');
  }

  function closeCancellationEmailModal() {
    if (el.cancellationEmailModal) el.cancellationEmailModal.classList.add('hidden');
    state.selectedMemberForCancellationEmail = null;
  }

  async function handleSendCancellationViaVereinAccount() {
    const member = state.selectedMemberForCancellationEmail;
    if (!member) return;

    const to = el.cancelEmailModalRecipient ? el.cancelEmailModalRecipient.value.trim() : '';
    if (!to || !to.includes('@')) {
      alert('Für dieses Mitglied ist keine gültige E-Mail-Adresse hinterlegt.');
      return;
    }

    const subject = el.cancelEmailModalSubject ? el.cancelEmailModalSubject.value : '';
    const body = el.cancelEmailModalBody ? el.cancelEmailModalBody.value : '';
    const replyTo = getActiveContactEmail();
    const notifyBoard = Boolean(el.cancelEmailNotifyBoardCheck && el.cancelEmailNotifyBoardCheck.checked);

    if (el.sendCancelViaVereinAccountBtn) {
      el.sendCancelViaVereinAccountBtn.disabled = true;
      el.sendCancelViaVereinAccountBtn.innerHTML = '<span>⏳ Sende Kündigungsbestätigung & archiviere Beleg...</span>';
    }

    try {
      const todayStr = new Date().toLocaleDateString('de-DE');
      if (!state.isDemoMode) {
        await callBackendApi({
          action: 'sendCancellationNotification',
          rowNumber: member.rowNumber,
          email: to,
          replyTo: replyTo,
          firstName: member.firstName,
          lastName: member.lastName,
          childName: member.childName,
          childGroup: member.childGroup,
          mandateRef: member.mandateRef || member.id,
          subject: subject,
          body: body,
          notifyBoard: notifyBoard
        });
      }

      member.status = 'Gekündigt';
      const noteEntry = `Kündigungsbestätigung gesendet am ${todayStr}`;
      if (!String(member.notes || '').includes(noteEntry)) {
        member.notes = member.notes ? `${member.notes} · ${noteEntry}` : noteEntry;
      }

      saveDemoState();
      renderAll();
      closeCancellationEmailModal();
      showToast(`Kündigungsbestätigung an ${to} versendet und Beleg im Google Drive archiviert!`, 'success');
    } catch (err) {
      alert('Fehler beim E-Mail-Versand: ' + err.message);
    } finally {
      if (el.sendCancelViaVereinAccountBtn) {
        el.sendCancelViaVereinAccountBtn.disabled = false;
        el.sendCancelViaVereinAccountBtn.innerHTML = '<span>✉️ Kündigungsbestätigung senden & Beleg archivieren</span>';
      }
    }
  }

  /**
   * Step 3 Execution: Deutsche Skatbank SEPA XML (pain.008.001.08) + Dual Drive Archive + Double-Debit Protection
   */
  async function openSepaModal() {
    if (!state.isDemoMode && el.openSepaModalBtn) {
      const origHtml = el.openSepaModalBtn.innerHTML;
      el.openSepaModalBtn.disabled = true;
      el.openSepaModalBtn.innerHTML = '<span>⏳ Lade aktuelle Liste...</span>';
      try {
        await fetchMembers({ silent: true });
      } finally {
        el.openSepaModalBtn.disabled = false;
        el.openSepaModalBtn.innerHTML = origHtml;
      }
    }

    const defaultCutoff = getDefaultCollectionCutoffYM();
    if (el.sepaCutoffMonth) {
      if (!el.sepaCutoffMonth.value) el.sepaCutoffMonth.value = defaultCutoff;
      state.sepaCutoffMonth = el.sepaCutoffMonth.value || defaultCutoff;
    } else {
      state.sepaCutoffMonth = defaultCutoff;
    }

    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 14);
    if (el.sepaExecutionDate) {
      el.sepaExecutionDate.value = targetDate.toISOString().slice(0, 10);
    }

    autoSelectEligibleMembersForMonth(state.sepaCutoffMonth);
    renderSepaModalList();
    el.sepaModal.classList.remove('hidden');
  }

  function autoSelectEligibleMembersForMonth(cutoffYM) {
    state.sepaSelectedIds.clear();
    state.members.forEach(m => {
      if (m.status === 'Aktiv' && memberHasPdf(m) && isValidIbanChecksum(m.iban) && memberIsDueForMonth(m, cutoffYM)) {
        state.sepaSelectedIds.add(m.id);
      }
    });
  }

  function closeSepaModal() {
    el.sepaModal.classList.add('hidden');
  }

  function renderSepaModalList() {
    if (!el.sepaMemberList) return;
    el.sepaMemberList.innerHTML = '';

    const cutoffYM = state.sepaCutoffMonth || getDefaultCollectionCutoffYM();
    let totalSum = 0;
    let selectedCount = 0;

    state.members.forEach(member => {
      if (member.status === 'Gekündigt') return;

      const hasPdf = memberHasPdf(member);
      const isActive = memberIsActive(member);
      const ibanOk = isValidIbanChecksum(member.iban);
      const nextDueYM = getMemberNextDueMonth(member);
      const isDue = memberIsDueForMonth(member, cutoffYM);
      const isEligible = hasPdf && isActive && ibanOk && isDue;

      const isChecked = state.sepaSelectedIds.has(member.id);
      const feeNum = parseFloat(member.fee || 24);
      if (isChecked) {
        totalSum += feeNum;
        selectedCount++;
      }

      let statusNote = '';
      if (!hasPdf || !isActive) {
        statusNote = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">🔒 Noch nicht freigegeben (Schritt 1/2 fehlt)</span>`;
      } else if (!ibanOk) {
        statusNote = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">⚠️ IBAN-Prüfsumme ungültig</span>`;
      } else if (!isDue) {
        const coveredUntilYM = addMonthsYM(nextDueYM, -1);
        statusNote = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✅ Bezahlt bis ${formatYMShort(coveredUntilYM)} (Nächster: ${formatYMShort(nextDueYM)})</span>`;
      } else {
        statusNote = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">⏳ Fällig ${formatYMShort(nextDueYM)} (${formatPeriodAscii(nextDueYM)})</span>`;
      }

      const row = document.createElement('label');
      row.className = `flex items-center justify-between p-3 hover:bg-slate-50 cursor-pointer select-none ${!isEligible ? 'opacity-60 bg-slate-50/50' : ''}`;
      row.innerHTML = `
        <div class="flex items-center gap-3">
          <input type="checkbox" value="${member.id}" class="sepa-member-checkbox rounded border-slate-300 text-[#1B4D3E]" ${isChecked ? 'checked' : ''} ${(!hasPdf || !isActive || !ibanOk) ? 'disabled' : ''} />
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-slate-900">${escapeHtml(member.lastName)}, ${escapeHtml(member.firstName)}</span>
              ${statusNote}
            </div>
            <div class="text-[10px] text-slate-500 font-mono">${escapeHtml(member.iban)} · Mandat: ${escapeHtml(member.mandateRef || member.id)}</div>
          </div>
        </div>
        <div class="font-extrabold text-[#1B4D3E] text-xs">${formatCurrency(feeNum)}</div>
      `;

      const cb = row.querySelector('.sepa-member-checkbox');
      if (cb) {
        cb.addEventListener('change', (e) => {
          if (e.target.checked) state.sepaSelectedIds.add(member.id);
          else state.sepaSelectedIds.delete(member.id);
          renderSepaModalList();
        });
      }

      el.sepaMemberList.appendChild(row);
    });

    if (el.sepaSelectedCount) el.sepaSelectedCount.textContent = `${selectedCount} Mitglieder`;
    if (el.sepaTotalSum) el.sepaTotalSum.textContent = formatCurrency(totalSum);
  }

  async function handleDownloadAndArchiveSepaXml() {
    const selectedMembers = state.members.filter(m =>
      state.sepaSelectedIds.has(m.id) &&
      m.status === 'Aktiv' &&
      memberHasPdf(m) &&
      isValidIbanChecksum(m.iban)
    );
    if (selectedMembers.length === 0) {
      alert('Bitte wählen Sie mindestens ein fälliges, aktives Mitglied mit gültiger IBAN für den SEPA-Einzug aus.');
      return;
    }

    const executionDate = (el.sepaExecutionDate && el.sepaExecutionDate.value) || new Date().toISOString().slice(0, 10);
    const execYear = executionDate.slice(0, 4) || CURRENT_YEAR;
    const cutoffYM = state.sepaCutoffMonth || getDefaultCollectionCutoffYM();
    const totalAmount = selectedMembers.reduce((sum, m) => sum + parseFloat(m.fee || 24), 0).toFixed(2);
    const nowIso = new Date().toISOString().replace(/\.\d+Z$/, '');
    const messageId = `WW-${cutoffYM.replace('-', '')}-${Date.now()}`;
    const pmtInfId = `PMT-${messageId}`;

    // 1. Build ISO 20022 pain.008.001.08 XML (Deutsche Kreditwirtschaft / Atruvia / Skatbank Standard)
    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>${escapeXml(messageId)}</MsgId>
      <CreDtTm>${nowIso}Z</CreDtTm>
      <NbOfTxs>${selectedMembers.length}</NbOfTxs>
      <CtrlSum>${totalAmount}</CtrlSum>
      <InitgPty>
        <Nm>${escapeXml(config.ASSOCIATION_NAME)}</Nm>
      </InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${escapeXml(pmtInfId)}</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${selectedMembers.length}</NbOfTxs>
      <CtrlSum>${totalAmount}</CtrlSum>
      <PmtTpInf>
        <SvcLvl>
          <Cd>SEPA</Cd>
        </SvcLvl>
        <LclInstrm>
          <Cd>CORE</Cd>
        </LclInstrm>
        <SeqTp>RCUR</SeqTp>
      </PmtTpInf>
      <ReqdColltnDt>${executionDate}</ReqdColltnDt>
      <Cdtr>
        <Nm>${escapeXml(config.ASSOCIATION_NAME)}</Nm>
      </Cdtr>
      <CdtrAcct>
        <Id>
          <IBAN>${cleanIban(config.BANK_IBAN)}</IBAN>
        </Id>
      </CdtrAcct>
      <CdtrAgt>
        <FinInstnId>
          <BICFI>${cleanBic(config.BANK_BIC)}</BICFI>
        </FinInstnId>
      </CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId>
        <Id>
          <PrvtId>
            <Othr>
              <Id>${escapeXml(config.CREDITOR_ID)}</Id>
              <SchmeNm>
                <Prtry>SEPA</Prtry>
              </SchmeNm>
            </Othr>
          </PrvtId>
        </Id>
      </CdtrSchmeId>`;

    // Also build CSV Audit Summary for the Kassenprüfung
    let csvLines = ['Mandatsreferenz;Nachname;Vorname;Kind;IBAN;BIC;Betrag_EUR;Beitragszeitraum;Faelligkeitsdatum;Naechster_Einzug'];
    const collectedPayload = [];

    selectedMembers.forEach((m, idx) => {
      const amount = parseFloat(m.fee || 24).toFixed(2);
      const mndtId = m.mandateRef || m.id;
      const rawDate = (m.entryDate ? m.entryDate.slice(0, 10) : executionDate);
      const signatureDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : executionDate;
      const dueYM = getMemberNextDueMonth(m);
      const periodAscii = formatPeriodAscii(dueYM);
      const newNextDueYM = addMonthsYM(dueYM, 12);
      const endToEndId = `WW-${dueYM.replace('-', '')}-${idx + 1}`;
      const remInfo = `Jahresbeitrag ${periodAscii} Foerderverein Kita Weserwichtel e.V.`;
      const memberBic = cleanBic(m.bic || '');
      const dbtrAgtFinInstnXml = memberBic.length >= 8
        ? `<BICFI>${escapeXml(memberBic)}</BICFI>`
        : `<Othr>\n              <Id>NOTPROVIDED</Id>\n            </Othr>`;

      xml += `
      <DrctDbtTxInf>
        <PmtId>
          <EndToEndId>${escapeXml(endToEndId)}</EndToEndId>
        </PmtId>
        <InstdAmt Ccy="EUR">${amount}</InstdAmt>
        <DrctDbtTx>
          <MndtRltdInf>
            <MndtId>${escapeXml(mndtId)}</MndtId>
            <DtOfSgntr>${signatureDate}</DtOfSgntr>
            <AmdmntInd>false</AmdmntInd>
          </MndtRltdInf>
        </DrctDbtTx>
        <DbtrAgt>
          <FinInstnId>
            ${dbtrAgtFinInstnXml}
          </FinInstnId>
        </DbtrAgt>
        <Dbtr>
          <Nm>${escapeXml(m.accountHolder || `${m.firstName} ${m.lastName}`)}</Nm>
        </Dbtr>
        <DbtrAcct>
          <Id>
            <IBAN>${cleanIban(m.iban)}</IBAN>
          </Id>
        </DbtrAcct>
        <RmtInf>
          <Ustrd>${escapeXml(remInfo)}</Ustrd>
        </RmtInf>
      </DrctDbtTxInf>`;

      csvLines.push(`${mndtId};${m.lastName};${m.firstName};${m.childName || ''};${cleanIban(m.iban)};${memberBic};${amount};${periodAscii};${executionDate};${newNextDueYM}`);
      collectedPayload.push({
        rowNumber: m.rowNumber,
        mandateRef: mndtId,
        email: m.email,
        periodLabel: periodAscii,
        nextDueMonth: newNextDueYM
      });
    });

    xml += `
    </PmtInf>
  </CstmrDrctDbtInitn>
</Document>`;

    // 2. Download XML locally for immediate upload into Skatbank Online-Banking
    const sumClean = totalAmount.replace('.', '-');
    const fileName = `${executionDate}_SEPA_Lastschrift_Skatbank_${selectedMembers.length}Mitglieder_${sumClean}EUR.xml`;
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    // 3. Archive in Google Drive & Advance Nächster Einzug by +12 Months
    const markCollected = el.sepaMarkCollectedCheck ? el.sepaMarkCollectedCheck.checked : true;
    el.downloadSepaXmlBtn.disabled = true;
    el.downloadSepaXmlBtn.textContent = '⏳ Archiviere im Google Drive...';

    try {
      if (!state.isDemoMode) {
        await callBackendApi({
          action: 'archiveSepaBatch',
          collectionYear: execYear,
          executionDate: executionDate,
          memberCount: selectedMembers.length,
          totalSum: totalAmount,
          xmlContent: xml,
          csvSummary: csvLines.join('\r\n'),
          markAsCollected: markCollected,
          collectedMembers: collectedPayload,
          memberEmails: selectedMembers.map(m => m.email)
        });
      }

      if (markCollected) {
        selectedMembers.forEach((m, i) => {
          const item = collectedPayload[i];
          if (!Array.isArray(m.paidYears)) m.paidYears = [];
          if (item && item.periodLabel && !m.paidYears.includes(item.periodLabel)) {
            m.paidYears.push(item.periodLabel);
          }
          if (item && item.nextDueMonth) {
            m.nextDueMonth = item.nextDueMonth;
          }
        });
        saveDemoState();
      }

      renderAll();
      closeSepaModal();
      showToast(`SEPA-XML heruntergeladen & sicher in 03_FINANZEN_&_BUCHHALTUNG/${execYear}/ archiviert!`, 'success');
    } catch (err) {
      showToast('XML heruntergeladen, aber Drive-Archivierung meldete: ' + err.message, 'warning');
    } finally {
      el.downloadSepaXmlBtn.disabled = false;
      el.downloadSepaXmlBtn.innerHTML = '<span>📥 pain.008 XML herunterladen & im Drive archivieren</span>';
    }
  }

  /**
   * Manual Bank Bookings Modal (Reconciliation for bookings made directly in Skatbank without XML)
   */
  function updateManualBookingsFilterUi() {
    if (!el.manualBookingsFilterGroup) return;
    el.manualBookingsFilterGroup.querySelectorAll('.mb-filter-btn').forEach(btn => {
      const f = btn.getAttribute('data-mb-filter') || 'ALL';
      if (f === state.manualBookingsFilter) {
        btn.className = 'mb-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-[#1B4D3E] text-white transition-colors';
      } else {
        btn.className = 'mb-filter-btn px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200 transition-colors';
      }
    });
  }

  async function openManualBookingsModal(focusedMemberId = null) {
    if (!state.isDemoMode && el.openManualBookingsModalBtn && !focusedMemberId) {
      const origHtml = el.openManualBookingsModalBtn.innerHTML;
      el.openManualBookingsModalBtn.disabled = true;
      el.openManualBookingsModalBtn.innerHTML = '<span>⏳ Lade aktuelle Liste...</span>';
      try {
        await fetchMembers({ silent: true });
      } finally {
        el.openManualBookingsModalBtn.disabled = false;
        el.openManualBookingsModalBtn.innerHTML = origHtml;
      }
    }

    state.manualBookingDrafts = {};
    state.members.forEach(m => {
      if (m.status !== 'Gekündigt') {
        state.manualBookingDrafts[m.id] = buildManualBookingDraft(m);
      }
    });

    state.manualBookingsFocusedMemberId = focusedMemberId || null;
    state.manualBookingsFilter = 'ALL';
    state.manualBookingsSearch = '';
    if (el.manualBookingsSearchInput) el.manualBookingsSearchInput.value = '';
    if (el.manualBookingDefaultDate && !el.manualBookingDefaultDate.value) {
      el.manualBookingDefaultDate.value = '';
    }
    if (el.manualBookingsShowAllBtn) {
      el.manualBookingsShowAllBtn.classList.toggle('hidden', !focusedMemberId);
    }
    updateManualBookingsFilterUi();
    renderManualBookingsList();
    if (el.manualBookingsModal) el.manualBookingsModal.classList.remove('hidden');
  }

  function closeManualBookingsModal() {
    if (el.manualBookingsModal) el.manualBookingsModal.classList.add('hidden');
    state.manualBookingsFocusedMemberId = null;
  }

  function renderManualBookingsList() {
    if (!el.manualBookingsList) return;
    el.manualBookingsList.innerHTML = '';

    const nonCancelled = state.members.filter(m => m.status !== 'Gekündigt');
    let totalChangedCount = 0;
    let newlyMarkedSum = 0;

    nonCancelled.forEach(m => {
      const draft = state.manualBookingDrafts[m.id] || buildManualBookingDraft(m);
      const outcome = computeManualBookingOutcome(m, draft);
      if (outcome.changed) {
        totalChangedCount++;
        if (outcome.actionType === 'marked_paid') {
          newlyMarkedSum += parseFloat(m.fee || 24);
        }
      }
    });

    if (el.manualBookingsSummaryText) {
      el.manualBookingsSummaryText.textContent = totalChangedCount === 0
        ? '0 Änderungen'
        : `${totalChangedCount} Änderung${totalChangedCount === 1 ? '' : 'en'}${newlyMarkedSum > 0 ? ` (+${formatCurrency(newlyMarkedSum)} gebucht)` : ''}`;
    }
    if (el.saveManualBookingsBtn) {
      el.saveManualBookingsBtn.disabled = totalChangedCount === 0;
    }

    const filtered = nonCancelled.filter(member => {
      if (state.manualBookingsFocusedMemberId && member.id !== state.manualBookingsFocusedMemberId) {
        return false;
      }
      const draft = state.manualBookingDrafts[member.id] || buildManualBookingDraft(member);
      const outcome = computeManualBookingOutcome(member, draft);

      if (state.manualBookingsFilter === 'OPEN' && draft.booked) return false;
      if (state.manualBookingsFilter === 'BOOKED' && !draft.booked) return false;
      if (state.manualBookingsFilter === 'CHANGED' && !outcome.changed) return false;

      if (state.manualBookingsSearch) {
        const q = state.manualBookingsSearch;
        const hay = [
          member.firstName,
          member.lastName,
          member.childName,
          member.mandateRef,
          member.iban,
          member.email
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      el.manualBookingsList.innerHTML = '<div class="p-6 text-center text-slate-500">Keine passenden Mitglieder gefunden.</div>';
      return;
    }

    filtered.forEach(member => {
      const draft = state.manualBookingDrafts[member.id] || buildManualBookingDraft(member);
      const outcome = computeManualBookingOutcome(member, draft);
      const feeNum = parseFloat(member.fee || 24);
      const startYM = normalizeYearMonth(draft.startYM) || draft.origStartYM || getMemberStartMonth(member);
      const coveredUntilYM = addMonthsYM(addMonthsYM(startYM, 12), -1);

      let badgeHtml = '';
      if (outcome.changed) {
        if (outcome.actionType === 'marked_unpaid') {
          badgeHtml = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">✏️ Wird zurückgesetzt</span>';
        } else {
          badgeHtml = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">✏️ Geändert</span>';
        }
      } else if (draft.booked) {
        badgeHtml = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">✅ Bezahlt bis ${formatYMShort(coveredUntilYM)}</span>`;
      } else {
        badgeHtml = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">⏳ Offen (${formatYMShort(getMemberNextDueMonth(member))})</span>`;
      }

      const previewLine = draft.booked
        ? `Zeitraum: <strong>${formatPeriodAscii(startYM)}</strong> · Nächster Einzug: <strong>${formatYMShort(addMonthsYM(startYM, 12))}</strong>`
        : (outcome.changed
            ? `Wird zurückgesetzt auf Nächster Einzug: <strong>${formatYMShort(outcome.nextDueMonth)}</strong>`
            : `Noch nicht als eingezogen markiert (Nächster Einzug: ${formatYMShort(getMemberNextDueMonth(member))})`);

      const row = document.createElement('div');
      row.className = `p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${outcome.changed ? 'bg-amber-50/50' : 'hover:bg-slate-50'}`;
      row.innerHTML = `
        <label class="flex items-start gap-3 cursor-pointer select-none flex-1 min-w-0">
          <input type="checkbox" class="mb-booked-checkbox mt-0.5 rounded border-slate-300 text-[#1B4D3E]" data-id="${member.id}" ${draft.booked ? 'checked' : ''} />
          <div class="min-w-0 space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-slate-900">${escapeHtml(member.lastName)}, ${escapeHtml(member.firstName)}</span>
              <span class="font-extrabold text-[#1B4D3E]">${formatCurrency(feeNum)}</span>
              ${badgeHtml}
            </div>
            <div class="text-[10px] text-slate-500 font-mono truncate">
              Mandat: ${escapeHtml(member.mandateRef || member.id)} · ${escapeHtml(maskIban(member.iban))}
            </div>
            <div class="text-[11px] text-slate-600">${previewLine}</div>
          </div>
        </label>
        <div class="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
          <label class="text-[10px] text-slate-500 font-semibold whitespace-nowrap">Startmonat:</label>
          <input type="month" class="mb-start-month-input px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white disabled:opacity-40" data-id="${member.id}" value="${escapeHtml(startYM)}" ${draft.booked ? '' : 'disabled'} />
        </div>
      `;

      const cb = row.querySelector('.mb-booked-checkbox');
      if (cb) {
        cb.addEventListener('change', (e) => {
          const d = state.manualBookingDrafts[member.id] || buildManualBookingDraft(member);
          d.booked = Boolean(e.target.checked);
          state.manualBookingDrafts[member.id] = d;
          renderManualBookingsList();
        });
      }

      const monthInput = row.querySelector('.mb-start-month-input');
      if (monthInput) {
        monthInput.addEventListener('change', (e) => {
          const val = normalizeYearMonth(e.target.value);
          if (!val) return;
          const d = state.manualBookingDrafts[member.id] || buildManualBookingDraft(member);
          d.startYM = val;
          state.manualBookingDrafts[member.id] = d;
          renderManualBookingsList();
        });
      }

      el.manualBookingsList.appendChild(row);
    });
  }

  async function handleSaveManualBookings() {
    const todayStr = new Date().toLocaleDateString('de-DE');
    const defaultDateIso = el.manualBookingDefaultDate ? el.manualBookingDefaultDate.value : '';
    const defaultDateDe = formatIsoDateGerman(defaultDateIso);
    const execYear = (defaultDateIso ? defaultDateIso.slice(0, 4) : '') || CURRENT_YEAR;
    const archiveCsv = Boolean(el.manualBookingsArchiveCsvCheck && el.manualBookingsArchiveCsvCheck.checked);

    const changedEntries = [];
    state.members.forEach(m => {
      if (m.status === 'Gekündigt') return;
      const draft = state.manualBookingDrafts[m.id];
      if (!draft) return;
      const outcome = computeManualBookingOutcome(m, draft);
      if (!outcome.changed) return;

      let noteAddition = '';
      if (outcome.actionType === 'marked_paid') {
        noteAddition = `Manuell bei Bank eingezogen (${outcome.periodLabel}${defaultDateDe ? ', am ' + defaultDateDe : ''}, ohne XML)`;
      } else if (outcome.actionType === 'adjusted') {
        noteAddition = `Bankbuchung korrigiert (${outcome.periodLabel}${defaultDateDe ? ', am ' + defaultDateDe : ''}, ohne XML)`;
      } else if (outcome.actionType === 'marked_unpaid') {
        noteAddition = `Buchungsstatus zurückgesetzt am ${todayStr}`;
      }

      changedEntries.push({
        member: m,
        outcome,
        noteAddition
      });
    });

    if (changedEntries.length === 0) {
      showToast('Keine Änderungen zum Speichern vorhanden.', 'info');
      return;
    }

    const updates = changedEntries.map(entry => ({
      rowNumber: entry.member.rowNumber,
      mandateRef: entry.member.mandateRef || entry.member.id,
      email: entry.member.email || '',
      lastName: entry.member.lastName || '',
      firstName: entry.member.firstName || '',
      fee: parseFloat(entry.member.fee || 24).toFixed(2),
      paidYears: entry.outcome.paidYears.join(', '),
      nextDueMonth: entry.outcome.nextDueMonth,
      actionType: entry.outcome.actionType,
      periodLabel: entry.outcome.periodLabel,
      noteAddition: entry.noteAddition
    }));

    const totalSum = changedEntries
      .reduce((sum, entry) => sum + (entry.outcome.actionType === 'marked_unpaid' ? 0 : parseFloat(entry.member.fee || 24)), 0)
      .toFixed(2);

    const csvLines = ['Mandatsreferenz;Nachname;Vorname;Betrag_EUR;Aktion;Zeitraum;Naechster_Einzug;Buchungsdatum_Bank;Hinweis'];
    updates.forEach(u => {
      csvLines.push(`${u.mandateRef};${u.lastName};${u.firstName};${u.fee};${u.actionType};${u.periodLabel || '–'};${u.nextDueMonth};${defaultDateIso || '–'};${u.noteAddition}`);
    });

    const origBtnHtml = el.saveManualBookingsBtn ? el.saveManualBookingsBtn.innerHTML : '';
    if (el.saveManualBookingsBtn) {
      el.saveManualBookingsBtn.disabled = true;
      el.saveManualBookingsBtn.innerHTML = '<span>⏳ Speichere Bankbuchungen...</span>';
    }

    try {
      if (!state.isDemoMode) {
        try {
          await callBackendApi({
            action: 'saveManualBankBookings',
            updates: updates,
            archiveCsv: archiveCsv,
            executionYear: execYear,
            csvSummary: csvLines.join('\r\n'),
            memberCount: updates.length,
            totalSum: totalSum
          });
        } catch (batchErr) {
          // Graceful fallback if Code.gs has not yet been redeployed with saveManualBankBookings
          if (String(batchErr && batchErr.message || '').includes('Unbekannte Aktion')) {
            for (let i = 0; i < changedEntries.length; i++) {
              const entry = changedEntries[i];
              const m = entry.member;
              await callBackendApi({
                action: 'updateOrCancelMember',
                rowNumber: m.rowNumber,
                originalEmail: m.email || '',
                originalMandateRef: m.mandateRef || '',
                email: m.email || '',
                mandateRef: m.mandateRef || m.id,
                paidYears: entry.outcome.paidYears.join(', '),
                nextDueMonth: entry.outcome.nextDueMonth,
                noteAddition: entry.noteAddition,
                isCancellation: false
              });
            }
          } else {
            throw batchErr;
          }
        }
      }

      changedEntries.forEach(entry => {
        const m = entry.member;
        m.paidYears = [...entry.outcome.paidYears];
        m.nextDueMonth = entry.outcome.nextDueMonth;
        if (entry.noteAddition && !String(m.notes || '').includes(entry.noteAddition)) {
          m.notes = m.notes ? `${m.notes} · ${entry.noteAddition}` : entry.noteAddition;
        }
      });

      saveDemoState();
      renderAll();
      closeManualBookingsModal();
      showToast(`${changedEntries.length} manuelle Bankbuchung${changedEntries.length === 1 ? '' : 'en'} gespeichert & abgeglichen!`, 'success');
    } catch (err) {
      alert('Fehler beim Speichern der manuellen Bankbuchungen: ' + err.message);
    } finally {
      if (el.saveManualBookingsBtn) {
        el.saveManualBookingsBtn.disabled = false;
        el.saveManualBookingsBtn.innerHTML = origBtnHtml;
      }
    }
  }

  /**
   * Skatbank Kontoauszug (CSV) Parser & Database Reconciliation
   */
  function decodeCsvArrayBuffer(buffer) {
    let text = '';
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (e) {
      try {
        text = new TextDecoder('windows-1252').decode(buffer);
      } catch (e2) {
        text = new TextDecoder('iso-8859-1').decode(buffer);
      }
    }
    return text.replace(/^\uFEFF/, '');
  }

  function parseSemicolonCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const str = String(text || '');

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inQuotes) {
        if (ch === '"') {
          if (str[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ';') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (str[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter(r => r.some(cell => String(cell || '').trim() !== ''));
  }

  function parseGermanAmount(str) {
    let s = String(str || '').trim().replace(/\s+/g, '').replace(/EUR|€/gi, '');
    if (!s) return NaN;
    if (s.includes(',')) {
      s = s.replace(/\./g, '').replace(',', '.');
    }
    const num = parseFloat(s);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseGermanDateToIso(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (m) {
      const day = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
        return `${m[3]}-${pad2(mo)}-${pad2(day)}`;
      }
    }
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      return `${m[1]}-${pad2(parseInt(m[2], 10))}-${pad2(parseInt(m[3], 10))}`;
    }
    return '';
  }

  function normalizeHeaderKey(h) {
    return String(h || '')
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]/g, '');
  }

  function parseSkatbankCsv(text) {
    const rawRows = parseSemicolonCsv(text);
    if (rawRows.length < 2) {
      throw new Error('Die CSV-Datei enthält keine Buchungszeilen.');
    }

    let headerIdx = -1;
    let colMap = {};
    for (let i = 0; i < Math.min(rawRows.length, 25); i++) {
      const keys = rawRows[i].map(normalizeHeaderKey);
      const hasDate = keys.includes('buchungstag');
      const hasAmount = keys.includes('betrag');
      if (hasDate && hasAmount) {
        headerIdx = i;
        keys.forEach((k, idx) => {
          if (k === 'buchungstag') colMap.buchungstag = idx;
          else if (k === 'valutadatum') colMap.valutadatum = idx;
          else if (k === 'namezahlungsbeteiligter') colMap.partnerName = idx;
          else if (k === 'ibanzahlungsbeteiligter') colMap.partnerIban = idx;
          else if (k === 'bicswiftcodezahlungsbeteiligter' || k === 'biczahlungsbeteiligter') colMap.partnerBic = idx;
          else if (k === 'buchungstext') colMap.buchungstext = idx;
          else if (k === 'verwendungszweck') colMap.verwendungszweck = idx;
          else if (k === 'betrag') colMap.betrag = idx;
          else if (k === 'waehrung' || k === 'wahrung') colMap.waehrung = idx;
          else if (k === 'glaeubigerid' || k === 'glaubigerid') colMap.glaeubigerId = idx;
          else if (k === 'mandatsreferenz') colMap.mandatsreferenz = idx;
        });
        break;
      }
    }

    if (headerIdx === -1) {
      throw new Error('Keine gültige Skatbank-CSV gefunden (Spalten „Buchungstag“ und „Betrag“ fehlen).');
    }

    const parsedRows = [];
    let minDateIso = '';
    let maxDateIso = '';

    for (let r = headerIdx + 1; r < rawRows.length; r++) {
      const cells = rawRows[r];
      const get = (idx) => (idx !== undefined && cells[idx] !== undefined) ? String(cells[idx]).trim() : '';

      const buchungstag = get(colMap.buchungstag);
      const bookingDateIso = parseGermanDateToIso(buchungstag);
      const amount = parseGermanAmount(get(colMap.betrag));
      if (!bookingDateIso || Number.isNaN(amount)) continue;

      const valutadatum = get(colMap.valutadatum);
      const partnerName = get(colMap.partnerName);
      const rawIban = get(colMap.partnerIban);
      const partnerBic = get(colMap.partnerBic);
      const buchungstext = get(colMap.buchungstext);
      const verwendungszweck = get(colMap.verwendungszweck);
      const waehrung = get(colMap.waehrung) || 'EUR';
      const glaeubigerId = get(colMap.glaeubigerId);
      const rawMandate = get(colMap.mandatsreferenz);

      let mandateRef = rawMandate;
      if (!mandateRef && verwendungszweck) {
        const mrefMatch = verwendungszweck.match(/MREF:\s*([A-Za-z0-9._/-]+)/i)
          || verwendungszweck.match(/\b(WW-\d{4}-\d{3,6})\b/i);
        if (mrefMatch && mrefMatch[1]) mandateRef = mrefMatch[1].trim();
      }

      let iban = cleanIban(rawIban);
      if (!iban && verwendungszweck) {
        const ibanMatch = verwendungszweck.match(/IBAN:\s*([A-Z]{2}\d{2}[A-Z0-9]{10,30})/i);
        if (ibanMatch && ibanMatch[1]) iban = cleanIban(ibanMatch[1]);
      }

      if (!minDateIso || bookingDateIso < minDateIso) minDateIso = bookingDateIso;
      if (!maxDateIso || bookingDateIso > maxDateIso) maxDateIso = bookingDateIso;

      parsedRows.push({
        key: `bc_${r}_${bookingDateIso}`,
        lineNumber: r + 1,
        buchungstag,
        bookingDateIso,
        bookingYM: bookingDateIso.slice(0, 7),
        valutadatum,
        partnerName,
        iban,
        bic: partnerBic,
        buchungstext,
        verwendungszweck,
        amount,
        waehrung,
        glaeubigerId,
        mandateRef
      });
    }

    return {
      rows: parsedRows,
      minDateIso,
      maxDateIso
    };
  }

  function normalizePersonName(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .replace(/[,./-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function splitBankPartnerName(partnerName) {
    const raw = String(partnerName || '').trim();
    if (!raw) {
      return { firstName: 'Mitglied', lastName: 'Unbekannt', accountHolder: 'Unbekannt' };
    }
    if (raw.includes(',')) {
      const idx = raw.indexOf(',');
      const last = raw.slice(0, idx).trim();
      const first = raw.slice(idx + 1).trim();
      if (last && first) {
        return { firstName: first, lastName: last, accountHolder: `${first} ${last}`.trim() };
      }
      const fallback = last || first;
      return { firstName: 'Mitglied', lastName: fallback, accountHolder: fallback };
    }
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      const first = parts.slice(0, -1).join(' ');
      return { firstName: first, lastName: last, accountHolder: raw };
    }
    return { firstName: 'Mitglied', lastName: raw, accountHolder: raw };
  }

  function matchBankRowToMember(row, members) {
    const list = Array.isArray(members) ? members : [];
    const rowMandate = String(row.mandateRef || '').trim().toUpperCase();
    if (rowMandate) {
      const m = list.find(mem => String(mem.mandateRef || mem.id || '').trim().toUpperCase() === rowMandate);
      if (m) return { member: m, matchBy: 'Mandatsreferenz' };
    }

    const rowIban = cleanIban(row.iban);
    if (rowIban) {
      const m = list.find(mem => cleanIban(mem.iban) === rowIban);
      if (m) return { member: m, matchBy: 'IBAN' };
    }

    const partnerNorm = normalizePersonName(row.partnerName);
    if (partnerNorm) {
      const partnerParts = partnerNorm.split(' ').filter(Boolean);
      const partnerReversed = partnerParts.length >= 2
        ? `${partnerParts.slice(1).join(' ')} ${partnerParts[0]}`
        : partnerNorm;
      const m = list.find(mem => {
        const lastFirst = normalizePersonName(`${mem.lastName || ''} ${mem.firstName || ''}`);
        const firstLast = normalizePersonName(`${mem.firstName || ''} ${mem.lastName || ''}`);
        const holder = normalizePersonName(mem.accountHolder || '');
        return (
          (lastFirst && (partnerNorm === lastFirst || partnerReversed === lastFirst)) ||
          (firstLast && (partnerNorm === firstLast || partnerReversed === firstLast)) ||
          (holder && (partnerNorm === holder || partnerReversed === holder))
        );
      });
      if (m) return { member: m, matchBy: 'Name' };
    }

    return null;
  }

  function isBookingAlreadyRecorded(member, bookingYM) {
    if (!member || !bookingYM) return false;
    const paidYears = Array.isArray(member.paidYears)
      ? member.paidYears.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const nextDueYM = getMemberNextDueMonth(member);

    if (isMemberCurrentlyCovered(member)) {
      const coveredStartYM = resolveRetroBillingDates(member).coveredStartYM;
      if (coveredStartYM && nextDueYM && bookingYM >= coveredStartYM && bookingYM < nextDueYM) {
        return true;
      }
    }

    const periodAscii = formatPeriodAscii(bookingYM);
    if (paidYears.includes(periodAscii)) return true;

    const bookingYear = bookingYM.slice(0, 4);
    for (let i = 0; i < paidYears.length; i++) {
      const p = paidYears[i];
      const pm = p.match(/^(\d{2})[./](\d{4})\s*[-–]\s*(\d{2})[./](\d{4})$/);
      if (pm) {
        const sYM = `${pm[2]}-${pm[1]}`;
        const eYM = `${pm[4]}-${pm[3]}`;
        if (bookingYM >= sYM && bookingYM <= eYM) return true;
      } else if (p === bookingYear && nextDueYM > bookingYM) {
        return true;
      }
    }

    return false;
  }

  function compareSkatbankRowsWithMembers(parsed, members) {
    const list = Array.isArray(members) ? members : [];
    const NEW_IN_BANK = [];
    const MATCHED_OK = [];
    const CHARGEBACK = [];
    const UNMATCHED = [];
    const EXPENSES = [];
    const matchedMemberIds = new Set();

    parsed.rows.forEach(row => {
      const match = matchBankRowToMember(row, list);
      const isChargebackText = /r[uü]cklastschrift|retoure|storno|unbezahlt|widerspruch/i.test(
        `${row.buchungstext} ${row.verwendungszweck}`
      );

      const warnings = [];
      if (match) {
        const m = match.member;
        const dbFee = parseFloat(m.fee || 24);
        if (row.amount >= 0 && Math.abs(row.amount - dbFee) > 0.01) {
          warnings.push(`Betrag weicht ab (Bank: ${formatCurrency(row.amount)} vs. DB: ${formatCurrency(dbFee)})`);
        }
        const rowMref = String(row.mandateRef || '').trim().toUpperCase();
        const dbMref = String(m.mandateRef || '').trim().toUpperCase();
        if (rowMref && dbMref && rowMref !== dbMref) {
          warnings.push(`Mandatsref. weicht ab (Bank: ${rowMref} vs. DB: ${dbMref})`);
        }
        if (m.status === 'Gekündigt') {
          warnings.push('Mitglied ist in DB als „Gekündigt“ markiert!');
        } else if (!memberHasPdf(m) || m.status !== 'Aktiv') {
          warnings.push('Schritt 1/2 (PDF oder Vorab-Mail) noch offen');
        }
      }

      if (row.amount < 0) {
        if (isChargebackText || match) {
          CHARGEBACK.push({
            key: row.key,
            row,
            member: match ? match.member : null,
            matchBy: match ? match.matchBy : '',
            warnings
          });
        } else {
          EXPENSES.push({ key: row.key, row });
        }
        return;
      }

      if (match) {
        matchedMemberIds.add(match.member.id);
        const alreadyRecorded = isBookingAlreadyRecorded(match.member, row.bookingYM);
        const entry = {
          key: row.key,
          row,
          member: match.member,
          matchBy: match.matchBy,
          warnings
        };
        if (alreadyRecorded) {
          MATCHED_OK.push(entry);
        } else {
          NEW_IN_BANK.push(entry);
        }
      } else {
        UNMATCHED.push({ key: row.key, row });
      }
    });

    const MISSING_IN_BANK = list
      .filter(m => m.status !== 'Gekündigt' && isMemberCurrentlyCovered(m) && !matchedMemberIds.has(m.id))
      .map(m => ({ key: `missing_${m.id}`, member: m }));

    return {
      minDateIso: parsed.minDateIso,
      maxDateIso: parsed.maxDateIso,
      totalRows: parsed.rows.length,
      NEW_IN_BANK,
      MATCHED_OK,
      CHARGEBACK,
      UNMATCHED,
      MISSING_IN_BANK,
      EXPENSES
    };
  }

  function resetBankCompareState() {
    state.bankCompareResult = null;
    state.bankCompareTab = 'NEW_IN_BANK';
    state.bankCompareSearch = '';
    state.bankCompareSelectedKeys = new Set();
    state.bankCompareStartMonths = {};
    state.bankCompareUnmatchedSelectedKeys = new Set();
    state.bankCompareUnmatchedStartMonths = {};
    state.bankCompareReturnAfterPaperSave = false;
    state.bankCompareLastParsed = null;
    state.bankCompareLastFileName = '';
    if (el.bankCompareFileInput) el.bankCompareFileInput.value = '';
    if (el.bankCompareSearchInput) el.bankCompareSearchInput.value = '';
    if (el.bankCompareDropzone) el.bankCompareDropzone.classList.remove('hidden');
    if (el.bankCompareFileMeta) el.bankCompareFileMeta.classList.add('hidden');
    if (el.bankCompareResultsArea) el.bankCompareResultsArea.classList.add('hidden');
    if (el.downloadBankCompareReportBtn) el.downloadBankCompareReportBtn.classList.add('hidden');
    if (el.createUnmatchedMembersBtn) el.createUnmatchedMembersBtn.classList.add('hidden');
    if (el.applyBankCompareMatchesBtn) el.applyBankCompareMatchesBtn.classList.add('hidden');
  }

  async function openBankCompareModal() {
    if (!state.isDemoMode && el.openBankCompareModalBtn) {
      const origHtml = el.openBankCompareModalBtn.innerHTML;
      el.openBankCompareModalBtn.disabled = true;
      el.openBankCompareModalBtn.innerHTML = '<span>⏳ Lade DB...</span>';
      try {
        await fetchMembers({ silent: true });
      } finally {
        el.openBankCompareModalBtn.disabled = false;
        el.openBankCompareModalBtn.innerHTML = origHtml;
      }
    }
    resetBankCompareState();
    if (el.bankCompareModal) el.bankCompareModal.classList.remove('hidden');
  }

  function closeBankCompareModal() {
    if (el.bankCompareModal) el.bankCompareModal.classList.add('hidden');
  }

  function applyParsedSkatbankData(parsed, fileName, preserveSelection = false) {
    const result = compareSkatbankRowsWithMembers(parsed, state.members);
    state.bankCompareResult = result;
    state.bankCompareLastParsed = parsed;
    state.bankCompareLastFileName = fileName;

    if (!preserveSelection) {
      state.bankCompareSelectedKeys = new Set();
      state.bankCompareStartMonths = {};
      state.bankCompareUnmatchedSelectedKeys = new Set();
      state.bankCompareUnmatchedStartMonths = {};
      result.NEW_IN_BANK.forEach(item => {
        state.bankCompareStartMonths[item.key] = item.row.bookingYM;
        if (item.member.status !== 'Gekündigt') {
          state.bankCompareSelectedKeys.add(item.key);
        }
      });
      result.UNMATCHED.forEach(item => {
        state.bankCompareUnmatchedStartMonths[item.key] = item.row.bookingYM;
      });

      if (result.NEW_IN_BANK.length > 0) state.bankCompareTab = 'NEW_IN_BANK';
      else if (result.UNMATCHED.length > 0) state.bankCompareTab = 'UNMATCHED';
      else if (result.CHARGEBACK.length > 0) state.bankCompareTab = 'CHARGEBACK';
      else state.bankCompareTab = 'MATCHED_OK';
    }

    const rangeStr = (result.minDateIso && result.maxDateIso)
      ? `${formatIsoDateGerman(result.minDateIso)} – ${formatIsoDateGerman(result.maxDateIso)}`
      : '–';

    if (el.bankCompareDropzone) el.bankCompareDropzone.classList.add('hidden');
    if (el.bankCompareFileMeta) el.bankCompareFileMeta.classList.remove('hidden');
    if (el.bankCompareFileMetaText) {
      el.bankCompareFileMetaText.innerHTML = `<strong>${escapeHtml(fileName)}</strong> · ${result.totalRows} Buchungen · Auszugszeitraum: <strong>${escapeHtml(rangeStr)}</strong>`;
    }
    if (el.bankCompareResultsArea) el.bankCompareResultsArea.classList.remove('hidden');
    if (el.downloadBankCompareReportBtn) el.downloadBankCompareReportBtn.classList.remove('hidden');

    renderBankCompareResults();
  }

  function handleBankCompareFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = decodeCsvArrayBuffer(e.target.result);
        const parsed = parseSkatbankCsv(text);
        if (parsed.rows.length === 0) {
          alert('Keine gültigen Buchungszeilen in dieser CSV gefunden.');
          return;
        }
        applyParsedSkatbankData(parsed, file.name, false);
        showToast(`Skatbank-Auszug ausgewertet: ${parsed.rows.length} Buchungen geprüft.`, 'success');
      } catch (err) {
        alert('CSV konnte nicht ausgewertet werden: ' + err.message);
      }
    };
    reader.onerror = () => {
      alert('Datei konnte nicht gelesen werden.');
    };
    reader.readAsArrayBuffer(file);
  }

  function updateBankCompareTabsUi() {
    if (!el.bankCompareTabs) return;
    el.bankCompareTabs.querySelectorAll('.bc-tab-btn').forEach(btn => {
      const t = btn.getAttribute('data-bc-tab');
      if (t === state.bankCompareTab) {
        btn.className = 'bc-tab-btn p-2.5 rounded-xl border border-[#1B4D3E] bg-[#1B4D3E] text-white text-left transition-colors';
      } else {
        btn.className = 'bc-tab-btn p-2.5 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-800 text-left transition-colors';
      }
    });
  }

  function renderBankCompareResults() {
    const res = state.bankCompareResult;
    if (!res || !el.bankCompareList) return;

    if (el.bcCountNew) el.bcCountNew.textContent = res.NEW_IN_BANK.length;
    if (el.bcCountMatched) el.bcCountMatched.textContent = res.MATCHED_OK.length;
    if (el.bcCountChargeback) el.bcCountChargeback.textContent = res.CHARGEBACK.length;
    if (el.bcCountUnmatched) el.bcCountUnmatched.textContent = res.UNMATCHED.length;
    if (el.bcCountMissing) el.bcCountMissing.textContent = res.MISSING_IN_BANK.length;
    if (el.bcCountExpenses) el.bcCountExpenses.textContent = res.EXPENSES.length;

    updateBankCompareTabsUi();

    const isNewTab = state.bankCompareTab === 'NEW_IN_BANK';
    const isUnmatchedTab = state.bankCompareTab === 'UNMATCHED';
    if (el.bankCompareSelectionControls) {
      const showSelectControls = (isNewTab && res.NEW_IN_BANK.length > 0) || (isUnmatchedTab && res.UNMATCHED.length > 0);
      el.bankCompareSelectionControls.classList.toggle('hidden', !showSelectControls);
    }

    const selectedCount = res.NEW_IN_BANK.filter(item => state.bankCompareSelectedKeys.has(item.key)).length;
    const unmatchedSelectedCount = res.UNMATCHED.filter(item => state.bankCompareUnmatchedSelectedKeys.has(item.key)).length;

    if (el.bankCompareArchiveBox) {
      el.bankCompareArchiveBox.classList.toggle('hidden', selectedCount === 0);
    }
    if (el.createUnmatchedMembersBtn) {
      const showCreateBtn = isUnmatchedTab && res.UNMATCHED.length > 0;
      el.createUnmatchedMembersBtn.classList.toggle('hidden', !showCreateBtn);
      el.createUnmatchedMembersBtn.disabled = unmatchedSelectedCount === 0;
      el.createUnmatchedMembersBtn.innerHTML = unmatchedSelectedCount > 0
        ? `<span>➕ ${unmatchedSelectedCount} als neue${unmatchedSelectedCount === 1 ? 's Mitglied' : ' Mitglieder'} anlegen</span>`
        : '<span>➕ Ausgewählte als neue Mitglieder anlegen</span>';
    }
    if (el.applyBankCompareMatchesBtn) {
      el.applyBankCompareMatchesBtn.classList.toggle('hidden', res.NEW_IN_BANK.length === 0 || isUnmatchedTab);
      el.applyBankCompareMatchesBtn.disabled = selectedCount === 0;
      el.applyBankCompareMatchesBtn.innerHTML = selectedCount > 0
        ? `<span>💾 ${selectedCount} ausgewählte Buchung${selectedCount === 1 ? '' : 'en'} in Tabelle übernehmen</span>`
        : '<span>💾 Ausgewählte Buchungen in Tabelle übernehmen</span>';
    }

    const rawItems = res[state.bankCompareTab] || [];
    const q = state.bankCompareSearch;
    const filtered = q
      ? rawItems.filter(item => {
          const r = item.row || {};
          const m = item.member || {};
          const hay = [
            r.partnerName, r.iban, r.mandateRef, r.buchungstext, r.verwendungszweck, r.buchungstag,
            m.firstName, m.lastName, m.childName, m.mandateRef, m.iban, m.email
          ].filter(Boolean).join(' ').toLowerCase();
          return hay.includes(q);
        })
      : rawItems;

    el.bankCompareList.innerHTML = '';
    if (filtered.length === 0) {
      el.bankCompareList.innerHTML = '<div class="p-6 text-center text-slate-500">Keine Einträge in dieser Kategorie.</div>';
      return;
    }

    const renderWarnings = (warnings) => {
      if (!warnings || warnings.length === 0) return '';
      return `<div class="flex flex-wrap gap-1 mt-1">${warnings.map(w => `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">⚠️ ${escapeHtml(w)}</span>`).join('')}</div>`;
    };

    filtered.forEach(item => {
      const div = document.createElement('div');
      div.className = 'p-3.5 hover:bg-slate-50 space-y-1.5';

      if (state.bankCompareTab === 'NEW_IN_BANK') {
        const r = item.row;
        const m = item.member;
        const isChecked = state.bankCompareSelectedKeys.has(item.key);
        const startYM = state.bankCompareStartMonths[item.key] || r.bookingYM;
        const periodLabel = formatPeriodAscii(startYM);
        const nextDueYM = addMonthsYM(startYM, 12);

        div.innerHTML = `
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <label class="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
              <input type="checkbox" class="bc-new-checkbox mt-0.5 rounded border-slate-300 text-[#1B4D3E]" data-key="${escapeHtml(item.key)}" ${isChecked ? 'checked' : ''} />
              <div class="min-w-0 space-y-0.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-slate-900">${escapeHtml(m.lastName)}, ${escapeHtml(m.firstName)}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">⚡ Treffer über ${escapeHtml(item.matchBy)}</span>
                  <span class="font-extrabold text-emerald-800">+${formatCurrency(r.amount)}</span>
                </div>
                <div class="text-[11px] text-slate-600">
                  Skatbank: <strong>${escapeHtml(r.buchungstag)}</strong> · ${escapeHtml(r.buchungstext || 'Buchung')} · Bank-Mandat: <span class="font-mono">${escapeHtml(r.mandateRef || '–')}</span>
                </div>
                <div class="text-[10px] text-slate-500 truncate" title="${escapeHtml(r.verwendungszweck)}">${escapeHtml(r.verwendungszweck || '')}</div>
                ${renderWarnings(item.warnings)}
              </div>
            </label>
            <div class="flex flex-col sm:items-end gap-1 shrink-0 pl-6 sm:pl-0">
              <div class="flex items-center gap-1.5">
                <label class="text-[10px] text-slate-500 font-semibold">Start:</label>
                <input type="month" class="bc-start-month-input px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white" data-key="${escapeHtml(item.key)}" value="${escapeHtml(startYM)}" />
              </div>
              <div class="text-[10px] text-slate-500">Zeitraum: <strong>${escapeHtml(periodLabel)}</strong> · Nächster: <strong>${escapeHtml(formatYMShort(nextDueYM))}</strong></div>
            </div>
          </div>
        `;

        const cb = div.querySelector('.bc-new-checkbox');
        if (cb) {
          cb.addEventListener('change', (e) => {
            if (e.target.checked) state.bankCompareSelectedKeys.add(item.key);
            else state.bankCompareSelectedKeys.delete(item.key);
            renderBankCompareResults();
          });
        }
        const mo = div.querySelector('.bc-start-month-input');
        if (mo) {
          mo.addEventListener('change', (e) => {
            const val = normalizeYearMonth(e.target.value);
            if (!val) return;
            state.bankCompareStartMonths[item.key] = val;
            renderBankCompareResults();
          });
        }
      } else if (state.bankCompareTab === 'MATCHED_OK') {
        const r = item.row;
        const m = item.member;
        const nextDueYM = getMemberNextDueMonth(m);
        const coveredUntil = addMonthsYM(nextDueYM, -1);
        div.innerHTML = `
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-slate-900">${escapeHtml(m.lastName)}, ${escapeHtml(m.firstName)}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">✅ Abgeglichen (${escapeHtml(item.matchBy)})</span>
                <span class="font-bold text-[#1B4D3E]">+${formatCurrency(r.amount)}</span>
              </div>
              <div class="text-[11px] text-slate-600">
                Skatbank: <strong>${escapeHtml(r.buchungstag)}</strong> · DB-Status: Bezahlt bis <strong>${escapeHtml(formatYMShort(coveredUntil))}</strong> (Nächster: ${escapeHtml(formatYMShort(nextDueYM))})
              </div>
              <div class="text-[10px] text-slate-500 truncate" title="${escapeHtml(r.verwendungszweck)}">${escapeHtml(r.verwendungszweck || '')}</div>
              ${renderWarnings(item.warnings)}
            </div>
          </div>
        `;
      } else if (state.bankCompareTab === 'CHARGEBACK') {
        const r = item.row;
        const m = item.member;
        div.innerHTML = `
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-rose-900">${escapeHtml(m ? `${m.lastName}, ${m.firstName}` : (r.partnerName || 'Unbekannt'))}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-900">🚨 Rücklastschrift / Storno</span>
                <span class="font-extrabold text-rose-700">${formatCurrency(r.amount)}</span>
              </div>
              <div class="text-[11px] text-slate-600">
                Skatbank: <strong>${escapeHtml(r.buchungstag)}</strong> · ${escapeHtml(r.buchungstext || '')} · Mandat: <span class="font-mono">${escapeHtml(r.mandateRef || (m && m.mandateRef) || '–')}</span>
              </div>
              <div class="text-[10px] text-slate-500">${escapeHtml(r.verwendungszweck || '')}</div>
            </div>
            ${m ? `<button type="button" class="bc-open-manual-btn shrink-0 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-bold" data-member-id="${escapeHtml(m.id)}">✏️ Buchung prüfen / zurücksetzen</button>` : ''}
          </div>
        `;
      } else if (state.bankCompareTab === 'UNMATCHED') {
        const r = item.row;
        const isChecked = state.bankCompareUnmatchedSelectedKeys.has(item.key);
        const startYM = state.bankCompareUnmatchedStartMonths[item.key] || r.bookingYM;
        const periodLabel = formatPeriodAscii(startYM);
        const nextDueYM = addMonthsYM(startYM, 12);
        const parsedName = splitBankPartnerName(r.partnerName);

        div.innerHTML = `
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <label class="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
              <input type="checkbox" class="bc-unmatched-checkbox mt-0.5 rounded border-slate-300 text-purple-700" data-key="${escapeHtml(item.key)}" ${isChecked ? 'checked' : ''} />
              <div class="min-w-0 space-y-0.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-slate-900">${escapeHtml(r.partnerName || 'Ohne Beteiligten')}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">❓ Nicht in DB (Mitglied / Spende?)</span>
                  <span class="font-extrabold text-emerald-800">+${formatCurrency(r.amount)}</span>
                </div>
                <div class="text-[11px] text-slate-600">
                  Skatbank: <strong>${escapeHtml(r.buchungstag)}</strong> · ${escapeHtml(r.buchungstext || '–')} · IBAN: <span class="font-mono">${escapeHtml(r.iban ? maskIban(r.iban) : '–')}</span> · Mandat: <span class="font-mono">${escapeHtml(r.mandateRef || 'wird erzeugt')}</span>
                </div>
                <div class="text-[10px] text-slate-500">Vorschlag Name: <strong>${escapeHtml(parsedName.firstName)} ${escapeHtml(parsedName.lastName)}</strong> · ${escapeHtml(r.verwendungszweck || '')}</div>
              </div>
            </label>
            <div class="flex flex-col sm:items-end gap-1.5 shrink-0 pl-6 sm:pl-0">
              <div class="flex items-center gap-1.5">
                <label class="text-[10px] text-slate-500 font-semibold">Start:</label>
                <input type="month" class="bc-unmatched-start-input px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white" data-key="${escapeHtml(item.key)}" value="${escapeHtml(startYM)}" />
              </div>
              <div class="text-[10px] text-slate-500">Zeitraum: <strong>${escapeHtml(periodLabel)}</strong> · Nächster: <strong>${escapeHtml(formatYMShort(nextDueYM))}</strong></div>
              <button type="button" class="bc-create-single-btn px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-300 text-[11px] font-bold transition-colors" data-key="${escapeHtml(item.key)}">
                📝 Mit PDF &amp; Daten anlegen
              </button>
              <button type="button" class="bc-create-receipt-btn px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border border-emerald-300 text-[11px] font-bold transition-colors" data-key="${escapeHtml(item.key)}">
                🧾 Spendenquittung
              </button>
            </div>
          </div>
        `;

        const ucb = div.querySelector('.bc-unmatched-checkbox');
        if (ucb) {
          ucb.addEventListener('change', (e) => {
            if (e.target.checked) state.bankCompareUnmatchedSelectedKeys.add(item.key);
            else state.bankCompareUnmatchedSelectedKeys.delete(item.key);
            renderBankCompareResults();
          });
        }
        const umo = div.querySelector('.bc-unmatched-start-input');
        if (umo) {
          umo.addEventListener('change', (e) => {
            const val = normalizeYearMonth(e.target.value);
            if (!val) return;
            state.bankCompareUnmatchedStartMonths[item.key] = val;
            renderBankCompareResults();
          });
        }
        const singleBtn = div.querySelector('.bc-create-single-btn');
        if (singleBtn) {
          singleBtn.addEventListener('click', () => {
            const chosenYM = state.bankCompareUnmatchedStartMonths[item.key] || r.bookingYM;
            state.bankCompareReturnAfterPaperSave = true;
            closeBankCompareModal();
            openPaperScanModalFromBankRow(r, chosenYM);
          });
        }
        const receiptBtn = div.querySelector('.bc-create-receipt-btn');
        if (receiptBtn) {
          receiptBtn.addEventListener('click', () => {
            closeBankCompareModal();
            openDonationReceiptModal({
              donorName: r.partnerName || '',
              amount: Number(r.amount || 0),
              donationDate: r.bookingDateIso || '',
              contributionKind: 'spende',
              docType: Number(r.amount || 0) <= 300 ? 'vereinfacht' : 'geldzuwendung'
            });
          });
        }
      } else if (state.bankCompareTab === 'EXPENSES') {
        const r = item.row;
        div.innerHTML = `
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-slate-900">${escapeHtml(r.partnerName || 'Ohne Beteiligten')}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">
                💸 Ausgabe
              </span>
              <span class="font-extrabold text-slate-700">${formatCurrency(r.amount)}</span>
            </div>
            <div class="text-[11px] text-slate-600">
              Skatbank: <strong>${escapeHtml(r.buchungstag)}</strong> · ${escapeHtml(r.buchungstext || '–')} · IBAN: <span class="font-mono">${escapeHtml(r.iban ? maskIban(r.iban) : '–')}</span>
            </div>
            <div class="text-[10px] text-slate-500">${escapeHtml(r.verwendungszweck || '')}</div>
          </div>
        `;
      } else if (state.bankCompareTab === 'MISSING_IN_BANK') {
        const m = item.member;
        const nextDueYM = getMemberNextDueMonth(m);
        const coveredUntil = addMonthsYM(nextDueYM, -1);
        div.innerHTML = `
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-slate-900">${escapeHtml(m.lastName)}, ${escapeHtml(m.firstName)}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">🔍 In DB bezahlt, nicht in dieser CSV</span>
                <span class="font-bold text-[#1B4D3E]">${formatCurrency(m.fee || 24)}</span>
              </div>
              <div class="text-[11px] text-slate-600">
                Bezahlt bis <strong>${escapeHtml(formatYMShort(coveredUntil))}</strong> · Nächster Einzug: <strong>${escapeHtml(formatYMShort(nextDueYM))}</strong> · Mandat: <span class="font-mono">${escapeHtml(m.mandateRef || m.id)}</span>
              </div>
              <div class="text-[10px] text-slate-400">Hinweis: Falls die Abbuchung in einem anderen Zeitraum/Auszug lag, ist das normal.</div>
            </div>
            <button type="button" class="bc-open-manual-btn shrink-0 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-[11px] font-semibold" data-member-id="${escapeHtml(m.id)}">
              ✏️ Buchung anpassen
            </button>
          </div>
        `;
      }

      const openManualBtn = div.querySelector('.bc-open-manual-btn');
      if (openManualBtn) {
        openManualBtn.addEventListener('click', () => {
          const mid = openManualBtn.getAttribute('data-member-id');
          if (mid) {
            closeBankCompareModal();
            openManualBookingsModal(mid);
          }
        });
      }

      el.bankCompareList.appendChild(div);
    });
  }

  async function handleApplyBankCompareMatches() {
    const res = state.bankCompareResult;
    if (!res) return;

    const selectedItems = res.NEW_IN_BANK.filter(item => state.bankCompareSelectedKeys.has(item.key));
    if (selectedItems.length === 0) {
      alert('Bitte wählen Sie mindestens eine Buchung zum Übernehmen aus.');
      return;
    }

    const archiveCsv = Boolean(el.bankCompareArchiveCsvCheck && el.bankCompareArchiveCsvCheck.checked);
    const execYear = (res.maxDateIso ? res.maxDateIso.slice(0, 4) : '') || CURRENT_YEAR;

    const prepared = selectedItems.map(item => {
      const m = item.member;
      const r = item.row;
      const startYM = normalizeYearMonth(state.bankCompareStartMonths[item.key]) || r.bookingYM;
      const periodLabel = formatPeriodAscii(startYM);
      const nextDueMonth = addMonthsYM(startYM, 12);
      const existingPaid = Array.isArray(m.paidYears)
        ? m.paidYears.map(s => String(s || '').trim()).filter(Boolean)
        : [];
      const newPaidYears = existingPaid.includes(periodLabel) ? existingPaid : [...existingPaid, periodLabel];
      const noteAddition = `Laut Skatbank-Auszug gebucht am ${r.buchungstag} (${periodLabel})`;
      return {
        member: m,
        row: r,
        periodLabel,
        nextDueMonth,
        paidYears: newPaidYears,
        noteAddition
      };
    });

    const updates = prepared.map(p => ({
      rowNumber: p.member.rowNumber,
      mandateRef: p.member.mandateRef || p.member.id,
      email: p.member.email || '',
      lastName: p.member.lastName || '',
      firstName: p.member.firstName || '',
      fee: parseFloat(p.row.amount || p.member.fee || 24).toFixed(2),
      paidYears: p.paidYears.join(', '),
      nextDueMonth: p.nextDueMonth,
      actionType: 'bank_csv_matched',
      periodLabel: p.periodLabel,
      noteAddition: p.noteAddition
    }));

    const totalSum = prepared.reduce((sum, p) => sum + parseFloat(p.row.amount || 0), 0).toFixed(2);
    const csvLines = ['Mandatsreferenz;Nachname;Vorname;Betrag_EUR;Aktion;Zeitraum;Naechster_Einzug;Buchungsdatum_Bank;Hinweis'];
    prepared.forEach((p, idx) => {
      const u = updates[idx];
      csvLines.push(`${u.mandateRef};${u.lastName};${u.firstName};${u.fee};${u.actionType};${u.periodLabel};${u.nextDueMonth};${p.row.bookingDateIso};${u.noteAddition}`);
    });

    const origBtnHtml = el.applyBankCompareMatchesBtn ? el.applyBankCompareMatchesBtn.innerHTML : '';
    if (el.applyBankCompareMatchesBtn) {
      el.applyBankCompareMatchesBtn.disabled = true;
      el.applyBankCompareMatchesBtn.innerHTML = '<span>⏳ Übernehme Buchungen in Google Sheet...</span>';
    }

    try {
      if (!state.isDemoMode) {
        try {
          await callBackendApi({
            action: 'saveManualBankBookings',
            updates: updates,
            archiveCsv: archiveCsv,
            executionYear: execYear,
            csvSummary: csvLines.join('\r\n'),
            memberCount: updates.length,
            totalSum: totalSum
          });
        } catch (batchErr) {
          if (String(batchErr && batchErr.message || '').includes('Unbekannte Aktion')) {
            for (let i = 0; i < prepared.length; i++) {
              const p = prepared[i];
              await callBackendApi({
                action: 'updateOrCancelMember',
                rowNumber: p.member.rowNumber,
                originalEmail: p.member.email || '',
                originalMandateRef: p.member.mandateRef || '',
                email: p.member.email || '',
                mandateRef: p.member.mandateRef || p.member.id,
                paidYears: p.paidYears.join(', '),
                nextDueMonth: p.nextDueMonth,
                noteAddition: p.noteAddition,
                isCancellation: false
              });
            }
          } else {
            throw batchErr;
          }
        }
      }

      prepared.forEach(p => {
        p.member.paidYears = [...p.paidYears];
        p.member.nextDueMonth = p.nextDueMonth;
        if (!String(p.member.notes || '').includes(p.noteAddition)) {
          p.member.notes = p.member.notes ? `${p.member.notes} · ${p.noteAddition}` : p.noteAddition;
        }
      });

      saveDemoState();
      renderAll();
      if (state.bankCompareLastParsed) {
        applyParsedSkatbankData(state.bankCompareLastParsed, state.bankCompareLastFileName || 'Skatbank.csv', false);
      }
      showToast(`${prepared.length} Buchung${prepared.length === 1 ? '' : 'en'} aus dem Skatbank-Auszug in die Datenbank übernommen!`, 'success');
    } catch (err) {
      alert('Fehler beim Übernehmen der Buchungen: ' + err.message);
    } finally {
      if (el.applyBankCompareMatchesBtn) {
        el.applyBankCompareMatchesBtn.disabled = false;
        el.applyBankCompareMatchesBtn.innerHTML = origBtnHtml;
      }
      renderBankCompareResults();
    }
  }

  function openPaperScanModalFromBankRow(row, startYMOverride) {
    if (!row) return;
    openPaperScanModal();

    const parsedName = splitBankPartnerName(row.partnerName);
    const startYM = normalizeYearMonth(startYMOverride) || row.bookingYM || getCurrentYM();
    const periodLabel = formatPeriodAscii(startYM);
    const nextDueYM = addMonthsYM(startYM, 12);
    const cleanBankIban = cleanIban(row.iban);
    const feeVal = (Number.isFinite(row.amount) && row.amount > 0) ? row.amount.toFixed(2) : '24.00';

    if (el.paperFirstName) el.paperFirstName.value = parsedName.firstName;
    if (el.paperLastName) el.paperLastName.value = parsedName.lastName;
    if (el.paperAccountHolder) el.paperAccountHolder.value = parsedName.accountHolder;
    if (el.paperIban) el.paperIban.value = cleanBankIban;
    if (el.paperBic) el.paperBic.value = row.bic || '';
    if (el.paperFee) el.paperFee.value = feeVal;
    if (el.paperEntryDate && row.bookingDateIso) el.paperEntryDate.value = row.bookingDateIso;
    if (el.paperPaidYears) el.paperPaidYears.value = periodLabel;
    if (el.paperNextDueMonth) el.paperNextDueMonth.value = nextDueYM;
    state.paperNextDueManuallyEdited = true;

    if (el.paperMandateRef && row.mandateRef) {
      el.paperMandateRef.value = row.mandateRef;
      state.paperMandateManuallyEdited = true;
    }

    if (el.paperNotes) {
      el.paperNotes.value = `Aus Skatbank-Auszug am ${row.buchungstag} (${periodLabel}) angelegt · PDF & Kontaktdaten ergänzt`;
    }

    handlePaperIbanInput();
    showToast('Bankdaten übernommen! Bitte jetzt das PDF anhängen und E-Mail/Adresse/Kind ergänzen.', 'info');
  }

  async function handleCreateUnmatchedMembers() {
    const res = state.bankCompareResult;
    if (!res) return;

    const selectedItems = res.UNMATCHED.filter(item => state.bankCompareUnmatchedSelectedKeys.has(item.key));
    if (selectedItems.length === 0) {
      alert('Bitte wählen Sie mindestens eine Buchung zum Anlegen aus.');
      return;
    }

    const origBtnHtml = el.createUnmatchedMembersBtn ? el.createUnmatchedMembersBtn.innerHTML : '';
    if (el.createUnmatchedMembersBtn) {
      el.createUnmatchedMembersBtn.disabled = true;
      el.createUnmatchedMembersBtn.innerHTML = `<span>⏳ Lege ${selectedItems.length} Mitglied${selectedItems.length === 1 ? '' : 'er'} an...</span>`;
    }

    let createdCount = 0;
    try {
      for (let i = 0; i < selectedItems.length; i++) {
        const item = selectedItems[i];
        const r = item.row;
        const parsedName = splitBankPartnerName(r.partnerName);
        const startYM = normalizeYearMonth(state.bankCompareUnmatchedStartMonths[item.key]) || r.bookingYM || getCurrentYM();
        const periodLabel = formatPeriodAscii(startYM);
        const nextDueMonth = addMonthsYM(startYM, 12);
        const entryDate = r.bookingDateIso || new Date().toISOString().split('T')[0];
        const feeVal = (Number.isFinite(r.amount) && r.amount > 0) ? r.amount.toFixed(2) : '24.00';
        const mandateRefVal = r.mandateRef || generateMandateRef(entryDate.slice(0, 4));
        const cleanBankIban = cleanIban(r.iban);
        const noteText = `Aus Skatbank-Auszug am ${r.buchungstag} (${periodLabel}) angelegt · PDF & Kontaktdaten bitte ergänzen`;

        if (!state.isDemoMode) {
          await callBackendApi({
            action: 'createPaperMember',
            firstName: parsedName.firstName,
            lastName: parsedName.lastName,
            email: '',
            phone: '',
            street: '',
            zip: '',
            city: '',
            childName: '',
            childGroup: '',
            fee: feeVal,
            accountHolder: parsedName.accountHolder,
            iban: cleanBankIban,
            bic: r.bic || '',
            bankName: '',
            mandateRef: mandateRefVal,
            nextDueMonth: nextDueMonth,
            isOldMember: false,
            status: 'Neu eingegangen',
            entryDate: entryDate,
            collectedYears: periodLabel,
            notes: noteText,
            newsletter: false,
            volunteerActions: false,
            emailNotifications: true,
            fileBase64: '',
            mimeType: 'application/pdf'
          });
        } else {
          state.members.unshift({
            id: mandateRefVal,
            rowNumber: state.members.length + 2,
            entryDate: entryDate,
            status: 'Neu eingegangen',
            lastName: parsedName.lastName,
            firstName: parsedName.firstName,
            email: '',
            phone: '',
            address: '',
            city: '',
            birthDate: '–',
            childName: '',
            childGroup: '',
            fee: feeVal,
            accountHolder: parsedName.accountHolder,
            iban: cleanBankIban,
            bic: r.bic || '',
            bankName: '',
            pdfStatus: 'Wartet auf Scan',
            matchedPdfName: null,
            matchedPdfUrl: null,
            mandateRef: mandateRefVal,
            paidYears: [periodLabel],
            nextDueMonth: nextDueMonth,
            newsletter: false,
            volunteerActions: false,
            emailNotifications: true,
            notes: noteText
          });
        }
        createdCount++;
      }

      if (!state.isDemoMode) {
        await fetchMembers({ silent: true });
      } else {
        saveDemoState();
        renderAll();
      }

      if (state.bankCompareLastParsed) {
        applyParsedSkatbankData(state.bankCompareLastParsed, state.bankCompareLastFileName || 'Skatbank.csv', false);
      }

      showToast(`${createdCount} neue${createdCount === 1 ? 's Mitglied' : ' Mitglieder'} angelegt! Unter „🔔 Neue Anträge“ können Sie nun PDFs & Kontaktdaten ergänzen.`, 'success');
    } catch (err) {
      alert(`Fehler beim Anlegen (${createdCount} bereits erstellt): ` + err.message);
    } finally {
      if (el.createUnmatchedMembersBtn) {
        el.createUnmatchedMembersBtn.disabled = false;
        el.createUnmatchedMembersBtn.innerHTML = origBtnHtml;
      }
      renderBankCompareResults();
    }
  }

  function handleDownloadBankCompareReport() {
    const res = state.bankCompareResult;
    if (!res) return;
    const escCsv = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const lines = ['Kategorie;Buchungstag;Betrag_EUR;Bank_Name;Bank_IBAN;Bank_Mandat;DB_Mitglied;DB_Mandat;DB_Beitrag;Zuordnung;Hinweise;Verwendungszweck'];

    const addBankEntry = (cat, item) => {
      const r = item.row;
      const m = item.member;
      lines.push([
        cat,
        r.buchungstag,
        r.amount.toFixed(2).replace('.', ','),
        r.partnerName,
        r.iban,
        r.mandateRef,
        m ? `${m.lastName}, ${m.firstName}` : '',
        m ? (m.mandateRef || m.id) : '',
        m ? parseFloat(m.fee || 24).toFixed(2).replace('.', ',') : '',
        item.matchBy || '',
        (item.warnings || []).join(' | '),
        r.verwendungszweck
      ].map(escCsv).join(';'));
    };

    res.NEW_IN_BANK.forEach(i => addBankEntry('NEU_AUF_AUSZUG', i));
    res.MATCHED_OK.forEach(i => addBankEntry('ABGEGLICHEN', i));
    res.CHARGEBACK.forEach(i => addBankEntry('RUECKLASTSCHRIFT', i));
    res.UNMATCHED.forEach(i => addBankEntry('UNBEKANNT_SPENDE', i));
    res.EXPENSES.forEach(i => addBankEntry('AUSGABE', i));
    res.MISSING_IN_BANK.forEach(i => {
      const m = i.member;
      lines.push([
        'NICHT_IM_AUSZUG',
        '',
        '',
        '',
        cleanIban(m.iban),
        '',
        `${m.lastName}, ${m.firstName}`,
        m.mandateRef || m.id,
        parseFloat(m.fee || 24).toFixed(2).replace('.', ','),
        '',
        `Bezahlt bis ${formatYMShort(addMonthsYM(getMemberNextDueMonth(m), -1))}`,
        ''
      ].map(escCsv).join(';'));
    });

    const dateIso = new Date().toISOString().slice(0, 10);
    const csvContent = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dateIso}_Skatbank_Auszug_Abgleichbericht.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Vergleichsbericht als CSV heruntergeladen!', 'success');
  }

  /**
   * Liest die 3 Einwilligungs-Checkboxen (Spalten U–W) aus dem Mitgliedsobjekt
   * und nutzt bei älteren Einträgen automatisch die Text-Marker aus Notizen (Spalte R) als Fallback.
   */
  function resolveMemberConsents(member) {
    if (!member) return { newsletter: false, volunteerActions: false, emailNotifications: false };
    const notesStr = String(member.notes || '');
    const newsletter = member.newsletter !== undefined
      ? Boolean(member.newsletter)
      : notesStr.includes('Mailverteiler: Ja');
    const volunteerActions = member.volunteerActions !== undefined
      ? Boolean(member.volunteerActions)
      : notesStr.includes('Aktionen: Ja');
    const emailNotifications = member.emailNotifications !== undefined
      ? Boolean(member.emailNotifications)
      : notesStr.includes('E-Mail-Mitteilungen: Ja');
    return { newsletter, volunteerActions, emailNotifications };
  }

  /**
   * Guided Member Edit & Cancellation Modal
   */
  function openManageMemberModal(memberId) {
    const member = state.members.find(m => m.id === memberId);
    if (!member) return;

    state.selectedMemberForManage = member;
    el.manageMemberTitle.textContent = `Mitglied verwalten: ${member.firstName} ${member.lastName}`;
    el.editFirstName.value = member.firstName || '';
    el.editLastName.value = member.lastName || '';
    el.editChildName.value = member.childName || '';
    el.editChildGroup.value = member.childGroup || '';
    el.editFee.value = parseFloat(member.fee || 24).toFixed(2);
    el.editEmail.value = member.email || '';
    if (el.editPhone) el.editPhone.value = member.phone || '';
    if (el.editAddress) el.editAddress.value = member.address || '';
    if (el.editCity) el.editCity.value = member.city || '';
    el.editIban.value = member.iban || '';
    if (el.editMandateRef) el.editMandateRef.value = member.mandateRef || '';
    if (el.editNextDueMonth) el.editNextDueMonth.value = getMemberNextDueMonth(member);
    if (el.editPaidYears) {
      el.editPaidYears.value = Array.isArray(member.paidYears) ? member.paidYears.join(', ') : String(member.paidYears || '');
    }
    el.editNotes.value = member.notes || '';

    const consents = resolveMemberConsents(member);
    if (el.editNewsletterCheck) el.editNewsletterCheck.checked = consents.newsletter;
    if (el.editVolunteerCheck) el.editVolunteerCheck.checked = consents.volunteerActions;
    if (el.editEmailCommsCheck) el.editEmailCommsCheck.checked = consents.emailNotifications;

    const isCancelled = (member.status === 'Gekündigt');
    el.editCancelCheck.checked = isCancelled;
    if (el.editCancellationPdfInput) el.editCancellationPdfInput.value = '';

    if (el.manageCancelEmailPrompt) {
      if (isCancelled) {
        el.manageCancelEmailPrompt.classList.remove('hidden');
        const hasNotice = memberHasCancellationNotice(member);
        if (el.manageSendCancelEmailCheck) el.manageSendCancelEmailCheck.checked = !hasNotice;
        if (el.manageCancelAlreadySentNotice) {
          el.manageCancelAlreadySentNotice.classList.toggle('hidden', !hasNotice);
        }
      } else {
        el.manageCancelEmailPrompt.classList.add('hidden');
        if (el.manageSendCancelEmailCheck) el.manageSendCancelEmailCheck.checked = true;
        if (el.manageCancelAlreadySentNotice) el.manageCancelAlreadySentNotice.classList.add('hidden');
      }
    }

    if (el.manageCorrectionEmailBox) {
      el.manageCorrectionEmailBox.classList.toggle('hidden', isCancelled);
    }

    el.manageMemberModal.classList.remove('hidden');
  }

  function hasUnsavedManageBillingEdits(member) {
    if (!member) return false;
    const origFee = parseFloat(member.fee || 24).toFixed(2);
    const curFee = el.editFee ? parseFloat(el.editFee.value || 24).toFixed(2) : origFee;
    const origPaid = Array.isArray(member.paidYears) ? member.paidYears.join(', ') : String(member.paidYears || '');
    return (
      (el.editFirstName && el.editFirstName.value.trim() !== (member.firstName || '')) ||
      (el.editLastName && el.editLastName.value.trim() !== (member.lastName || '')) ||
      curFee !== origFee ||
      (el.editEmail && el.editEmail.value.trim() !== (member.email || '')) ||
      (el.editIban && cleanIban(el.editIban.value) !== cleanIban(member.iban || '')) ||
      (el.editMandateRef && el.editMandateRef.value.trim() !== (member.mandateRef || '')) ||
      (el.editNextDueMonth && el.editNextDueMonth.value.trim() !== getMemberNextDueMonth(member)) ||
      (el.editPaidYears && el.editPaidYears.value.trim() !== origPaid.trim())
    );
  }

  function closeManageMemberModal() {
    el.manageMemberModal.classList.add('hidden');
    state.selectedMemberForManage = null;
  }

  async function handleSaveManageMember(e) {
    e.preventDefault();
    const member = state.selectedMemberForManage;
    if (!member) return;

    const newIban = el.editIban.value.trim();
    if (newIban && !isValidIbanChecksum(newIban)) {
      alert('Die eingegebene IBAN hat eine ungültige Prüfsumme. Bitte prüfen Sie die Ziffern.');
      return;
    }

    const isCancelling = el.editCancelCheck.checked;
    let cancelPdfBase64 = '';
    if (isCancelling && el.editCancellationPdfInput && el.editCancellationPdfInput.files[0]) {
      cancelPdfBase64 = await fileToBase64(el.editCancellationPdfInput.files[0]);
    }

    const sendCancelEmail = isCancelling && Boolean(el.manageSendCancelEmailCheck && el.manageSendCancelEmailCheck.checked);
    const { subject: cancelSubject, body: cancelBody } = buildCancellationEmailText(member);
    const todayStr = new Date().toLocaleDateString('de-DE');
    const newsletterVal = Boolean(el.editNewsletterCheck && el.editNewsletterCheck.checked);
    const volunteerVal = Boolean(el.editVolunteerCheck && el.editVolunteerCheck.checked);
    const emailCommsVal = Boolean(el.editEmailCommsCheck && el.editEmailCommsCheck.checked);
    const newMandateRef = el.editMandateRef ? el.editMandateRef.value.trim() : (member.mandateRef || member.id);
    const newNextDueMonth = el.editNextDueMonth ? el.editNextDueMonth.value.trim() : getMemberNextDueMonth(member);
    const newPaidYearsRaw = el.editPaidYears ? el.editPaidYears.value.trim() : '';
    const newPaidYearsArr = newPaidYearsRaw ? newPaidYearsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
    const originalEmail = member.email || '';
    const originalMandateRef = member.mandateRef || '';

    try {
      if (!state.isDemoMode) {
        await callBackendApi({
          action: 'updateOrCancelMember',
          rowNumber: member.rowNumber,
          originalEmail: originalEmail,
          originalMandateRef: originalMandateRef,
          email: el.editEmail.value.trim(),
          firstName: el.editFirstName.value.trim(),
          lastName: el.editLastName.value.trim(),
          childName: el.editChildName.value.trim(),
          childGroup: el.editChildGroup.value.trim(),
          fee: el.editFee.value,
          phone: el.editPhone ? el.editPhone.value.trim() : member.phone,
          address: el.editAddress ? el.editAddress.value.trim() : member.address,
          city: el.editCity ? el.editCity.value.trim() : member.city,
          iban: newIban,
          mandateRef: newMandateRef || (member.mandateRef || member.id),
          nextDueMonth: newNextDueMonth,
          paidYears: newPaidYearsRaw,
          notes: el.editNotes.value.trim(),
          newsletter: newsletterVal,
          volunteerActions: volunteerVal,
          emailNotifications: emailCommsVal,
          isCancellation: isCancelling,
          cancellationPdfBase64: cancelPdfBase64,
          noteAddition: isCancelling ? 'Gekündigt / SEPA gesperrt' : '',
          sendCancellationEmail: sendCancelEmail,
          cancellationSubject: cancelSubject,
          cancellationBody: cancelBody
        });
      }

      member.firstName = el.editFirstName.value.trim();
      member.lastName = el.editLastName.value.trim();
      member.childName = el.editChildName.value.trim();
      member.childGroup = el.editChildGroup.value.trim();
      member.fee = parseFloat(el.editFee.value || 24).toFixed(2);
      member.email = el.editEmail.value.trim();
      if (el.editPhone) member.phone = el.editPhone.value.trim();
      if (el.editAddress) member.address = el.editAddress.value.trim();
      if (el.editCity) member.city = el.editCity.value.trim();
      member.iban = newIban;
      if (newMandateRef) member.mandateRef = newMandateRef;
      if (newNextDueMonth) member.nextDueMonth = newNextDueMonth;
      member.paidYears = newPaidYearsArr;
      member.notes = el.editNotes.value.trim();
      member.newsletter = newsletterVal;
      member.volunteerActions = volunteerVal;
      member.emailNotifications = emailCommsVal;
      if (isCancelling) {
        member.status = 'Gekündigt';
        if (sendCancelEmail) {
          const cancelNote = `Kündigungsbestätigung gesendet am ${todayStr}`;
          if (!String(member.notes || '').includes(cancelNote)) {
            member.notes = member.notes ? `${member.notes} · ${cancelNote}` : cancelNote;
          }
        }
      }

      saveDemoState();
      renderAll();
      closeManageMemberModal();
      let toastMsg = isCancelling ? 'Kündigung gespeichert & SEPA-Mandat gesperrt.' : 'Mitgliedsdaten aktualisiert.';
      if (sendCancelEmail) toastMsg += ' Kündigungsbestätigung versendet & im Drive archiviert.';
      showToast(toastMsg, 'success');
    } catch (err) {
      alert('Fehler beim Speichern: ' + err.message);
    }
  }

  /**
   * Remote Maintainer Tools (Heal Folders & View System_Log)
   */
  async function handleHealFolders() {
    if (state.isDemoMode) {
      showToast('[Demo] Ordnerstruktur im Google Drive geprüft & OK.', 'success');
      return;
    }
    try {
      showToast('Prüfe und repariere Google Drive Ordnerstruktur...', 'info');
      const res = await callBackendApi({ action: 'healFolders', year: CURRENT_YEAR });
      if (res.folderUrls) {
        state.folderUrls = res.folderUrls;
        updateFolderModalLinks();
      }
      showToast(res.message || 'Ordnerstruktur erfolgreich synchronisiert!', 'success');
    } catch (err) {
      alert('Fehler bei Ordner-Reparatur: ' + err.message);
    }
  }

  async function handleLoadSystemLogs() {
    if (!el.systemLogsBox) return;
    el.systemLogsBox.classList.remove('hidden');
    if (state.isDemoMode) {
      el.systemLogsBox.innerHTML = `<div>[${new Date().toLocaleString('de-DE')}] DEMO_MODE: System läuft fehlerfrei im lokalen Vorschaumodus.</div>`;
      return;
    }
    el.systemLogsBox.innerHTML = '<div>Lade System_Log aus Google Sheets...</div>';
    try {
      const res = await callBackendApi({ action: 'getSystemLogs' });
      const logs = res.logs || [];
      if (logs.length === 0) {
        el.systemLogsBox.innerHTML = '<div>Keine Einträge im System_Log.</div>';
        return;
      }
      el.systemLogsBox.innerHTML = logs.map(l =>
        `<div><span class="text-emerald-400">[${escapeHtml(l.timestamp)}]</span> <strong>${escapeHtml(l.type)}:</strong> ${escapeHtml(l.summary)} <span class="text-slate-400">${escapeHtml(l.details)}</span></div>`
      ).join('');
    } catch (err) {
      el.systemLogsBox.innerHTML = `<div class="text-red-400">Fehler beim Laden: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function handleToggleCustomDomain() {
    const nextState = !state.customDomainActive;
    state.customDomainActive = nextState;
    localStorage.setItem('ww_custom_domain_active', String(nextState));
    updateDomainStatusUi();

    if (!state.isDemoMode) {
      try {
        await callBackendApi({
          action: 'setCustomDomainStatus',
          customDomainActive: nextState
        });
      } catch (err) {
        console.warn('Konnte Domain-Status im Backend nicht speichern:', err);
      }
    }

    showToast(
      nextState
        ? 'Eigene Domain (info@foerderverein-weserwichtel.de) als Antwort-Adresse aktiviert!'
        : 'Vereins-Gmail (foerdervereinweserwichtel@gmail.com) als Antwort-Adresse aktiviert!',
      'success'
    );
  }

  async function handleSaveAdminPassword() {
    if (!el.newAdminPasswordInput) return;
    const newPass = el.newAdminPasswordInput.value.trim();
    if (newPass.length < 8) {
      alert('Bitte wählen Sie ein Passwort mit mindestens 8 Zeichen.');
      return;
    }

    if (state.isDemoMode) {
      el.newAdminPasswordInput.value = '';
      showToast('[Demo] Im Live-Modus wird dieses Passwort verschlüsselt in Google ScriptProperties gespeichert.', 'info');
      return;
    }

    el.saveAdminPasswordBtn.disabled = true;
    el.saveAdminPasswordBtn.textContent = 'Speichere...';
    try {
      const res = await callBackendApi({
        action: 'changeAdminPassword',
        newPassword: newPass
      });
      if (res.result === 'success') {
        el.newAdminPasswordInput.value = '';
        showToast('Neues Vorstands-Passwort sicher im Google-Backend gespeichert!', 'success');
      } else {
        alert(res.error || 'Fehler beim Speichern des Passworts.');
      }
    } catch (err) {
      alert('Fehler beim Speichern des Passworts: ' + err.message);
    } finally {
      el.saveAdminPasswordBtn.disabled = false;
      el.saveAdminPasswordBtn.textContent = '💾 Passwort speichern';
    }
  }

  /**
   * ==============================================================================
   * DRUCKVORLAGE & PAPIERANTRAG-SCANNER (ALTBESTAND & NEUE HANDSCHRIFTLICHE FORMULARE)
   * ==============================================================================
   */

  function handlePrintBlankForm() {
    if (window.PDFGenerator && typeof window.PDFGenerator.generateBlankPrintablePDF === 'function') {
      window.PDFGenerator.generateBlankPrintablePDF({ autoOpen: true });
    } else {
      window.open('mitgliedsantrag-druckvorlage.html', '_blank');
    }
  }

  function syncPaperAutoFields() {
    const entryDate = (el.paperEntryDate && el.paperEntryDate.value) || new Date().toISOString().split('T')[0];
    const entryYear = entryDate.slice(0, 4) || CURRENT_YEAR;
    const paidYearsStr = el.paperPaidYears ? el.paperPaidYears.value.trim() : '';

    if (el.paperMandateRef && !state.paperMandateManuallyEdited) {
      const currentVal = el.paperMandateRef.value.trim();
      const suffixMatch = currentVal.match(/^WW-\d{4}-(\d{4})$/i);
      if (suffixMatch) {
        el.paperMandateRef.value = `WW-${entryYear}-${suffixMatch[1]}`;
      } else {
        el.paperMandateRef.value = generateMandateRef(entryYear);
      }
    }

    if (el.paperNextDueMonth && !state.paperNextDueManuallyEdited) {
      el.paperNextDueMonth.value = deriveNextDueMonth(entryDate, paidYearsStr, '');
    }
  }

  function openPaperScanModal() {
    state.paperFile = null;
    state.paperMandateManuallyEdited = false;
    state.paperNextDueManuallyEdited = false;
    if (el.paperScanForm) el.paperScanForm.reset();
    if (el.paperFileInput) el.paperFileInput.value = '';

    // Default values
    const todayIso = new Date().toISOString().split('T')[0];
    if (el.paperEntryDate) el.paperEntryDate.value = todayIso;
    if (el.paperTypeNew) el.paperTypeNew.checked = true;
    updatePaperTypeUI();

    if (el.paperFee) el.paperFee.value = '24';
    if (el.paperCity) el.paperCity.value = '12059 Berlin';
    if (el.paperMandateRef) el.paperMandateRef.value = generateMandateRef(todayIso.slice(0, 4));
    syncPaperAutoFields();

    if (el.paperNewsletterCheck) el.paperNewsletterCheck.checked = false;
    if (el.paperVolunteerCheck) el.paperVolunteerCheck.checked = false;
    if (el.paperEmailCommsCheck) el.paperEmailCommsCheck.checked = true;
    if (el.paperIbanFeedback) {
      el.paperIbanFeedback.textContent = 'Prüfsumme wird berechnet...';
      el.paperIbanFeedback.className = 'text-[10px] font-bold text-slate-400';
    }

    resetPaperFile();
    if (el.paperScanModal) el.paperScanModal.classList.remove('hidden');
  }

  function closePaperScanModal() {
    if (el.paperScanModal) el.paperScanModal.classList.add('hidden');
    state.paperFile = null;
    state.bankCompareReturnAfterPaperSave = false;
  }

  function updatePaperTypeUI() {
    const isOld = el.paperTypeOld && el.paperTypeOld.checked;
    if (isOld) {
      if (el.labelPaperTypeOld) {
        el.labelPaperTypeOld.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors bg-white border-purple-300 text-purple-900 shadow-2xs';
      }
      if (el.labelPaperTypeNew) {
        el.labelPaperTypeNew.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors bg-white/70 border-slate-300 text-slate-700';
      }
      if (el.paperPaidYears && !el.paperPaidYears.value) {
        el.paperPaidYears.value = '2024, 2025';
      }
      if (el.paperNotes && !el.paperNotes.value) {
        el.paperNotes.value = 'Altes Bestandsmitglied aus Papierordner';
      }
    } else {
      if (el.labelPaperTypeNew) {
        el.labelPaperTypeNew.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors bg-white border-purple-300 text-purple-900 shadow-2xs';
      }
      if (el.labelPaperTypeOld) {
        el.labelPaperTypeOld.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors bg-white/70 border-slate-300 text-slate-700';
      }
      if (el.paperPaidYears && el.paperPaidYears.value === '2024, 2025') {
        el.paperPaidYears.value = '';
      }
      if (el.paperNotes && el.paperNotes.value.includes('Altes Bestandsmitglied')) {
        el.paperNotes.value = '';
      }
    }
    syncPaperAutoFields();
  }

  function resetPaperFile() {
    state.paperFile = null;
    state.paperRotation = 0;
    state.paperOriginalBase64 = null;
    if (el.paperFileInput) el.paperFileInput.value = '';
    if (el.paperUploadPrompt) el.paperUploadPrompt.classList.remove('hidden');
    if (el.paperFileLoadedContainer) el.paperFileLoadedContainer.classList.add('hidden');
    if (el.paperPreviewArea) {
      el.paperPreviewArea.innerHTML = '<span class="text-slate-400">Kein Beleg ausgewählt</span>';
    }
    if (el.paperZoomHint) el.paperZoomHint.textContent = 'Vorschau';
  }

  function isHeicFile(file) {
    if (!file) return false;
    const name = (file.name || '').toLowerCase();
    const type = (file.type || '').toLowerCase();
    return name.endsWith('.heic') || name.endsWith('.heif') || type.includes('heic') || type.includes('heif');
  }

  function rotateImageCanvas(dataUrl, rotationDegrees = 0) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const isRotated90 = (rotationDegrees === 90 || rotationDegrees === 270);
        const canvas = document.createElement('canvas');
        canvas.width = isRotated90 ? img.height : img.width;
        canvas.height = isRotated90 ? img.width : img.height;
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotationDegrees * Math.PI) / 180);
        ctx.drawImage(img, -img.width / 2, -img.height / 2);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  async function rotatePaperPreview(deltaDegrees) {
    if (!state.paperFile || !state.paperOriginalBase64) return;
    state.paperRotation = (state.paperRotation + deltaDegrees + 360) % 360;

    const dataUrl = `data:${state.paperFile.mimeType};base64,${state.paperOriginalBase64}`;
    try {
      const rotatedDataUrl = await rotateImageCanvas(dataUrl, state.paperRotation);
      state.paperFile.base64 = rotatedDataUrl.split(',')[1];

      if (el.paperPreviewArea) {
        el.paperPreviewArea.innerHTML = '';
        const img = document.createElement('img');
        img.src = rotatedDataUrl;
        img.className = 'max-w-full max-h-[380px] object-contain rounded shadow-2xs cursor-zoom-in';
        img.title = 'Klicken zum Vergrößern';
        img.addEventListener('click', () => {
          const w = window.open('');
          if (w) w.document.write(`<img src="${rotatedDataUrl}" style="max-width:100%;height:auto;">`);
        });
        el.paperPreviewArea.appendChild(img);
        if (el.paperZoomHint) el.paperZoomHint.textContent = `Drehung: ${state.paperRotation}°`;
      }
      showToast(`Beleg gedreht (${state.paperRotation}°).`, 'info');
    } catch (err) {
      console.error('[Admin] Rotation error:', err);
    }
  }

  async function ensureHeic2Any() {
    if (typeof window.heic2any === 'function') return true;
    return new Promise(resolve => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      s.onload = () => resolve(typeof window.heic2any === 'function');
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function handlePaperFileSelected(file) {
    if (!file) return;

    state.paperRotation = 0;
    if (el.paperUploadPrompt) el.paperUploadPrompt.classList.add('hidden');
    if (el.paperFileLoadedContainer) el.paperFileLoadedContainer.classList.remove('hidden');

    const isHeic = isHeicFile(file);
    let heicConverted = false;

    // Handle Apple HEIC photos (iPhone/iPad camera default)
    if (isHeic) {
      if (el.paperFileNameLabel) el.paperFileNameLabel.textContent = file.name;
      if (el.paperFileSizeLabel) el.paperFileSizeLabel.textContent = '⏳ Konvertiere Apple HEIC in JPEG...';
      if (el.paperPreviewArea) {
        el.paperPreviewArea.innerHTML = `
          <div class="p-6 text-center space-y-2">
            <div class="text-2xl animate-spin">⚙️</div>
            <div class="text-xs font-bold text-purple-900">Apple iPhone-Foto erkannt (.HEIC)</div>
            <p class="text-[11px] text-slate-500">Wird für Webbrowser automatisch in Standard-JPEG umgewandelt...</p>
          </div>
        `;
      }

      await ensureHeic2Any();

      if (typeof window.heic2any === 'function') {
        try {
          const converted = await window.heic2any({
            blob: file,
            toType: 'image/jpeg',
            quality: 0.88
          });
          const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
          const newName = file.name.replace(/\.heic$/i, '.jpg').replace(/\.heif$/i, '.jpg');
          file = new File([jpegBlob], newName, { type: 'image/jpeg' });
          heicConverted = true;
        } catch (heicErr) {
          console.error('[Admin] HEIC conversion error:', heicErr);
        }
      }
    }

    try {
      const base64 = await fileToBase64(file);
      const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

      state.paperOriginalBase64 = base64;
      state.paperFile = {
        file: file,
        base64: base64,
        mimeType: mime,
        name: file.name
      };

      if (el.paperFileNameLabel) el.paperFileNameLabel.textContent = file.name;
      const sizeKb = Math.round(file.size / 1024);
      if (el.paperFileSizeLabel) el.paperFileSizeLabel.textContent = `${sizeKb} KB · Bereit zur Archivierung`;

      // Render Preview
      if (el.paperPreviewArea) {
        el.paperPreviewArea.innerHTML = '';
        if (isHeic && !heicConverted) {
          el.paperPreviewArea.innerHTML = `
            <div class="p-4 text-center space-y-2 text-amber-900 bg-amber-50 rounded-lg border border-amber-200">
              <div class="text-2xl">📸</div>
              <div class="text-xs font-bold">Apple HEIC-Beleg geladen (${sizeKb} KB)</div>
              <p class="text-[11px] text-slate-600">Google Chrome kann Apple iPhone .HEIC Fotos nicht nativ im Browser anzeigen. Die Original-Datei wird jedoch <strong>vollständig und sicher im Google Drive archiviert</strong>!</p>
              <p class="text-[10px] text-slate-500">Tipp: Bitte die Antragsdaten rechts prüfen oder das Foto am iPhone kurz als JPG teilen.</p>
            </div>
          `;
          if (el.paperZoomHint) el.paperZoomHint.textContent = 'HEIC Beleg';
        } else if (mime.startsWith('image/')) {
          const img = document.createElement('img');
          img.src = `data:${mime};base64,${base64}`;
          img.className = 'max-w-full max-h-[380px] object-contain rounded shadow-2xs cursor-zoom-in';
          img.title = 'Klicken zum Vergrößern';
          img.addEventListener('click', () => {
            const w = window.open('');
            if (w) w.document.write(`<img src="${img.src}" style="max-width:100%;height:auto;">`);
          });
          el.paperPreviewArea.appendChild(img);
          if (el.paperZoomHint) el.paperZoomHint.textContent = '🔍 Klickbar zum Zoomen (Drehen mit ↻)';
        } else if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          const embed = document.createElement('iframe');
          embed.src = `data:application/pdf;base64,${base64}#toolbar=0`;
          embed.className = 'w-full h-[380px] rounded border border-slate-200';
          el.paperPreviewArea.appendChild(embed);
          if (el.paperZoomHint) el.paperZoomHint.textContent = 'PDF Dokument';
        } else {
          el.paperPreviewArea.innerHTML = `<div class="p-4 text-center text-slate-500">📄 ${escapeHtml(file.name)} (${sizeKb} KB)</div>`;
        }
      }

      showToast(isHeic && !heicConverted ? 'Belegdatei geladen.' : 'Beleg geladen. Falls er seitlich liegt, mit ↻ aufrecht drehen!', 'info');
    } catch (err) {
      alert('Fehler beim Laden der Belegdatei: ' + err.message);
    }
  }

  function handlePaperIbanInput() {
    if (!el.paperIban || !el.paperIbanFeedback) return;
    const raw = el.paperIban.value;
    const clean = cleanIban(raw);

    if (!clean) {
      el.paperIbanFeedback.textContent = 'Bitte IBAN eingeben (DE + 20 Ziffern)';
      el.paperIbanFeedback.className = 'text-[10px] font-bold text-slate-400';
      if (el.savePaperMemberBtn) el.savePaperMemberBtn.disabled = false;
      return;
    }

    if (isValidIbanChecksum(clean)) {
      let bankName = '';
      if (clean.includes('83065408')) bankName = 'Deutsche Skatbank';
      else if (clean.includes('43060967')) bankName = 'GLS Gemeinschaftsbank';
      else if (clean.includes('10050000')) bankName = 'Berliner Sparkasse';
      else if (clean.includes('10070024')) bankName = 'Deutsche Bank';
      else if (clean.includes('12030000')) bankName = 'DKB';

      el.paperIbanFeedback.textContent = `✓ Gültig (MOD-97 OK)${bankName ? ' • ' + bankName : ''}`;
      el.paperIbanFeedback.className = 'text-[10px] font-bold text-emerald-700';
      if (bankName && el.paperBankName && !el.paperBankName.value) {
        el.paperBankName.value = bankName;
      }
      if (el.savePaperMemberBtn) el.savePaperMemberBtn.disabled = false;
    } else {
      el.paperIbanFeedback.textContent = '⚠️ Ungültige IBAN-Prüfsumme (Tipp- oder Lesefehler)';
      el.paperIbanFeedback.className = 'text-[10px] font-bold text-amber-700 animate-pulse';
    }
  }

  async function handleSavePaperScan(e) {
    e.preventDefault();

    const firstName = el.paperFirstName.value.trim();
    const lastName = el.paperLastName.value.trim();
    if (!firstName || !lastName) {
      alert('Bitte Vor- und Nachname angeben.');
      return;
    }

    const iban = cleanIban(el.paperIban.value);
    if (!iban) {
      alert('Bitte eine IBAN angeben.');
      return;
    }

    if (!isValidIbanChecksum(iban)) {
      if (!confirm('⚠️ Die IBAN hat eine ungültige Prüfsumme nach ISO 7064 MOD-97. Wollen Sie trotzdem fortfahren? (Bei der Deutschen Skatbank kann dies zu Lastschrift-Rückweisungen führen).')) {
        return;
      }
    }

    const isOld = el.paperTypeOld && el.paperTypeOld.checked;
    const entryDate = el.paperEntryDate.value || new Date().toISOString().split('T')[0];
    const entryYear = entryDate.slice(0, 4) || CURRENT_YEAR;
    const feeVal = parseFloat(el.paperFee.value || 24).toFixed(2);
    const paidYearsVal = el.paperPaidYears ? el.paperPaidYears.value.trim() : '';
    const mandateRefVal = (el.paperMandateRef && el.paperMandateRef.value.trim()) || generateMandateRef(entryYear);
    const nextDueVal = (el.paperNextDueMonth && el.paperNextDueMonth.value.trim()) || deriveNextDueMonth(entryDate, paidYearsVal, '');
    const newsletterVal = Boolean(el.paperNewsletterCheck && el.paperNewsletterCheck.checked);
    const volunteerVal = Boolean(el.paperVolunteerCheck && el.paperVolunteerCheck.checked);
    const emailCommsVal = Boolean(el.paperEmailCommsCheck && el.paperEmailCommsCheck.checked);

    const origBtnHtml = el.savePaperMemberBtn.innerHTML;
    el.savePaperMemberBtn.disabled = true;
    el.savePaperMemberBtn.innerHTML = '<span>⏳ Speichere & lege im Drive ab...</span>';

    try {
      let createdMandateRef = mandateRefVal;
      let savedFileName = '';

      if (!state.isDemoMode) {
        const payload = {
          action: 'createPaperMember',
          firstName: firstName,
          lastName: lastName,
          email: el.paperEmail.value.trim(),
          phone: el.paperPhone.value.trim(),
          street: el.paperAddress.value.trim(),
          zip: '',
          city: el.paperCity.value.trim(),
          childName: el.paperChildName.value.trim(),
          childGroup: el.paperChildGroup.value,
          fee: feeVal,
          accountHolder: el.paperAccountHolder.value.trim() || `${firstName} ${lastName}`,
          iban: iban,
          bic: el.paperBic.value.trim(),
          bankName: el.paperBankName.value.trim(),
          mandateRef: mandateRefVal,
          nextDueMonth: nextDueVal,
          isOldMember: isOld,
          status: isOld ? 'Aktiv' : 'Neu eingegangen',
          entryDate: entryDate,
          collectedYears: paidYearsVal,
          notes: el.paperNotes.value.trim(),
          newsletter: newsletterVal,
          volunteerActions: volunteerVal,
          emailNotifications: emailCommsVal,
          fileBase64: state.paperFile ? state.paperFile.base64 : '',
          mimeType: state.paperFile ? state.paperFile.mimeType : 'application/pdf'
        };

        const res = await callBackendApi(payload);
        createdMandateRef = res.mandateRef || mandateRefVal;
        savedFileName = res.fileName || '';
        await fetchMembers();
      } else {
        // Demo Mode Fallback
        createdMandateRef = mandateRefVal;
        savedFileName = `${entryDate}_${lastName}_${firstName}_Mitgliedsantrag.pdf`;

        const newDemoMember = {
          id: createdMandateRef,
          rowNumber: state.members.length + 2,
          entryDate: entryDate,
          status: isOld ? 'Aktiv' : 'Neu eingegangen',
          lastName: lastName,
          firstName: firstName,
          email: el.paperEmail.value.trim(),
          phone: el.paperPhone.value.trim(),
          address: el.paperAddress.value.trim(),
          city: el.paperCity.value.trim(),
          birthDate: '–',
          childName: el.paperChildName.value.trim(),
          childGroup: el.paperChildGroup.value || 'Wichtelgruppe',
          fee: feeVal,
          accountHolder: el.paperAccountHolder.value.trim() || `${firstName} ${lastName}`,
          iban: iban,
          bic: el.paperBic.value.trim(),
          bankName: el.paperBankName.value.trim() || 'Deutsche Skatbank (VR-Bank Altenburger Land eG)',
          pdfStatus: state.paperFile ? 'Geprüft & Archiviert' : 'Wartet auf Scan',
          matchedPdfName: state.paperFile ? savedFileName : null,
          matchedPdfUrl: state.paperFile ? '#pdf-preview' : null,
          mandateRef: createdMandateRef,
          paidYears: paidYearsVal ? paidYearsVal.split(',').map(s => s.trim()).filter(Boolean) : (isOld ? ['2024', '2025'] : []),
          nextDueMonth: nextDueVal,
          newsletter: newsletterVal,
          volunteerActions: volunteerVal,
          emailNotifications: emailCommsVal,
          notes: el.paperNotes.value.trim() || (isOld ? 'Papierantrag aus Altbestand erfasst' : 'Handschriftlicher Antrag erfasst')
        };

        state.members.unshift(newDemoMember);
        saveDemoState();
        renderAll();
      }

      const shouldReturnToCompare = Boolean(state.bankCompareReturnAfterPaperSave);
      closePaperScanModal();
      showToast(`Papierantrag erfolgreich erfasst! Mandat: ${createdMandateRef}${savedFileName ? ' · PDF im Drive archiviert' : ''}`, 'success');
      if (shouldReturnToCompare && state.bankCompareLastParsed) {
        applyParsedSkatbankData(state.bankCompareLastParsed, state.bankCompareLastFileName || 'Skatbank.csv', false);
        if (el.bankCompareModal) el.bankCompareModal.classList.remove('hidden');
      }
    } catch (err) {
      alert('Fehler beim Speichern des Papierantrags: ' + err.message);
    } finally {
      el.savePaperMemberBtn.disabled = false;
      el.savePaperMemberBtn.innerHTML = origBtnHtml;
    }
  }

  // ===========================================================================
  // SPENDENQUITTUNGEN / ZUWENDUNGSBESTÄTIGUNGEN (§ 10b EStG / BMF-Muster)
  // ===========================================================================
  const DEMO_TAX_STORAGE_KEY = 'ww_admin_demo_tax_v1';
  const DEMO_RECEIPTS_STORAGE_KEY = 'ww_admin_demo_receipts_v1';

  function getTodayIsoLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function getDefaultTaxSettings() {
    if (window.DonationReceiptPDF && window.DonationReceiptPDF.DEFAULT_TAX_SETTINGS) {
      return Object.assign({}, window.DonationReceiptPDF.DEFAULT_TAX_SETTINGS);
    }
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

  function getEffectiveTaxSettings() {
    return Object.assign(getDefaultTaxSettings(), state.taxSettings || {});
  }

  function computeDemoNextReceiptNumber(yearStr) {
    const yr = String(yearStr || CURRENT_YEAR);
    let maxSeq = 0;
    const re = new RegExp(`^ZB-${yr}-(\\d+)$`);
    (state.receipts || []).forEach(r => {
      const m = String(r.receiptNumber || '').trim().match(re);
      if (m) {
        const seq = parseInt(m[1], 10);
        if (seq > maxSeq) maxSeq = seq;
      }
    });
    return `ZB-${yr}-${String(maxSeq + 1).padStart(4, '0')}`;
  }

  function loadDemoReceiptState() {
    try {
      const rawTax = localStorage.getItem(DEMO_TAX_STORAGE_KEY);
      if (rawTax) {
        state.taxSettings = Object.assign(getDefaultTaxSettings(), JSON.parse(rawTax));
      } else {
        state.taxSettings = Object.assign(getDefaultTaxSettings(), {
          steuernummer: '27/640/54321',
          bescheidTyp: '60a',
          bescheidDatum: '2026-04-15'
        });
      }
    } catch (e) {
      state.taxSettings = getDefaultTaxSettings();
    }

    try {
      const rawReceipts = localStorage.getItem(DEMO_RECEIPTS_STORAGE_KEY);
      state.receipts = rawReceipts ? JSON.parse(rawReceipts) : [];
      if (!Array.isArray(state.receipts)) state.receipts = [];
    } catch (e) {
      state.receipts = [];
    }
    state.nextReceiptNumber = computeDemoNextReceiptNumber(CURRENT_YEAR);
  }

  function saveDemoReceiptState() {
    if (!state.isDemoMode) return;
    try {
      localStorage.setItem(DEMO_TAX_STORAGE_KEY, JSON.stringify(getEffectiveTaxSettings()));
      localStorage.setItem(DEMO_RECEIPTS_STORAGE_KEY, JSON.stringify(state.receipts || []));
    } catch (e) {}
  }

  function populateTaxSettingsForm(ts) {
    const s = Object.assign(getDefaultTaxSettings(), ts || {});
    if (el.taxBescheidTyp) el.taxBescheidTyp.value = s.bescheidTyp === 'freistellung' ? 'freistellung' : '60a';
    if (el.taxFinanzamt) el.taxFinanzamt.value = s.finanzamt || '';
    if (el.taxSteuernummer) el.taxSteuernummer.value = s.steuernummer || '';
    if (el.taxBescheidDatum) el.taxBescheidDatum.value = s.bescheidDatum || '';
    if (el.taxVeranlagungszeitraum) el.taxVeranlagungszeitraum.value = s.veranlagungszeitraum || '';
    if (el.taxSatzungszweck) el.taxSatzungszweck.value = s.satzungszweck || '';
    if (el.taxSignatoryName) el.taxSignatoryName.value = s.signatoryName || 'Thomas Land';
    if (el.taxSignatoryRole) el.taxSignatoryRole.value = s.signatoryRole || 'Schatzmeister';
    if (el.taxMaschinelleCheck) el.taxMaschinelleCheck.checked = Boolean(s.maschinelleErstellung);
    if (el.taxMaschinelleDatum) el.taxMaschinelleDatum.value = s.maschinelleAnzeigeDatum || '';
    syncTaxSettingsFieldVisibility();
  }

  function readTaxSettingsForm() {
    return {
      finanzamt: el.taxFinanzamt ? el.taxFinanzamt.value.trim() : '',
      steuernummer: el.taxSteuernummer ? el.taxSteuernummer.value.trim() : '',
      bescheidTyp: (el.taxBescheidTyp && el.taxBescheidTyp.value === 'freistellung') ? 'freistellung' : '60a',
      bescheidDatum: el.taxBescheidDatum ? el.taxBescheidDatum.value.trim() : '',
      veranlagungszeitraum: el.taxVeranlagungszeitraum ? el.taxVeranlagungszeitraum.value.trim() : '',
      satzungszweck: el.taxSatzungszweck ? el.taxSatzungszweck.value.trim() : '',
      signatoryName: el.taxSignatoryName ? el.taxSignatoryName.value.trim() : 'Thomas Land',
      signatoryRole: el.taxSignatoryRole ? el.taxSignatoryRole.value.trim() : 'Schatzmeister',
      maschinelleErstellung: Boolean(el.taxMaschinelleCheck && el.taxMaschinelleCheck.checked),
      maschinelleAnzeigeDatum: el.taxMaschinelleDatum ? el.taxMaschinelleDatum.value.trim() : ''
    };
  }

  function syncTaxSettingsFieldVisibility() {
    const isFreistellung = el.taxBescheidTyp && el.taxBescheidTyp.value === 'freistellung';
    if (el.taxVeranlagungszeitraumWrap) {
      el.taxVeranlagungszeitraumWrap.classList.toggle('hidden', !isFreistellung);
    }
    if (el.taxSatzungszweckWrap) {
      el.taxSatzungszweckWrap.className = isFreistellung ? 'sm:col-span-1' : 'sm:col-span-2';
    }
    if (el.taxMaschinelleDatum && el.taxMaschinelleCheck) {
      el.taxMaschinelleDatum.classList.toggle('hidden', !el.taxMaschinelleCheck.checked);
    }
  }

  function renderTaxSettingsStatus() {
    const ts = readTaxSettingsForm();
    const pdfApi = window.DonationReceiptPDF;
    if (!pdfApi) return;

    const validity = pdfApi.checkBescheidValidity(ts, el.receiptIssueDate ? el.receiptIssueDate.value : getTodayIsoLocal());
    if (el.taxSettingsStatusPill) {
      if (!validity.configured) {
        el.taxSettingsStatusPill.textContent = 'Fehlt';
        el.taxSettingsStatusPill.className = 'px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 text-[10px] font-bold';
      } else if (validity.expired) {
        el.taxSettingsStatusPill.textContent = 'Abgelaufen';
        el.taxSettingsStatusPill.className = 'px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 text-[10px] font-bold';
      } else {
        el.taxSettingsStatusPill.textContent = `Gültig (${ts.bescheidTyp === 'freistellung' ? 'Freistellung' : '§ 60a AO'})`;
        el.taxSettingsStatusPill.className = 'px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold';
      }
    }
    if (el.taxValiditySummaryBadge) {
      el.taxValiditySummaryBadge.textContent = validity.message;
      el.taxValiditySummaryBadge.className = validity.expired
        ? 'text-[11px] font-bold text-rose-700'
        : (validity.configured ? 'text-[11px] font-bold text-emerald-800' : 'text-[11px] font-bold text-amber-900');
    }
  }

  async function handleSaveTaxSettings() {
    const ts = readTaxSettingsForm();
    if (!ts.finanzamt || !ts.steuernummer || !ts.bescheidDatum || !ts.satzungszweck) {
      alert('Bitte Finanzamt, Steuernummer, Bescheiddatum und Satzungszweck vollständig ausfüllen.');
      return;
    }
    if (ts.bescheidTyp === 'freistellung' && !ts.veranlagungszeitraum) {
      alert('Beim Freistellungsbescheid bitte den Veranlagungszeitraum angeben (z. B. 2026 bis 2028).');
      return;
    }

    const origText = el.saveTaxSettingsBtn ? el.saveTaxSettingsBtn.textContent : '';
    if (el.saveTaxSettingsBtn) {
      el.saveTaxSettingsBtn.disabled = true;
      el.saveTaxSettingsBtn.textContent = '⏳ Speichere...';
    }

    try {
      if (!state.isDemoMode) {
        const res = await callBackendApi({ action: 'saveTaxSettings', taxSettings: ts });
        state.taxSettings = res.taxSettings || ts;
      } else {
        state.taxSettings = ts;
        saveDemoReceiptState();
      }
      if (el.receiptSignatoryName && !el.receiptSignatoryName.value.trim()) {
        el.receiptSignatoryName.value = ts.signatoryName || 'Thomas Land';
      }
      if (el.receiptSignatoryRole && !el.receiptSignatoryRole.value.trim()) {
        el.receiptSignatoryRole.value = ts.signatoryRole || 'Schatzmeister';
      }
      renderTaxSettingsStatus();
      syncReceiptLivePreview();
      if (el.receiptTaxSettingsBox) el.receiptTaxSettingsBox.classList.add('hidden');
      showToast('Finanzamts- & Gemeinnützigkeitsdaten gespeichert!', 'success');
    } catch (err) {
      alert('Fehler beim Speichern der Finanzamtsdaten: ' + err.message);
    } finally {
      if (el.saveTaxSettingsBtn) {
        el.saveTaxSettingsBtn.disabled = false;
        el.saveTaxSettingsBtn.textContent = origText || '💾 Finanzamtsdaten speichern';
      }
    }
  }

  function populateReceiptMemberSelect() {
    if (!el.receiptMemberPrefillSelect) return;
    const prevVal = el.receiptMemberPrefillSelect.value;
    el.receiptMemberPrefillSelect.innerHTML = '<option value="">– Frei eingeben (z. B. externer Spender) –</option>';

    const sorted = (state.members || []).slice().sort((a, b) => {
      const na = `${a.lastName || ''} ${a.firstName || ''}`.toLowerCase();
      const nb = `${b.lastName || ''} ${b.firstName || ''}`.toLowerCase();
      return na.localeCompare(nb, 'de');
    });

    sorted.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      const statusHint = m.status === 'Gekündigt' ? ' (Gekündigt)' : '';
      opt.textContent = `${m.lastName}, ${m.firstName} (${parseFloat(m.fee || 24).toFixed(2).replace('.', ',')} €)${statusHint}`;
      el.receiptMemberPrefillSelect.appendChild(opt);
    });

    if (prevVal && sorted.some(m => m.id === prevVal)) {
      el.receiptMemberPrefillSelect.value = prevVal;
    }
  }

  function applyMemberToReceiptForm(member) {
    if (!member) return;
    if (el.receiptDonorName) el.receiptDonorName.value = `${member.firstName || ''} ${member.lastName || ''}`.trim();
    if (el.receiptDonorStreet) el.receiptDonorStreet.value = member.address || '';
    if (el.receiptDonorCity) el.receiptDonorCity.value = member.city || '';
    if (el.receiptDonorEmail) el.receiptDonorEmail.value = member.email || '';
    if (el.receiptContributionKind) el.receiptContributionKind.value = 'mitgliedsbeitrag';
    const feeNum = parseFloat(member.fee || 24) || 24;
    if (el.receiptAmountInput) el.receiptAmountInput.value = feeNum.toFixed(2);
    if (el.receiptExpenseWaiverCheck) el.receiptExpenseWaiverCheck.checked = false;
    state.receiptEmailManuallyEdited = false;
    syncReceiptLivePreview();
  }

  function setReceiptModalTab(tab) {
    state.receiptModalTab = tab === 'history' ? 'history' : 'create';
    const isHistory = state.receiptModalTab === 'history';

    document.querySelectorAll('.receipt-tab-btn').forEach(btn => {
      const active = btn.getAttribute('data-receipt-tab') === state.receiptModalTab;
      btn.className = active
        ? 'receipt-tab-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-[#1B4D3E] text-white transition-colors'
        : 'receipt-tab-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors';
    });

    if (el.receiptCreateTabPanel) el.receiptCreateTabPanel.classList.toggle('hidden', isHistory);
    if (el.receiptHistoryTabPanel) el.receiptHistoryTabPanel.classList.toggle('hidden', !isHistory);
    if (el.receiptCreateFooterActions) el.receiptCreateFooterActions.classList.toggle('hidden', isHistory);

    if (isHistory) {
      renderReceiptsHistory();
    }
  }

  function setReceiptDocType(docType) {
    const allowed = ['geldzuwendung', 'vereinfacht', 'sammelbestaetigung', 'sachzuwendung'];
    state.receiptDocType = allowed.includes(docType) ? docType : 'geldzuwendung';

    if (el.receiptDocTypeGrid) {
      el.receiptDocTypeGrid.querySelectorAll('.receipt-doctype-btn').forEach(btn => {
        const active = btn.getAttribute('data-doc-type') === state.receiptDocType;
        btn.className = active
          ? 'receipt-doctype-btn p-3 rounded-xl border-2 border-[#1B4D3E] bg-emerald-50/70 text-left transition-colors'
          : 'receipt-doctype-btn p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left transition-colors';
      });
    }

    const isBatch = state.receiptDocType === 'sammelbestaetigung';
    const isSach = state.receiptDocType === 'sachzuwendung';
    const isVereinfacht = state.receiptDocType === 'vereinfacht';

    if (el.receiptKindWrap) el.receiptKindWrap.classList.toggle('hidden', isSach);
    if (el.receiptSingleFieldsBox) el.receiptSingleFieldsBox.classList.toggle('hidden', isBatch);
    if (el.receiptExpenseWaiverWrap) el.receiptExpenseWaiverWrap.classList.toggle('hidden', isBatch || isSach || isVereinfacht);
    if (el.receiptBatchSection) el.receiptBatchSection.classList.toggle('hidden', !isBatch);
    if (el.receiptSachSection) el.receiptSachSection.classList.toggle('hidden', !isSach);
    if (el.receiptSignatoryRow) el.receiptSignatoryRow.classList.toggle('hidden', isVereinfacht);
    if (el.receiptAmountLabel) {
      el.receiptAmountLabel.textContent = isSach ? 'Wert der Sachspende (EUR) *:' : 'Betrag (EUR) *:';
    }
    document.querySelectorAll('.receipt-addr-req').forEach(node => {
      node.classList.toggle('hidden', isVereinfacht);
    });

    if (isBatch && (!Array.isArray(state.receiptBatchItems) || state.receiptBatchItems.length === 0)) {
      const todayIso = getTodayIsoLocal();
      const singleAmt = parseFloat(el.receiptAmountInput && el.receiptAmountInput.value) || 24;
      const singleDate = (el.receiptDonationDate && el.receiptDonationDate.value) || todayIso;
      state.receiptBatchItems = [
        { date: singleDate, kind: el.receiptContributionKind ? el.receiptContributionKind.value : 'spende', amount: singleAmt, isExpenseWaiver: false, note: '' }
      ];
      if (el.receiptPeriodStart && !el.receiptPeriodStart.value) el.receiptPeriodStart.value = `${CURRENT_YEAR}-01-01`;
      if (el.receiptPeriodEnd && !el.receiptPeriodEnd.value) el.receiptPeriodEnd.value = `${CURRENT_YEAR}-12-31`;
      renderReceiptBatchItems();
    }

    syncReceiptLivePreview();
  }

  function renderReceiptBatchItems() {
    if (!el.receiptBatchItemsList) return;
    el.receiptBatchItemsList.innerHTML = '';

    (state.receiptBatchItems || []).forEach((item, idx) => {
      const rowDiv = document.createElement('div');
      rowDiv.className = 'grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs';
      rowDiv.innerHTML = `
        <div class="sm:col-span-3">
          <label class="block text-[10px] text-slate-500 mb-0.5">Datum *</label>
          <input type="date" class="rb-date w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs" value="${escapeHtml(item.date || '')}" />
        </div>
        <div class="sm:col-span-3">
          <label class="block text-[10px] text-slate-500 mb-0.5">Art / Vermerk</label>
          <select class="rb-kind w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs">
            <option value="spende" ${item.kind !== 'mitgliedsbeitrag' ? 'selected' : ''}>Geldspende</option>
            <option value="mitgliedsbeitrag" ${item.kind === 'mitgliedsbeitrag' ? 'selected' : ''}>Mitgliedsbeitrag</option>
          </select>
        </div>
        <div class="sm:col-span-2">
          <label class="block text-[10px] text-slate-500 mb-0.5">Betrag (€) *</label>
          <input type="number" step="0.01" min="0.01" class="rb-amount w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold" value="${escapeHtml(item.amount || '')}" />
        </div>
        <div class="sm:col-span-3 pt-3 sm:pt-4">
          <label class="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
            <input type="checkbox" class="rb-waiver rounded border-slate-300 text-[#1B4D3E]" ${item.isExpenseWaiver ? 'checked' : ''} />
            <span>Aufwandsverzicht</span>
          </label>
        </div>
        <div class="sm:col-span-1 text-right pt-2 sm:pt-4">
          <button type="button" class="rb-del px-2 py-1 rounded text-rose-600 hover:bg-rose-50 font-bold" title="Zeile entfernen">✕</button>
        </div>
      `;

      const dIn = rowDiv.querySelector('.rb-date');
      const kIn = rowDiv.querySelector('.rb-kind');
      const aIn = rowDiv.querySelector('.rb-amount');
      const wIn = rowDiv.querySelector('.rb-waiver');
      const delBtn = rowDiv.querySelector('.rb-del');

      if (dIn) dIn.addEventListener('change', (e) => { state.receiptBatchItems[idx].date = e.target.value; syncReceiptLivePreview(); });
      if (kIn) kIn.addEventListener('change', (e) => { state.receiptBatchItems[idx].kind = e.target.value; syncReceiptLivePreview(); });
      if (aIn) aIn.addEventListener('input', (e) => { state.receiptBatchItems[idx].amount = parseFloat(e.target.value) || 0; syncReceiptLivePreview(); });
      if (wIn) wIn.addEventListener('change', (e) => { state.receiptBatchItems[idx].isExpenseWaiver = e.target.checked; syncReceiptLivePreview(); });
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          if (state.receiptBatchItems.length <= 1) {
            showToast('Mindestens eine Zahlungszeile wird benötigt.', 'warning');
            return;
          }
          state.receiptBatchItems.splice(idx, 1);
          renderReceiptBatchItems();
          syncReceiptLivePreview();
        });
      }

      el.receiptBatchItemsList.appendChild(rowDiv);
    });
  }

  function collectReceiptPayload() {
    const docType = state.receiptDocType || 'geldzuwendung';
    const taxSettings = getEffectiveTaxSettings();
    const originEl = document.querySelector('input[name="receiptItemOrigin"]:checked');

    let totalAmount = parseFloat(el.receiptAmountInput ? el.receiptAmountInput.value : 0) || 0;
    if (docType === 'sammelbestaetigung') {
      totalAmount = (state.receiptBatchItems || []).reduce((sum, it) => sum + (parseFloat(it.amount) || 0), 0);
    }

    return {
      docType: docType,
      receiptNumber: el.receiptNumberInput ? el.receiptNumberInput.value.trim() : '',
      issueDate: el.receiptIssueDate ? el.receiptIssueDate.value.trim() : getTodayIsoLocal(),
      issuePlace: el.receiptIssuePlace ? el.receiptIssuePlace.value.trim() : 'Berlin',
      contributionKind: el.receiptContributionKind ? el.receiptContributionKind.value : 'spende',
      donorName: el.receiptDonorName ? el.receiptDonorName.value.trim() : '',
      donorStreet: el.receiptDonorStreet ? el.receiptDonorStreet.value.trim() : '',
      donorCity: el.receiptDonorCity ? el.receiptDonorCity.value.trim() : '',
      donorEmail: el.receiptDonorEmail ? el.receiptDonorEmail.value.trim() : '',
      amount: totalAmount,
      donationDate: el.receiptDonationDate ? el.receiptDonationDate.value.trim() : '',
      isExpenseWaiver: Boolean(el.receiptExpenseWaiverCheck && el.receiptExpenseWaiverCheck.checked),
      periodStart: el.receiptPeriodStart ? el.receiptPeriodStart.value.trim() : '',
      periodEnd: el.receiptPeriodEnd ? el.receiptPeriodEnd.value.trim() : '',
      items: (state.receiptBatchItems || []).map(it => Object.assign({}, it)),
      itemDescription: el.receiptItemDescription ? el.receiptItemDescription.value.trim() : '',
      itemOrigin: originEl ? originEl.value : 'privat',
      hasValuationDocs: Boolean(el.receiptValuationDocsCheck && el.receiptValuationDocsCheck.checked),
      signatoryName: el.receiptSignatoryName ? el.receiptSignatoryName.value.trim() : taxSettings.signatoryName,
      signatoryRole: el.receiptSignatoryRole ? el.receiptSignatoryRole.value.trim() : taxSettings.signatoryRole,
      taxSettings: taxSettings
    };
  }

  function syncReceiptLivePreview() {
    const pdfApi = window.DonationReceiptPDF;
    if (!pdfApi) return;

    const payload = collectReceiptPayload();
    if (el.receiptAmountWordsPreview) {
      el.receiptAmountWordsPreview.textContent = pdfApi.amountToGermanWords(payload.amount);
    }

    const validation = pdfApi.validateReceiptData(payload);

    if (el.receiptLegalNoticeBox) {
      const messages = [];
      if (validation.errors.length > 0) {
        messages.push(`<strong>⛔ Pflichtangaben prüfen:</strong> ${escapeHtml(validation.errors[0])}`);
      }
      if (validation.warnings.length > 0) {
        validation.warnings.forEach(w => {
          messages.push(`<div>⚠️ ${escapeHtml(w)}</div>`);
        });
      }
      if (messages.length === 0) {
        messages.push('✅ <strong>Rechtskonform &amp; vollständig:</strong> Alle BMF-Pflichtangaben nach § 10b EStG / § 50 EStDV liegen vor.');
      }

      if (validation.errors.length > 0) {
        el.receiptLegalNoticeBox.className = 'p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-950 text-[11px] leading-relaxed space-y-1';
      } else if (validation.warnings.length > 0) {
        el.receiptLegalNoticeBox.className = 'p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-950 text-[11px] leading-relaxed space-y-1';
      } else {
        el.receiptLegalNoticeBox.className = 'p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-950 text-[11px] leading-relaxed space-y-1';
      }
      el.receiptLegalNoticeBox.innerHTML = messages.join('');
    }

    if (!state.receiptEmailManuallyEdited) {
      const no = payload.receiptNumber || state.nextReceiptNumber || 'ZB-' + CURRENT_YEAR + '-0001';
      const amtStr = pdfApi.formatEuroGerman(payload.amount);
      const isVereinfacht = payload.docType === 'vereinfacht';
      if (el.receiptEmailSubject) {
        el.receiptEmailSubject.value = isVereinfacht
          ? `Ihr vereinfachter Spendennachweis (${no}) – Förderverein der Kita Weserwichtel e.V.`
          : `Ihre Zuwendungsbestätigung (${no}) – Förderverein der Kita Weserwichtel e.V.`;
      }
      if (el.receiptEmailBody) {
        const greeting = payload.donorName ? `Guten Tag ${payload.donorName},` : 'Guten Tag,';
        el.receiptEmailBody.value =
          `${greeting}\n\n` +
          `vielen herzlichen Dank für Ihre wertvolle Unterstützung des Fördervereins der Kita Weserwichtel e.V.!\n\n` +
          `Im Anhang erhalten Sie Ihre ${isVereinfacht ? 'vereinfachte Zuwendungsbestätigung' : 'amtliche Zuwendungsbestätigung'} (${no}) über ${amtStr} €` +
          (isVereinfacht ? ' (zusammen mit Ihrem Kontoauszug als Nachweis für das Finanzamt bis 300,00 € gültig).' : ' zur Vorlage bei Ihrem Finanzamt.') +
          `\n\nMit freundlichen Grüßen\n${payload.signatoryName || 'Thomas Land'} (${payload.signatoryRole || 'Schatzmeister'})\nFörderverein der Kita Weserwichtel e.V.`;
      }
    }
  }

  async function openDonationReceiptModal(prefill) {
    if (!el.donationReceiptModal) return;
    const p = prefill || {};
    state.receiptPrefillSource = p;
    state.receiptEmailManuallyEdited = false;

    const todayIso = getTodayIsoLocal();
    if (el.receiptIssueDate) el.receiptIssueDate.value = p.issueDate || todayIso;
    if (el.receiptDonationDate) el.receiptDonationDate.value = p.donationDate || todayIso;
    if (el.receiptIssuePlace) el.receiptIssuePlace.value = 'Berlin';
    if (el.receiptDonorName) el.receiptDonorName.value = p.donorName || '';
    if (el.receiptDonorStreet) el.receiptDonorStreet.value = p.donorStreet || '';
    if (el.receiptDonorCity) el.receiptDonorCity.value = p.donorCity || '';
    if (el.receiptDonorEmail) el.receiptDonorEmail.value = p.donorEmail || '';
    if (el.receiptAmountInput) el.receiptAmountInput.value = p.amount ? Number(p.amount).toFixed(2) : '';
    if (el.receiptContributionKind) el.receiptContributionKind.value = p.contributionKind || 'spende';
    if (el.receiptExpenseWaiverCheck) el.receiptExpenseWaiverCheck.checked = Boolean(p.isExpenseWaiver);
    if (el.receiptItemDescription) el.receiptItemDescription.value = p.itemDescription || '';
    state.receiptBatchItems = Array.isArray(p.items) ? p.items.map(it => Object.assign({}, it)) : [];

    populateReceiptMemberSelect();
    if (el.receiptMemberPrefillSelect) {
      el.receiptMemberPrefillSelect.value = p.memberId || '';
    }

    el.donationReceiptModal.classList.remove('hidden');
    setReceiptModalTab(p.tab || 'create');

    if (state.isDemoMode) {
      loadDemoReceiptState();
    } else {
      try {
        const res = await callBackendApi({ action: 'getReceiptContext', year: CURRENT_YEAR });
        if (res && res.taxSettings) state.taxSettings = res.taxSettings;
        if (res && Array.isArray(res.receipts)) state.receipts = res.receipts;
        if (res && res.nextReceiptNumber) state.nextReceiptNumber = res.nextReceiptNumber;
        if (res && res.folderUrl) state.receiptFolderUrl = res.folderUrl;
      } catch (err) {
        showToast('Quittungskontext konnte nicht vollständig geladen werden: ' + err.message, 'warning');
      }
    }

    const ts = getEffectiveTaxSettings();
    populateTaxSettingsForm(ts);
    renderTaxSettingsStatus();

    if (el.receiptNumberInput) {
      el.receiptNumberInput.value = p.receiptNumber || state.nextReceiptNumber || computeDemoNextReceiptNumber(CURRENT_YEAR);
    }
    if (el.receiptSignatoryName) el.receiptSignatoryName.value = ts.signatoryName || 'Thomas Land';
    if (el.receiptSignatoryRole) el.receiptSignatoryRole.value = ts.signatoryRole || 'Schatzmeister';
    if (el.receiptHistoryCount) el.receiptHistoryCount.textContent = String((state.receipts || []).length);
    if (el.receiptHistoryFolderLink) {
      const fUrl = state.receiptFolderUrl || (state.folderUrls && state.folderUrls.spendenArchiv) || '';
      if (fUrl) {
        el.receiptHistoryFolderLink.href = fUrl;
        el.receiptHistoryFolderLink.classList.remove('hidden');
      } else {
        el.receiptHistoryFolderLink.classList.add('hidden');
      }
    }

    // Automatisch Finanzamts-Box öffnen, falls Steuernummer oder Bescheiddatum noch fehlen
    if (el.receiptTaxSettingsBox) {
      const missingTax = !ts.steuernummer || !ts.bescheidDatum;
      el.receiptTaxSettingsBox.classList.toggle('hidden', !missingTax);
    }

    if (p.member && !p.donorName) {
      applyMemberToReceiptForm(p.member);
    }

    setReceiptDocType(p.docType || 'geldzuwendung');
  }

  function closeDonationReceiptModal() {
    if (el.donationReceiptModal) el.donationReceiptModal.classList.add('hidden');
  }

  function handlePreviewReceiptPdf() {
    const pdfApi = window.DonationReceiptPDF;
    if (!pdfApi) {
      alert('PDF-Modul nicht geladen.');
      return;
    }
    const payload = collectReceiptPayload();
    const validation = pdfApi.validateReceiptData(payload);
    if (!validation.valid) {
      alert('Bitte fehlende Pflichtangaben ergänzen:\n• ' + validation.errors.join('\n• '));
      return;
    }

    try {
      const result = pdfApi.generateDonationReceiptPDF(payload, { autoOpen: true, autoDownload: false });
      showToast(`Vorschau erzeugt: ${result.fileName}`, 'info');
    } catch (err) {
      // Fallback: direkt herunterladen falls Popups blockiert sind
      try {
        const dlRes = pdfApi.generateDonationReceiptPDF(payload, { autoOpen: false, autoDownload: true });
        showToast(`PDF heruntergeladen: ${dlRes.fileName}`, 'info');
      } catch (innerErr) {
        alert('Fehler bei der PDF-Vorschau: ' + innerErr.message);
      }
    }
  }

  async function handleIssueReceipt({ sendEmail }) {
    const pdfApi = window.DonationReceiptPDF;
    if (!pdfApi) {
      alert('PDF-Modul nicht geladen.');
      return;
    }
    const payload = collectReceiptPayload();
    const validation = pdfApi.validateReceiptData(payload);
    if (!validation.valid) {
      alert('Die Zuwendungsbestätigung kann noch nicht erstellt werden:\n\n• ' + validation.errors.join('\n• '));
      return;
    }

    if (sendEmail && !payload.donorEmail) {
      alert('Bitte für den E-Mail-Versand eine gültige Empfänger-E-Mail-Adresse eingeben.');
      return;
    }

    if (sendEmail && payload.docType !== 'vereinfacht' && !payload.taxSettings.maschinelleErstellung) {
      const proceed = confirm(
        'Rechtlicher Hinweis (§ 50 Abs. 1 EStDV):\n\n' +
        'Für amtliche Zuwendungsbestätigungen ohne beim Finanzamt angezeigte „maschinelle Erstellung“ ist grundsätzlich eine eigenhändige Unterschrift erforderlich.\n\n' +
        'Möchten Sie das PDF dennoch jetzt als E-Mail-Anhang versenden (oder lieber zuerst über „PDF laden & im Drive archivieren“ herunterladen und unterschreiben)?'
      );
      if (!proceed) return;
    }

    const activeBtn = sendEmail ? el.sendDonationReceiptBtn : el.archiveDonationReceiptBtn;
    const origHtml = activeBtn ? activeBtn.innerHTML : '';
    if (el.sendDonationReceiptBtn) el.sendDonationReceiptBtn.disabled = true;
    if (el.archiveDonationReceiptBtn) el.archiveDonationReceiptBtn.disabled = true;
    if (activeBtn) activeBtn.innerHTML = sendEmail ? '<span>⏳ Sende E-Mail &amp; archiviere...</span>' : '<span>⏳ Erzeuge PDF &amp; archiviere...</span>';

    try {
      const generated = pdfApi.generateDonationReceiptPDF(payload, {
        autoDownload: !sendEmail,
        autoOpen: false
      });

      const docTypeLabels = {
        geldzuwendung: 'Geldzuwendung / Mitgliedsbeitrag (BMF Anlage 3)',
        sachzuwendung: 'Sachzuwendung (BMF Anlage 4)',
        sammelbestaetigung: 'Sammelbestätigung (BMF Anlage 14)',
        vereinfacht: 'Vereinfachter Nachweis (<= 300 €)'
      };

      const donationDateOrPeriod = payload.docType === 'sammelbestaetigung'
        ? `${pdfApi.formatDateGerman(payload.periodStart)} – ${pdfApi.formatDateGerman(payload.periodEnd)}`
        : pdfApi.formatDateGerman(payload.donationDate);

      const detailsSummary = payload.docType === 'sachzuwendung'
        ? `${payload.itemDescription} (${payload.itemOrigin})`
        : (payload.docType === 'sammelbestaetigung' ? `${payload.items.length} Einzelzuwendungen` : '');

      const contributionKindLabel = payload.docType === 'sachzuwendung'
        ? 'Sachspende'
        : (payload.contributionKind === 'mitgliedsbeitrag' ? 'Mitgliedsbeitrag' : 'Spende');

      const requestBody = {
        action: 'issueDonationReceipt',
        docType: payload.docType,
        receiptNumber: payload.receiptNumber,
        issueDate: payload.issueDate,
        contributionKind: payload.contributionKind,
        contributionKindLabel: contributionKindLabel,
        donorName: payload.donorName,
        donorStreet: payload.donorStreet,
        donorCity: payload.donorCity,
        donorEmail: payload.donorEmail,
        amount: generated.totalAmount,
        donationDateOrPeriod: donationDateOrPeriod,
        isExpenseWaiver: payload.isExpenseWaiver,
        detailsSummary: detailsSummary,
        signatorySummary: `${payload.signatoryName} (${payload.signatoryRole})`,
        fileName: generated.fileName,
        pdfBase64: generated.base64,
        sendEmail: Boolean(sendEmail),
        emailSubject: el.receiptEmailSubject ? el.receiptEmailSubject.value.trim() : '',
        emailBody: el.receiptEmailBody ? el.receiptEmailBody.value.trim() : '',
        bccBoard: Boolean(el.receiptBccBoardCheck && el.receiptBccBoardCheck.checked)
      };

      if (!state.isDemoMode) {
        const res = await callBackendApi(requestBody);
        if (res && res.receipt) {
          state.receipts.unshift(res.receipt);
        }
        if (res && res.nextReceiptNumber) {
          state.nextReceiptNumber = res.nextReceiptNumber;
        }
        if (res && res.folderUrl) {
          state.receiptFolderUrl = res.folderUrl;
        }
        showToast(res.message || `Quittung ${payload.receiptNumber} archiviert!`, res.emailError ? 'warning' : 'success');
      } else {
        const ts = payload.taxSettings;
        const demoReceipt = {
          receiptNumber: payload.receiptNumber,
          issueDate: pdfApi.formatDateGerman(payload.issueDate),
          docType: docTypeLabels[payload.docType] || payload.docType,
          contributionKind: contributionKindLabel,
          donorName: payload.donorName,
          donorAddress: [payload.donorStreet, payload.donorCity].filter(Boolean).join(', '),
          donorEmail: payload.donorEmail,
          amount: generated.totalAmount.toFixed(2),
          donationDateOrPeriod: donationDateOrPeriod,
          isExpenseWaiver: payload.isExpenseWaiver ? 'Ja' : 'Nein',
          details: detailsSummary,
          taxBasis: `${ts.bescheidTyp === 'freistellung' ? 'Freistellung' : '§ 60a AO'} ${ts.finanzamt} (${ts.steuernummer})`,
          signatory: `${payload.signatoryName} (${payload.signatoryRole})`,
          deliveryStatus: sendEmail ? 'Archiviert & per E-Mail gesendet (Demo)' : 'Im Drive archiviert (Demo)',
          fileInfo: generated.fileName,
          fileUrl: ''
        };
        state.receipts.unshift(demoReceipt);
        state.nextReceiptNumber = computeDemoNextReceiptNumber(CURRENT_YEAR);
        saveDemoReceiptState();
        showToast(`Demo: ${generated.fileName} erzeugt & in Historie protokolliert!`, 'success');
      }

      if (el.receiptHistoryCount) el.receiptHistoryCount.textContent = String(state.receipts.length);
      if (el.receiptNumberInput) el.receiptNumberInput.value = state.nextReceiptNumber || computeDemoNextReceiptNumber(CURRENT_YEAR);
      renderReceiptsHistory();
    } catch (err) {
      alert('Fehler beim Ausstellen der Spendenquittung: ' + err.message);
    } finally {
      if (el.sendDonationReceiptBtn) el.sendDonationReceiptBtn.disabled = false;
      if (el.archiveDonationReceiptBtn) el.archiveDonationReceiptBtn.disabled = false;
      if (activeBtn) activeBtn.innerHTML = origHtml;
    }
  }

  function renderReceiptsHistory() {
    if (!el.receiptHistoryList) return;
    const q = (el.receiptHistorySearchInput ? el.receiptHistorySearchInput.value : '').toLowerCase().trim();
    const list = (state.receipts || []).filter(r => {
      if (!q) return true;
      return `${r.receiptNumber} ${r.donorName} ${r.docType} ${r.amount} ${r.issueDate} ${r.deliveryStatus}`.toLowerCase().includes(q);
    });

    if (el.receiptHistoryCount) el.receiptHistoryCount.textContent = String((state.receipts || []).length);

    if (list.length === 0) {
      el.receiptHistoryList.innerHTML = `
        <div class="p-8 text-center text-xs text-slate-500">
          ${(state.receipts || []).length === 0 ? 'Noch keine Spendenbescheinigungen ausgestellt.' : 'Keine passenden Quittungen für diesen Suchbegriff gefunden.'}
        </div>
      `;
      return;
    }

    el.receiptHistoryList.innerHTML = '';
    list.forEach(item => {
      const div = document.createElement('div');
      div.className = 'p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/90 transition-colors';
      const amtNum = parseFloat(item.amount || 0) || 0;
      div.innerHTML = `
        <div class="min-w-0 space-y-0.5">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-mono font-bold text-slate-900">${escapeHtml(item.receiptNumber)}</span>
            <span class="font-bold text-slate-900">${escapeHtml(item.donorName)}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">${formatCurrency(amtNum)}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">${escapeHtml(item.contributionKind)}</span>
          </div>
          <div class="text-[11px] text-slate-600">
            Ausgestellt: <strong>${escapeHtml(item.issueDate)}</strong> · Zuwendung: <strong>${escapeHtml(item.donationDateOrPeriod || '–')}</strong> · ${escapeHtml(item.docType)}
          </div>
          <div class="text-[10px] text-slate-500">
            Status: <strong>${escapeHtml(item.deliveryStatus || 'Archiviert')}</strong>${item.donorAddress ? ` · ${escapeHtml(item.donorAddress)}` : ''}
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${item.fileUrl ? `<a href="${escapeHtml(item.fileUrl)}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-[11px] font-bold">📄 Drive-PDF ↗</a>` : ''}
          <button type="button" class="rh-reuse-btn px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold">
            ↻ Als Vorlage
          </button>
        </div>
      `;

      const reuseBtn = div.querySelector('.rh-reuse-btn');
      if (reuseBtn) {
        reuseBtn.addEventListener('click', () => {
          const parts = String(item.donorAddress || '').split(',');
          const street = parts[0] ? parts[0].trim() : '';
          const city = parts.slice(1).join(',').trim();
          const dtLower = String(item.docType || '').toLowerCase();
          let docType = 'geldzuwendung';
          if (dtLower.includes('vereinfacht')) docType = 'vereinfacht';
          else if (dtLower.includes('sach')) docType = 'sachzuwendung';
          else if (dtLower.includes('sammel')) docType = 'sammelbestaetigung';

          openDonationReceiptModal({
            tab: 'create',
            docType: docType,
            donorName: item.donorName,
            donorStreet: street,
            donorCity: city,
            donorEmail: item.donorEmail,
            amount: amtNum,
            contributionKind: String(item.contributionKind || '').toLowerCase().includes('mitglied') ? 'mitgliedsbeitrag' : 'spende'
          });
        });
      }

      el.receiptHistoryList.appendChild(div);
    });
  }

  /**
   * Setup DOM Event Listeners
   */
  function setupEventListeners() {
    if (el.loginForm) el.loginForm.addEventListener('submit', handleLoginSubmit);
    if (el.requestEmailPinBtn) el.requestEmailPinBtn.addEventListener('click', handleRequestEmailPin);
    if (el.enterDemoModeBtn) el.enterDemoModeBtn.addEventListener('click', enterDemoMode);
    if (el.logoutBtn) {
      el.logoutBtn.addEventListener('click', () => {
        closeHeaderMenu();
        handleLogout();
      });
    }
    if (el.refreshDataBtn) el.refreshDataBtn.addEventListener('click', fetchMembers);
    if (el.scanInboxBtn) el.scanInboxBtn.addEventListener('click', handleScanInbox);

    // Header Dropdown Menu & Mobile Quick Actions
    if (el.headerMenuBtn) {
      el.headerMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleHeaderMenu();
      });
    }
    if (el.mobileScanInboxBtn) {
      el.mobileScanInboxBtn.addEventListener('click', () => {
        closeHeaderMenu();
        handleScanInbox();
      });
    }
    if (el.mobileOpenPaperScanBtn) {
      el.mobileOpenPaperScanBtn.addEventListener('click', () => {
        closeHeaderMenu();
        openPaperScanModal();
      });
    }
    if (el.openGuideBtn) {
      el.openGuideBtn.addEventListener('click', () => closeHeaderMenu());
    }
    document.addEventListener('click', (e) => {
      if (
        el.headerMenuDropdown &&
        !el.headerMenuDropdown.classList.contains('hidden') &&
        el.headerMenuContainer &&
        !el.headerMenuContainer.contains(e.target)
      ) {
        closeHeaderMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (
        e.key === 'Escape' &&
        el.headerMenuDropdown &&
        !el.headerMenuDropdown.classList.contains('hidden')
      ) {
        closeHeaderMenu();
        if (el.headerMenuBtn) el.headerMenuBtn.focus();
      }
    });

    // Druckvorlage & Papierantrag-Scanner Buttons
    if (el.printBlankFormBtn) {
      el.printBlankFormBtn.addEventListener('click', () => {
        closeHeaderMenu();
        handlePrintBlankForm();
      });
    }
    if (el.openPaperScanModalBtn) el.openPaperScanModalBtn.addEventListener('click', openPaperScanModal);
    if (el.quickAddPaperMemberBtn) el.quickAddPaperMemberBtn.addEventListener('click', openPaperScanModal);
    if (el.closePaperScanModalBtn) el.closePaperScanModalBtn.addEventListener('click', closePaperScanModal);
    if (el.cancelPaperScanBtn) el.cancelPaperScanBtn.addEventListener('click', closePaperScanModal);

    if (el.triggerPaperFileBtn) el.triggerPaperFileBtn.addEventListener('click', () => el.paperFileInput?.click());
    if (el.removePaperFileBtn) el.removePaperFileBtn.addEventListener('click', resetPaperFile);
    if (el.rotatePaperLeftBtn) el.rotatePaperLeftBtn.addEventListener('click', () => rotatePaperPreview(-90));
    if (el.rotatePaperRightBtn) el.rotatePaperRightBtn.addEventListener('click', () => rotatePaperPreview(90));
    if (el.paperIban) el.paperIban.addEventListener('input', handlePaperIbanInput);
    if (el.paperTypeNew) el.paperTypeNew.addEventListener('change', updatePaperTypeUI);
    if (el.paperTypeOld) el.paperTypeOld.addEventListener('change', updatePaperTypeUI);
    if (el.paperEntryDate) el.paperEntryDate.addEventListener('change', syncPaperAutoFields);
    if (el.paperPaidYears) el.paperPaidYears.addEventListener('input', syncPaperAutoFields);
    if (el.paperMandateRef) {
      el.paperMandateRef.addEventListener('input', () => {
        state.paperMandateManuallyEdited = Boolean(el.paperMandateRef.value.trim());
      });
    }
    if (el.paperNextDueMonth) {
      el.paperNextDueMonth.addEventListener('change', () => {
        state.paperNextDueManuallyEdited = Boolean(el.paperNextDueMonth.value);
      });
    }
    if (el.regeneratePaperMandateBtn) {
      el.regeneratePaperMandateBtn.addEventListener('click', () => {
        const entryDate = (el.paperEntryDate && el.paperEntryDate.value) || new Date().toISOString().split('T')[0];
        state.paperMandateManuallyEdited = false;
        if (el.paperMandateRef) {
          el.paperMandateRef.value = generateMandateRef(entryDate.slice(0, 4));
        }
      });
    }
    if (el.paperScanForm) el.paperScanForm.addEventListener('submit', handleSavePaperScan);

    if (el.paperFileInput) {
      el.paperFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          handlePaperFileSelected(e.target.files[0]);
        }
      });
    }

    // Drag-and-Drop for Paper Dropzone
    if (el.paperDropzone) {
      ['dragenter', 'dragover'].forEach(name => {
        el.paperDropzone.addEventListener(name, (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.paperDropzone.classList.add('border-purple-600', 'bg-purple-50/50');
        });
      });
      ['dragleave', 'drop'].forEach(name => {
        el.paperDropzone.addEventListener(name, (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.paperDropzone.classList.remove('border-purple-600', 'bg-purple-50/50');
        });
      });
      el.paperDropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          handlePaperFileSelected(e.dataTransfer.files[0]);
        }
      });
    }

    if (el.hiddenPdfFileInput) {
      el.hiddenPdfFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0] && state.selectedMemberForPdfUpload) {
          uploadPdfFileForMember(state.selectedMemberForPdfUpload, e.target.files[0]);
        }
      });
    }

    if (el.memberSearchInput) {
      el.memberSearchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value.toLowerCase().trim();
        renderTable();
      });
    }

    if (el.filterButtonGroup) {
      el.filterButtonGroup.querySelectorAll('.filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          el.filterButtonGroup.querySelectorAll('.filter-btn').forEach(b => {
            b.className = 'filter-btn whitespace-nowrap shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200 transition-colors';
          });
          btn.className = 'filter-btn whitespace-nowrap shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#1B4D3E] text-white transition-colors';
          state.filter = btn.getAttribute('data-filter') || 'ALL';
          renderTable();
        });
      });
    }

    // Email Modal
    if (el.closeEmailModalBtn) el.closeEmailModalBtn.addEventListener('click', closeEmailModal);
    if (el.sendViaVereinAccountBtn) el.sendViaVereinAccountBtn.addEventListener('click', handleSendViaVereinAccount);
    if (el.emailTemplateTabs) {
      el.emailTemplateTabs.querySelectorAll('.email-template-tab').forEach(btn => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-email-mode') || 'standard';
          const member = state.selectedMemberForEmail;
          if (!member) return;
          if (mode === 'standard' && !memberHasPdf(member)) {
            alert('Für die reguläre Schritt-2-Vorab-Mail muss zuerst in Schritt 1 das unterschriebene Antrags-PDF im Drive vorliegen.');
            return;
          }
          applyEmailModalMode(mode, mode === 'retroactive');
        });
      });
    }
    const refreshRetroEmailBody = () => {
      if (state.emailModalMode === 'retroactive' && state.selectedMemberForEmail) {
        applyEmailModalMode('retroactive', false);
      }
    };
    if (el.emailRetroDebitDate) el.emailRetroDebitDate.addEventListener('change', refreshRetroEmailBody);
    if (el.emailRetroCoveredPeriod) el.emailRetroCoveredPeriod.addEventListener('input', refreshRetroEmailBody);
    if (el.openMailAppBtn) {
      el.openMailAppBtn.addEventListener('click', () => {
        const to = el.emailModalRecipient.value;
        const subject = el.emailModalSubject.value;
        const body = el.emailModalBody.value;
        window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      });
    }
    if (el.copyEmailTextBtn) {
      el.copyEmailTextBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(el.emailModalBody.value);
        showToast('E-Mail-Text kopiert!', 'success');
      });
    }

    // Cancellation Email Modal
    if (el.closeCancellationEmailModalBtn) el.closeCancellationEmailModalBtn.addEventListener('click', closeCancellationEmailModal);
    if (el.sendCancelViaVereinAccountBtn) el.sendCancelViaVereinAccountBtn.addEventListener('click', handleSendCancellationViaVereinAccount);
    if (el.openCancelMailAppBtn) {
      el.openCancelMailAppBtn.addEventListener('click', () => {
        const to = el.cancelEmailModalRecipient ? el.cancelEmailModalRecipient.value : '';
        const subject = el.cancelEmailModalSubject ? el.cancelEmailModalSubject.value : '';
        const body = el.cancelEmailModalBody ? el.cancelEmailModalBody.value : '';
        window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      });
    }
    if (el.copyCancelEmailTextBtn) {
      el.copyCancelEmailTextBtn.addEventListener('click', () => {
        if (el.cancelEmailModalBody) {
          navigator.clipboard.writeText(el.cancelEmailModalBody.value);
          showToast('Kündigungstext kopiert!', 'success');
        }
      });
    }

    // SEPA Modal
    if (el.openSepaModalBtn) el.openSepaModalBtn.addEventListener('click', openSepaModal);
    if (el.closeSepaModalBtn) el.closeSepaModalBtn.addEventListener('click', closeSepaModal);
    if (el.cancelSepaModalBtn) el.cancelSepaModalBtn.addEventListener('click', closeSepaModal);
    if (el.sepaCutoffMonth) {
      el.sepaCutoffMonth.addEventListener('change', (e) => {
        state.sepaCutoffMonth = e.target.value || getDefaultCollectionCutoffYM();
        autoSelectEligibleMembersForMonth(state.sepaCutoffMonth);
        renderSepaModalList();
      });
    }
    if (el.sepaExecutionDate) {
      el.sepaExecutionDate.addEventListener('change', (e) => {
        const yr = (e.target.value || '').slice(0, 4) || CURRENT_YEAR;
        document.querySelectorAll('.kpiYearText').forEach(n => { n.textContent = yr; });
      });
    }
    if (el.selectAllSepaBtn) {
      el.selectAllSepaBtn.addEventListener('click', () => {
        autoSelectEligibleMembersForMonth(state.sepaCutoffMonth || getDefaultCollectionCutoffYM());
        renderSepaModalList();
      });
    }
    if (el.deselectAllSepaBtn) {
      el.deselectAllSepaBtn.addEventListener('click', () => {
        state.sepaSelectedIds.clear();
        renderSepaModalList();
      });
    }
    if (el.downloadSepaXmlBtn) {
      el.downloadSepaXmlBtn.addEventListener('click', handleDownloadAndArchiveSepaXml);
    }

    // Manual Bank Bookings Modal
    if (el.openManualBookingsModalBtn) el.openManualBookingsModalBtn.addEventListener('click', () => openManualBookingsModal(null));
    if (el.closeManualBookingsModalBtn) el.closeManualBookingsModalBtn.addEventListener('click', closeManualBookingsModal);
    if (el.cancelManualBookingsModalBtn) el.cancelManualBookingsModalBtn.addEventListener('click', closeManualBookingsModal);
    if (el.manualBookingsSearchInput) {
      el.manualBookingsSearchInput.addEventListener('input', (e) => {
        state.manualBookingsSearch = e.target.value.toLowerCase().trim();
        renderManualBookingsList();
      });
    }
    if (el.manualBookingsShowAllBtn) {
      el.manualBookingsShowAllBtn.addEventListener('click', () => {
        state.manualBookingsFocusedMemberId = null;
        el.manualBookingsShowAllBtn.classList.add('hidden');
        renderManualBookingsList();
      });
    }
    if (el.manualBookingsFilterGroup) {
      el.manualBookingsFilterGroup.querySelectorAll('.mb-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.manualBookingsFilter = btn.getAttribute('data-mb-filter') || 'ALL';
          updateManualBookingsFilterUi();
          renderManualBookingsList();
        });
      });
    }
    if (el.saveManualBookingsBtn) {
      el.saveManualBookingsBtn.addEventListener('click', handleSaveManualBookings);
    }

    // Skatbank CSV Compare Modal
    if (el.openBankCompareModalBtn) el.openBankCompareModalBtn.addEventListener('click', openBankCompareModal);
    if (el.closeBankCompareModalBtn) el.closeBankCompareModalBtn.addEventListener('click', closeBankCompareModal);
    if (el.cancelBankCompareModalBtn) el.cancelBankCompareModalBtn.addEventListener('click', closeBankCompareModal);
    if (el.bankCompareSelectFileBtn) {
      el.bankCompareSelectFileBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (el.bankCompareFileInput) el.bankCompareFileInput.click();
      });
    }
    if (el.bankCompareDropzone) {
      el.bankCompareDropzone.addEventListener('click', () => {
        if (el.bankCompareFileInput) el.bankCompareFileInput.click();
      });
      ['dragenter', 'dragover'].forEach(evName => {
        el.bankCompareDropzone.addEventListener(evName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.bankCompareDropzone.classList.add('border-[#1B4D3E]', 'bg-emerald-50/40');
        });
      });
      ['dragleave', 'drop'].forEach(evName => {
        el.bankCompareDropzone.addEventListener(evName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.bankCompareDropzone.classList.remove('border-[#1B4D3E]', 'bg-emerald-50/40');
        });
      });
      el.bankCompareDropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          handleBankCompareFile(e.dataTransfer.files[0]);
        }
      });
    }
    if (el.bankCompareFileInput) {
      el.bankCompareFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          handleBankCompareFile(e.target.files[0]);
        }
      });
    }
    if (el.bankCompareResetBtn) {
      el.bankCompareResetBtn.addEventListener('click', resetBankCompareState);
    }
    if (el.bankCompareTabs) {
      el.bankCompareTabs.querySelectorAll('.bc-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.bankCompareTab = btn.getAttribute('data-bc-tab') || 'NEW_IN_BANK';
          renderBankCompareResults();
        });
      });
    }
    if (el.bankCompareSearchInput) {
      el.bankCompareSearchInput.addEventListener('input', (e) => {
        state.bankCompareSearch = e.target.value.toLowerCase().trim();
        renderBankCompareResults();
      });
    }
    if (el.bcSelectAllNewBtn) {
      el.bcSelectAllNewBtn.addEventListener('click', () => {
        const res = state.bankCompareResult;
        if (!res) return;
        if (state.bankCompareTab === 'UNMATCHED') {
          res.UNMATCHED.forEach(item => {
            state.bankCompareUnmatchedSelectedKeys.add(item.key);
          });
        } else {
          res.NEW_IN_BANK.forEach(item => {
            if (item.member.status !== 'Gekündigt') state.bankCompareSelectedKeys.add(item.key);
          });
        }
        renderBankCompareResults();
      });
    }
    if (el.bcDeselectAllNewBtn) {
      el.bcDeselectAllNewBtn.addEventListener('click', () => {
        if (state.bankCompareTab === 'UNMATCHED') {
          state.bankCompareUnmatchedSelectedKeys.clear();
        } else {
          state.bankCompareSelectedKeys.clear();
        }
        renderBankCompareResults();
      });
    }
    if (el.createUnmatchedMembersBtn) {
      el.createUnmatchedMembersBtn.addEventListener('click', handleCreateUnmatchedMembers);
    }
    if (el.applyBankCompareMatchesBtn) {
      el.applyBankCompareMatchesBtn.addEventListener('click', handleApplyBankCompareMatches);
    }
    if (el.downloadBankCompareReportBtn) {
      el.downloadBankCompareReportBtn.addEventListener('click', handleDownloadBankCompareReport);
    }

    // Manage Member Modal
    if (el.closeManageMemberModalBtn) el.closeManageMemberModalBtn.addEventListener('click', closeManageMemberModal);
    if (el.cancelManageMemberBtn) el.cancelManageMemberBtn.addEventListener('click', closeManageMemberModal);
    if (el.manageMemberForm) el.manageMemberForm.addEventListener('submit', handleSaveManageMember);
    if (el.editCancelCheck) {
      el.editCancelCheck.addEventListener('change', () => {
        if (el.manageCancelEmailPrompt) {
          el.manageCancelEmailPrompt.classList.toggle('hidden', !el.editCancelCheck.checked);
        }
        if (el.manageCorrectionEmailBox) {
          el.manageCorrectionEmailBox.classList.toggle('hidden', el.editCancelCheck.checked);
        }
      });
    }
    if (el.previewCancelEmailFromManageBtn) {
      el.previewCancelEmailFromManageBtn.addEventListener('click', () => {
        if (state.selectedMemberForManage) {
          const m = state.selectedMemberForManage;
          closeManageMemberModal();
          openCancellationEmailModal(m.id);
        }
      });
    }
    const openCorrectionFromManage = (mode) => {
      const m = state.selectedMemberForManage;
      if (!m) return;
      if (hasUnsavedManageBillingEdits(m)) {
        alert('Sie haben Felder geändert (z. B. Zeitraum, Nächster Einzug oder Mandatsreferenz). Bitte klicken Sie zuerst auf „💾 Änderungen speichern“, damit die E-Mail exakt mit den gespeicherten Antragsdaten übereinstimmt.');
        return;
      }
      closeManageMemberModal();
      openEmailModal(m.id, mode);
    };
    if (el.openRetroEmailFromManageBtn) {
      el.openRetroEmailFromManageBtn.addEventListener('click', () => openCorrectionFromManage('retroactive'));
    }
    if (el.openScheduleUpdateEmailFromManageBtn) {
      el.openScheduleUpdateEmailFromManageBtn.addEventListener('click', () => openCorrectionFromManage('schedule_update'));
    }
    if (el.quickMarkPaidInManageBtn) {
      el.quickMarkPaidInManageBtn.addEventListener('click', () => {
        const m = state.selectedMemberForManage;
        if (!m) return;
        const baseYM = (el.editNextDueMonth && normalizeYearMonth(el.editNextDueMonth.value)) || getMemberNextDueMonth(m);
        const periodLabel = formatPeriodAscii(baseYM);
        const nextDue = addMonthsYM(baseYM, 12);
        const existingPaid = (el.editPaidYears && el.editPaidYears.value.trim())
          ? el.editPaidYears.value.split(',').map(s => s.trim()).filter(Boolean)
          : [];
        if (!existingPaid.includes(periodLabel)) existingPaid.push(periodLabel);
        if (el.editPaidYears) el.editPaidYears.value = existingPaid.join(', ');
        if (el.editNextDueMonth) el.editNextDueMonth.value = nextDue;
        if (el.editNotes) {
          const noteAdd = `Manuell bei Bank eingezogen (${periodLabel}, ohne XML)`;
          const cur = el.editNotes.value.trim();
          if (!cur.includes(noteAdd)) {
            el.editNotes.value = cur ? `${cur} · ${noteAdd}` : noteAdd;
          }
        }
        showToast(`Zeitraum ${periodLabel} vorbereitet – bitte „💾 Änderungen speichern“ klicken.`, 'info');
      });
    }
    if (el.quickUndoPaidInManageBtn) {
      el.quickUndoPaidInManageBtn.addEventListener('click', () => {
        const m = state.selectedMemberForManage;
        if (!m) return;
        const existingPaid = (el.editPaidYears && el.editPaidYears.value.trim())
          ? el.editPaidYears.value.split(',').map(s => s.trim()).filter(Boolean)
          : [];
        if (existingPaid.length > 0) existingPaid.pop();
        const resetYM = deriveNextDueMonth(m.entryDate, existingPaid, '');
        if (el.editPaidYears) el.editPaidYears.value = existingPaid.join(', ');
        if (el.editNextDueMonth) el.editNextDueMonth.value = resetYM;
        showToast(`Letzte Buchung zurückgesetzt (Nächster Einzug: ${formatYMShort(resetYM)}) – bitte „💾 Änderungen speichern“ klicken.`, 'info');
      });
    }

    // Folders & Maintainer Modal
    if (el.openFoldersModalBtn) {
      el.openFoldersModalBtn.addEventListener('click', () => {
        closeHeaderMenu();
        el.foldersModal.classList.remove('hidden');
      });
    }
    if (el.openMaintainerModalBtn) el.openMaintainerModalBtn.addEventListener('click', () => el.foldersModal.classList.remove('hidden'));
    if (el.closeFoldersModalBtn) el.closeFoldersModalBtn.addEventListener('click', () => el.foldersModal.classList.add('hidden'));
    if (el.healFoldersBtn) el.healFoldersBtn.addEventListener('click', handleHealFolders);
    if (el.loadSystemLogsBtn) el.loadSystemLogsBtn.addEventListener('click', handleLoadSystemLogs);
    if (el.toggleCustomDomainBtn) el.toggleCustomDomainBtn.addEventListener('click', handleToggleCustomDomain);
    if (el.saveAdminPasswordBtn) el.saveAdminPasswordBtn.addEventListener('click', handleSaveAdminPassword);
    if (el.themeLightBtn) el.themeLightBtn.addEventListener('click', () => applyTheme('light', true));
    if (el.themeDarkBtn) el.themeDarkBtn.addEventListener('click', () => applyTheme('dark', true));
    if (el.themeToggleBtn) el.themeToggleBtn.addEventListener('click', toggleTheme);
    if (el.loginThemeToggleBtn) el.loginThemeToggleBtn.addEventListener('click', toggleTheme);

    // Donation Receipt Modal (Spendenquittung)
    if (el.openDonationReceiptModalBtn) {
      el.openDonationReceiptModalBtn.addEventListener('click', () => openDonationReceiptModal());
    }
    if (el.menuOpenDonationReceiptBtn) {
      el.menuOpenDonationReceiptBtn.addEventListener('click', () => {
        closeHeaderMenu();
        openDonationReceiptModal();
      });
    }
    if (el.openReceiptFromManageBtn) {
      el.openReceiptFromManageBtn.addEventListener('click', () => {
        const member = state.selectedMemberForManage;
        if (!member) return;
        closeManageMemberModal();
        const feeNum = parseFloat(member.fee || 24) || 24;
        openDonationReceiptModal({
          memberId: member.id,
          member: member,
          donorName: `${member.firstName || ''} ${member.lastName || ''}`.trim(),
          donorStreet: member.address || '',
          donorCity: member.city || '',
          donorEmail: member.email || '',
          amount: feeNum,
          contributionKind: 'mitgliedsbeitrag',
          docType: 'geldzuwendung'
        });
      });
    }
    if (el.closeDonationReceiptModalBtn) el.closeDonationReceiptModalBtn.addEventListener('click', closeDonationReceiptModal);
    if (el.cancelDonationReceiptBtn) el.cancelDonationReceiptBtn.addEventListener('click', closeDonationReceiptModal);
    if (el.donationReceiptModal) {
      el.donationReceiptModal.addEventListener('click', (e) => {
        if (e.target === el.donationReceiptModal) closeDonationReceiptModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && el.donationReceiptModal && !el.donationReceiptModal.classList.contains('hidden')) {
        closeDonationReceiptModal();
      }
    });

    document.querySelectorAll('.receipt-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setReceiptModalTab(btn.getAttribute('data-receipt-tab') || 'create');
      });
    });

    if (el.receiptDocTypeGrid) {
      el.receiptDocTypeGrid.querySelectorAll('.receipt-doctype-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          setReceiptDocType(btn.getAttribute('data-doc-type') || 'geldzuwendung');
        });
      });
    }

    if (el.toggleTaxSettingsBtn && el.receiptTaxSettingsBox) {
      el.toggleTaxSettingsBtn.addEventListener('click', () => {
        el.receiptTaxSettingsBox.classList.toggle('hidden');
      });
    }
    if (el.taxBescheidTyp) {
      el.taxBescheidTyp.addEventListener('change', () => {
        syncTaxSettingsFieldVisibility();
        renderTaxSettingsStatus();
      });
    }
    if (el.taxMaschinelleCheck) {
      el.taxMaschinelleCheck.addEventListener('change', syncTaxSettingsFieldVisibility);
    }
    [el.taxFinanzamt, el.taxSteuernummer, el.taxBescheidDatum, el.taxVeranlagungszeitraum, el.taxSatzungszweck].forEach(inp => {
      if (inp) inp.addEventListener('input', renderTaxSettingsStatus);
    });
    if (el.saveTaxSettingsBtn) el.saveTaxSettingsBtn.addEventListener('click', handleSaveTaxSettings);

    if (el.receiptMemberPrefillSelect) {
      el.receiptMemberPrefillSelect.addEventListener('change', (e) => {
        const id = e.target.value;
        if (!id) return;
        const m = state.members.find(x => x.id === id);
        if (m) applyMemberToReceiptForm(m);
      });
    }

    if (el.addReceiptBatchItemBtn) {
      el.addReceiptBatchItemBtn.addEventListener('click', () => {
        state.receiptBatchItems.push({
          date: getTodayIsoLocal(),
          kind: el.receiptContributionKind ? el.receiptContributionKind.value : 'spende',
          amount: 24,
          isExpenseWaiver: false,
          note: ''
        });
        renderReceiptBatchItems();
        syncReceiptLivePreview();
      });
    }

    [
      el.receiptDonorName,
      el.receiptDonorStreet,
      el.receiptDonorCity,
      el.receiptDonorEmail,
      el.receiptNumberInput,
      el.receiptIssueDate,
      el.receiptContributionKind,
      el.receiptAmountInput,
      el.receiptDonationDate,
      el.receiptExpenseWaiverCheck,
      el.receiptPeriodStart,
      el.receiptPeriodEnd,
      el.receiptItemDescription,
      el.receiptValuationDocsCheck,
      el.receiptIssuePlace,
      el.receiptSignatoryName,
      el.receiptSignatoryRole
    ].forEach(ctrl => {
      if (!ctrl) return;
      ctrl.addEventListener('input', syncReceiptLivePreview);
      ctrl.addEventListener('change', syncReceiptLivePreview);
    });

    document.querySelectorAll('input[name="receiptItemOrigin"]').forEach(r => {
      r.addEventListener('change', syncReceiptLivePreview);
    });

    if (el.receiptEmailSubject) {
      el.receiptEmailSubject.addEventListener('input', () => { state.receiptEmailManuallyEdited = true; });
    }
    if (el.receiptEmailBody) {
      el.receiptEmailBody.addEventListener('input', () => { state.receiptEmailManuallyEdited = true; });
    }
    if (el.receiptHistorySearchInput) {
      el.receiptHistorySearchInput.addEventListener('input', renderReceiptsHistory);
    }

    if (el.previewDonationReceiptBtn) el.previewDonationReceiptBtn.addEventListener('click', handlePreviewReceiptPdf);
    if (el.archiveDonationReceiptBtn) {
      el.archiveDonationReceiptBtn.addEventListener('click', () => handleIssueReceipt({ sendEmail: false }));
    }
    if (el.sendDonationReceiptBtn) {
      el.sendDonationReceiptBtn.addEventListener('click', () => handleIssueReceipt({ sendEmail: true }));
    }
  }

  /**
   * PWA Service Worker & Install Handling
   */
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('admin-sw.js').catch(() => {});
    }
  }

  function setupPwaInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (el.triggerNativeInstallBtn) el.triggerNativeInstallBtn.classList.remove('hidden');
    });

    if (el.installAppBtn) {
      el.installAppBtn.addEventListener('click', () => {
        closeHeaderMenu();
        if (deferredPrompt) {
          deferredPrompt.prompt();
          deferredPrompt = null;
        } else if (el.installModal) {
          el.installModal.classList.remove('hidden');
        }
      });
    }
    if (el.closeInstallModalBtn) el.closeInstallModalBtn.addEventListener('click', () => el.installModal.classList.add('hidden'));
    if (el.dismissInstallModalBtn) el.dismissInstallModalBtn.addEventListener('click', () => el.installModal.classList.add('hidden'));
    if (el.triggerNativeInstallBtn) {
      el.triggerNativeInstallBtn.addEventListener('click', () => {
        if (deferredPrompt) {
          deferredPrompt.prompt();
          deferredPrompt = null;
          el.installModal.classList.add('hidden');
        }
      });
    }
  }

  /**
   * ISO 13616 MOD-97-10 IBAN Validator
   */
  function isValidIbanChecksum(iban) {
    const clean = cleanIban(iban);
    if (clean.length < 15 || clean.length > 34) return false;
    if (clean.startsWith('DE') && clean.length !== 22) return false;
    const rearranged = clean.slice(4) + clean.slice(0, 4);
    const numeric = rearranged.replace(/[A-Z]/g, ch => (ch.charCodeAt(0) - 55).toString());
    let remainder = numeric;
    while (remainder.length > 2) {
      const block = remainder.slice(0, 9);
      remainder = (parseInt(block, 10) % 97).toString() + remainder.slice(block.length);
    }
    return (parseInt(remainder, 10) % 97) === 1;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        resolve(res.indexOf(',') !== -1 ? res.split(',')[1] : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function formatCurrency(val) {
    const num = parseFloat(val) || 0;
    return num.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  }

  function maskIban(iban) {
    if (!iban) return '–';
    const clean = iban.replace(/\s+/g, '');
    if (clean.length < 8) return clean;
    return `${clean.slice(0, 4)} •••• •••• •••• ${clean.slice(-4)}`;
  }

  function cleanIban(iban) {
    return (iban || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }

  function cleanBic(bic) {
    return (bic || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }

  function escapeXml(unsafe) {
    if (!unsafe) return '';
    return unsafe.toString().replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '\'': '&apos;', '"': '&quot;' }[c]));
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function showToast(msg, type = 'success') {
    if (!el.toastNotification) return;
    if (el.toastMessage) el.toastMessage.textContent = msg;
    if (el.toastIcon) {
      el.toastIcon.textContent = type === 'success' ? '✓' : (type === 'warning' ? '⚠️' : 'ℹ️');
      el.toastIcon.className = type === 'success' ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold';
    }
    el.toastNotification.classList.remove('translate-y-20', 'opacity-0');
    el.toastNotification.classList.add('translate-y-0', 'opacity-100');
    setTimeout(() => {
      el.toastNotification.classList.remove('translate-y-0', 'opacity-100');
      el.toastNotification.classList.add('translate-y-20', 'opacity-0');
    }, 4000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
