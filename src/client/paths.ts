// Pure path and naming helpers (no DOM), shared by the UI and covered by tests.

const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;
const DOCUMENT_EXTENSION = /\.(md|markdown|txt)$/i;

/** Whether a document is Markdown (styled and with images) rather than plain text. */
export const isMarkdownPath = (path: string): boolean => MARKDOWN_EXTENSION.test(path);

/** "a/b/c.md" -> "a/b"; "c.md" -> "". */
export const parentOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

/**
 * Normalizes a typed name into a document path, or null if invalid: names
 * ending in .md, .markdown or .txt are kept, anything else gets .md
 * ("notes" -> "notes.md", "todo.txt" -> "todo.txt").
 */
export function toDocumentPath(input: string): string | null {
  const cleaned = input.trim().replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return null;
  return DOCUMENT_EXTENSION.test(cleaned) ? cleaned : `${cleaned}.md`;
}

/**
 * Maps an image source written in a document to a URL the browser can load:
 * absolute URLs (http:, data:) pass through; "/x.png" is relative to the docs
 * root; anything else is relative to the document's folder, as in any
 * Markdown viewer.
 */
export function resolveImageUrl(src: string, documentPath: string | undefined): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
  const folder = documentPath ? `${parentOf(documentPath)}/`.replace(/^\/$/, '') : '';
  const { pathname } = new URL(src, `http://docs/${folder}`);
  return `/api/raw${pathname}`;
}

const pad = (number: number) => String(number).padStart(2, '0');

/** Local date as yyyy-mm-dd. */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Local date and time as yyyy-mm-dd-hhmmss (names for pasted images). */
export function timestampName(now = new Date()): string {
  return `${today(now)}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}
