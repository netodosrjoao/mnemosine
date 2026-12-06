import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/app.ts';

export interface TestResponse {
  status: number;
  headers: IncomingHttpHeaders;
  /** Parsed JSON body; `any` so tests can assert on it directly. */
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw: Buffer;
}

export interface RequestOptions {
  /** JSON-serialized unless it is a Buffer. */
  body?: unknown;
  /** May override Host/Origin to simulate browsers. */
  headers?: Record<string, string>;
}

export type TestServer = Awaited<ReturnType<typeof startServer>>;

/** Starts the API on a random port over fresh temporary docs/config folders. */
export async function startServer({ staticRoot }: { staticRoot?: string } = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mnemosine-test-')));
  const docs = path.join(base, 'docs');
  const config = path.join(base, 'config');
  const outside = path.join(base, 'outside');
  await Promise.all([docs, config, outside].map((dir) => fs.mkdir(dir)));

  const server = createServer(
    createApp({ docsRoot: docs, settingsFile: path.join(config, 'settings.json'), staticRoot }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address.');
  const { port } = address;

  function send(
    method: string,
    url: string,
    { body, headers = {} }: RequestOptions = {},
  ): Promise<TestResponse> {
    const payload =
      body === undefined || Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method,
          path: url,
          headers: { host: `localhost:${port}`, ...headers },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const raw = Buffer.concat(chunks);
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw.toString('utf8'));
            } catch {
              parsed = undefined;
            }
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed, raw });
          });
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  }

  return {
    docs,
    config,
    outside,
    port,
    send,
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(base, { recursive: true, force: true });
    },
  };
}

// 1x1 transparent PNG.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
