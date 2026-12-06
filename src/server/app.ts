// HTTP API routes. Request and response shapes are in src/shared/api.ts.
//
//   GET  /api/files              -> FileListing
//   GET  /api/files/<path>       -> DocumentFile
//   PUT  /api/files/<path>       <- SaveRequest -> SaveResult | 409 if changed on disk
//   POST /api/files/<path>       -> 201 DocumentFile | 409 if it exists
//                                   (creates an empty file and missing parent folders)
//   GET  /api/raw/<path>         -> image bytes (png, jpg, gif, webp, svg)
//   POST /api/images?document=<md path>&name=<file name>  <- image bytes
//                                -> 201 SavedImage, saved in <md folder>/assets/
//   GET  /api/settings           -> settings object ({} when missing or invalid)
//   PUT  /api/settings           <- settings object -> same object
//   GET  /<anything else>        -> built front end, when `staticRoot` is set
//
// Errors are ErrorBody.

import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import fs from 'node:fs/promises';
import type {
  DocumentFile,
  ErrorBody,
  FileListing,
  SaveResult,
  SavedImage,
} from '../shared/api.ts';
import { createDocsRoot, writeAtomically, type DocsRoot } from './docs-root.ts';
import {
  HttpError,
  decodePath,
  hostName,
  isPlainObject,
  json,
  readBody,
  readJsonBody,
  type Result,
} from './http.ts';
import { readImage, saveImage } from './images.ts';
import { createSettingsStore, type SettingsStore } from './settings-store.ts';
import { createStaticFiles, type StaticFiles } from './static.ts';

const MAX_JSON_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const SAFE_METHODS = new Set(['GET', 'HEAD']);

const FILES = '/api/files';
const RAW = '/api/raw';
const IMAGES = '/api/images';
const SETTINGS = '/api/settings';

interface Context {
  docs: DocsRoot;
  settings: SettingsStore;
  serveStatic: StaticFiles | null;
}

/**
 * Blocks requests that do not come from the app itself:
 * - DNS rebinding: a foreign domain resolving to 127.0.0.1 sends its own Host.
 * - CSRF: other sites can send simple cross-site POSTs (no CORS preflight);
 *   browsers always attach Origin / Sec-Fetch-Site to those.
 */
function assertTrustedRequest(request: IncomingMessage, allowedHosts: ReadonlySet<string>): void {
  if (!allowedHosts.has(hostName(request.headers.host))) {
    throw new HttpError(403, 'Host not allowed.');
  }
  if (SAFE_METHODS.has(request.method ?? '')) return;
  if (request.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'Cross-site request refused.');
  }
  const origin = request.headers.origin;
  if (origin === 'null') throw new HttpError(403, 'Opaque origin refused.');
  if (origin) {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new HttpError(403, 'Invalid Origin.');
    }
    if (originHost !== request.headers.host) {
      throw new HttpError(403, 'Cross-origin request refused.');
    }
  }
}

async function handleFile(
  request: IncomingMessage,
  docs: DocsRoot,
  relative: string,
): Promise<Result> {
  if (request.method === 'POST') {
    const created = await docs.createFile(relative, '');
    const { mtimeMs } = await fs.stat(created);
    return json(201, { path: relative, content: '', mtimeMs } satisfies DocumentFile);
  }

  const absolute = await docs.resolveDocument(relative);

  if (request.method === 'GET') {
    const [content, { mtimeMs }] = await Promise.all([
      fs.readFile(absolute, 'utf8'),
      fs.stat(absolute),
    ]);
    return json(200, { path: relative, content, mtimeMs } satisfies DocumentFile);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request, MAX_JSON_BYTES);
    if (
      !isPlainObject(body) ||
      typeof body.content !== 'string' ||
      typeof body.baseMtimeMs !== 'number'
    ) {
      throw new HttpError(400, 'Expected { content: string, baseMtimeMs: number }.');
    }
    // Optimistic concurrency: refuse to overwrite edits made elsewhere (e.g.
    // in another editor) since the document was loaded.
    const before = await fs.stat(absolute);
    if (before.mtimeMs !== body.baseMtimeMs) {
      return json(409, {
        error: 'File changed on disk since it was opened.',
        mtimeMs: before.mtimeMs,
      } satisfies ErrorBody);
    }
    await writeAtomically(absolute, body.content, before.mode);
    const { mtimeMs } = await fs.stat(absolute);
    return json(200, { path: relative, mtimeMs } satisfies SaveResult);
  }

  throw new HttpError(405, 'Method not allowed.');
}

