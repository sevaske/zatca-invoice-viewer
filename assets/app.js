(() => {
  'use strict';

  // ======================================================================
  // XML helpers
  // ======================================================================

  const NS = {
    cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
    cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
    ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
    ds: 'http://www.w3.org/2000/09/xmldsig#',
    xades: 'http://uri.etsi.org/01903/v1.3.2#',
  };

  /** Direct children of `el` matching a qualified name like "cbc:ID". */
  function kids(el, qname) {
    if (!el) return [];
    const [prefix, local] = qname.split(':');
    const ns = NS[prefix];
    return Array.from(el.children).filter(c => c.localName === local && c.namespaceURI === ns);
  }

  /** First element at a child path like "cac:Party/cbc:Name". */
  function q(el, path) {
    let cur = el;
    for (const part of path.split('/')) {
      cur = kids(cur, part)[0];
      if (!cur) return null;
    }
    return cur;
  }

  /** All elements matching the last step of a path. */
  function qa(el, path) {
    const parts = path.split('/');
    const last = parts.pop();
    const parent = parts.length ? q(el, parts.join('/')) : el;
    return kids(parent, last);
  }

  /** Trimmed text at a path ('' when missing). */
  function t(el, path) {
    const n = path ? q(el, path) : el;
    return n ? n.textContent.trim() : '';
  }

  /** Amount with its currency: {v, raw, cur} or null. */
  function amt(el, path) {
    const n = path ? q(el, path) : el;
    if (!n) return null;
    const raw = n.textContent.trim();
    if (raw === '') return null;
    const v = Number(raw);
    return { v: Number.isFinite(v) ? v : null, raw, cur: n.getAttribute('currencyID') || '' };
  }

  function deep(doc, ns, local) {
    const n = doc.getElementsByTagNameNS(NS[ns], local)[0];
    return n ? n.textContent.trim() : '';
  }

  function b64ToBytes(b64) {
    const bin = atob(b64.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let s = '';
    bytes.forEach(b => { s += String.fromCharCode(b); });
    return btoa(s);
  }

  const utf8 = bytes => new TextDecoder('utf-8').decode(bytes);

  // ======================================================================
  // Code lists
  // ======================================================================

  const TYPE_NAMES = {
    '388': 'Tax Invoice',
    '381': 'Credit Note',
    '383': 'Debit Note',
    '386': 'Prepayment Invoice',
  };

  const SUBTYPE_FLAGS = [
    [2, 'Third-party invoice'],
    [3, 'Nominal supply'],
    [4, 'Export'],
    [5, 'Summary invoice'],
    [6, 'Self-billed'],
  ];

  const TAX_CATEGORIES = {
    S: 'Standard rate',
    Z: 'Zero rated',
    E: 'Exempt',
    O: 'Out of scope',
  };

  const PAYMENT_MEANS = {
    '1': 'Not defined',
    '10': 'Cash',
    '30': 'Credit transfer',
    '31': 'Debit transfer',
    '42': 'Payment to bank account',
    '48': 'Bank card',
    '49': 'Direct debit',
    '57': 'Standing agreement',
    '58': 'SEPA credit transfer',
    '59': 'SEPA direct debit',
    '68': 'Online payment service',
    '97': 'Clearing between partners',
    'ZZZ': 'Mutually defined',
  };

  const PARTY_ID_SCHEMES = {
    CRN: 'Commercial registration',
    MOM: 'MOMRA license',
    MLS: 'MHRSD license',
    '700': '700 number',
    SAG: 'MISA license',
    OTH: 'Other ID',
    TIN: 'Tax ID',
    NAT: 'National ID',
    IQA: 'Iqama',
    GCC: 'GCC ID',
    PAS: 'Passport',
  };

  const UNITS = {
    PCE: 'pcs', EA: 'each', C62: 'unit', H87: 'pcs', XPP: 'pcs', SET: 'set', PR: 'pair', BX: 'box',
    KGM: 'kg', GRM: 'g', TNE: 't', LTR: 'L', MLT: 'ml', MTR: 'm', MTK: 'm²', MTQ: 'm³', KMT: 'km',
    HUR: 'hr', MIN: 'min', DAY: 'day', WEE: 'week', MON: 'month', ANN: 'year', KWH: 'kWh',
  };

  const QR_TAGS = {
    1: 'Seller name',
    2: 'VAT number',
    3: 'Timestamp',
    4: 'Total with VAT',
    5: 'VAT total',
    6: 'Invoice hash',
    7: 'ECDSA signature',
    8: 'Public key',
    9: 'Certificate signature',
  };

  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { /* old browser */ }
  const countryName = code => {
    if (!code) return '';
    try { return (regionNames && regionNames.of(code.toUpperCase())) || code; } catch (e) { return code; }
  };

  // ======================================================================
  // Parsing
  // ======================================================================

  function parseParty(p) {
    if (!p) return null;
    const a = q(p, 'cac:PostalAddress');
    return {
      name: t(p, 'cac:PartyLegalEntity/cbc:RegistrationName') || t(p, 'cac:PartyName/cbc:Name'),
      vat: t(p, 'cac:PartyTaxScheme/cbc:CompanyID'),
      ids: qa(p, 'cac:PartyIdentification').map(pi => {
        const id = q(pi, 'cbc:ID');
        return { scheme: id ? id.getAttribute('schemeID') || '' : '', value: t(id) };
      }).filter(x => x.value),
      address: a ? {
        street: t(a, 'cbc:StreetName'),
        additional: t(a, 'cbc:AdditionalStreetName'),
        building: t(a, 'cbc:BuildingNumber'),
        plot: t(a, 'cbc:PlotIdentification'),
        district: t(a, 'cbc:CitySubdivisionName'),
        city: t(a, 'cbc:CityName'),
        postal: t(a, 'cbc:PostalZone'),
        region: t(a, 'cbc:CountrySubentity'),
        country: t(a, 'cac:Country/cbc:IdentificationCode'),
      } : null,
      contact: {
        name: t(p, 'cac:Contact/cbc:Name'),
        phone: t(p, 'cac:Contact/cbc:Telephone'),
        email: t(p, 'cac:Contact/cbc:ElectronicMail'),
      },
    };
  }

  function parseAllowanceCharge(ac) {
    return {
      charge: t(ac, 'cbc:ChargeIndicator') === 'true',
      reason: t(ac, 'cbc:AllowanceChargeReason'),
      code: t(ac, 'cbc:AllowanceChargeReasonCode'),
      amount: amt(ac, 'cbc:Amount'),
      base: amt(ac, 'cbc:BaseAmount'),
      percent: t(ac, 'cbc:MultiplierFactorNumeric'),
      taxCat: t(ac, 'cac:TaxCategory/cbc:ID'),
      taxPct: t(ac, 'cac:TaxCategory/cbc:Percent'),
    };
  }

  function parseTaxCategory(c) {
    return {
      id: t(c, 'cbc:ID'),
      pct: t(c, 'cbc:Percent'),
      exemptionCode: t(c, 'cbc:TaxExemptionReasonCode'),
      exemption: t(c, 'cbc:TaxExemptionReason'),
    };
  }

  function parseLine(line, qtyTag) {
    const item = q(line, 'cac:Item');
    const cat = q(item, 'cac:ClassifiedTaxCategory');
    const docRef = q(line, 'cac:DocumentReference');
    const lineTax = q(line, 'cac:TaxTotal');
    const qtyEl = q(line, qtyTag);
    return {
      id: t(line, 'cbc:ID'),
      name: t(item, 'cbc:Name'),
      description: t(item, 'cbc:Description'),
      sellersId: t(item, 'cac:SellersItemIdentification/cbc:ID'),
      buyersId: t(item, 'cac:BuyersItemIdentification/cbc:ID'),
      standardId: t(item, 'cac:StandardItemIdentification/cbc:ID'),
      note: t(line, 'cbc:Note'),
      qty: qtyEl ? amt(qtyEl) : null,
      unit: qtyEl ? qtyEl.getAttribute('unitCode') || '' : '',
      price: amt(line, 'cac:Price/cbc:PriceAmount'),
      baseQty: amt(line, 'cac:Price/cbc:BaseQuantity'),
      priceDiscount: amt(line, 'cac:Price/cac:AllowanceCharge/cbc:Amount'),
      grossPrice: amt(line, 'cac:Price/cac:AllowanceCharge/cbc:BaseAmount'),
      allowances: qa(line, 'cac:AllowanceCharge').map(parseAllowanceCharge),
      net: amt(line, 'cbc:LineExtensionAmount'),
      vat: amt(lineTax, 'cbc:TaxAmount'),
      total: amt(lineTax, 'cbc:RoundingAmount'),
      cat: cat ? parseTaxCategory(cat) : { id: '', pct: '' },
      prepayment: docRef ? {
        id: t(docRef, 'cbc:ID'),
        uuid: t(docRef, 'cbc:UUID'),
        date: t(docRef, 'cbc:IssueDate'),
        time: t(docRef, 'cbc:IssueTime'),
        type: t(docRef, 'cbc:DocumentTypeCode'),
        taxable: amt(lineTax, 'cac:TaxSubtotal/cbc:TaxableAmount'),
        vat: amt(lineTax, 'cac:TaxSubtotal/cbc:TaxAmount'),
      } : null,
    };
  }

  function additionalRef(root, id) {
    return qa(root, 'cac:AdditionalDocumentReference').find(r => t(r, 'cbc:ID') === id) || null;
  }

  function parseInvoice(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const perr = doc.getElementsByTagName('parsererror')[0];
    if (perr) {
      const msg = perr.textContent.replace(/\s+/g, ' ').trim().slice(0, 240);
      throw new Error('The file is not well-formed XML. ' + msg);
    }
    const root = doc.documentElement;
    if (!['Invoice', 'CreditNote', 'DebitNote'].includes(root.localName)) {
      throw new Error(`Expected a UBL <Invoice> document, but the root element is <${root.localName}>.`);
    }

    const typeEl = q(root, 'cbc:InvoiceTypeCode') || q(root, 'cbc:CreditNoteTypeCode');
    const typeCode = t(typeEl) || (root.localName === 'CreditNote' ? '381' : root.localName === 'DebitNote' ? '383' : '');
    const subtype = typeEl ? typeEl.getAttribute('name') || '' : '';

    const docCur = t(root, 'cbc:DocumentCurrencyCode');
    const taxCur = t(root, 'cbc:TaxCurrencyCode');

    // Lines (Invoice, or plain UBL CreditNote/DebitNote)
    let lines = qa(root, 'cac:InvoiceLine').map(l => parseLine(l, 'cbc:InvoicedQuantity'));
    if (!lines.length) lines = qa(root, 'cac:CreditNoteLine').map(l => parseLine(l, 'cbc:CreditedQuantity'));
    if (!lines.length) lines = qa(root, 'cac:DebitNoteLine').map(l => parseLine(l, 'cbc:DebitedQuantity'));

    // Tax totals: one in the document currency (with breakdown), and one in the tax currency.
    const taxTotals = qa(root, 'cac:TaxTotal').map(tt => ({
      amount: amt(tt, 'cbc:TaxAmount'),
      subtotals: qa(tt, 'cac:TaxSubtotal').map(st => ({
        taxable: amt(st, 'cbc:TaxableAmount'),
        vat: amt(st, 'cbc:TaxAmount'),
        cat: parseTaxCategory(q(st, 'cac:TaxCategory')),
      })),
    }));
    const inDocCur = taxTotals.filter(x => x.amount && (!x.amount.cur || x.amount.cur === docCur));
    const docTax = inDocCur.find(x => x.subtotals.length) || inDocCur[0] || taxTotals[0] || null;
    const taxCurTax = taxCur && taxCur !== docCur
      ? taxTotals.find(x => x.amount && x.amount.cur === taxCur) || null
      : null;

    const lmt = q(root, 'cac:LegalMonetaryTotal');
    const qrRef = additionalRef(root, 'QR');
    const pihRef = additionalRef(root, 'PIH');
    const icvRef = additionalRef(root, 'ICV');

    return {
      rootName: root.localName,
      profile: t(root, 'cbc:ProfileID'),
      id: t(root, 'cbc:ID'),
      uuid: t(root, 'cbc:UUID'),
      issueDate: t(root, 'cbc:IssueDate'),
      issueTime: t(root, 'cbc:IssueTime'),
      typeCode,
      subtype,
      docCur,
      taxCur,
      notes: qa(root, 'cbc:Note').map(n => n.textContent.trim()).filter(Boolean),
      icv: icvRef ? t(icvRef, 'cbc:UUID') : '',
      pih: pihRef ? t(pihRef, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject') : '',
      qr: qrRef ? t(qrRef, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject') : '',
      billingRefs: qa(root, 'cac:BillingReference').map(br => ({
        id: t(br, 'cac:InvoiceDocumentReference/cbc:ID'),
        date: t(br, 'cac:InvoiceDocumentReference/cbc:IssueDate'),
      })).filter(x => x.id),
      orderRef: t(root, 'cac:OrderReference/cbc:ID'),
      contractRef: t(root, 'cac:ContractDocumentReference/cbc:ID'),
      period: {
        start: t(root, 'cac:InvoicePeriod/cbc:StartDate'),
        end: t(root, 'cac:InvoicePeriod/cbc:EndDate'),
      },
      delivery: {
        actual: t(root, 'cac:Delivery/cbc:ActualDeliveryDate'),
        latest: t(root, 'cac:Delivery/cbc:LatestDeliveryDate'),
      },
      payment: qa(root, 'cac:PaymentMeans').map(pm => ({
        code: t(pm, 'cbc:PaymentMeansCode'),
        note: qa(pm, 'cbc:InstructionNote').map(n => n.textContent.trim()).filter(Boolean).join(' · '),
        account: t(pm, 'cac:PayeeFinancialAccount/cbc:ID'),
      })),
      paymentTerms: t(root, 'cac:PaymentTerms/cbc:Note'),
      seller: parseParty(q(root, 'cac:AccountingSupplierParty/cac:Party')),
      buyer: parseParty(q(root, 'cac:AccountingCustomerParty/cac:Party')),
      allowances: qa(root, 'cac:AllowanceCharge').map(parseAllowanceCharge),
      docTax,
      taxCurTax,
      totals: {
        lines: amt(lmt, 'cbc:LineExtensionAmount'),
        taxExclusive: amt(lmt, 'cbc:TaxExclusiveAmount'),
        taxInclusive: amt(lmt, 'cbc:TaxInclusiveAmount'),
        allowances: amt(lmt, 'cbc:AllowanceTotalAmount'),
        charges: amt(lmt, 'cbc:ChargeTotalAmount'),
        prepaid: amt(lmt, 'cbc:PrepaidAmount'),
        rounding: amt(lmt, 'cbc:PayableRoundingAmount'),
        payable: amt(lmt, 'cbc:PayableAmount'),
      },
      lines,
      signature: {
        time: deep(doc, 'xades', 'SigningTime'),
        issuer: deep(doc, 'ds', 'X509IssuerName'),
        serial: deep(doc, 'ds', 'X509SerialNumber'),
        value: deep(doc, 'ds', 'SignatureValue'),
        invoiceHash: (() => {
          const ref = Array.from(doc.getElementsByTagNameNS(NS.ds, 'Reference')).find(r => r.getAttribute('Id') === 'invoiceSignedData');
          const dv = ref && ref.getElementsByTagNameNS(NS.ds, 'DigestValue')[0];
          return dv ? dv.textContent.trim() : '';
        })(),
      },
    };
  }

  function decodeQr(b64) {
    if (!b64) return null;
    let bytes;
    try { bytes = b64ToBytes(b64); } catch (e) { return { error: 'The QR value is not valid base64.' }; }
    const fields = [];
    let i = 0;
    while (i + 2 <= bytes.length) {
      const tag = bytes[i];
      const len = bytes[i + 1];
      const val = bytes.slice(i + 2, i + 2 + len);
      if (val.length < len) break;
      const binary = tag === 8 || tag === 9;
      fields.push({ tag, label: QR_TAGS[tag] || `Tag ${tag}`, value: binary ? bytesToB64(val) : utf8(val), binary });
      i += 2 + len;
    }
    if (!fields.length) return { error: 'Could not read any TLV fields from the QR value.' };
    const get = tag => (fields.find(f => f.tag === tag) || {}).value || '';
    return { fields, get, phase: fields.some(f => f.tag >= 6) ? 2 : 1 };
  }

  // ======================================================================
  // Arithmetic checks
  // ======================================================================

  const round2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  const close = (a, b, tol = 0.01) => Math.abs(a - b) <= tol + 1e-9;
  const has = a => a && a.v != null;

  function runChecks(inv) {
    const out = [];
    const add = (ok, title, detail) => out.push({ ok, title, detail });
    const T = inv.totals;
    const fmt = v => fmtNum(round2(v), null);

    // Lines
    const lineIssues = [];
    inv.lines.forEach(l => {
      if (has(l.qty) && has(l.price) && has(l.net)) {
        const base = has(l.baseQty) && l.baseQty.v ? l.baseQty.v : 1;
        let expected = l.qty.v * l.price.v / base;
        l.allowances.forEach(a => { if (has(a.amount)) expected += a.charge ? a.amount.v : -a.amount.v; });
        if (!close(expected, l.net.v)) lineIssues.push(`line ${l.id}: quantity × price = ${fmt(expected)}, but the net amount is ${l.net.raw}`);
      }
      if (has(l.net) && has(l.vat) && l.cat.pct !== '') {
        const expected = round2(l.net.v * Number(l.cat.pct) / 100);
        if (!close(expected, l.vat.v)) lineIssues.push(`line ${l.id}: VAT should be ${fmt(expected)} (${l.cat.pct}% of ${l.net.raw}), but it is ${l.vat.raw}`);
      }
      if (has(l.net) && has(l.vat) && has(l.total) && !close(l.net.v + l.vat.v, l.total.v)) {
        lineIssues.push(`line ${l.id}: net + VAT = ${fmt(l.net.v + l.vat.v)}, but the line total is ${l.total.raw}`);
      }
    });
    if (inv.lines.length) {
      add(!lineIssues.length,
        lineIssues.length ? 'Some line items do not add up' : (inv.lines.length > 1 ? `All ${inv.lines.length} line items add up` : 'The line item adds up'),
        lineIssues.length ? lineIssues.join('; ') : 'Quantity × price, VAT and line totals are consistent.');
    }

    // Sum of lines
    if (has(T.lines)) {
      const sum = inv.lines.reduce((s, l) => s + (has(l.net) ? l.net.v : 0), 0);
      add(close(sum, T.lines.v), 'Sum of line net amounts', `${fmt(sum)} vs. lines total ${T.lines.raw}`);
    }

    // Document allowances / charges
    const docAllow = inv.allowances.filter(a => !a.charge).reduce((s, a) => s + (has(a.amount) ? a.amount.v : 0), 0);
    const docCharge = inv.allowances.filter(a => a.charge).reduce((s, a) => s + (has(a.amount) ? a.amount.v : 0), 0);
    if (has(T.allowances) || docAllow) {
      const declared = has(T.allowances) ? T.allowances.v : 0;
      add(close(docAllow, declared), 'Document discounts match the allowance total', `${fmt(docAllow)} vs. ${has(T.allowances) ? T.allowances.raw : '0 (not stated)'}`);
    }
    if (has(T.charges) || docCharge) {
      const declared = has(T.charges) ? T.charges.v : 0;
      add(close(docCharge, declared), 'Document charges match the charge total', `${fmt(docCharge)} vs. ${has(T.charges) ? T.charges.raw : '0 (not stated)'}`);
    }

    // Tax exclusive
    if (has(T.lines) && has(T.taxExclusive)) {
      const expected = T.lines.v - (has(T.allowances) ? T.allowances.v : 0) + (has(T.charges) ? T.charges.v : 0);
      add(close(expected, T.taxExclusive.v), 'Total excluding VAT', `lines − discounts + charges = ${fmt(expected)} vs. ${T.taxExclusive.raw}`);
    }

    // VAT breakdown
    const tax = inv.docTax;
    if (tax && tax.subtotals.length) {
      const issues = [];
      tax.subtotals.forEach(st => {
        if (has(st.taxable) && has(st.vat) && st.cat.pct !== '') {
          const expected = round2(st.taxable.v * Number(st.cat.pct) / 100);
          if (!close(expected, st.vat.v)) issues.push(`${st.cat.id} ${st.cat.pct}%: expected ${fmt(expected)}, found ${st.vat.raw}`);
        }
      });
      add(!issues.length, 'VAT breakdown rates', issues.length ? issues.join('; ') : 'Each category\'s VAT equals its taxable amount × rate.');
      if (has(tax.amount)) {
        const sum = tax.subtotals.reduce((s, st) => s + (has(st.vat) ? st.vat.v : 0), 0);
        add(close(sum, tax.amount.v), 'VAT breakdown adds up to the VAT total', `${fmt(sum)} vs. ${tax.amount.raw}`);
      }
      if (has(T.taxExclusive)) {
        const sum = tax.subtotals.reduce((s, st) => s + (has(st.taxable) ? st.taxable.v : 0), 0);
        add(close(sum, T.taxExclusive.v), 'Taxable amounts add up to the total excluding VAT', `${fmt(sum)} vs. ${T.taxExclusive.raw}`);
      }
    }

    // Tax inclusive
    if (has(T.taxExclusive) && has(T.taxInclusive) && tax && has(tax.amount)) {
      const expected = T.taxExclusive.v + tax.amount.v;
      add(close(expected, T.taxInclusive.v), 'Total including VAT', `${T.taxExclusive.raw} + ${tax.amount.raw} = ${fmt(expected)} vs. ${T.taxInclusive.raw}`);
    }

    // Payable
    if (has(T.taxInclusive) && has(T.payable)) {
      const expected = T.taxInclusive.v - (has(T.prepaid) ? T.prepaid.v : 0) + (has(T.rounding) ? T.rounding.v : 0);
      add(close(expected, T.payable.v), 'Amount due', `total incl. VAT − prepaid + rounding = ${fmt(expected)} vs. ${T.payable.raw}`);
    }

    // QR consistency
    const qr = decodeQr(inv.qr);
    if (qr && !qr.error) {
      const issues = [];
      const seller = qr.get(1), vat = qr.get(2), total = qr.get(4), vatTotal = qr.get(5), ts = qr.get(3);
      if (inv.seller && seller && seller.trim() !== inv.seller.name.trim()) issues.push('seller name differs');
      if (inv.seller && vat && vat !== inv.seller.vat) issues.push(`VAT number ${vat} ≠ ${inv.seller.vat}`);
      // With prepayments, ZATCA's own samples put the payable amount in the QR instead of the VAT-inclusive total.
      const totalCandidates = [T.taxInclusive, T.payable].filter(has);
      if (total && totalCandidates.length && !totalCandidates.some(a => close(Number(total), a.v))) {
        issues.push(`total ${total} ≠ ${totalCandidates.map(a => a.raw).join(' / ')}`);
      }
      const vatCandidates = [tax && tax.amount, inv.taxCurTax && inv.taxCurTax.amount].filter(has).map(a => a.v);
      if (vatTotal && vatCandidates.length && !vatCandidates.some(v => close(Number(vatTotal), v))) issues.push(`VAT ${vatTotal} ≠ ${vatCandidates.join(' / ')}`);
      if (ts && inv.issueDate && !ts.startsWith(inv.issueDate)) issues.push(`timestamp ${ts} is not on ${inv.issueDate}`);
      if (qr.get(6) && inv.signature.invoiceHash && qr.get(6) !== inv.signature.invoiceHash) issues.push('invoice hash differs from the signature digest');
      add(!issues.length, 'QR code matches the invoice', issues.length ? issues.join('; ') : 'Seller, VAT number, totals, date and hash agree with the XML.');
    }

    return out;
  }

  // ======================================================================
  // Formatting
  // ======================================================================

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function decimalsOf(raw) {
    const m = String(raw).match(/\.(\d+)/);
    return m ? m[1].replace(/0+$/, '').length : 0;
  }

  function fmtNum(v, raw, minDigits = 2) {
    if (v == null) return '—';
    const max = Math.min(Math.max(minDigits, raw != null ? decimalsOf(raw) : 2), 8);
    return v.toLocaleString('en-US', { minimumFractionDigits: minDigits, maximumFractionDigits: max });
  }

  function money(a, opts = {}) {
    if (!a || a.v == null) return '<span class="muted">—</span>';
    const v = opts.negate ? -a.v : a.v;
    const sign = v < 0 ? '−' : '';
    const cur = opts.cur !== false && a.cur ? ` <span class="cur">${esc(a.cur)}</span>` : '';
    return `<span class="num">${sign}${esc(fmtNum(Math.abs(v), a.raw))}</span>${cur}`;
  }

  function qty(a) {
    if (!a || a.v == null) return '—';
    return fmtNum(a.v, a.raw, 0);
  }

  function fmtDate(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return esc(d);
    const [y, m, day] = d.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, day));
    return esc(dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  }

  function fmtPct(p) {
    if (p === '' || p == null) return '';
    const n = Number(p);
    return Number.isFinite(n) ? `${n}%` : esc(p);
  }

  /** Bilingual "Arabic | English" values → main + secondary line. */
  function bilingual(s) {
    if (!s) return '';
    const parts = s.split('|').map(x => x.trim()).filter(Boolean);
    if (parts.length === 2) {
      const isAr = x => /[\u0600-\u06FF]/.test(x);
      const [a, b] = isAr(parts[0]) && !isAr(parts[1]) ? [parts[1], parts[0]] : parts;
      return `<span dir="auto">${esc(a)}</span><span class="alt" dir="auto">${esc(b)}</span>`;
    }
    return `<span dir="auto">${esc(s)}</span>`;
  }

  function docTitle(inv) {
    const simplified = inv.subtype.startsWith('02');
    const base = TYPE_NAMES[inv.typeCode] || `Document type ${inv.typeCode || '?'}`;
    if (!simplified) return base;
    return inv.typeCode === '388' ? 'Simplified Tax Invoice' : `Simplified ${base}`;
  }

  // ======================================================================
  // Rendering
  // ======================================================================

  function renderHeader(inv, checks) {
    const badges = [];
    if (inv.subtype.startsWith('01')) badges.push('<span class="badge accent">Standard · B2B</span>');
    else if (inv.subtype.startsWith('02')) badges.push('<span class="badge accent">Simplified · B2C</span>');
    SUBTYPE_FLAGS.forEach(([i, label]) => { if (inv.subtype[i] === '1') badges.push(`<span class="badge">${label}</span>`); });
    if (inv.profile) badges.push(`<span class="badge">${esc(inv.profile)}</span>`);
    const failed = checks.filter(c => !c.ok).length;
    if (checks.length) {
      badges.push(failed
        ? `<span class="badge warn">${failed} check${failed > 1 ? 's' : ''} need attention</span>`
        : '<span class="badge ok">Totals check out</span>');
    }

    const facts = [];
    const fact = (k, v) => { if (v) facts.push(`<div class="fact"><div class="k">${k}</div><div class="v">${v}</div></div>`); };
    fact('Issue date', inv.issueDate ? `${fmtDate(inv.issueDate)}${inv.issueTime ? ` <span class="muted">${esc(inv.issueTime)}</span>` : ''}` : '');
    fact('Supply date', inv.delivery.actual ? fmtDate(inv.delivery.actual) : '');
    fact('Supply end date', inv.delivery.latest ? fmtDate(inv.delivery.latest) : '');
    fact('Billing period', inv.period.start ? `${fmtDate(inv.period.start)} – ${fmtDate(inv.period.end)}` : '');
    fact('Currency', inv.docCur ? esc(inv.docCur) + (inv.taxCur && inv.taxCur !== inv.docCur ? ` <span class="muted">(VAT in ${esc(inv.taxCur)})</span>` : '') : '');
    fact('Payment', inv.payment.map(p => esc(PAYMENT_MEANS[p.code] || `Code ${p.code}`)).join(', '));
    fact('Bank account', inv.payment.map(p => p.account).filter(Boolean).map(esc).join(', '));
    fact(inv.billingRefs.length > 1 ? 'Original invoices' : 'Original invoice',
      inv.billingRefs.map(b => esc(b.id) + (b.date ? ` <span class="muted">${fmtDate(b.date)}</span>` : '')).join(', '));
    fact('Purchase order', esc(inv.orderRef));
    fact('Contract', esc(inv.contractRef));
    fact('Invoice counter (ICV)', esc(inv.icv));

    const reason = inv.payment.map(p => p.note).filter(Boolean);
    const notes = [];
    if (reason.length) notes.push(`<div class="note-box"><div class="k">${inv.typeCode === '381' || inv.typeCode === '383' ? 'Reason for issuing' : 'Payment instructions'}</div><div dir="auto">${reason.map(esc).join('<br>')}</div></div>`);
    if (inv.paymentTerms) notes.push(`<div class="note-box"><div class="k">Payment terms</div><div dir="auto">${esc(inv.paymentTerms)}</div></div>`);
    if (inv.notes.length) notes.push(`<div class="note-box"><div class="k">Notes</div><div dir="auto">${inv.notes.map(esc).join('<br>')}</div></div>`);

    const due = inv.totals.payable;
    const dueLabel = inv.typeCode === '381' ? 'Credit total' : 'Amount due';
    return `
      <section class="card">
        <div class="doc-head">
          <div>
            <div class="badges">${badges.join('')}</div>
            <h1 class="doc-title">${esc(docTitle(inv))} <span class="doc-no">${esc(inv.id ? '#' + inv.id : '')}</span></h1>
            <p class="doc-sub mono">${esc(inv.uuid)}</p>
          </div>
          ${due ? `<div class="head-amount"><div class="label">${dueLabel}</div><div class="value">${money(due)}</div></div>` : ''}
        </div>
        <div class="facts">${facts.join('')}</div>
        ${notes.join('')}
      </section>`;
  }

  function renderParty(title, p) {
    const empty = !p || (!p.name && !p.vat && !p.ids.length && !(p.address && (p.address.street || p.address.city)));
    if (empty) {
      return `<section class="card party"><h2>${title}</h2><p class="muted">Not specified. Simplified (B2C) invoices may omit buyer details.</p></section>`;
    }
    const a = p.address || {};
    const addr = [
      [a.building, a.street].filter(Boolean).join(' '),
      a.additional,
      a.district,
      [a.city, a.postal].filter(Boolean).join(' '),
      a.region,
      a.plot ? `Plot ${a.plot}` : '',
      countryName(a.country),
    ].filter(Boolean);
    const rows = [];
    if (p.vat) rows.push(`<dt>VAT number</dt><dd class="num">${esc(p.vat)}</dd>`);
    p.ids.forEach(id => rows.push(`<dt>${esc(PARTY_ID_SCHEMES[id.scheme] || id.scheme || 'ID')}</dt><dd class="num">${esc(id.value)}</dd>`));
    if (p.contact.name) rows.push(`<dt>Contact</dt><dd dir="auto">${esc(p.contact.name)}</dd>`);
    if (p.contact.phone) rows.push(`<dt>Phone</dt><dd>${esc(p.contact.phone)}</dd>`);
    if (p.contact.email) rows.push(`<dt>Email</dt><dd>${esc(p.contact.email)}</dd>`);
    return `
      <section class="card party">
        <h2>${title}</h2>
        <p class="name">${bilingual(p.name) || '<span class="muted">No name</span>'}</p>
        ${addr.length ? `<p class="addr">${addr.map(x => `<span dir="auto">${esc(x)}</span>`).join('<br>')}</p>` : ''}
        ${rows.length ? `<dl class="kv">${rows.join('')}</dl>` : ''}
      </section>`;
  }

  function renderLines(inv) {
    if (!inv.lines.length) return '';
    const showDiscount = inv.lines.some(l => has(l.priceDiscount) && l.priceDiscount.v || l.allowances.some(a => has(a.amount) && a.amount.v));
    const rows = inv.lines.map(l => {
      const subs = [];
      if (l.description) subs.push(`<div class="item-sub" dir="auto">${esc(l.description)}</div>`);
      const ids = [l.sellersId && `SKU ${esc(l.sellersId)}`, l.buyersId && `Buyer ref ${esc(l.buyersId)}`, l.standardId && `GTIN ${esc(l.standardId)}`].filter(Boolean);
      if (ids.length) subs.push(`<div class="item-sub">${ids.join(' · ')}</div>`);
      if (l.note) subs.push(`<div class="item-sub" dir="auto">${esc(l.note)}</div>`);
      if (l.prepayment) {
        const p = l.prepayment;
        subs.push(`<div class="item-sub"><span class="badge warn">Prepayment adjustment</span> advance invoice ${esc(p.id)}${p.date ? `, ${fmtDate(p.date)}` : ''}</div>`);
        if (has(p.taxable)) subs.push(`<div class="item-sub">Deducted: ${money(p.taxable)} + VAT ${money(p.vat)}</div>`);
      }
      if (l.cat.exemption || l.cat.exemptionCode) {
        subs.push(`<div class="item-sub" dir="auto">${esc(l.cat.exemptionCode)}${l.cat.exemption ? ' — ' + esc(l.cat.exemption) : ''}</div>`);
      }

      let discount = '';
      if (showDiscount) {
        const parts = [];
        if (has(l.priceDiscount) && l.priceDiscount.v) parts.push(`<div>${money(l.priceDiscount, { negate: true, cur: false })} <span class="muted">/ unit</span></div>`);
        l.allowances.filter(a => has(a.amount) && a.amount.v).forEach(a => {
          parts.push(`<div class="${a.charge ? 'pos' : 'neg'}">${money(a.amount, { negate: !a.charge, cur: false })}${a.reason ? ` <span class="muted" dir="auto">${esc(a.reason)}</span>` : ''}</div>`);
        });
        discount = `<td class="r">${parts.join('') || '<span class="muted">—</span>'}</td>`;
      }

      const price = `${has(l.grossPrice) && l.grossPrice.v !== (l.price && l.price.v) ? `<div class="strike">${money(l.grossPrice, { cur: false })}</div>` : ''}${money(l.price, { cur: false })}${has(l.baseQty) && l.baseQty.v !== 1 ? ` <span class="muted">per ${qty(l.baseQty)}</span>` : ''}`;
      const unit = l.unit ? ` <span class="muted" title="${esc(l.unit)}">${esc(UNITS[l.unit] || l.unit)}</span>` : '';
      const catTitle = TAX_CATEGORIES[l.cat.id] || l.cat.id;
      return `
        <tr${l.prepayment ? ' class="prepay"' : ''}>
          <td class="line-no">${esc(l.id)}</td>
          <td><div class="item-name">${bilingual(l.name) || '<span class="muted">Unnamed item</span>'}</div>${subs.join('')}</td>
          <td class="r"><span class="num">${qty(l.qty)}</span>${unit}</td>
          <td class="r">${price}</td>
          ${discount}
          <td class="r">${money(l.net, { cur: false })}</td>
          <td class="r" title="${esc(catTitle)}"><span class="num">${fmtPct(l.cat.pct)}</span> <span class="badge">${esc(l.cat.id)}</span></td>
          <td class="r">${money(l.vat, { cur: false })}</td>
          <td class="r"><strong>${money(l.total, { cur: false })}</strong></td>
        </tr>`;
    }).join('');
    return `
      <section class="card">
        <h2>Line items · ${esc(inv.docCur)}</h2>
        <div class="table-wrap">
          <table class="lines">
            <thead><tr>
              <th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Unit price</th>
              ${showDiscount ? '<th class="r">Discount / charge</th>' : ''}
              <th class="r">Net amount</th><th class="r">VAT rate</th><th class="r">VAT</th><th class="r">Total</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
  }

  function renderAllowances(inv) {
    const list = inv.allowances.filter(a => has(a.amount) && a.amount.v);
    if (!list.length) return '';
    const rows = list.map(a => `
      <tr>
        <td><span class="badge ${a.charge ? 'warn' : 'ok'}">${a.charge ? 'Charge' : 'Discount'}</span></td>
        <td dir="auto">${esc(a.reason) || '<span class="muted">—</span>'}${a.code ? ` <span class="muted">(${esc(a.code)})</span>` : ''}${a.percent ? ` <span class="muted">${esc(a.percent)}%${has(a.base) ? ' of ' + money(a.base, { cur: false }) : ''}</span>` : ''}</td>
        <td class="r">${a.taxCat ? `<span class="num">${fmtPct(a.taxPct)}</span> <span class="badge">${esc(a.taxCat)}</span>` : ''}</td>
        <td class="r">${money(a.amount, { negate: !a.charge })}</td>
      </tr>`).join('');
    return `
      <section class="card">
        <h2>Document-level discounts and charges</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>Type</th><th>Reason</th><th class="r">VAT</th><th class="r">Amount</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`;
  }

  function renderVat(inv) {
    const tax = inv.docTax;
    if (!tax || !tax.subtotals.length) return '';
    const rows = tax.subtotals.map(st => `
      <tr>
        <td><span class="badge">${esc(st.cat.id)}</span> ${esc(TAX_CATEGORIES[st.cat.id] || '')}
          ${st.cat.exemption || st.cat.exemptionCode ? `<div class="item-sub" dir="auto">${esc(st.cat.exemptionCode)}${st.cat.exemption ? ' — ' + esc(st.cat.exemption) : ''}</div>` : ''}</td>
        <td class="r num">${fmtPct(st.cat.pct)}</td>
        <td class="r">${money(st.taxable)}</td>
        <td class="r">${money(st.vat)}</td>
      </tr>`).join('');
    return `
      <section class="card">
        <h2>VAT breakdown</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>Category</th><th class="r">Rate</th><th class="r">Taxable amount</th><th class="r">VAT</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`;
  }

  function renderTotals(inv) {
    const T = inv.totals;
    const tax = inv.docTax && inv.docTax.amount;
    const row = (k, v, cls = '') => `<div class="row ${cls}"><span class="k">${k}</span><span class="v">${v}</span></div>`;
    const rows = [];
    if (T.lines) rows.push(row('Line items', money(T.lines)));
    if (has(T.allowances) && T.allowances.v) rows.push(row('Discounts', money(T.allowances, { negate: true })));
    if (has(T.charges) && T.charges.v) rows.push(row('Charges', money(T.charges)));
    if (T.taxExclusive) rows.push(row('Total excl. VAT', money(T.taxExclusive), 'strong'));
    if (tax) rows.push(row('VAT', money(tax)));
    if (T.taxInclusive) rows.push(row('Total incl. VAT', money(T.taxInclusive), 'strong'));
    if (has(T.prepaid) && T.prepaid.v) rows.push(row('Prepaid', money(T.prepaid, { negate: true })));
    if (has(T.rounding) && T.rounding.v) rows.push(row('Rounding', money(T.rounding)));
    const dueLabel = inv.typeCode === '381' ? 'Credit total' : 'Amount due';
    const foot = inv.taxCurTax && inv.taxCurTax.amount
      ? `<div class="foot">VAT in ${esc(inv.taxCur)}: ${money(inv.taxCurTax.amount)}</div>` : '';
    return `
      <section class="card totals">
        <h2>Totals</h2>
        ${rows.join('')}
        ${T.payable ? `<div class="due"><span class="k">${dueLabel}</span><span class="v">${money(T.payable)}</span></div>` : ''}
        ${foot}
      </section>`;
  }

  function renderQr(inv) {
    if (!inv.qr) {
      return `<section class="card"><h2>QR code</h2><p class="muted">This document has no QR code. Standard invoices get theirs from ZATCA during clearance.</p></section>`;
    }
    const qr = decodeQr(inv.qr);
    let svg = '';
    try { svg = window.QR.toSvg(inv.qr); } catch (e) { svg = `<p class="muted">${esc(e.message)}</p>`; }
    let fields = '';
    if (qr.error) {
      fields = `<p class="muted">${esc(qr.error)}</p>`;
    } else {
      fields = '<dl class="kv">' + qr.fields.map(f => {
        let v = f.value;
        if (f.tag === 1) v = bilingual(v);
        else if (f.tag === 4 || f.tag === 5) v = `<span class="num">${esc(v)}</span>`;
        else if (f.tag >= 6) v = `<span class="mono" title="${esc(f.value)}">${esc(f.value.length > 44 ? f.value.slice(0, 44) + '…' : f.value)}</span>`;
        else v = `<span dir="auto">${esc(v)}</span>`;
        return `<dt>${esc(f.label)}</dt><dd>${v}</dd>`;
      }).join('') + '</dl>';
    }
    return `
      <section class="card">
        <h2>QR code${qr && !qr.error ? ` · ${qr.phase === 2 ? 'Phase 2' : 'Phase 1'}` : ''}</h2>
        <div class="qr-wrap">
          <div class="qr-img">${svg}</div>
          <div class="qr-fields">${fields}</div>
        </div>
      </section>`;
  }

  function renderChecks(checks) {
    if (!checks.length) return '';
    const failed = checks.filter(c => !c.ok).length;
    const items = checks.map(c => `
      <li class="${c.ok ? 'ok' : 'warn'}">
        <span class="icon">${c.ok ? '✓' : '!'}</span>
        <div><div>${esc(c.title)}</div><div class="detail">${esc(c.detail)}</div></div>
      </li>`).join('');
    return `
      <section class="card">
        <h2>Arithmetic checks</h2>
        <p class="check-summary ${failed ? '' : 'muted'}">${failed ? `${failed} of ${checks.length} checks found a difference larger than 0.01.` : `All ${checks.length} checks passed.`}</p>
        <ul class="checks">${items}</ul>
      </section>`;
  }

  function renderTechnical(inv) {
    const rows = [];
    const row = (k, v, mono = true) => { if (v) rows.push(`<dt>${k}</dt><dd class="${mono ? 'mono' : ''}">${esc(v)}</dd>`); };
    row('UUID', inv.uuid);
    row('Profile', inv.profile, false);
    row('Type code', `${inv.typeCode}${inv.subtype ? ` (subtype ${inv.subtype})` : ''}`, false);
    row('Invoice counter (ICV)', inv.icv, false);
    row('Previous invoice hash (PIH)', inv.pih);
    row('Invoice hash', inv.signature.invoiceHash);
    row('Signing time', inv.signature.time, false);
    row('Certificate issuer', inv.signature.issuer, false);
    row('Certificate serial', inv.signature.serial);
    row('Signature', inv.signature.value);
    return `
      <details class="card">
        <summary>Technical details</summary>
        <div class="details-body"><dl class="kv">${rows.join('')}</dl></div>
      </details>`;
  }

  function renderRaw(xml) {
    return `
      <details class="card" id="raw-details">
        <summary>Raw XML</summary>
        <div class="details-body">
          <div class="raw-tools"><button class="btn small" type="button" id="copy-xml">Copy XML</button></div>
          <pre class="raw">${esc(xml)}</pre>
        </div>
      </details>`;
  }

  function render(inv, xml) {
    const checks = runChecks(inv);
    const html = `
      ${renderHeader(inv, checks)}
      <div class="grid-2 section">
        ${renderParty('Seller', inv.seller)}
        ${renderParty('Buyer', inv.buyer)}
      </div>
      ${renderLines(inv)}
      <div class="grid-main section">
        <div class="stack">
          ${renderAllowances(inv)}
          ${renderVat(inv)}
          ${renderQr(inv)}
        </div>
        <div class="stack">
          ${renderTotals(inv)}
          ${renderChecks(checks)}
        </div>
      </div>
      ${renderTechnical(inv)}
      ${renderRaw(xml)}`;
    const result = document.getElementById('result');
    result.innerHTML = html;
    result.hidden = false;
    document.getElementById('empty').hidden = true;
    document.getElementById('error').hidden = true;
    document.getElementById('print-btn').hidden = false;
    document.title = `${docTitle(inv)} ${inv.id} · ZATCA Invoice Viewer`;

    const copy = document.getElementById('copy-xml');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(xml); copy.textContent = 'Copied'; } catch (e) { copy.textContent = 'Copy failed'; }
      setTimeout(() => { copy.textContent = 'Copy XML'; }, 1500);
    });
    window.scrollTo({ top: 0 });
  }

  function showError(message) {
    const el = document.getElementById('error');
    el.innerHTML = `<strong>Could not read this invoice</strong>${esc(message)}`;
    el.hidden = false;
    document.getElementById('result').hidden = true;
    document.getElementById('empty').hidden = false;
    document.getElementById('print-btn').hidden = true;
  }

  // ======================================================================
  // Input
  // ======================================================================

  /** Accept raw XML, base64 XML, or a ZATCA API JSON response. */
  function toXml(text) {
    let s = text.replace(/^\uFEFF/, '').trim();
    if (s.startsWith('<')) return s;
    if (s.startsWith('{')) {
      let obj;
      try { obj = JSON.parse(s); } catch (e) { throw new Error('This looks like JSON, but it could not be parsed.'); }
      const b64 = obj.clearedInvoice || obj.invoice;
      if (!b64) throw new Error('The JSON has no "clearedInvoice" or "invoice" field.');
      s = String(b64);
    }
    try {
      const x = utf8(b64ToBytes(s)).replace(/^\uFEFF/, '').trim();
      if (x.startsWith('<')) return x;
    } catch (e) { /* not base64 */ }
    throw new Error('This does not look like an XML invoice. Open a .xml file or paste its contents. Base64 from the ZATCA API also works.');
  }

  function load(text) {
    try {
      const xml = toXml(text);
      render(parseInvoice(xml), xml);
    } catch (e) {
      console.error(e);
      showError(e.message);
    }
  }

  async function loadFile(file) {
    if (!file) return;
    load(await file.text());
  }

  document.getElementById('file-input').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
  document.getElementById('file-input-2').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });

  const sample = document.getElementById('sample-select');
  sample.addEventListener('change', async () => {
    const url = sample.value;
    sample.value = '';
    if (!url) return;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      load(await res.text());
    } catch (e) {
      showError(`Could not load the sample (${e.message}). If you opened this page as a local file, serve it over HTTP instead.`);
    }
  });

  const dialog = document.getElementById('paste-dialog');
  const pasteText = document.getElementById('paste-text');
  document.getElementById('paste-btn').addEventListener('click', () => { dialog.showModal(); pasteText.focus(); });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'ok' && pasteText.value.trim()) load(pasteText.value);
  });

  document.getElementById('print-btn').addEventListener('click', () => window.print());

  // Drag and drop anywhere on the page
  const overlay = document.getElementById('drop-overlay');
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; overlay.hidden = false; });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.hidden = true;
    loadFile(e.dataTransfer.files[0]);
  });

  // Paste XML directly with Cmd/Ctrl+V when no field is focused
  document.addEventListener('paste', e => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT' || dialog.open) return;
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (text && text.trim()) { e.preventDefault(); load(text); }
  });

  // Expose for debugging and tests
  window.ZatcaViewer = { parseInvoice, decodeQr, runChecks, load };
})();
