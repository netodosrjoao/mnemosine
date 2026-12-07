// Image upload and serving for documents in the docs root.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { SavedImage } from '../shared/api.ts';
import { isMarkdown, type DocsRoot } from './docs-root.ts';
import { HttpError, hasErrorCode, type Result } from './http.ts';

const ASSETS_FOLDER = 'assets';
const MAX_NAME_ATTEMPTS = 1000;

const TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const EXTENSION_BY_TYPE: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};

export const imageType = (name: string): string | undefined =>
  TYPE_BY_EXTENSION[path.extname(name).toLowerCase()];

/** Lowercase ASCII slug for file names: "Foto Praía.JPG" -> "foto-praia.jpg". */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/-*\.-*/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '');
}

/** Response for GET /api/raw/<path>. */
export async function readImage(docs: DocsRoot, relative: string): Promise<Result> {
  if (!imageType(relative)) throw new HttpError(400, 'Unsupported image type.');
  const absolute = await docs.resolveExisting(relative);
  // The type comes from the real file, which differs from `relative` for symlinks.
  const type = imageType(absolute);
  if (!type) throw new HttpError(400, 'Unsupported image type.');
  return {
    status: 200,
    raw: await fs.readFile(absolute),
    headers: {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      // SVGs opened directly must not run scripts on the app's origin.
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    },
  };
}

export interface ImageUpload {
  /** Document the image belongs to; it must exist. */
  documentPath: string;
  /** Suggested file name, slugified. */
  name: string;
  contentType: string;
  body: Buffer;
}

/**
 * Saves an image in an `assets/` folder next to `documentPath`, never
 * overwriting: a numeric suffix is added when the name is taken.
 */
export async function saveImage(
  docs: DocsRoot,
  { documentPath, name, contentType, body }: ImageUpload,
): Promise<SavedImage> {
  const extension = EXTENSION_BY_TYPE[contentType];
  if (!extension) throw new HttpError(415, 'Unsupported image type.');
  if (body.length === 0) throw new HttpError(400, 'Empty image.');
  // Plain text files cannot show images, so only Markdown documents get them.
  if (!isMarkdown(documentPath)) throw new HttpError(400, 'Images need a Markdown document.');
  await docs.resolveDocument(documentPath); // The document must exist.

  let base = slugify(name);
  if (imageType(base)) base = base.slice(0, -path.extname(base).length);
  base ||= 'image';

  const documentFolders = documentPath.split('/').slice(0, -1);
  const folder = await docs.ensureFolders([...documentFolders, ASSETS_FOLDER]);
  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt++) {
    const fileName = `${base}${attempt > 1 ? `-${attempt}` : ''}${extension}`;
    try {
      await fs.writeFile(path.join(folder, fileName), body, { flag: 'wx' });
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) continue;
      throw error;
    }
    const relative = `${ASSETS_FOLDER}/${fileName}`;
    return { path: [...documentFolders, relative].join('/'), relative };
  }
  throw new HttpError(409, 'Could not find a free file name.');
}
