// Safe file system access confined to the docs directory: every path is
// checked lexically (no `..`) and after resolving symlinks, so nothing outside
// the root can be read or written.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError, hasErrorCode } from './http.ts';

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);
const DOCUMENT_EXTENSIONS = new Set([...MARKDOWN_EXTENSIONS, '.txt']);
const IGNORED_DIRECTORIES = new Set(['node_modules']);

const extensionOf = (name: string) => path.extname(name).toLowerCase();

export const isMarkdown = (name: string): boolean => MARKDOWN_EXTENSIONS.has(extensionOf(name));

/** Files the app edits: Markdown and plain text. */
export const isDocument = (name: string): boolean => DOCUMENT_EXTENSIONS.has(extensionOf(name));

function assertDocument(relative: string): void {
  if (!isDocument(relative)) {
    throw new HttpError(400, 'Only .md, .markdown and .txt files are allowed.');
  }
}

/**
 * Refuses empty and hidden segments: hidden entries are never listed, so
 * creating them would produce files the app cannot show.
 */
export function assertVisibleSegments(relative: string): void {
  if (relative.split('/').some((segment) => segment === '' || segment.startsWith('.'))) {
    throw new HttpError(400, 'Empty or hidden path segments are not allowed.');
  }
}

/** Writes to a temporary file in the same directory, then renames over the target. */
export async function writeAtomically(
  target: string,
  content: string | Buffer,
  mode: number,
): Promise<void> {
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    await fs.writeFile(temporary, content);
    // Explicit chmod: the mode option of writeFile is masked by the umask.
    await fs.chmod(temporary, mode & 0o7777);
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

export type DocsRoot = ReturnType<typeof createDocsRoot>;

/** @param root Real (symlink-free) absolute path of the docs directory. */
export function createDocsRoot(root: string) {
  const isInside = (absolute: string) => absolute.startsWith(root + path.sep);

  /** Resolves an existing entry, rejecting traversal and symlinks that escape the root. */
  async function resolveExisting(relative: string): Promise<string> {
    if (!relative) throw new HttpError(400, 'Missing path.');
    const candidate = path.resolve(root, relative);
    if (!isInside(candidate)) throw new HttpError(403, 'Path outside the docs directory.');
    let real;
    try {
      real = await fs.realpath(candidate);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) throw new HttpError(404, 'File not found.');
      throw error;
    }
    if (!isInside(real)) throw new HttpError(403, 'Path outside the docs directory.');
    return real;
  }

  /**
   * Creates a folder chain and returns its real path. Walks folder by folder,
   * resolving each one before going deeper, so a symlinked folder can never
   * make us create anything outside the root.
   */
  async function ensureFolders(folders: readonly string[]): Promise<string> {
    let realParent = root;
    for (const folder of folders) {
      assertVisibleSegments(folder);
      const next = path.join(realParent, folder);
      try {
        await fs.mkdir(next);
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) throw error;
      }
      realParent = await fs.realpath(next);
      if (!isInside(realParent)) throw new HttpError(403, 'Path outside the docs directory.');
    }
    return realParent;
  }

  /** Lists document files recursively, skipping hidden entries and symlinks. */
  async function listDocumentFiles(directory = root): Promise<string[]> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) {
        files.push(...(await listDocumentFiles(absolute)));
      } else if (entry.isFile() && isDocument(entry.name)) {
        files.push(path.relative(root, absolute).split(path.sep).join('/'));
      }
    }
    return files;
  }

  return {
    root,
    resolveExisting,
    ensureFolders,

    async listDocuments(): Promise<string[]> {
      return (await listDocumentFiles()).sort((a, b) => a.localeCompare(b));
    },

    async resolveDocument(relative: string): Promise<string> {
      assertDocument(relative);
      return resolveExisting(relative);
    },

    /**
     * Creates the document `relative` with `content`, adding missing parent
     * folders. Throws 409 when the file exists.
     */
    async createFile(relative: string, content: string): Promise<string> {
      assertDocument(relative);
      assertVisibleSegments(relative);
      const folders = relative.split('/');
      const name = folders.pop() ?? '';
      const target = path.join(await ensureFolders(folders), name);
      try {
        await fs.writeFile(target, content, { flag: 'wx' });
      } catch (error) {
        if (hasErrorCode(error, 'EEXIST')) throw new HttpError(409, 'File already exists.');
        throw error;
      }
      return target;
    },
  };
}
