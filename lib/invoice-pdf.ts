/**
 * A GST invoice as a one-page PDF, made in the browser. Written by hand (one page, two built-in fonts, lines and text)
 * so no PDF library is needed. The built-in fonts have no rupee sign, so amounts say "Rs.".
 */
import { GST_STATES, type Invoice } from './plans';

// Helvetica's letter widths for characters 32 to 126, in thousandths of the text size
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const clean = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?');
const width = (s: string, size: number, bold: boolean) => ([...s].reduce((w, c) => w + (W[c.charCodeAt(0) - 32] ?? 556), 0) * size * (bold ? 1.07 : 1)) / 1000;

function wrap(text: string, size: number, max: number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let now = '';
    for (const word of clean(line).split(' ')) {
      // A word longer than the line is cut
      let w = word;
      while (width(w, size, false) > max) {
        let n = w.length - 1;
        while (width(w.slice(0, n), size, false) > max) n--;
        if (now) out.push(now);
        now = '';
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      const next = now ? `${now} ${w}` : w;
      if (width(next, size, false) > max) {
        out.push(now);
        now = w;
      } else now = next;
    }
    if (now) out.push(now);
  }
  return out;
}

export function invoicePdf(no: string, inv: Invoice): Uint8Array {
  const ops: string[] = [];
  const L = 48;
  const R = 547;
  const text = (x: number, y: number, s: string, size = 10, bold = false, right = false) => {
    const t = clean(s);
    const at = right ? x - width(t, size, bold) : x;
    ops.push(`BT /F${bold ? 2 : 1} ${size} Tf ${at.toFixed(2)} ${y.toFixed(2)} Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`);
  };
  const rule = (y: number) => ops.push(`0.8 G 0.7 w ${L} ${y} m ${R} ${y} l S`);
  const money = (paise: number) => `Rs. ${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const state = (code: string | null) => (code ? `${GST_STATES[code] ?? 'State'} (${code})` : '');
  const block = (x: number, y: number, max: number, title: string, lines: string[], strong: string) => {
    text(x, y, title, 9);
    let at = y - 16;
    for (const l of wrap(strong, 11, max)) (text(x, at, l, 11, true), (at -= 14));
    for (const line of lines.filter(Boolean)) for (const l of wrap(line, 9.5, max)) (text(x, at, l, 9.5), (at -= 13));
    return at;
  };

  text(L, 780, 'Tax invoice', 20, true);
  if (inv.test) text(R, 784, 'TEST PAYMENT, NOT A REAL INVOICE', 10, true, true);
  text(L, 756, `Invoice number: ${no}`, 10);
  text(R, 756, `Date: ${inv.date.split('-').reverse().join('/')}`, 10, false, true);
  rule(742);

  const a = block(L, 722, 230, 'From', [inv.seller.address, `GSTIN: ${inv.seller.gstin}`, `State: ${state(inv.seller.state)}`, inv.seller.email || ''], inv.seller.name);
  const b = block(310, 722, 235, 'Billed to', [inv.buyer.address || '', inv.buyer.gstin ? `GSTIN: ${inv.buyer.gstin}` : '', inv.buyer.state ? `State: ${state(inv.buyer.state)}` : '', inv.buyer.email], inv.buyer.name);
  let y = Math.min(a, b) - 6;
  text(L, y, `Place of supply: ${state(inv.place)}`, 9.5);
  text(R, y, 'Tax payable on reverse charge: No', 9.5, false, true);
  y -= 14;
  rule(y);
  y -= 18;
  text(L, y, 'Description', 9.5, true);
  text(420, y, 'SAC', 9.5, true, true);
  text(R, y, 'Taxable value', 9.5, true, true);
  y -= 10;
  rule(y);
  y -= 18;
  const lines = wrap(inv.item, 10, 300);
  text(420, y, inv.sac, 10, false, true);
  text(R, y, money(inv.taxable), 10, false, true);
  for (const l of lines) (text(L, y, l, 10), (y -= 14));
  y -= 4;
  rule(y);
  y -= 20;
  const sum = (label: string, paise: number, bold = false) => {
    text(420, y, label, bold ? 11 : 10, bold, true);
    text(R, y, money(paise), bold ? 11 : 10, bold, true);
    y -= bold ? 20 : 16;
  };
  if (inv.igst) sum(`IGST ${inv.rate}%`, inv.igst);
  else {
    sum(`CGST ${inv.rate / 2}%`, inv.cgst);
    sum(`SGST ${inv.rate / 2}%`, inv.sgst);
  }
  y -= 4;
  sum('Total paid', inv.total, true);
  if (inv.payment) text(L, y, `Paid through Razorpay. Payment reference: ${inv.payment}`, 9);
  text(L, 60, 'This invoice was made by a computer.', 9);

  // The file: numbered objects, then a table saying at which byte each one starts
  const stream = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ];
  let pdf = '%PDF-1.4\n';
  const starts = objects.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character above is plain ASCII, so characters and bytes are the same
  return new TextEncoder().encode(pdf);
}

export function downloadInvoice(no: string, inv: Invoice) {
  const url = URL.createObjectURL(new Blob([invoicePdf(no, inv) as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Invoice ${no.replace(/\//g, '-')}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
