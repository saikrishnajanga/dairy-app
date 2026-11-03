// ═══════════════════════════════════════════════════════════
//  Document Vault Export Engine
//  High-fidelity multi-format export:
//   - Multi-page auto-paginated PDF
//   - Microsoft Word & Google Docs native .docx
//   - Formatted plain text .txt
//   - Formatted clean print output
//  * CRITICAL: Never modifies or destroys the original document!
// ═══════════════════════════════════════════════════════════

import { jsPDF } from 'jspdf';
import { buildDocx, type DocBlock, type DocRun } from '../../services/docx';
import { saveOrShareFile } from '../../services/docExport';

/** Clean filename string */
function cleanFilename(base: string, ext: string): string {
  const safe = base
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return `${safe || 'Document'}.${ext}`;
}

/**
 * Export document as a formatted multi-page PDF file with header, margins, and page numbers.
 */
export async function exportDocumentAsPdf(
  title: string,
  editorElement: HTMLElement | null,
  headerText?: string,
  footerText?: string
): Promise<'shared' | 'downloaded'> {
  const docTitle = title.trim() || 'Untitled Document';
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 50;
  const contentWidth = pageWidth - margin * 2;
  let cursorY = margin + 30;

  // Header helper
  const drawPageHeader = (pageNo: number, totalPages?: number) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(140, 140, 140);
    if (headerText) {
      pdf.text(headerText, margin, margin - 15);
    }
    const pageStr = totalPages ? `Page ${pageNo} of ${totalPages}` : `Page ${pageNo}`;
    pdf.text(pageStr, pageWidth - margin - pdf.getTextWidth(pageStr), margin - 15);
    pdf.setDrawColor(230, 230, 230);
    pdf.setLineWidth(0.5);
    pdf.line(margin, margin - 8, pageWidth - margin, margin - 8);
  };

  // Footer helper
  const drawPageFooter = () => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(140, 140, 140);
    if (footerText) {
      pdf.text(footerText, margin, pageHeight - margin + 20);
    }
    pdf.setDrawColor(230, 230, 230);
    pdf.setLineWidth(0.5);
    pdf.line(margin, pageHeight - margin + 8, pageWidth - margin, pageHeight - margin + 8);
  };

  // Document Title
  drawPageHeader(1);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.setTextColor(20, 20, 20);
  const titleLines = pdf.splitTextToSize(docTitle, contentWidth);
  pdf.text(titleLines, margin, cursorY);
  cursorY += titleLines.length * 26 + 10;

  // Title divider
  pdf.setDrawColor(210, 210, 210);
  pdf.setLineWidth(1);
  pdf.line(margin, cursorY, pageWidth - margin, cursorY);
  cursorY += 20;

  if (editorElement) {
    const nodes = Array.from(editorElement.children);
    let currentPage = 1;

    for (const node of nodes) {
      const tag = node.tagName.toLowerCase();
      const text = (node.textContent || '').trim();

      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
        const size = tag === 'h1' ? 18 : tag === 'h2' ? 15 : 13;
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(size);
        pdf.setTextColor(30, 41, 59);

        if (cursorY + 30 > pageHeight - margin) {
          drawPageFooter();
          pdf.addPage();
          currentPage++;
          cursorY = margin + 30;
          drawPageHeader(currentPage);
        }

        cursorY += 8;
        const lines = pdf.splitTextToSize(text, contentWidth);
        pdf.text(lines, margin, cursorY);
        cursorY += lines.length * (size + 6) + 6;
      } else if (tag === 'table') {
        // Table rendering
        const table = node as HTMLTableElement;
        const rows = Array.from(table.rows);
        const colCount = rows[0]?.cells.length || 1;
        const colWidth = contentWidth / colCount;

        for (const row of rows) {
          const cells = Array.from(row.cells);
          const cellTexts = cells.map((c) => (c.textContent || '').trim());
          const isHeader = row.parentElement?.tagName.toLowerCase() === 'thead' || row.rowIndex === 0;

          if (cursorY + 28 > pageHeight - margin) {
            drawPageFooter();
            pdf.addPage();
            currentPage++;
            cursorY = margin + 30;
            drawPageHeader(currentPage);
          }

          pdf.setFont('helvetica', isHeader ? 'bold' : 'normal');
          pdf.setFontSize(10);
          pdf.setTextColor(isHeader ? 20 : 50, isHeader ? 20 : 50, isHeader ? 20 : 50);

          if (isHeader) {
            pdf.setFillColor(241, 245, 249);
            pdf.rect(margin, cursorY - 14, contentWidth, 22, 'F');
          }

          pdf.setDrawColor(203, 213, 225);
          pdf.rect(margin, cursorY - 14, contentWidth, 22);

          cells.forEach((_, idx) => {
            const cellX = margin + idx * colWidth;
            pdf.line(cellX, cursorY - 14, cellX, cursorY + 8);
            const truncated = pdf.splitTextToSize(cellTexts[idx] || '', colWidth - 8)[0] || '';
            pdf.text(truncated, cellX + 4, cursorY);
          });

          cursorY += 22;
        }
        cursorY += 12;
      } else if (tag === 'hr') {
        if (cursorY + 15 > pageHeight - margin) {
          drawPageFooter();
          pdf.addPage();
          currentPage++;
          cursorY = margin + 30;
          drawPageHeader(currentPage);
        }
        pdf.setDrawColor(210, 210, 210);
        pdf.line(margin, cursorY, pageWidth - margin, cursorY);
        cursorY += 16;
      } else if (tag === 'ul' || tag === 'ol') {
        const lis = Array.from(node.querySelectorAll('li'));
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(11);
        pdf.setTextColor(51, 65, 85);

        for (let i = 0; i < lis.length; i++) {
          const liText = (lis[i].textContent || '').trim();
          const bullet = tag === 'ol' ? `${i + 1}. ` : '• ';
          const fullText = bullet + liText;

          if (cursorY + 18 > pageHeight - margin) {
            drawPageFooter();
            pdf.addPage();
            currentPage++;
            cursorY = margin + 30;
            drawPageHeader(currentPage);
          }

          const lines = pdf.splitTextToSize(fullText, contentWidth - 10);
          pdf.text(lines, margin + 10, cursorY);
          cursorY += lines.length * 15 + 4;
        }
        cursorY += 6;
      } else {
        // Standard Paragraph
        if (!text) {
          cursorY += 12;
          continue;
        }

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(11.5);
        pdf.setTextColor(51, 65, 85);

        const lines = pdf.splitTextToSize(text, contentWidth);
        for (const line of lines) {
          if (cursorY + 16 > pageHeight - margin) {
            drawPageFooter();
            pdf.addPage();
            currentPage++;
            cursorY = margin + 30;
            drawPageHeader(currentPage);
          }
          pdf.text(line, margin, cursorY);
          cursorY += 16;
        }
        cursorY += 6;
      }
    }
    drawPageFooter();
  }

  const filename = cleanFilename(docTitle, 'pdf');
  const arrayBuffer = pdf.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);

  return await saveOrShareFile({
    filename,
    bytes,
    mime: 'application/pdf',
    title: docTitle,
    dialogTitle: 'Export PDF Document',
  });
}

