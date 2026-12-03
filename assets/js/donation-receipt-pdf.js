/**
 * Förderverein der Kita Weserwichtel e.V.
 * Client-Side PDF Generator für amtliche Zuwendungsbestätigungen (Spendenquittungen)
 * gemäß § 10b EStG, § 50 EStDV und BMF-Schreiben vom 07.11.2013 (BStBl I S. 1333)
 *
 * Unterstützte Dokumenttypen:
 * 1. geldzuwendung      – BMF-Muster Anlage 3 (Geldzuwendung / Mitgliedsbeitrag, streng 1 Seite DIN A4)
 * 2. sachzuwendung      – BMF-Muster Anlage 4 (Sachzuwendung, streng 1 Seite DIN A4)
 * 3. sammelbestaetigung – BMF-Muster Anlage 14 (Seite 1 Sammelbestätigung + Seite 2 Anlage)
 * 4. vereinfacht        – Vereinfachter Zuwendungsnachweis bis 300,00 EUR (§ 50 Abs. 4 Satz 1 Nr. 2 Buchst. b EStDV)
 *
 * HINWEIS ZU jsPDF (WinAnsi-Encoding):
 * In doc.text(...) ausschließlich WinAnsi-kompatible Zeichen verwenden (keine Emojis, keine ☐/☑-Glyphs).
 * Kontrollkästchen werden als saubere Vektor-Rechtecke mit diagonalem Kreuz gezeichnet.
 */
