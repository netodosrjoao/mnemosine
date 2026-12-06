// Small HTTP helpers shared by the API handlers.

import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What a handler produces: a JSON body, or raw bytes with their own headers. */
export type Result =
  { status: number; body: unknown } | { status: number; raw: Buffer; headers: OutgoingHttpHeaders };

export const json = (status: number, body: unknown): Result => ({ status, body });

export async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(request: IncomingMessage, limit: number): Promise<unknown> {
  const body = await readBody(request, limit);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON body.');
  }
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `error` is a Node system error with the given code, e.g. 'ENOENT'. */
export const hasErrorCode = (error: unknown, code: string): boolean =>
  error instanceof Error && 'code' in error && error.code === code;

export function decodePath(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, 'Malformed path.');
  }
}

/** Host name without port, e.g. "localhost:5173" -> "localhost", "[::1]:80" -> "[::1]". */
export function hostName(host = ''): string {
  const match = /^(\[[^\]]*\]|[^:]*)/.exec(host.trim().toLowerCase());
  return match?.[1] ?? '';
}
