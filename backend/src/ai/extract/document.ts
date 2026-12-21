/**
 * Real document extraction (Phase 2).
 *
 * Supports Markdown, plain text, PDF and DOCX. Every failure mode is explicit: an
 * unsupported format throws `UnsupportedDocumentError`, a corrupt file throws with the
 * parser's own message. Nothing returns invented text.
 */

import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { DocumentExtraction } from '@promoai/shared';
import { detectSections, normaliseText, MAX_EXTRACTED_CHARS, stripHtml, truncate } from './text.js';

export class UnsupportedDocumentError extends Error {
  readonly extension: string;
  constructor(extension: string) {
    super(
      `Cannot extract text from "${extension || '(no extension)'}". Supported: .md, .markdown, .txt, .pdf, .docx`,
    );
    this.name = 'UnsupportedDocumentError';
    this.extension = extension;
  }
}

export const SUPPORTED_DOCUMENT_EXTENSIONS = ['.md', '.markdown', '.txt', '.pdf', '.docx'] as const;

/** Extract text from a file on disk. Size limits stop a parser from being fed a huge file. */
export async function extractDocument(file: {
  path: string;
  originalName?: string;
  maxBytes?: number;
}): Promise<DocumentExtraction> {
  const extension = extname(file.originalName ?? file.path).toLowerCase();
  const warnings: string[] = [];

  const buffer = await readFile(file.path);
  if (file.maxBytes && buffer.byteLength > file.maxBytes) {
    throw new Error(
      `File is ${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB, which exceeds the ${(file.maxBytes / 1024 / 1024).toFixed(0)} MB analysis limit.`,
    );
  }

  let raw: string;
  let pageCount: number | undefined;

  switch (extension) {
    case '.md':
    case '.markdown':
    case '.txt':
      raw = buffer.toString('utf8');
      break;

    case '.pdf': {
      const parsed = await extractPdf(buffer);
      raw = parsed.text;
      pageCount = parsed.pageCount;
      if (parsed.warnings.length > 0) warnings.push(...parsed.warnings);
      break;
    }

    case '.docx': {
      const parsed = await extractDocx(buffer);
      raw = parsed.text;
      if (parsed.warnings.length > 0) warnings.push(...parsed.warnings);
      break;
    }

    default:
      throw new UnsupportedDocumentError(extension);
  }

  const normalised = normaliseText(raw);
  if (normalised.length === 0) {
    throw new Error(
      'No text could be extracted. If this is a scanned PDF it contains images only; OCR is not implemented.',
    );
  }

  const { text, truncated } = truncate(normalised, MAX_EXTRACTED_CHARS);
  if (truncated) {
    warnings.push(
      `Document text was truncated to ${MAX_EXTRACTED_CHARS.toLocaleString()} characters; the LLM saw the beginning only.`,
    );
  }

  return {
    text,
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(extension === '.md' || extension === '.markdown' ? { sections: detectSections(text) } : {}),
    truncated,
    warnings,
  };
}

/**
 * PDF text layer via pdf-parse.
 *
 * `pdf-parse` ships a debug entrypoint that some versions auto-execute; importing the
 * library path directly avoids it. The module is CommonJS, so it is pulled in dynamically
 * and given the default export either way.
 */
async function extractPdf(buffer: Buffer): Promise<{ text: string; pageCount?: number; warnings: string[] }> {
  const warnings: string[] = [];
  let pdfParse: (data: Buffer) => Promise<{ text: string; numpages?: number }>;

  try {
    const mod = (await import('pdf-parse/lib/pdf-parse.js')) as unknown as {
      default?: (data: Buffer) => Promise<{ text: string; numpages?: number }>;
    };
    const candidate = mod.default ?? (mod as unknown as (data: Buffer) => Promise<{ text: string; numpages?: number }>);
    if (typeof candidate !== 'function') throw new Error('pdf-parse did not export a parser');
    pdfParse = candidate;
  } catch (error) {
    throw new Error(
      `PDF parsing is unavailable (${error instanceof Error ? error.message : String(error)}). Run: npm install`,
    );
  }

  const parsed = await pdfParse(buffer);
  if (!parsed.text.trim()) {
    warnings.push('The PDF has no extractable text layer (it may be a scan).');
  }
  return { text: parsed.text, pageCount: parsed.numpages, warnings };
}

/** DOCX text via mammoth, converted to plain text rather than HTML. */
async function extractDocx(buffer: Buffer): Promise<{ text: string; warnings: string[] }> {
  const warnings: string[] = [];
  let mammoth: typeof import('mammoth');

  try {
    mammoth = await import('mammoth');
  } catch (error) {
    throw new Error(
      `DOCX parsing is unavailable (${error instanceof Error ? error.message : String(error)}). Run: npm install`,
    );
  }

  const result = await mammoth.extractRawText({ buffer });
  for (const message of result.messages ?? []) {
    if (message.type === 'warning') warnings.push(`DOCX: ${message.message}`);
  }
  // Fall back to HTML→text only when the raw extractor yields nothing usable.
  if (!result.value.trim()) {
    const html = await mammoth.convertToHtml({ buffer });
    return { text: stripHtml(html.value), warnings };
  }
  return { text: result.value, warnings };
}
