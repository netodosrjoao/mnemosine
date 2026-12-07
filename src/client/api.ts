// Client for the docs API (src/server/app.ts), served under /api.

import type {
  DocumentFile,
  FileListing,
  SaveRequest,
  SaveResult,
  SavedImage,
  StoredSettings,
} from '../shared/api.ts';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

const fileUrl = (filePath: string) =>
  `/api/files/${filePath.split('/').map(encodeURIComponent).join('/')}`;

const errorOf = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
    ? body.error
    : undefined;

/** Fetches JSON; the server is trusted to answer with the `T` of the contract. */
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const body: unknown = await response.json().catch(() => ({}));
  if (response.status === 409) throw new ConflictError(errorOf(body) ?? 'Conflict.');
  if (!response.ok) throw new Error(errorOf(body) ?? `HTTP ${response.status}`);
  return body as T;
}

/** Document (Markdown and text) file paths relative to the docs root. */
export async function listFiles(): Promise<string[]> {
  const { files } = await request<FileListing>('/api/files');
  return files.map((file) => file.path);
}

export function readFile(filePath: string): Promise<DocumentFile> {
  return request(fileUrl(filePath));
}

/**
 * Saves content, failing with ConflictError if the file changed on disk
 * since `baseMtimeMs`.
 */
export function saveFile(
  filePath: string,
  content: string,
  baseMtimeMs: number,
): Promise<SaveResult> {
  return request(fileUrl(filePath), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, baseMtimeMs } satisfies SaveRequest),
  });
}

/** Creates an empty file (and missing folders); ConflictError if it exists. */
export function createFile(filePath: string): Promise<DocumentFile> {
  return request(fileUrl(filePath), { method: 'POST' });
}

/** Stored settings ({} when none), not validated yet. */
export function loadSettings(): Promise<StoredSettings> {
  return request('/api/settings');
}

export function storeSettings(settings: StoredSettings): Promise<StoredSettings> {
  return request('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
}

/** Uploads an image to the `assets/` folder next to `documentPath`. */
export function uploadImage(documentPath: string, file: File, name: string): Promise<SavedImage> {
  const params = new URLSearchParams({ document: documentPath, name });
  return request(`/api/images?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type },
    body: file,
  });
}