async function route(
  request: IncomingMessage,
  { docs, settings, serveStatic }: Context,
): Promise<Result> {
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
  const method = request.method;

  if (!pathname.startsWith('/api/')) {
    if (!serveStatic) throw new HttpError(404, 'Not found.');
    return serveStatic(request, pathname);
  }

  if (pathname === FILES || pathname === `${FILES}/`) {
    if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
    const files = await docs.listDocuments();
    return json(200, { files: files.map((file) => ({ path: file })) } satisfies FileListing);
  }

  if (pathname.startsWith(`${FILES}/`)) {
    return handleFile(request, docs, decodePath(pathname.slice(FILES.length + 1)));
  }

  if (pathname.startsWith(`${RAW}/`)) {
    if (method !== 'GET') throw new HttpError(405, 'Method not allowed.');
    return readImage(docs, decodePath(pathname.slice(RAW.length + 1)));
  }

  if (pathname === IMAGES) {
    if (method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    const saved = await saveImage(docs, {
      documentPath: searchParams.get('document') ?? '',
      name: searchParams.get('name') ?? '',
      contentType: request.headers['content-type']?.split(';')[0]?.trim() ?? '',
      body: await readBody(request, MAX_IMAGE_BYTES),
    });
    return json(201, saved satisfies SavedImage);
  }

  if (pathname === SETTINGS) {
    if (method === 'GET') return json(200, await settings.read());
    if (method === 'PUT') {
      return json(200, await settings.write(await readJsonBody(request, MAX_JSON_BYTES)));
    }
    throw new HttpError(405, 'Method not allowed.');
  }

  throw new HttpError(404, 'Not found.');
}

function send(response: ServerResponse, result: Result): void {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  if ('raw' in result) {
    response.writeHead(result.status, result.headers);
    response.end(result.raw);
    return;
  }
  response.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(result.body));
}

export interface AppOptions {
  /** Real absolute path of the docs directory. */
  docsRoot: string;
  /** Path of settings.json. */
  settingsFile: string;
  /** Extra host names accepted besides localhost. */
  allowedHosts?: string[];
  /** Built front end to serve (production only). */
  staticRoot?: string | undefined;
}

export function createApp({
  docsRoot,
  settingsFile,
  allowedHosts = [],
  staticRoot,
}: AppOptions): RequestListener {
  const context: Context = {
    docs: createDocsRoot(docsRoot),
    settings: createSettingsStore(settingsFile),
    serveStatic: staticRoot ? createStaticFiles(staticRoot) : null,
  };
  const hosts = new Set([...DEFAULT_ALLOWED_HOSTS, ...allowedHosts.map((host) => hostName(host))]);

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let result;
    try {
      assertTrustedRequest(request, hosts);
      result = await route(request, context);
    } catch (error) {
      if (error instanceof HttpError) {
        result = json(error.status, { error: error.message } satisfies ErrorBody);
      } else {
        console.error(error);
        result = json(500, { error: 'Internal server error.' } satisfies ErrorBody);
      }
    }
    send(response, result);
  }

  // Node ignores the listener's return value, so failures past the error
  // response (e.g. a closed socket) are handled here.
  return (request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error(error);
      response.destroy();
    });
  };
}
