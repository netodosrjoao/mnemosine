// Contract of the HTTP API between src/client and src/server (types only).

/** GET /api/files */
export interface FileListing {
  files: { path: string }[];
}

/** GET /api/files/<path>; POST /api/files/<path> (201, empty content). */
export interface DocumentFile {
  path: string;
  content: string;
  mtimeMs: number;
}

/** PUT /api/files/<path> request body. */
export interface SaveRequest {
  content: string;
  /** mtimeMs of the version being replaced; a mismatch is refused with 409. */
  baseMtimeMs: number;
}

/** PUT /api/files/<path> response. */
export interface SaveResult {
  path: string;
  mtimeMs: number;
}

/** POST /api/images response. */
export interface SavedImage {
  /** Path from the docs root. */
  path: string;
  /** Path relative to the document, to use in the Markdown. */
  relative: string;
}

/** Body of every error response; a 409 on save also has the current mtimeMs. */
export interface ErrorBody {
  error: string;
  mtimeMs?: number;
}

/** GET/PUT /api/settings: any JSON object; the client validates it. */
export type StoredSettings = Record<string, unknown>;
