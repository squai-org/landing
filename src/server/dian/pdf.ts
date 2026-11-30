export interface PdfText {
  x: number;
  y: number;
  size: number;
  text: string;
  bold?: boolean;
}

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfLine {
  from: [number, number];
  to: [number, number];
}

export interface PdfPage {
  width: number;
  height: number;
  texts: PdfText[];
  rects: PdfRect[];
  lines: PdfLine[];
}

const WIN_ANSI_GAP = { from: 0x80, to: 0x9f };

const winAnsi = (text: string): string =>
  Array.from(text.normalize('NFC'), (char) => {
    const code = char.codePointAt(0) ?? 0x3f;
    return code > 0xff || (code >= WIN_ANSI_GAP.from && code <= WIN_ANSI_GAP.to) ? '?' : char;
  }).join('');

const pdfString = (text: string) => `(${winAnsi(text).replace(/[\\()]/g, (char) => `\\${char}`)})`;

const number = (value: number) => value.toFixed(2);

const contentStream = (page: PdfPage): string =>
  [
    ...page.texts.map(
      (text) => `BT /${text.bold ? 'F2' : 'F1'} ${number(text.size)} Tf ${number(text.x)} ${number(text.y)} Td ${pdfString(text.text)} Tj ET`,
    ),
    '0.5 w',
    ...page.lines.map((line) => `${number(line.from[0])} ${number(line.from[1])} m ${number(line.to[0])} ${number(line.to[1])} l S`),
    ...page.rects.map((rect) => `${number(rect.x)} ${number(rect.y)} ${number(rect.width)} ${number(rect.height)} re f`),
  ].join('\n');

const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;

export const onePagePdf = (page: PdfPage): Uint8Array => {
  const content = contentStream(page);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    font('Helvetica'),
    font('Helvetica-Bold'),
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];

  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  return Uint8Array.from(body, (char) => char.charCodeAt(0));
};
