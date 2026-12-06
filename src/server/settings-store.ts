// Settings persistence. Values are validated by the client (src/client/settings.ts);
// the server only guarantees a JSON object.

import fs from 'node:fs/promises';
import type { StoredSettings } from '../shared/api.ts';
import { writeAtomically } from './docs-root.ts';
import { HttpError, hasErrorCode, isPlainObject } from './http.ts';

export type SettingsStore = ReturnType<typeof createSettingsStore>;

export function createSettingsStore(file: string) {
  return {
    /** {} when the file is missing or invalid. */
    async read(): Promise<StoredSettings> {
      try {
        const stored: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
        return isPlainObject(stored) ? stored : {};
      } catch (error) {
        if (hasErrorCode(error, 'ENOENT') || error instanceof SyntaxError) return {};
        throw error;
      }
    },

    async write(settings: unknown): Promise<StoredSettings> {
      if (!isPlainObject(settings)) throw new HttpError(400, 'Expected a JSON object.');
      await writeAtomically(file, `${JSON.stringify(settings, null, 2)}\n`, 0o644);
      return settings;
    },
  };
}
