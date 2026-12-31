import PDFDocument = require('pdfkit');
import * as QRCode from 'qrcode';

const LABEL: Record<string, string> = { INVOICE: 'TAX INVOICE', CREDIT_NOTE: 'CREDIT NOTE', DEBIT_NOTE: 'DEBIT NOTE' };

export interface Seller {
  name: string;
  kraPin: string | null;
}

// Renders a document to a PDF buffer. The KRA control unit block and QR
// code are printed ONLY from receipt data the control unit actually
// returned (doc.etimsSubmission) — never invented here. Simulated receipts
// are stamped as not valid for tax purposes.
export async function renderInvoicePdf(doc: any, seller: Seller): Promise<Buffer> {
  const sub = doc.etimsSubmission;
  const receipt = sub?.status === 'SUBMITTED' ? sub : null;
  const simulated = receipt?.mode === 'SIMULATOR';
  const qr = receipt?.qrData ? await QRCode.toBuffer(receipt.qrData, { margin: 1, width: 240 }) : null;

  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    if (simulated) {
      pdf.save().fillColor('#b42318').fontSize(9)
        .text('SIMULATED eTIMS RECEIPT — NOT SENT TO KRA — NOT VALID FOR TAX PURPOSES', 50, 30, { align: 'center' })
        .restore();
      pdf.fillColor('black');
      pdf.y = 50;
    }

    pdf.fontSize(18).text(LABEL[doc.type] ?? doc.type, { align: 'right' });
    pdf.fontSize(10).text(doc.status === 'DRAFT' ? 'DRAFT — not yet issued' : `No. ${doc.number}`, { align: 'right' });
    pdf.moveDown().fontSize(14).text(seller.name);
    pdf.fontSize(10);
    if (seller.kraPin) pdf.text(`KRA PIN: ${seller.kraPin}`);
    pdf.text(`Date: ${new Date(doc.issueDate).toISOString().slice(0, 10)}`);
    if (doc.customer) {
      pdf.moveDown().text('Bill to:').text(doc.customer.name);
      if (doc.customer.kraPin) pdf.text(`KRA PIN: ${doc.customer.kraPin}`);
    }

    pdf.moveDown();
    const y0 = pdf.y;
    const cols = [50, 250, 300, 370, 430, 490];
    ['Description', 'Qty', 'Unit', 'VAT %', 'Net', 'Total'].forEach((h, i) => pdf.font('Helvetica-Bold').text(h, cols[i], y0, { width: 70 }));
    pdf.font('Helvetica');
    let y = y0 + 18;
    for (const l of doc.lines) {
      const cells = [l.description, l.quantity.toString(), l.unitPrice.toString(), l.taxRate.toString(), l.netAmount.toString(), l.grossAmount.toString()];
      cells.forEach((c: string, i: number) => pdf.text(c, cols[i], y, { width: i === 0 ? 190 : 65 }));
      y += 18;
    }

    pdf.y = y + 10;
    pdf.x = 50;
    pdf.moveDown();
    const right = (t: string) => pdf.text(t, { align: 'right' });
    right(`Subtotal: ${doc.currency} ${doc.subtotal}`);
    right(`VAT: ${doc.currency} ${doc.taxTotal}`);
    pdf.font('Helvetica-Bold');
    right(`Total: ${doc.currency} ${doc.total}`);
    pdf.font('Helvetica');
    if (doc.notes) pdf.moveDown().fontSize(9).text(`Notes: ${doc.notes}`, 50);

    // ---- KRA eTIMS control unit block -------------------------------------
    pdf.moveDown(2).fontSize(9);
    if (receipt) {
      const top = pdf.y;
      pdf.font('Helvetica-Bold').text(simulated ? 'Control unit information (SIMULATED)' : 'Control unit information', 50, top);
      pdf.font('Helvetica');
      const rows: [string, string][] = [
        ['CU serial / ID', receipt.sdcId],
        ['CU invoice no.', receipt.cuInvoiceNo],
        ['Internal data', receipt.internalData],
        ['Receipt signature', receipt.receiptSignature],
        ['CU date & time', formatSdcDateTime(receipt.sdcDateTime)],
      ];
      for (const [k, v] of rows) pdf.text(`${k}: ${v ?? ''}`, 50, pdf.y, { width: 360 });
      if (qr) pdf.image(qr, 445, top, { width: 100 });
    } else if (doc.status === 'ISSUED') {
      const why: Record<string, string> = {
        PENDING: 'eTIMS submission pending — KRA receipt details will appear once accepted.',
        FAILED: 'eTIMS submission FAILED — this document has not been accepted by KRA.',
        NOT_SUBMITTED: 'Not submitted to KRA eTIMS.',
      };
      pdf.fillColor('#9a6700').text(why[doc.etimsStatus] ?? `eTIMS: ${doc.etimsStatus}`, 50).fillColor('black');
    }

    pdf.end();
  });
}

/** "20261108153012" -> "2026-11-08 15:30:12"; anything else is printed as-is. */
function formatSdcDateTime(v: string | null): string {
  if (!v || !/^\d{14}$/.test(v)) return v ?? '';
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}:${v.slice(12, 14)}`;
}
