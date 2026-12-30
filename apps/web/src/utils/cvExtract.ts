export const MAX_CV_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_EXTRACTED_TEXT_CHARS = 16_000;

export function isSupportedCvFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    name.endsWith('.pdf') ||
    name.endsWith('.docx') ||
    file.type === 'application/pdf' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

/**
 * Extracts text strictly in the browser via dynamic imports so initial Feed loads
 * never download PDF or DOCX parser bundles.
 */
export async function extractCvTextInBrowser(file: File): Promise<string> {
  if (!isSupportedCvFile(file)) {
    throw new Error('Please upload a PDF or DOCX file.');
  }
  if (file.size <= 0 || file.size > MAX_CV_FILE_BYTES) {
    throw new Error('CV file must be under 5 MB.');
  }

  const buffer = await file.arrayBuffer();
  const isDocx =
    file.name.toLowerCase().endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  if (isDocx) {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ arrayBuffer: buffer });
    return (result.value ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
  }

  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages: string[] = [];
  const maxPages = Math.min(doc.numPages, 8);
  for (let i = 1; i <= maxPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) pages.push(text);
  }
  return pages.join('\n\n').trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
}
