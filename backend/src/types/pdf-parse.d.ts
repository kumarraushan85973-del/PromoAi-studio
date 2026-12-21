/**
 * `pdf-parse` ships no type declarations, and its package root (`index.js`) runs a debug
 * harness when imported directly. The extractor imports `pdf-parse/lib/pdf-parse.js`
 * instead, so that is the module declared here.
 */
declare module 'pdf-parse/lib/pdf-parse.js' {
  interface PdfParseResult {
    text: string;
    numpages?: number;
    numrender?: number;
    info?: Record<string, unknown>;
    metadata?: unknown;
    version?: string;
  }

  function pdfParse(data: Buffer, options?: Record<string, unknown>): Promise<PdfParseResult>;
  export default pdfParse;
}
