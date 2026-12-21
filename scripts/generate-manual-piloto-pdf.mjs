import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourcePath = path.join(rootDir, 'docs', 'manuales', 'manual-piloto-controlado-cliente.md');
const outputPath = path.join(rootDir, 'docs', 'manuales', 'Manual-Piloto-Controlado-Cliente.pdf');

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { top: 54, left: 54, right: 54, bottom: 62 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;

const COLORS = {
  navy: '#0B1F3A',
  slate: '#334155',
  muted: '#5B6B80',
  body: '#111827',
  orange: '#E8620C',
  border: '#E2E8F0',
  tableHeader: '#0B1F3A',
  tableAlt: '#F7F9FC',
  lightOrange: '#FFF7ED',
  lightGray: '#F8FAFC',
};

const markdown = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
const lines = markdown.split('\n');
const firstH2Index = lines.findIndex((line) => line.startsWith('## '));
const titleLine = lines.find((line) => line.startsWith('# ')) ?? '# Manual de operación';
const title = titleLine.replace(/^#\s+/, '').trim();
const frontLines = (firstH2Index >= 0 ? lines.slice(0, firstH2Index) : lines).filter(
  (line) => !line.startsWith('# '),
);
const bodyLines = firstH2Index >= 0 ? lines.slice(firstH2Index) : [];

const tocEntries = bodyLines
  .filter((line) => line.startsWith('## '))
  .map((line) => line.replace(/^##\s+/, '').trim());
const TOC_PER_PAGE = 26;
const tocPages = Math.max(1, Math.ceil(tocEntries.length / TOC_PER_PAGE));

function stripInline(text) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function tokenizeInline(text) {
  const segments = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), bold: false, italic: false, code: false });
    }
    const token = match[0];
    if (token.startsWith('**')) {
      segments.push({ text: token.slice(2, -2), bold: true, italic: false, code: false });
    } else if (token.startsWith('`')) {
      segments.push({ text: token.slice(1, -1), bold: false, italic: false, code: true });
    } else {
      segments.push({ text: token.slice(1, -1), bold: false, italic: true, code: false });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), bold: false, italic: false, code: false });
  }
  return segments;
}

function fontFor(style, baseBold = false, baseItalic = false) {
  if (style.code) return 'Courier';
  const bold = style.bold || baseBold;
  const italic = style.italic || baseItalic;
  if (bold && italic) return 'Helvetica-BoldOblique';
  if (bold) return 'Helvetica-Bold';
  if (italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

function layoutRichText(doc, text, width, opts = {}) {
  const fontSize = opts.fontSize ?? 9.5;
  const bold = opts.bold ?? false;
  const italic = opts.italic ?? false;
  const color = opts.color ?? COLORS.body;
  const maxWidth = Math.max(20, width);

  const tokens = [];
  for (const segment of tokenizeInline(text)) {
    const pieces = segment.text.split(/(\s+)/).filter((piece) => piece.length > 0);
    for (const piece of pieces) {
      if (/^\s+$/.test(piece)) {
        tokens.push({ text: ' ', style: segment, whitespace: true });
      } else {
        tokens.push({ text: piece, style: segment, whitespace: false });
      }
    }
  }

  const spaceWidth = (() => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    return doc.widthOfString(' ');
  })();

  const linesOut = [];
  let current = [];
  let currentWidth = 0;

  const pushLine = () => {
    while (current.length > 0 && current[current.length - 1].whitespace) current.pop();
    linesOut.push(current);
    current = [];
    currentWidth = 0;
  };

  for (const token of tokens) {
    if (token.whitespace) {
      if (current.length === 0) continue;
      current.push({ ...token, width: spaceWidth });
      currentWidth += spaceWidth;
      continue;
    }
    const font = fontFor(token.style, bold, italic);
    doc.font(font).fontSize(fontSize);
    const tokenWidth = doc.widthOfString(token.text);
    if (current.length > 0 && currentWidth + tokenWidth > maxWidth) {
      pushLine();
    }
    if (tokenWidth > maxWidth) {
      let piece = '';
      for (const char of token.text) {
        doc.font(font).fontSize(fontSize);
        if (piece && doc.widthOfString(piece + char) > maxWidth) {
          current.push({ ...token, text: piece, width: doc.widthOfString(piece) });
          pushLine();
          piece = char;
        } else {
          piece += char;
        }
      }
      if (piece) {
        doc.font(font).fontSize(fontSize);
        current.push({ ...token, text: piece, width: doc.widthOfString(piece) });
        currentWidth += doc.widthOfString(piece);
      }
    } else {
      current.push({ ...token, width: tokenWidth });
      currentWidth += tokenWidth;
    }
  }
  if (current.length > 0) pushLine();
  if (linesOut.length === 0) linesOut.push([]);

  const lineHeight = fontSize * 1.32;
  const paragraphHeight = linesOut.length * lineHeight;

  const draw = (x, y) => {
    let cursorY = y;
    for (const lineTokens of linesOut) {
      let cursorX = x;
      for (const token of lineTokens) {
        const font = fontFor(token.style, bold, italic);
        doc.font(font).fontSize(fontSize).fillColor(color);
        doc.text(token.text, cursorX, cursorY, { lineBreak: false });
        cursorX += token.width;
      }
      cursorY += lineHeight;
    }
  };

  return { lines: linesOut, height: paragraphHeight, lineHeight, draw, color, fontSize };
}

function makeDoc() {
  return new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    info: {
      Title: title,
      Author: 'Paquetes Jinotega ERP',
      Subject: 'Manual de operación para pruebas controladas',
      Creator: 'Paquetes Jinotega ERP',
    },
  });
}

