/**
 * Plain-text helpers shared by the extraction paths.
 *
 * Everything here is pure: no network, no filesystem. That keeps it directly testable.
 */

/** Hard ceiling on characters handed to the LLM, against both context length and cost. */
export const MAX_EXTRACTED_CHARS = 60_000;

/** Per-file ceiling when several files are combined. */
export const MAX_FILE_CHARS = 20_000;

/**
 * Normalise text extracted from an arbitrary format:
 * - strip a UTF-8 BOM,
 * - collapse Windows/old-Mac line endings,
 * - drop NUL and other control characters that break JSON and log output,
 * - collapse runs of blank lines and trailing whitespace.
 */
export function normaliseText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Truncate to `limit` characters, reporting whether anything was dropped. */
export function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  // Prefer cutting at a paragraph or sentence boundary near the limit.
  const window = text.slice(0, limit);
  const boundary = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '));
  const cut = boundary > limit * 0.6 ? window.slice(0, boundary) : window;
  return { text: cut.trimEnd(), truncated: true };
}

/**
 * Detect Markdown/plain-text headings. Returns sections only where at least one heading
 * exists, so a heading-less document reports no sections rather than a fabricated outline.
 */
export function detectSections(text: string): Array<{ title: string; content: string }> {
  const lines = text.split('\n');
  const sections: Array<{ title: string; content: string[] }> = [];
  let current: { title: string; content: string[] } | null = null;

  for (const line of lines) {
    const markdown = /^\s{0,3}#{1,6}\s+(.{1,120})$/.exec(line);
    // "Title\n=====" (setext heading)
    const isSetextUnderline = /^\s{0,3}(={3,}|-{3,})\s*$/.test(line);
    if (markdown) {
      current = { title: (markdown[1] ?? '').trim(), content: [] };
      sections.push(current);
      continue;
    }
    if (isSetextUnderline && current === null && sections.length === 0) continue;

    if (current) current.content.push(line);
  }

  return sections
    .map((section) => ({ title: section.title, content: section.content.join('\n').trim() }))
    .filter((section) => section.content.length > 0)
    .slice(0, 60);
}

/**
 * Extract the readable text of an HTML document, for PDF/DOCX files whose converter returns
 * HTML (pdf-parse's `text` mode and mammoth both can). Deliberately conservative: it removes
 * scripts/styles/tags and decodes the handful of entities that actually appear in documents.
 */
export function stripHtml(html: string): string {
  const withoutBlocks = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    // Preserve block structure as newlines before dropping the remaining tags.
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutBlocks);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d{1,5});/g, (_match, code: string) => String.fromCodePoint(Number(code)));
}