(function (window) {
  'use strict';

  const DEFAULT_TAX_SETTINGS = Object.freeze({
    finanzamt: 'Finanzamt für Körperschaften I Berlin',
    steuernummer: '',
    bescheidTyp: '60a', // '60a' = Feststellungsbescheid § 60a Abs. 1 AO | 'freistellung' = Freistellungsbescheid
    bescheidDatum: '', // ISO YYYY-MM-DD
    veranlagungszeitraum: '', // z.B. "2026 bis 2028" bei Freistellungsbescheid
    satzungszweck: 'der Erziehung, Volks- und Berufsbildung sowie der Kinderhilfe',
    signatoryName: 'Thomas Land',
    signatoryRole: 'Schatzmeister',
    maschinelleErstellung: false,
    maschinelleAnzeigeDatum: ''
  });

  // ---------------------------------------------------------------------------
  // Datums- & Formatierungshilfen
  // ---------------------------------------------------------------------------
  function formatDateGerman(val) {
    if (!val) {
      const now = new Date();
      return (
        String(now.getDate()).padStart(2, '0') +
        '.' +
        String(now.getMonth() + 1).padStart(2, '0') +
        '.' +
        now.getFullYear()
      );
    }
    if (val instanceof Date && !isNaN(val.getTime())) {
      return (
        String(val.getDate()).padStart(2, '0') +
        '.' +
        String(val.getMonth() + 1).padStart(2, '0') +
        '.' +
        val.getFullYear()
      );
    }
    const str = String(val).trim();
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(str)) return str;
    const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) return formatDateGerman(parsed);
    return str;
  }

  function parseIsoDateLocal(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return null;
    const m = isoStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const d = parseInt(m[3], 10);
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  function formatEuroGerman(amount) {
    const num = Number(amount);
    if (!isFinite(num)) return '0,00';
    return num.toLocaleString('de-DE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function sanitizeFilename(text) {
    return String(text || 'Unbekannt')
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
  }

  function getAssociationConfig() {
    const cfg = (typeof window !== 'undefined' && window.APP_CONFIG) ? window.APP_CONFIG : {};
    return {
      ASSOCIATION_NAME: cfg.ASSOCIATION_NAME || 'Förderverein der Kita Weserwichtel e.V.',
      ASSOCIATION_ADDRESS: cfg.ASSOCIATION_ADDRESS || 'Weserstraße 106, 12059 Berlin',
      ASSOCIATION_CITY: cfg.ASSOCIATION_CITY || 'Berlin',
      REGISTER_COURT: cfg.REGISTER_COURT || 'Amtsgericht Charlottenburg (Berlin)',
      REGISTER_NUMBER: cfg.REGISTER_NUMBER || 'VR 42469 B',
      BANK_NAME: cfg.BANK_NAME || 'Deutsche Skatbank (VR-Bank Altenburger Land eG)',
      BANK_IBAN: cfg.BANK_IBAN || 'DE67 8306 5408 0007 0069 93',
      BANK_BIC: cfg.BANK_BIC || 'GENODEF1SLR',
      RECIPIENT_EMAIL: cfg.RECIPIENT_EMAIL || 'foerdervereinweserwichtel@gmail.com'
    };
  }

  // ---------------------------------------------------------------------------
  // Zahlwort-Konverter für Beträge in Buchstaben (fälschungssicher mit "– ... –")
  // ---------------------------------------------------------------------------
  const ONES = ['', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'];
  const TEENS = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
  const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];

  function threeDigitsToGerman(n, isStandalone) {
    if (n === 0) return '';
    let out = '';
    const hundreds = Math.floor(n / 100);
    const rest = n % 100;

    if (hundreds > 0) {
      out += (hundreds === 1 ? 'ein' : ONES[hundreds]) + 'hundert';
    }
    if (rest > 0) {
      if (rest < 10) {
        if (rest === 1) {
          out += isStandalone ? 'ein' : 'eins';
        } else {
          out += ONES[rest];
        }
      } else if (rest < 20) {
        out += TEENS[rest - 10];
      } else {
        const u = rest % 10;
        const t = Math.floor(rest / 10);
        if (u > 0) {
          out += (u === 1 ? 'ein' : ONES[u]) + 'und' + TENS[t];
        } else {
          out += TENS[t];
        }
      }
    }
    return out;
  }

  function integerToGermanWords(n, asMultiplier) {
    if (n === 0) return 'null';
    if (n === 1) return asMultiplier ? 'ein' : 'eins';

    let parts = '';
    const millions = Math.floor(n / 1000000);
    const thousands = Math.floor((n % 1000000) / 1000);
    const remainder = n % 1000;

    if (millions > 0) {
      if (millions === 1) {
        parts += 'eine Million';
      } else {
        parts += threeDigitsToGerman(millions, true) + ' Millionen';
      }
      if (thousands > 0 || remainder > 0) parts += ' ';
    }

    if (thousands > 0) {
      parts += (thousands === 1 ? 'ein' : threeDigitsToGerman(thousands, true)) + 'tausend';
    }

    if (remainder > 0) {
      parts += threeDigitsToGerman(remainder, asMultiplier);
    }

    return parts.trim();
  }

  /**
   * Wandelt einen Betrag in Euro in deutsche Zahlworte nach BMF-Vorgabe um,
   * eingeschlossen in Gedankenstriche ("– vierundzwanzig Euro –").
   */
  function amountToGermanWords(amount) {
    const num = Number(amount);
    if (!isFinite(num) || num < 0 || num > 999999999.99) {
      return '– ungültiger Betrag –';
    }
    const totalCents = Math.round(num * 100);
    const euros = Math.floor(totalCents / 100);
    const cents = totalCents % 100;

    const euroPart = euros === 0
      ? 'null Euro'
      : integerToGermanWords(euros, true) + ' Euro';

    if (cents === 0) {
      return `– ${euroPart} –`;
    }

    const centWord = cents === 1 ? 'ein' : integerToGermanWords(cents, true);
    return `– ${euroPart} ${centWord} Cent –`;
  }

  // ---------------------------------------------------------------------------
  // Gültigkeitsprüfung nach § 63 Abs. 5 AO (3 Jahre bei § 60a AO, 5 Jahre bei Freistellung)
  // ---------------------------------------------------------------------------
  function checkBescheidValidity(taxSettings, referenceDate) {
    const ts = Object.assign({}, DEFAULT_TAX_SETTINGS, taxSettings || {});
    const refDt = referenceDate ? (parseIsoDateLocal(referenceDate) || new Date(referenceDate)) : new Date();
    const validRefDt = (refDt instanceof Date && !isNaN(refDt.getTime())) ? refDt : new Date();

    const bescheidDt = parseIsoDateLocal(ts.bescheidDatum);
    if (!ts.steuernummer || !ts.bescheidDatum || !bescheidDt) {
      return {
        configured: false,
        expired: false,
        expiresAtIso: '',
        expiresAtDe: '',
        daysRemaining: null,
        message: 'Finanzamtsdaten (Steuernummer & Bescheiddatum) sind noch nicht hinterlegt.'
      };
    }

    const maxYears = ts.bescheidTyp === 'freistellung' ? 5 : 3;
    const expiryDt = new Date(bescheidDt.getFullYear() + maxYears, bescheidDt.getMonth(), bescheidDt.getDate());
    const expiresAtIso =
      expiryDt.getFullYear() +
      '-' +
      String(expiryDt.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(expiryDt.getDate()).padStart(2, '0');
    const expiresAtDe = formatDateGerman(expiryDt);

    const refMid = new Date(validRefDt.getFullYear(), validRefDt.getMonth(), validRefDt.getDate());
    const diffMs = expiryDt.getTime() - refMid.getTime();
    const daysRemaining = Math.floor(diffMs / 86400000);
    const expired = daysRemaining < 0;

    const basisLabel = ts.bescheidTyp === 'freistellung'
      ? `Freistellungsbescheid (5-Jahres-Frist § 63 Abs. 5 AO)`
      : `Feststellungsbescheid § 60a AO (3-Jahres-Frist § 63 Abs. 5 AO)`;

    return {
      configured: true,
      expired: expired,
      expiresAtIso: expiresAtIso,
      expiresAtDe: expiresAtDe,
      daysRemaining: daysRemaining,
      message: expired
        ? `Achtung: ${basisLabel} ist am ${expiresAtDe} abgelaufen! Bitte beim Finanzamt aktualisieren.`
        : `${basisLabel} gültig bis ${expiresAtDe} (noch ${daysRemaining} Tage).`
    };
  }

  // ---------------------------------------------------------------------------
  // Validierung & Leitplanken vor PDF-Erstellung
  // ---------------------------------------------------------------------------
  function validateReceiptData(payload) {
    const data = payload || {};
    const docType = data.docType || 'geldzuwendung';
    const taxSettings = Object.assign({}, DEFAULT_TAX_SETTINGS, data.taxSettings || {});
    const errors = [];
    const warnings = [];

    if (!['geldzuwendung', 'vereinfacht', 'sammelbestaetigung', 'sachzuwendung'].includes(docType)) {
      errors.push('Unbekannter Dokumenttyp.');
    }

    if (!String(taxSettings.finanzamt || '').trim()) {
      errors.push('Bitte das zuständige Finanzamt in den Gemeinnützigkeitsdaten hinterlegen.');
    }
    if (!String(taxSettings.steuernummer || '').trim()) {
      errors.push('Bitte die Steuernummer des Vereins in den Gemeinnützigkeitsdaten hinterlegen.');
    }
    if (!String(taxSettings.bescheidDatum || '').trim()) {
      errors.push('Bitte das Bescheiddatum (§ 60a AO oder Freistellungsbescheid) hinterlegen.');
    }
    if (taxSettings.bescheidTyp === 'freistellung' && !String(taxSettings.veranlagungszeitraum || '').trim()) {
      errors.push('Beim Freistellungsbescheid muss der Veranlagungszeitraum angegeben werden (z. B. 2026 bis 2028).');
    }
    if (!String(taxSettings.satzungszweck || '').trim()) {
      errors.push('Bitte den steuerbegünstigten Satzungszweck angeben.');
    }

    const donorName = String(data.donorName || '').trim();
    const donorStreet = String(data.donorStreet || '').trim();
    const donorCity = String(data.donorCity || '').trim();

    if (!donorName) {
      errors.push('Bitte Name / Firma des Zuwendenden angeben.');
    }
    if (docType !== 'vereinfacht') {
      if (!donorStreet || !donorCity) {
        errors.push('Für amtliche BMF-Zuwendungsbestätigungen ist die vollständige Anschrift (Straße & PLZ/Ort) gesetzlich erforderlich.');
      }
    }

    let totalAmount = 0;
    if (docType === 'sammelbestaetigung') {
      const items = Array.isArray(data.items) ? data.items : [];
      const validItems = items.filter(it => Number(it.amount) > 0 && String(it.date || '').trim());
      if (validItems.length === 0) {
        errors.push('Für eine Sammelbestätigung wird mindestens eine gültige Einzelzuwendung mit Datum und Betrag benötigt.');
      }
      if (!String(data.periodStart || '').trim() || !String(data.periodEnd || '').trim()) {
        errors.push('Bitte den Zeitraum (von – bis) der Sammelbestätigung angeben.');
      }
      totalAmount = validItems.reduce((sum, it) => sum + Number(it.amount || 0), 0);
    } else {
      totalAmount = Number(data.amount || 0);
      if (!isFinite(totalAmount) || totalAmount <= 0) {
        errors.push('Bitte einen gültigen Zuwendungsbetrag bzw. Sachwert größer als 0,00 EUR angeben.');
      }
      if (!String(data.donationDate || '').trim()) {
        errors.push('Bitte den Tag der Zuwendung angeben.');
      }
    }

    if (docType === 'vereinfacht' && totalAmount > 300) {
      errors.push('Der vereinfachte Zuwendungsnachweis (§ 50 Abs. 4 Satz 1 Nr. 2 EStDV) ist gesetzlich nur bis 300,00 EUR zulässig. Bitte „Geldzuwendung / Mitgliedsbeitrag (BMF Anlage 3)“ wählen.');
    }

    if (docType === 'sachzuwendung') {
      if (!String(data.itemDescription || '').trim()) {
        errors.push('Bei Sachzuwendungen ist eine genaue Bezeichnung (Alter, Zustand, Kaufpreis) Pflicht.');
      }
      if (!['betrieb', 'privat', 'unbekannt'].includes(data.itemOrigin || 'privat')) {
        errors.push('Bitte die Herkunft der Sachzuwendung (Betriebsvermögen, Privatvermögen oder keine Angaben) wählen.');
      }
    }

    const validity = checkBescheidValidity(taxSettings, data.issueDate || new Date().toISOString().slice(0, 10));
    if (validity.configured && validity.expired) {
      warnings.push(validity.message);
    }

    if (docType === 'geldzuwendung' && totalAmount > 0 && totalAmount <= 300) {
      warnings.push('Hinweis: Bis 300,00 EUR reicht für das Finanzamt meist auch der „Vereinfachte Nachweis (§ 50 Abs. 4 EStDV)“ zusammen mit dem Kontoauszug aus.');
    }

    if (docType !== 'vereinfacht' && !taxSettings.maschinelleErstellung) {
      warnings.push('Unterschriftspflicht: Ohne beim Finanzamt angezeigte maschinelle Erstellung muss die amtliche Zuwendungsbestätigung vor Aushändigung eigenhändig unterschrieben werden (§ 50 Abs. 1 EStDV).');
    }

    return {
      valid: errors.length === 0,
      errors: errors,
      warnings: warnings,
      totalAmount: Math.round(totalAmount * 100) / 100,
      validity: validity
    };
  }

  // ---------------------------------------------------------------------------
  // Vektor-Zeichenhelfer für jsPDF (ohne Unicode-Checkbox-Glyphs)
  // ---------------------------------------------------------------------------
  function drawCheckbox(doc, x, y, checked, size) {
    const s = size || 3.2;
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.32);
    doc.rect(x, y - s + 0.5, s, s, 'S');
    if (checked) {
      doc.setLineWidth(0.45);
      doc.line(x + 0.5, y - s + 1.0, x + s - 0.5, y);
      doc.line(x + s - 0.5, y - s + 1.0, x + 0.5, y);
    }
    doc.setLineWidth(0.3);
  }

  /**
   * Zeichnet den amtlichen Aussteller-Kopf für BMF-Muster (Anlage 3, 4, 14)
   */
  function drawBmfIssuerBox(doc, cfg, receiptNumber, margin, contentWidth, startY) {
    let y = startY;
    const boxHeight = 20;

    // Dünne Markenleiste oben (neutral & seriös)
    doc.setFillColor(27, 77, 62);
    doc.rect(margin, y, contentWidth, 1.4, 'F');
    y += 3.5;

    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.rect(margin, y, contentWidth, boxHeight, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text('Aussteller (Bezeichnung und Anschrift der steuerbegünstigten Einrichtung):', margin + 3, y + 4.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(cfg.ASSOCIATION_NAME, margin + 3, y + 10.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`c/o Kita Weserwichtel · ${cfg.ASSOCIATION_ADDRESS}`, margin + 3, y + 14.8);
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Vereinsregister: ${cfg.REGISTER_COURT}, ${cfg.REGISTER_NUMBER}`, margin + 3, y + 18.4);

    // Beleg-Nr. rechts im Kasten
    if (receiptNumber) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(27, 77, 62);
      doc.text(`Beleg-Nr.: ${receiptNumber}`, margin + contentWidth - 3, y + 4.8, { align: 'right' });
    }

    return y + boxHeight + 4;
  }

  /**
   * Zeichnet den Empfänger-Kasten (Name und Anschrift des Zuwendenden)
   */
  function drawBmfDonorBox(doc, data, margin, contentWidth, startY) {
    const boxH = 22;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.rect(margin, startY, contentWidth, boxH, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Name und Anschrift des Zuwendenden:', margin + 3, startY + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(String(data.donorName || '').trim(), margin + 3, startY + 10.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(String(data.donorStreet || '').trim(), margin + 3, startY + 14.9);
    doc.text(String(data.donorCity || '').trim(), margin + 3, startY + 19.4);

    return startY + boxH + 3.5;
  }

  /**
   * Entfernt ggf. ein führendes "Finanzamt " / "Finanzamtes ", damit "des Finanzamtes ..."
   * bzw. "vom Finanzamt ..." im amtlichen BMF-Wortlaut niemals doppelt erscheint.
   */
  function normalizeFinanzamtSuffix(name) {
    return String(name || '').trim().replace(/^Finanzamt(?:es)?\s+/i, '');
  }

  /**
   * Zeichnet den amtlichen Gemeinnützigkeits-Block (Freistellung oder § 60a AO) + Verwendungsbestätigung
   */
  function drawBmfTaxExemptionBlock(doc, taxSettings, contributionKind, isBatch, margin, contentWidth, startY) {
    let y = startY;
    const ts = Object.assign({}, DEFAULT_TAX_SETTINGS, taxSettings || {});
    const isFreistellung = ts.bescheidTyp === 'freistellung';
    const is60a = !isFreistellung;
    const bescheidDateDe = formatDateGerman(ts.bescheidDatum);
    const finanzamtSuffix = normalizeFinanzamtSuffix(ts.finanzamt);

    // Kasten um Finanzamts-Angaben
    const startBoxY = y;
    y += 3.5;

    // Option 1: Freistellungsbescheid / Anlage zum KSt-Bescheid
    drawCheckbox(doc, margin + 3, y + 0.3, isFreistellung, 3.1);
    doc.setFont('helvetica', isFreistellung ? 'bold' : 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    const vzText = isFreistellung
      ? (ts.veranlagungszeitraum || '________')
      : '________________';
    const textOpt1 =
      `Wir sind wegen Förderung (${ts.satzungszweck}) ` +
      `nach dem Freistellungsbescheid bzw. nach der Anlage zum Körperschaftsteuerbescheid ` +
      `des Finanzamtes ${isFreistellung ? finanzamtSuffix : '________________'}, ` +
      `StNr. ${isFreistellung ? ts.steuernummer : '____________'}, ` +
      `vom ${isFreistellung ? bescheidDateDe : '__________'} ` +
      `für den letzten Veranlagungszeitraum ${vzText} ` +
      `nach § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes von der Körperschaftsteuer und nach ` +
      `§ 3 Nr. 6 des Gewerbesteuergesetzes von der Gewerbesteuer befreit.`;

    const lines1 = doc.splitTextToSize(textOpt1, contentWidth - 11);
    doc.setFont('helvetica', 'normal');
    doc.text(lines1, margin + 8.5, y, { lineHeightFactor: 1.25 });
    y += lines1.length * 3.55 + 2.5;

    // Option 2: Gesonderte Feststellung nach § 60a AO
    drawCheckbox(doc, margin + 3, y + 0.3, is60a, 3.1);
    const textOpt2 =
      `Die Einhaltung der satzungsmäßigen Voraussetzungen nach den §§ 51, 59, 60 und 61 AO ` +
      `wurde vom Finanzamt ${is60a ? finanzamtSuffix : '________________'}, ` +
      `StNr. ${is60a ? ts.steuernummer : '____________'}, ` +
      `mit Bescheid vom ${is60a ? bescheidDateDe : '__________'} ` +
      `nach § 60a AO gesondert festgestellt. Wir fördern nach unserer Satzung ${ts.satzungszweck}.`;

    const lines2 = doc.splitTextToSize(textOpt2, contentWidth - 11);
    doc.setFont('helvetica', 'normal');
    doc.text(lines2, margin + 8.5, y, { lineHeightFactor: 1.25 });
    y += lines2.length * 3.55 + 2;

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.rect(margin, startBoxY, contentWidth, y - startBoxY, 'S');
    y += 4;

    // Verwendungsbestätigung
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    const usageText = isBatch
      ? `Es wird bestätigt, dass die Zuwendungen nur zur Förderung (${ts.satzungszweck}) verwendet werden.`
      : `Es wird bestätigt, dass die Zuwendung nur zur Förderung (${ts.satzungszweck}) verwendet wird.`;
    const usageLines = doc.splitTextToSize(usageText, contentWidth);
    doc.text(usageLines, margin, y, { lineHeightFactor: 1.25 });
    y += usageLines.length * 3.7 + 2.5;

    // Amtlicher Zusatz bei Geldzuwendung / Sammelbestätigung (Mitgliedsbeitrag-Ausschluss nach § 10b Abs. 1 EStG)
    if (contributionKind !== 'sachzuwendung') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(51, 65, 85);
      doc.text('Nur für steuerbegünstigte Einrichtungen, bei denen die Mitgliedsbeiträge steuerlich nicht abziehbar sind:', margin, y);
      y += 3.8;

      const isDonationOnly = contributionKind === 'spende';
      drawCheckbox(doc, margin + 1, y + 0.3, isDonationOnly, 3.0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      const exclText = 'Es wird bestätigt, dass es sich nicht um einen Mitgliedsbeitrag handelt, dessen Abzug nach § 10b Abs. 1 des Einkommensteuergesetzes ausgeschlossen ist.';
      const exclLines = doc.splitTextToSize(exclText, contentWidth - 8);
      doc.text(exclLines, margin + 6, y, { lineHeightFactor: 1.22 });
      y += exclLines.length * 3.35 + 2.5;
    }

    return y;
  }

  /**
   * Zeichnet Unterschriftenzeile & zwingenden BMF-Haftungshinweis (§ 10b Abs. 4 EStG, § 63 Abs. 5 AO)
   */
  function drawBmfSignatureAndFooter(doc, data, cfg, margin, contentWidth, pageHeight, currentY) {
    const ts = Object.assign({}, DEFAULT_TAX_SETTINGS, data.taxSettings || {});
    const issueDateDe = formatDateGerman(data.issueDate);
    const place = String(data.issuePlace || cfg.ASSOCIATION_CITY || 'Berlin').trim();
    const sigName = String(data.signatoryName || ts.signatoryName || 'Thomas Land').trim();
    const sigRole = String(data.signatoryRole || ts.signatoryRole || 'Schatzmeister').trim();

    let y = Math.max(currentY + 4, pageHeight - 64);

    // Optionaler Hinweis auf maschinelle Erstellung (§ 50 EStDV / R 10b.1 EStR)
    if (ts.maschinelleErstellung) {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.rect(margin, y - 3, contentWidth, 9, 'FD');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      const anzeigeInfo = ts.maschinelleAnzeigeDatum
        ? ` (Anzeige beim zuständigen Finanzamt vom ${formatDateGerman(ts.maschinelleAnzeigeDatum)})`
        : '';
      const machText = `Diese Zuwendungsbestätigung wurde maschinell erstellt und ist ohne eigenhändige Unterschrift gültig${anzeigeInfo}.`;
      doc.text(doc.splitTextToSize(machText, contentWidth - 6), margin + 3, y + 1.5);
      y += 12;
    } else {
      y += 6;
    }

    // Ort, Datum + Unterschriftslinie
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`${place}, den ${issueDateDe}`, margin, y);

    const sigX = margin + 76;
    const sigW = contentWidth - 76;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.35);
    doc.line(sigX, y + 0.8, sigX + sigW, y + 0.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text('(Ort, Datum)', margin, y + 4.2);
    doc.text(
      ts.maschinelleErstellung
        ? `(Maschinell erstellt – ${sigName}, ${sigRole})`
        : `(Unterschrift des Zuwendungsempfängers – ${sigName}, ${sigRole})`,
      sigX,
      y + 4.2
    );

    // Gesetzlicher Haftungshinweis (unveränderter Pflichtwortlaut)
    const footerY = pageHeight - 36;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.25);
    doc.line(margin, footerY - 2, margin + contentWidth, footerY - 2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(30, 41, 59);
    doc.text('Hinweis:', margin, footerY + 1.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    doc.setTextColor(51, 65, 85);
    const hinweis1 =
      'Wer vorsätzlich oder grob fahrlässig eine unrichtige Zuwendungsbestätigung erstellt oder veranlasst, dass Zuwendungen nicht zu den in der Zuwendungsbestätigung angegebenen steuerbegünstigten Zwecken verwendet werden, haftet für die entgangene Steuer (§ 10b Abs. 4 EStG, § 9 Abs. 3 KStG, § 9 Nr. 5 GewStG).';
    const h1Lines = doc.splitTextToSize(hinweis1, contentWidth);
    doc.text(h1Lines, margin, footerY + 5.0, { lineHeightFactor: 1.22 });

    const yH2 = footerY + 5.0 + h1Lines.length * 3.0 + 1.2;
    const hinweis2 =
      'Diese Bestätigung wird nicht als Nachweis für die steuerliche Berücksichtigung der Zuwendung anerkannt, wenn das Datum des Freistellungsbescheides länger als 5 Jahre bzw. das Datum der Feststellung der Einhaltung der satzungsmäßigen Voraussetzungen nach § 60a Abs. 1 AO länger als 3 Jahre seit Ausstellung des Bescheides zurückliegt (§ 63 Abs. 5 AO).';
    const h2Lines = doc.splitTextToSize(hinweis2, contentWidth);
    doc.text(h2Lines, margin, yH2, { lineHeightFactor: 1.22 });
  }

  // ---------------------------------------------------------------------------
  // Template 1: Geldzuwendung / Mitgliedsbeitrag (BMF Anlage 3)
  // ---------------------------------------------------------------------------
  function renderGeldzuwendung(doc, data, cfg, margin, contentWidth, pageHeight) {
    let y = drawBmfIssuerBox(doc, cfg, data.receiptNumber, margin, contentWidth, 12);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Bestätigung über Geldzuwendungen/Mitgliedsbeitrag', margin, y);
    y += 4.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const subtitle =
      'im Sinne des § 10b des Einkommensteuergesetzes an eine der in § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes bezeichneten Körperschaften, Personenvereinigungen oder Vermögensmassen';
    const subLines = doc.splitTextToSize(subtitle, contentWidth);
    doc.text(subLines, margin, y, { lineHeightFactor: 1.2 });
    y += subLines.length * 3.5 + 2.5;

    // Art der Zuwendung (Geldzuwendung vs. Mitgliedsbeitrag)
    const isMitgliedsbeitrag = data.contributionKind === 'mitgliedsbeitrag';
    drawCheckbox(doc, margin, y + 0.3, !isMitgliedsbeitrag, 3.2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Geldzuwendung', margin + 5, y);

    drawCheckbox(doc, margin + 45, y + 0.3, isMitgliedsbeitrag, 3.2);
    doc.text('Mitgliedsbeitrag', margin + 50, y);
    y += 5.5;

    // Empfänger
    y = drawBmfDonorBox(doc, data, margin, contentWidth, y);

    // 3-Spalten-Tabelle: Betrag in Ziffern | in Buchstaben | Tag der Zuwendung
    const col1W = 38;
    const col2W = 104;
    const col3W = contentWidth - col1W - col2W; // 38
    const amountWords = amountToGermanWords(data.amount);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const wordsLines = doc.splitTextToSize(amountWords, col2W - 5);
    const rowH = Math.max(17, 10 + wordsLines.length * 4.2);

    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.rect(margin, y, col1W, rowH, 'S');
    doc.rect(margin + col1W, y, col2W, rowH, 'S');
    doc.rect(margin + col1W + col2W, y, col3W, rowH, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    doc.text('Betrag der Zuwendung', margin + 2.5, y + 4.2);
    doc.text('- in Ziffern -', margin + 2.5, y + 7.5);
    doc.text('- in Buchstaben -', margin + col1W + 2.5, y + 4.5);
    doc.text('Tag der Zuwendung:', margin + col1W + col2W + 2.5, y + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`${formatEuroGerman(data.amount)} EUR`, margin + 2.5, y + 13.2);

    doc.setFontSize(8.5);
    doc.text(wordsLines, margin + col1W + 2.5, y + 10.5, { lineHeightFactor: 1.25 });

    doc.setFontSize(9.5);
    doc.text(formatDateGerman(data.donationDate), margin + col1W + col2W + 2.5, y + 13.2);

    y += rowH + 5;

    // Aufwandsverzicht
    const isWaiver = Boolean(data.isExpenseWaiver);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(15, 23, 42);
    doc.text('Es handelt sich um den Verzicht auf Erstattung von Aufwendungen:', margin, y);
    drawCheckbox(doc, margin + 96, y + 0.3, isWaiver, 3.1);
    doc.text('Ja', margin + 100.8, y);
    drawCheckbox(doc, margin + 112, y + 0.3, !isWaiver, 3.1);
    doc.text('Nein', margin + 116.8, y);
    y += 5.5;

    // Steuerbegünstigungs-Block
    y = drawBmfTaxExemptionBlock(
      doc,
      data.taxSettings,
      isMitgliedsbeitrag ? 'mitgliedsbeitrag' : 'spende',
      false,
      margin,
      contentWidth,
      y
    );

    // Unterschrift & Haftungshinweis
    drawBmfSignatureAndFooter(doc, data, cfg, margin, contentWidth, pageHeight, y);
  }

  // ---------------------------------------------------------------------------
  // Template 2: Sachzuwendung (BMF Anlage 4)
  // ---------------------------------------------------------------------------
  function renderSachzuwendung(doc, data, cfg, margin, contentWidth, pageHeight) {
    let y = drawBmfIssuerBox(doc, cfg, data.receiptNumber, margin, contentWidth, 12);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Bestätigung über Sachzuwendungen', margin, y);
    y += 4.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const subtitle =
      'im Sinne des § 10b des Einkommensteuergesetzes an eine der in § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes bezeichneten Körperschaften, Personenvereinigungen oder Vermögensmassen';
    const subLines = doc.splitTextToSize(subtitle, contentWidth);
    doc.text(subLines, margin, y, { lineHeightFactor: 1.2 });
    y += subLines.length * 3.5 + 3;

    y = drawBmfDonorBox(doc, data, margin, contentWidth, y);

    // Wert der Zuwendung
    const col1W = 38;
    const col2W = 104;
    const col3W = contentWidth - col1W - col2W;
    const amountWords = amountToGermanWords(data.amount);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const wordsLines = doc.splitTextToSize(amountWords, col2W - 5);
    const rowH = Math.max(16, 9.5 + wordsLines.length * 4.0);

    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.rect(margin, y, col1W, rowH, 'S');
    doc.rect(margin + col1W, y, col2W, rowH, 'S');
    doc.rect(margin + col1W + col2W, y, col3W, rowH, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    doc.text('Wert der Zuwendung', margin + 2.5, y + 4.0);
    doc.text('- in Ziffern -', margin + 2.5, y + 7.2);
    doc.text('- in Buchstaben -', margin + col1W + 2.5, y + 4.2);
    doc.text('Tag der Zuwendung:', margin + col1W + col2W + 2.5, y + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(15, 23, 42);
    doc.text(`${formatEuroGerman(data.amount)} EUR`, margin + 2.5, y + 12.6);

    doc.setFontSize(8.3);
    doc.text(wordsLines, margin + col1W + 2.5, y + 10.0, { lineHeightFactor: 1.22 });

    doc.setFontSize(9.2);
    doc.text(formatDateGerman(data.donationDate), margin + col1W + col2W + 2.5, y + 12.6);

    y += rowH + 3;

    // Genaue Bezeichnung der Sachzuwendung
    const descLines = doc.splitTextToSize(String(data.itemDescription || '').trim(), contentWidth - 6);
    const descBoxH = Math.max(16, 7.5 + descLines.length * 3.8);
    doc.setDrawColor(100, 116, 139);
    doc.rect(margin, y, contentWidth, descBoxH, 'S');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    doc.text('Genaue Bezeichnung der Sachzuwendung mit Alter, Zustand, Kaufpreis usw.:', margin + 2.5, y + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.3);
    doc.setTextColor(15, 23, 42);
    doc.text(descLines, margin + 2.5, y + 8.5, { lineHeightFactor: 1.22 });
    y += descBoxH + 3.5;

    // Herkunfts-Erklärungen (Anlage 4 Pflichtangaben)
    const origin = data.itemOrigin || 'privat';
    const hasValuationDocs = Boolean(data.hasValuationDocs);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);

    drawCheckbox(doc, margin + 1, y + 0.3, origin === 'betrieb', 3.0);
    const optBetrieb =
      'Die Sachzuwendung stammt nach den Angaben des Zuwendenden aus dem Betriebsvermögen. Die Zuwendung wurde nach dem Wert der Entnahme (ggf. mit dem niedrigeren gemeinen Wert) angesetzt.';
    const obLines = doc.splitTextToSize(optBetrieb, contentWidth - 7);
    doc.text(obLines, margin + 6, y, { lineHeightFactor: 1.2 });
    y += obLines.length * 3.25 + 1.8;

    drawCheckbox(doc, margin + 1, y + 0.3, origin === 'privat', 3.0);
    doc.text('Die Sachzuwendung stammt nach den Angaben des Zuwendenden aus dem Privatvermögen.', margin + 6, y);
    y += 4.3;

    drawCheckbox(doc, margin + 1, y + 0.3, origin === 'unbekannt', 3.0);
    doc.text('Der Zuwendende hat trotz Aufforderung keine Angaben zur Herkunft des Wirtschaftsgutes gemacht.', margin + 6, y);
    y += 4.3;

    drawCheckbox(doc, margin + 1, y + 0.3, hasValuationDocs, 3.0);
    doc.text('Geeignete Unterlagen, die zur Wertermittlung gedient haben, z. B. Rechnung, Gutachten, liegen vor.', margin + 6, y);
    y += 5;

    // Steuerbegünstigung
    y = drawBmfTaxExemptionBlock(doc, data.taxSettings, 'sachzuwendung', false, margin, contentWidth, y);

    drawBmfSignatureAndFooter(doc, data, cfg, margin, contentWidth, pageHeight, y);
  }

  // ---------------------------------------------------------------------------
  // Template 3: Sammelbestätigung (BMF Anlage 14 — Seite 1 + Seite 2 Anlage)
  // ---------------------------------------------------------------------------
  function renderSammelbestaetigung(doc, data, cfg, margin, contentWidth, pageHeight) {
    const items = (Array.isArray(data.items) ? data.items : []).filter(
      it => Number(it.amount) > 0 && String(it.date || '').trim()
    );
    const totalAmount = items.reduce((sum, it) => sum + Number(it.amount || 0), 0);

    // --- SEITE 1: Sammelbestätigung ---
    let y = drawBmfIssuerBox(doc, cfg, data.receiptNumber, margin, contentWidth, 12);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Sammelbestätigung über Geldzuwendungen/Mitgliedsbeiträge', margin, y);
    y += 4.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const subtitle =
      'im Sinne des § 10b des Einkommensteuergesetzes an eine der in § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes bezeichneten Körperschaften, Personenvereinigungen oder Vermögensmassen';
    const subLines = doc.splitTextToSize(subtitle, contentWidth);
    doc.text(subLines, margin, y, { lineHeightFactor: 1.2 });
    y += subLines.length * 3.5 + 2.5;

    const isMitgliedsbeitrag = data.contributionKind === 'mitgliedsbeitrag';
    drawCheckbox(doc, margin, y + 0.3, !isMitgliedsbeitrag, 3.2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Geldzuwendungen', margin + 5, y);

    drawCheckbox(doc, margin + 48, y + 0.3, isMitgliedsbeitrag, 3.2);
    doc.text('Mitgliedsbeiträge', margin + 53, y);
    y += 5.5;

    y = drawBmfDonorBox(doc, data, margin, contentWidth, y);

    // 3-Spalten-Tabelle: Gesamtbetrag in Ziffern | in Buchstaben | Zeitraum
    const col1W = 38;
    const col2W = 94;
    const col3W = contentWidth - col1W - col2W; // 48
    const amountWords = amountToGermanWords(totalAmount);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.3);
    const wordsLines = doc.splitTextToSize(amountWords, col2W - 5);
    const rowH = Math.max(18, 10 + wordsLines.length * 4.0);

    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.rect(margin, y, col1W, rowH, 'S');
    doc.rect(margin + col1W, y, col2W, rowH, 'S');
    doc.rect(margin + col1W + col2W, y, col3W, rowH, 'S');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text('Gesamtbetrag der Zuwendungen', margin + 2.2, y + 4.0);
    doc.text('- in Ziffern -', margin + 2.2, y + 7.2);
    doc.text('- in Buchstaben -', margin + col1W + 2.5, y + 4.2);
    doc.text('Zeitraum der Sammelbestätigung:', margin + col1W + col2W + 2.5, y + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`${formatEuroGerman(totalAmount)} EUR`, margin + 2.5, y + 13.5);

    doc.setFontSize(8.3);
    doc.text(wordsLines, margin + col1W + 2.5, y + 10.2, { lineHeightFactor: 1.22 });

    doc.setFontSize(8.6);
    doc.text(
      `${formatDateGerman(data.periodStart)} bis\n${formatDateGerman(data.periodEnd)}`,
      margin + col1W + col2W + 2.5,
      y + 10.2,
      { lineHeightFactor: 1.3 }
    );
    y += rowH + 4.5;

    // Zwingende Doppelausstellungs- und Anlage-Erklärung
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    const batchNotice =
      'Es wird bestätigt, dass über die in der Gesamtsumme enthaltenen Zuwendungen keine weiteren Bestätigungen, weder formelle Zuwendungsbestätigungen noch Beitragsquittungen oder Ähnliches ausgestellt wurden und werden.\n' +
      'Ob es sich um den Verzicht auf Erstattung von Aufwendungen handelt, ist der Anlage zur Sammelbestätigung zu entnehmen.';
    const batchLines = doc.splitTextToSize(batchNotice, contentWidth);
    doc.text(batchLines, margin, y, { lineHeightFactor: 1.25 });
    y += batchLines.length * 3.5 + 3.5;

    y = drawBmfTaxExemptionBlock(
      doc,
      data.taxSettings,
      isMitgliedsbeitrag ? 'mitgliedsbeitrag' : 'spende',
      true,
      margin,
      contentWidth,
      y
    );

    drawBmfSignatureAndFooter(doc, data, cfg, margin, contentWidth, pageHeight, y);

    // --- SEITE 2+: Anlage zur Sammelbestätigung ---
    const drawAnlageHeader = (pageNum) => {
      doc.addPage();
      let ay = 16;
      doc.setFillColor(27, 77, 62);
      doc.rect(margin, ay, contentWidth, 1.4, 'F');
      ay += 6;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Anlage zur Sammelbestätigung', margin, ay);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(27, 77, 62);
      doc.text(`Beleg-Nr.: ${data.receiptNumber || ''} (Seite ${pageNum})`, margin + contentWidth, ay, { align: 'right' });
      ay += 5.5;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(`Aussteller: ${cfg.ASSOCIATION_NAME}`, margin, ay);
      ay += 4.3;
      doc.text(`Zuwendender: ${data.donorName} · Zeitraum: ${formatDateGerman(data.periodStart)} bis ${formatDateGerman(data.periodEnd)}`, margin, ay);
      ay += 6;

      // Tabellenkopf
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.rect(margin, ay, contentWidth, 8, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text('Datum der Zuwendung', margin + 3, ay + 5.2);
      doc.text('Art der Zuwendung', margin + 43, ay + 5.2);
      doc.text('Verzicht auf Erstattung von Aufwendungen', margin + 96, ay + 5.2);
      doc.text('Betrag (EUR)', margin + contentWidth - 3, ay + 5.2, { align: 'right' });

      return ay + 8;
    };

    let pageNo = 2;
    let ty = drawAnlageHeader(pageNo);

    items.forEach((item, idx) => {
      if (ty > pageHeight - 30) {
        pageNo += 1;
        ty = drawAnlageHeader(pageNo);
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, ty, contentWidth, 7.2, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, ty, contentWidth, 7.2, 'S');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text(formatDateGerman(item.date), margin + 3, ty + 4.8);

      const artLabel = item.kind === 'mitgliedsbeitrag'
        ? 'Mitgliedsbeitrag'
        : (item.note ? String(item.note).slice(0, 28) : 'Geldspende');
      doc.text(artLabel, margin + 43, ty + 4.8);
      doc.text(item.isExpenseWaiver ? 'Ja' : 'Nein', margin + 114, ty + 4.8);

      doc.setFont('helvetica', 'bold');
      doc.text(`${formatEuroGerman(item.amount)} EUR`, margin + contentWidth - 3, ty + 4.8, { align: 'right' });

      ty += 7.2;
    });

    // Gesamtsumme-Zeile
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(27, 77, 62);
    doc.rect(margin, ty, contentWidth, 8.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(`Gesamtsumme (${items.length} Zuwendung${items.length === 1 ? '' : 'en'})`, margin + 3, ty + 5.6);
    doc.setTextColor(27, 77, 62);
    doc.text(`${formatEuroGerman(totalAmount)} EUR`, margin + contentWidth - 3, ty + 5.6, { align: 'right' });
  }

  // ---------------------------------------------------------------------------
  // Template 4: Vereinfachter Zuwendungsnachweis bis 300,00 EUR (§ 50 Abs. 4 EStDV)
  // ---------------------------------------------------------------------------
  function renderVereinfacht(doc, data, cfg, margin, contentWidth, pageHeight) {
    const ts = Object.assign({}, DEFAULT_TAX_SETTINGS, data.taxSettings || {});
    let y = 14;

    // Markenleiste (Burgundy & Wichtel-Grün wie in pdf-generator.js)
    doc.setFillColor(69, 18, 23);
    doc.rect(margin, y, contentWidth * 0.68, 2.2, 'F');
    doc.setFillColor(22, 157, 32);
    doc.rect(margin + contentWidth * 0.68, y, contentWidth * 0.32, 2.2, 'F');
    y += 8;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(69, 18, 23);
    doc.text(cfg.ASSOCIATION_NAME, margin, y);

    if (data.receiptNumber) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(27, 77, 62);
      doc.text(`Beleg-Nr.: ${data.receiptNumber}`, margin + contentWidth, y, { align: 'right' });
    }
    y += 5.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(27, 77, 62);
    doc.text('VEREINFACHTER ZUWENDUNGSNACHWEIS (BIS 300,00 EUR)', margin, y);
    y += 4.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('gemäß § 50 Abs. 4 Satz 1 Nr. 2 Buchst. b Einkommensteuer-Durchführungsverordnung (EStDV)', margin, y);
    y += 6;

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, margin + contentWidth, y);
    y += 6;

    // Box 1: Empfänger & Zuwendender
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, contentWidth, 42, 2, 2, 'FD');

    const col2 = margin + 92;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(69, 18, 23);
    doc.text('EMPFÄNGER (STEUERBEGÜNSTIGTER VEREIN)', margin + 4, y + 6);
    doc.text('ZUWENDENDER / EINZAHLER', col2, y + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(cfg.ASSOCIATION_NAME, margin + 4, y + 12);
    doc.text(String(data.donorName || '').trim(), col2, y + 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(51, 65, 85);
    doc.text(`c/o Kita Weserwichtel`, margin + 4, y + 16.5);
    doc.text(cfg.ASSOCIATION_ADDRESS, margin + 4, y + 20.8);
    doc.text(`${cfg.REGISTER_COURT}, ${cfg.REGISTER_NUMBER}`, margin + 4, y + 25.1);
    doc.text(`Bank: ${cfg.BANK_NAME}`, margin + 4, y + 31.2);
    doc.text(`IBAN: ${cfg.BANK_IBAN}`, margin + 4, y + 35.5);

    doc.text(String(data.donorStreet || '–').trim(), col2, y + 16.5);
    doc.text(String(data.donorCity || '–').trim(), col2, y + 20.8);
    if (data.donorEmail) {
      doc.text(`E-Mail: ${String(data.donorEmail).trim()}`, col2, y + 25.1);
    }

    y += 48;

    // Box 2: Zuwendungsdaten (§ 50 Abs. 4 Nr. 2b Pflichtangabe: Spende vs. Mitgliedsbeitrag)
    doc.setFillColor(240, 253, 244);
    doc.setDrawColor(187, 247, 208);
    doc.roundedRect(margin, y, contentWidth, 28, 2, 2, 'FD');

    const isMitgliedsbeitrag = data.contributionKind === 'mitgliedsbeitrag';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(22, 101, 52);
    doc.text('ANGABEN ZUR ZUWENDUNG', margin + 4, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text('Art der Zuwendung:', margin + 4, y + 12.5);
    drawCheckbox(doc, margin + 40, y + 12.8, !isMitgliedsbeitrag, 3.1);
    doc.setFont('helvetica', !isMitgliedsbeitrag ? 'bold' : 'normal');
    doc.text('Spende (Geldzuwendung)', margin + 44.8, y + 12.5);

    drawCheckbox(doc, margin + 92, y + 12.8, isMitgliedsbeitrag, 3.1);
    doc.setFont('helvetica', isMitgliedsbeitrag ? 'bold' : 'normal');
    doc.text('Mitgliedsbeitrag', margin + 96.8, y + 12.5);

    doc.setFont('helvetica', 'bold');
    doc.text('Betrag:', margin + 4, y + 20.5);
    doc.setFontSize(10.5);
    doc.setTextColor(27, 77, 62);
    doc.text(`${formatEuroGerman(data.amount)} EUR`, margin + 22, y + 20.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(amountToGermanWords(data.amount), margin + 52, y + 20.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`Eingangsdatum: ${formatDateGerman(data.donationDate)}`, margin + contentWidth - 4, y + 20.5, { align: 'right' });

    y += 34;

    // Box 3: Amtliche Angaben zur Gemeinnützigkeit (§ 50 Abs. 4 Satz 1 Nr. 2 Buchst. b EStDV)
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.roundedRect(margin, y, contentWidth, 62, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('BESTÄTIGUNG DER GEMEINNÜTZIGKEIT & STEUERBEGÜNSTIGUNG', margin + 4, y + 7);

    const bescheidDateDe = formatDateGerman(ts.bescheidDatum);
    const finanzamtSuffix = normalizeFinanzamtSuffix(ts.finanzamt);
    const statusText = ts.bescheidTyp === 'freistellung'
      ? `Der ${cfg.ASSOCIATION_NAME} ist wegen Förderung (${ts.satzungszweck}) nach dem Freistellungsbescheid bzw. der Anlage zum Körperschaftsteuerbescheid des Finanzamtes ${finanzamtSuffix}, Steuernummer ${ts.steuernummer}, vom ${bescheidDateDe} für den letzten Veranlagungszeitraum ${ts.veranlagungszeitraum} nach § 5 Abs. 1 Nr. 9 KStG von der Körperschaftsteuer und nach § 3 Nr. 6 GewStG von der Gewerbesteuer befreit.`
      : `Beim ${cfg.ASSOCIATION_NAME} wurde die Einhaltung der satzungsmäßigen Voraussetzungen nach den §§ 51, 59, 60 und 61 AO vom Finanzamt ${finanzamtSuffix}, Steuernummer ${ts.steuernummer}, mit Bescheid vom ${bescheidDateDe} nach § 60a Abs. 1 AO gesondert festgestellt. Wir fördern nach unserer Satzung ${ts.satzungszweck}.`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    const sLines = doc.splitTextToSize(statusText, contentWidth - 8);
    doc.text(sLines, margin + 4, y + 13.5, { lineHeightFactor: 1.32 });

    const useY = y + 13.5 + sLines.length * 4.0 + 3;
    const useText = `Es wird bestätigt, dass die Zuwendung ausschließlich und unmittelbar für die vorgenannten steuerbegünstigten satzungsmäßigen Zwecke (${ts.satzungszweck}) verwendet wird. Bei dieser Zuwendung handelt es sich um eine ${isMitgliedsbeitrag ? 'Mitgliedsbeitragszahlung' : 'Spende'}.`;
    const uLines = doc.splitTextToSize(useText, contentWidth - 8);
    doc.text(uLines, margin + 4, useY, { lineHeightFactor: 1.32 });

    y += 69;

    // Box 4: Hinweis für die Steuererklärung
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(217, 119, 6);
    doc.roundedRect(margin, y, contentWidth, 34, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(120, 53, 15);
    doc.text('WICHTIGER HINWEIS FÜR IHRE EINKOMMENSTEUERERKLÄRUNG', margin + 4, y + 6.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.1);
    doc.setTextColor(120, 53, 15);
    const taxTip =
      'Für Zuwendungen (Spenden und Mitgliedsbeiträge) bis einschließlich 300,00 EUR je Einzelbetrag genügt dem Finanzamt gemäß § 50 Abs. 4 Satz 1 Nr. 2 Buchst. b EStDV dieser vereinfachte Zuwendungsnachweis in Verbindung mit Ihrem persönlichen Zahlungsbeleg (z. B. Kontoauszug, Buchungsbestätigung der Bank oder Überweisungs-/Lastschriftbeleg, aus dem Name und Kontonummer von Auftraggeber und Empfänger, Betrag und Buchungstag hervorgehen). Eine eigenhändige Unterschrift des Vereins ist hierbei gesetzlich nicht erforderlich.';
    const tipLines = doc.splitTextToSize(taxTip, contentWidth - 8);
    doc.text(tipLines, margin + 4, y + 12, { lineHeightFactor: 1.3 });

    y += 42;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Ausgestellt am ${formatDateGerman(data.issueDate)} in ${data.issuePlace || cfg.ASSOCIATION_CITY} · ${cfg.ASSOCIATION_NAME}`,
      margin,
      Math.min(y, pageHeight - 20)
    );
  }

  // ---------------------------------------------------------------------------
  // Öffentliche Hauptfunktion: PDF erzeugen & zurückgeben
  // ---------------------------------------------------------------------------
  function generateDonationReceiptPDF(payload, options) {
    const opts = Object.assign({ autoDownload: false, autoOpen: false }, options || {});
    if (typeof window.jspdf === 'undefined' || typeof window.jspdf.jsPDF === 'undefined') {
      throw new Error('Die PDF-Bibliothek jsPDF ist nicht geladen. Bitte Seite neu laden.');
    }

    const validation = validateReceiptData(payload);
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const cfg = getAssociationConfig();
    const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm
    const pageHeight = doc.internal.pageSize.getHeight(); // 297 mm
    const margin = 16;
    const contentWidth = pageWidth - margin * 2; // 178 mm

    const docType = payload.docType || 'geldzuwendung';
    const data = Object.assign({}, payload, {
      amount: validation.totalAmount,
      taxSettings: Object.assign({}, DEFAULT_TAX_SETTINGS, payload.taxSettings || {})
    });

    if (docType === 'sachzuwendung') {
      renderSachzuwendung(doc, data, cfg, margin, contentWidth, pageHeight);
    } else if (docType === 'sammelbestaetigung') {
      renderSammelbestaetigung(doc, data, cfg, margin, contentWidth, pageHeight);
    } else if (docType === 'vereinfacht') {
      renderVereinfacht(doc, data, cfg, margin, contentWidth, pageHeight);
    } else {
      renderGeldzuwendung(doc, data, cfg, margin, contentWidth, pageHeight);
    }

    const issueDateIso = (data.issueDate && /^\d{4}-\d{2}-\d{2}/.test(data.issueDate))
      ? data.issueDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const safeDonor = sanitizeFilename(data.donorName || 'Spender');
    const safeNo = sanitizeFilename(data.receiptNumber || 'ZB');
    const suffix = docType === 'vereinfacht' ? 'Vereinfachter_Nachweis' : 'Spendenbescheinigung';
    const fileName = `${issueDateIso}_${safeNo}_${safeDonor}_${suffix}.pdf`;

    const blob = doc.output('blob');
    const dataUri = doc.output('datauristring');
    const base64 = dataUri.indexOf(',') !== -1 ? dataUri.split(',')[1] : '';

    if (opts.autoDownload) {
      doc.save(fileName);
    }
    if (opts.autoOpen) {
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
    }

    return {
      doc: doc,
      fileName: fileName,
      blob: blob,
      base64: base64,
      receiptNumber: data.receiptNumber || '',
      totalAmount: validation.totalAmount,
      amountInWords: amountToGermanWords(validation.totalAmount),
      warnings: validation.warnings
    };
  }

  const api = {
    DEFAULT_TAX_SETTINGS: DEFAULT_TAX_SETTINGS,
    amountToGermanWords: amountToGermanWords,
    checkBescheidValidity: checkBescheidValidity,
    validateReceiptData: validateReceiptData,
    generateDonationReceiptPDF: generateDonationReceiptPDF,
    formatDateGerman: formatDateGerman,
    formatEuroGerman: formatEuroGerman
  };

  if (typeof window !== 'undefined') {
    window.DonationReceiptPDF = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
