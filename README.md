# ZATCA Invoice Viewer

Open a ZATCA (Fatoora) e-invoice XML and read it as a normal invoice.

**Live:** https://sevaske.github.io/zatca-invoice-viewer/

## What it shows

- Document type: standard (B2B) or simplified (B2C) tax invoice, credit note, debit note, plus third-party, nominal, export, summary and self-billed flags
- Seller and buyer: name in Arabic and English, address, VAT number, CR and other IDs
- Line items: quantity, unit price, discounts and charges, VAT rate and amount, line totals, prepayment adjustments
- Document-level discounts and charges, the VAT breakdown by category and exemption reasons
- Totals: excluding VAT, VAT, including VAT, prepaid, rounding, amount due, and VAT in SAR for foreign-currency invoices
- QR code: rendered so it can be scanned, with its TLV fields decoded (phase 1 and phase 2)
- Arithmetic checks: line maths, totals, the VAT breakdown, and whether the QR agrees with the XML
- Technical details: UUID, ICV, PIH, invoice hash, signing time and certificate. Raw XML is also available.

Input can be an `.xml` file (drag and drop, file picker, or paste), base64-encoded XML, or a ZATCA API JSON response with `clearedInvoice` / `invoice`.

## Privacy

Everything runs in the browser. Nothing is uploaded, and there are no analytics or external scripts.

## Limitations

The checks are arithmetic only. This is not a replacement for the ZATCA SDK validator: it does not check the XML schema, the business rules, or the cryptographic signature.

## Running locally

It is a static page with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly also works, but the sample menu needs a server.

## Samples

`samples/` holds sample invoices from the official ZATCA e-invoicing SDK.