function generatePdf({ withPageNumbers, tocPageMap }) {
  const doc = makeDoc();
  let currentPage = 1;
  doc.on('pageAdded', () => {
    currentPage += 1;
  });

  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pageMap = new Map();
  const ensureSpace = (needed) => {
    if (doc.y + needed > PAGE.height - MARGIN.bottom) {
      doc.addPage();
      doc.y = MARGIN.top;
    }
  };

  const drawRich = (text, x, width, opts = {}) => {
    const layout = layoutRichText(doc, text, width, opts);
    const lineGap = opts.lineGap ?? 4;
    ensureSpace(layout.height + lineGap);
    layout.draw(x, doc.y);
    doc.y += layout.height + lineGap;
  };

  const drawQuote = (quoteLines) => {
    const text = quoteLines.map((line) => line.replace(/^>\s?/, '')).join(' ').trim();
    const layout = layoutRichText(doc, text, CONTENT_WIDTH - 24, {
      fontSize: 9.2,
      italic: true,
      color: COLORS.slate,
    });
    ensureSpace(layout.height + 18);
    const top = doc.y;
    doc.save();
    doc.rect(MARGIN.left, top - 2, CONTENT_WIDTH, layout.height + 10).fill(COLORS.lightOrange);
    doc.rect(MARGIN.left, top - 2, 3, layout.height + 10).fill(COLORS.orange);
    doc.restore();
    layout.draw(MARGIN.left + 14, top + 2);
    doc.y = top + layout.height + 14;
  };

  const drawTable = (tableLines) => {
    const rows = tableLines
      .filter((line) => !/^\|[\s:|-]+\|?$/.test(line.trim()))
      .map((line) =>
        line
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => stripInline(cell.trim())),
      )
      .filter((row) => row.some((cell) => cell.length > 0));
    if (rows.length === 0) return;

    const colCount = Math.max(...rows.map((row) => row.length));
    const normalized = rows.map((row) => {
      const copy = [...row];
      while (copy.length < colCount) copy.push('');
      return copy;
    });
    const weights = Array.from({ length: colCount }, (_, colIndex) => {
      const maxLen = Math.max(8, ...normalized.slice(0, 16).map((row) => row[colIndex]?.length ?? 0));
      return Math.min(42, Math.max(10, maxLen));
    });
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
    const rawWidths = weights.map((weight) => Math.max(48, (CONTENT_WIDTH * weight) / weightSum));
    const rawSum = rawWidths.reduce((sum, value) => sum + value, 0);
    const colWidths = rawWidths.map((value) => (value * CONTENT_WIDTH) / rawSum);

    const drawHeader = () => {
      if (doc.y + 38 > PAGE.height - MARGIN.bottom) {
        doc.addPage();
        doc.y = MARGIN.top;
      }
      const heights = normalized[0].map((cell, colIndex) => {
        doc.font('Helvetica-Bold').fontSize(8);
        return doc.heightOfString(cell, { width: colWidths[colIndex] - 8 });
      });
      const rowHeight = Math.max(...heights) + 7;
      const top = doc.y;
      doc.save();
      doc.rect(MARGIN.left, top, CONTENT_WIDTH, rowHeight).fill(COLORS.tableHeader);
      doc.restore();
      let x = MARGIN.left;
      normalized[0].forEach((cell, colIndex) => {
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF');
        doc.text(cell, x + 4, top + 3.5, { width: colWidths[colIndex] - 8, lineGap: 1 });
        x += colWidths[colIndex];
      });
      doc.y = top + rowHeight;
      doc.x = MARGIN.left;
    };

    drawHeader();
    for (let rowIndex = 1; rowIndex < normalized.length; rowIndex += 1) {
      const row = normalized[rowIndex];
      const heights = row.map((cell, colIndex) => {
        doc.font('Helvetica').fontSize(8);
        return doc.heightOfString(cell || ' ', { width: colWidths[colIndex] - 8 });
      });
      const rowHeight = Math.max(...heights) + 6;
      if (doc.y + rowHeight > PAGE.height - MARGIN.bottom) {
        doc.addPage();
        doc.y = MARGIN.top;
        drawHeader();
      }
      const top = doc.y;
      if (rowIndex % 2 === 0) {
        doc.save();
        doc.rect(MARGIN.left, top, CONTENT_WIDTH, rowHeight).fill(COLORS.tableAlt);
        doc.restore();
      }
      let x = MARGIN.left;
      row.forEach((cell, colIndex) => {
        doc.font('Helvetica').fontSize(8).fillColor(COLORS.body);
        doc.text(cell || ' ', x + 4, top + 3, { width: colWidths[colIndex] - 8, lineGap: 1 });
        x += colWidths[colIndex];
      });
      doc.save();
      doc.strokeColor(COLORS.border).lineWidth(0.4).moveTo(MARGIN.left, top + rowHeight).lineTo(MARGIN.left + CONTENT_WIDTH, top + rowHeight).stroke();
      doc.restore();
      doc.y = top + rowHeight;
      doc.x = MARGIN.left;
    }
    doc.y += 8;
  };

  // Cover page.
  doc.y = 74;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.orange);
  doc.text('PAQUETES JINOTEGA ERP', MARGIN.left, doc.y, { characterSpacing: 1.3 });
  doc.y += 18;
  doc.save();
  doc.strokeColor(COLORS.orange).lineWidth(2).moveTo(MARGIN.left, doc.y).lineTo(MARGIN.left + 110, doc.y).stroke();
  doc.restore();
  doc.y += 26;
  doc.font('Helvetica-Bold').fontSize(25).fillColor(COLORS.navy);
  doc.text(title, MARGIN.left, doc.y, { width: CONTENT_WIDTH, lineGap: 4 });
  doc.y += 26;
  doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted);
  doc.text('Guía operativa para el equipo del negocio', MARGIN.left, doc.y, { width: CONTENT_WIDTH });
  doc.y += 24;

  let coverIndex = 0;
  while (coverIndex < frontLines.length) {
    const line = frontLines[coverIndex].replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      doc.y += 5;
      coverIndex += 1;
      continue;
    }
    if (line.startsWith('>')) {
      const quoteLines = [];
      while (coverIndex < frontLines.length && frontLines[coverIndex].trim().startsWith('>')) {
        quoteLines.push(frontLines[coverIndex].trim());
        coverIndex += 1;
      }
      drawQuote(quoteLines);
      continue;
    }
    drawRich(trimmed, MARGIN.left, CONTENT_WIDTH, { fontSize: 9.6, lineGap: 5 });
    coverIndex += 1;
  }

  // TOC pages (fixed page count determined from entries).
  for (let pageIndex = 0; pageIndex < tocPages; pageIndex += 1) {
    doc.addPage();
    doc.y = MARGIN.top;
    if (pageIndex === 0) {
      doc.font('Helvetica-Bold').fontSize(18).fillColor(COLORS.navy);
      doc.text('Contenido', MARGIN.left, doc.y, { width: CONTENT_WIDTH });
      doc.y += 8;
      doc.save();
      doc.strokeColor(COLORS.orange).lineWidth(2).moveTo(MARGIN.left, doc.y).lineTo(MARGIN.left + 84, doc.y).stroke();
      doc.restore();
      doc.y += 16;
    }
    if (withPageNumbers) {
      const entries = tocEntries.slice(pageIndex * TOC_PER_PAGE, (pageIndex + 1) * TOC_PER_PAGE);
      let rowY = doc.y;
      for (const entry of entries) {
        doc.font('Helvetica').fontSize(9.3).fillColor(COLORS.body);
        doc.text(entry, MARGIN.left, rowY, { width: CONTENT_WIDTH - 46, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9.3).fillColor(COLORS.orange);
        doc.text(String(tocPageMap.get(entry) ?? ''), MARGIN.left, rowY, {
          width: CONTENT_WIDTH,
          align: 'right',
          lineBreak: false,
        });
        rowY += 17.4;
      }
      doc.y = rowY;
    }
  }

  // Body starts on a fresh page after TOC.
  doc.addPage();
  doc.y = MARGIN.top;
  let h2Count = 0;
  let index = 0;
  while (index < bodyLines.length) {
    const rawLine = bodyLines[index];
    const line = rawLine.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      doc.y += 3;
      index += 1;
      continue;
    }
    if (line.startsWith('## ')) {
      const heading = stripInline(line.replace(/^##\s+/, ''));
      if (h2Count > 0) {
        doc.addPage();
      }
      doc.y = MARGIN.top;
      h2Count += 1;
      pageMap.set(heading, currentPage);
      doc.font('Helvetica-Bold').fontSize(15.5).fillColor(COLORS.navy);
      doc.text(heading, MARGIN.left, doc.y, { width: CONTENT_WIDTH });
      doc.y += 5;
      doc.save();
      doc.strokeColor(COLORS.orange).lineWidth(1.8).moveTo(MARGIN.left, doc.y).lineTo(MARGIN.left + 72, doc.y).stroke();
      doc.restore();
      doc.y += 12;
      index += 1;
      continue;
    }
    if (line.startsWith('### ')) {
      ensureSpace(28);
      doc.font('Helvetica-Bold').fontSize(11.4).fillColor(COLORS.navy);
      doc.text(stripInline(line.replace(/^###\s+/, '')), MARGIN.left, doc.y, { width: CONTENT_WIDTH });
      doc.y += 7;
      index += 1;
      continue;
    }
    if (line.startsWith('#### ')) {
      ensureSpace(22);
      doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.slate);
      doc.text(stripInline(line.replace(/^####\s+/, '')), MARGIN.left, doc.y, { width: CONTENT_WIDTH });
      doc.y += 5;
      index += 1;
      continue;
    }
    if (line.startsWith('|')) {
      const tableLines = [];
      while (index < bodyLines.length && bodyLines[index].trim().startsWith('|')) {
        tableLines.push(bodyLines[index]);
        index += 1;
      }
      drawTable(tableLines);
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      ensureSpace(9);
      doc.save();
      doc.strokeColor(COLORS.border).lineWidth(0.6).moveTo(MARGIN.left, doc.y).lineTo(MARGIN.left + CONTENT_WIDTH, doc.y).stroke();
      doc.restore();
      doc.y += 10;
      index += 1;
      continue;
    }
    if (line.startsWith('>')) {
      const quoteLines = [];
      while (index < bodyLines.length && bodyLines[index].trim().startsWith('>')) {
        quoteLines.push(bodyLines[index].trim());
        index += 1;
      }
      drawQuote(quoteLines);
      continue;
    }
    const bulletMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (bulletMatch) {
      const indent = Math.min(3, Math.floor(bulletMatch[1].length / 2));
      const content = bulletMatch[2];
      const checkboxMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
      const x = MARGIN.left + indent * 12;
      const width = CONTENT_WIDTH - indent * 12;
      if (checkboxMatch) {
        const layout = layoutRichText(doc, checkboxMatch[2], width - 18, { fontSize: 9.3 });
        ensureSpace(layout.height + 4);
        const boxY = doc.y + 2;
        doc.save();
        doc.strokeColor(COLORS.slate).lineWidth(0.8).rect(x + 1, boxY, 7.5, 7.5).stroke();
        if (checkboxMatch[1].toLowerCase() === 'x') {
          doc.strokeColor(COLORS.orange).lineWidth(1.1)
            .moveTo(x + 2.5, boxY + 4).lineTo(x + 4.5, boxY + 6).lineTo(x + 8, boxY + 1.5).stroke();
        }
        doc.restore();
        layout.draw(x + 17, doc.y);
        doc.y += layout.height + 4;
      } else {
        const layout = layoutRichText(doc, content, width - 12, { fontSize: 9.3 });
        ensureSpace(layout.height + 4);
        doc.font('Helvetica').fontSize(9.3).fillColor(COLORS.orange);
        doc.text('•', x, doc.y, { lineBreak: false });
        layout.draw(x + 11, doc.y);
        doc.y += layout.height + 4;
      }
      index += 1;
      continue;
    }
    const numberMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (numberMatch) {
      const indent = Math.min(3, Math.floor(numberMatch[1].length / 2));
      const x = MARGIN.left + indent * 12;
      const width = CONTENT_WIDTH - indent * 12;
      const layout = layoutRichText(doc, numberMatch[3], width - 24, { fontSize: 9.3 });
      ensureSpace(layout.height + 4);
      doc.font('Helvetica-Bold').fontSize(9.3).fillColor(COLORS.navy);
      doc.text(`${numberMatch[2]}.`, x, doc.y, { width: 20, lineBreak: false });
      layout.draw(x + 22, doc.y);
      doc.y += layout.height + 4;
      index += 1;
      continue;
    }
    drawRich(trimmed, MARGIN.left, CONTENT_WIDTH, { fontSize: 9.3, lineGap: 4 });
    index += 1;
  }

  // Footer on every page.
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    doc.switchToPage(range.start + pageIndex);
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted);
    doc.text(
      'Paquetes Jinotega ERP · Manual de pruebas controladas con datos controlados · v1.0',
      MARGIN.left,
      PAGE.height - 34,
      { width: CONTENT_WIDTH - 80, lineBreak: false, align: 'left' },
    );
    doc.text(`Página ${pageIndex + 1} de ${totalPages}`, MARGIN.left, PAGE.height - 34, {
      width: CONTENT_WIDTH,
      lineBreak: false,
      align: 'right',
    });
    doc.page.margins.bottom = oldBottom;
  }

  doc.end();
  return { buffer: finished, pageMap };
}

const firstPass = generatePdf({ withPageNumbers: false, tocPageMap: new Map() });
const firstBuffer = await firstPass.buffer;
if (!Buffer.isBuffer(firstBuffer) || firstBuffer.subarray(0, 5).toString() !== '%PDF-') {
  throw new Error('La primera pasada no generó un PDF válido');
}
const secondPass = generatePdf({ withPageNumbers: true, tocPageMap: firstPass.pageMap });
const finalBuffer = await secondPass.buffer;
if (!Buffer.isBuffer(finalBuffer) || finalBuffer.subarray(0, 5).toString() !== '%PDF-') {
  throw new Error('La segunda pasada no generó un PDF válido');
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, finalBuffer);
console.log(`PDF generado: ${outputPath}`);
console.log(`Tamaño: ${finalBuffer.length} bytes`);
console.log(`Secciones: ${tocEntries.length}`);