/**
 * Export document as a native Microsoft Word / Google Docs .docx file.
 */
export async function exportDocumentAsDocx(
  title: string,
  editorElement: HTMLElement | null
): Promise<'shared' | 'downloaded'> {
  const docTitle = title.trim() || 'Untitled Document';
  const blocks: DocBlock[] = [];

  // Title Block
  blocks.push({
    type: 'title',
    runs: [{ text: docTitle, bold: true }],
  });

  if (editorElement) {
    const nodes = Array.from(editorElement.children);
    for (const node of nodes) {
      const tag = node.tagName.toLowerCase();
      const text = (node.textContent || '').trim();

      if (tag === 'h1') {
        blocks.push({ type: 'heading1', runs: [{ text, bold: true }] });
      } else if (tag === 'h2') {
        blocks.push({ type: 'heading2', runs: [{ text, bold: true }] });
      } else if (tag === 'h3' || tag === 'h4') {
        blocks.push({ type: 'heading3', runs: [{ text, bold: true }] });
      } else if (tag === 'blockquote') {
        blocks.push({ type: 'quote', runs: [{ text, italic: true }] });
      } else if (tag === 'ul' || tag === 'ol') {
        const lis = Array.from(node.querySelectorAll('li'));
        for (const li of lis) {
          blocks.push({ type: 'bullet', runs: [{ text: (li.textContent || '').trim() }] });
        }
      } else if (tag === 'table') {
        const rows = Array.from((node as HTMLTableElement).rows);
        for (const row of rows) {
          const cells = Array.from(row.cells).map((c) => (c.textContent || '').trim());
          blocks.push({
            type: 'paragraph',
            runs: [{ text: `| ${cells.join(' | ')} |` }],
          });
        }
      } else {
        if (text) {
          blocks.push({
            type: 'paragraph',
            runs: [{ text }],
          });
        }
      }
    }
  }

  const bytes = buildDocx(blocks, { title: docTitle });
  const filename = cleanFilename(docTitle, 'docx');

  return await saveOrShareFile({
    filename,
    bytes,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    title: docTitle,
    dialogTitle: 'Save Word / Google Doc',
  });
}

/**
 * Export document as plain text .txt.
 */
export async function exportDocumentAsTxt(
  title: string,
  editorElement: HTMLElement | null
): Promise<'shared' | 'downloaded'> {
  const docTitle = title.trim() || 'Untitled Document';
  let plain = `${docTitle}\n${'='.repeat(docTitle.length)}\n\n`;

  if (editorElement) {
    plain += (editorElement.innerText || editorElement.textContent || '').trim();
  }

  const bytes = new TextEncoder().encode(plain);
  const filename = cleanFilename(docTitle, 'txt');

  return await saveOrShareFile({
    filename,
    bytes,
    mime: 'text/plain;charset=utf-8',
    title: docTitle,
    dialogTitle: 'Export Text File',
  });
}

/**
 * Trigger browser formatted print.
 */
export function printDocument(title: string): void {
  const originalTitle = document.title;
  document.title = title || 'Document';
  window.print();
  document.title = originalTitle;
}

