/**
 * Text extraction for uploads: plain text / markdown directly, PDFs via pdf.js.
 */
const MAX_PAGES = 40;
const MAX_CHARS = 320000;

function normalize(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split one long blob into readable paragraph blocks. */
function toParagraphs(text, target = 420) {
  const clean = normalize(text).replace(/\n+/g, ' ');
  if (!clean) return '';
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const blocks = [];
  let current = '';
  for (const s of sentences) {
    if ((current + ' ' + s).trim().length > target && current) {
      blocks.push(current.trim());
      current = s;
    } else {
      current = (current + ' ' + s).trim();
    }
  }
  if (current.trim()) blocks.push(current.trim());
  return blocks.join('\n\n');
}

async function extractPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // View the buffer's bytes without copying — important for very large PDFs.
  const bytes = buffer instanceof Uint8Array
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: false,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;
  const pages = [];
  const total = Math.min(pdf.numPages, MAX_PAGES);
  for (let i = 1; i <= total; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    const lines = [];
    for (const item of content.items) {
      if (typeof item.str !== 'string') continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line.trim());
        line = '';
      }
    }
    if (line.trim()) lines.push(line.trim());
    // Re-join wrapped lines, then break into paragraphs.
    const joined = lines
      .join(' ')
      .replace(/-\s(?=[a-z])/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (joined) pages.push(toParagraphs(joined));
    page.cleanup();
  }
  await pdf.destroy();
  return pages;
}

/**
 * @returns {{pages: string[], kind: string}}
 */
export async function extractDocument(buffer, filename = 'document', mime = '') {
  const lower = String(filename).toLowerCase();
  const isPdf = mime === 'application/pdf' || lower.endsWith('.pdf');
  const isText = mime.startsWith('text/') || /\.(txt|md|markdown|csv|json)$/.test(lower);

  let pages = [];
  let kind = 'text';
  if (isPdf) {
    kind = 'pdf';
    pages = await extractPdf(buffer);
  } else if (isText) {
    const raw = buffer.toString('utf8');
    pages = normalize(raw)
      .split(/\n{2,}/)
      .map((chunk) => chunk.trim())
      .filter(Boolean);
    // group short paragraphs so a page holds a meaningful amount of text
    const grouped = [];
    let acc = '';
    for (const chunk of pages) {
      if ((acc + '\n\n' + chunk).length > 900 && acc) {
        grouped.push(acc);
        acc = chunk;
      } else {
        acc = acc ? `${acc}\n\n${chunk}` : chunk;
      }
    }
    if (acc) grouped.push(acc);
    pages = grouped;
    if (!pages.length) throw new Error('The file did not contain any readable text.');
  } else {
    throw new Error('Unsupported file type. Upload a PDF, .txt or .md file.');
  }

  pages = pages
    .map((p) => normalize(p))
    .filter((p) => p.length > 20)
    .slice(0, MAX_PAGES);

  if (!pages.length) throw new Error('Could not extract readable text from this file.');
  const total = pages.join(' ').length;
  if (total > MAX_CHARS) {
    pages = pages.map((p) => p.slice(0, Math.ceil(MAX_CHARS / pages.length)));
  }
  return { pages, kind };
}
