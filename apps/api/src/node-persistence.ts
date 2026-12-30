import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { FluxaDatabaseState, PersistenceHook } from './store';

export function createFilePersistence(filePath?: string): PersistenceHook {
  const targetPath = resolve(filePath ?? process.env.FLUXA_DATA_FILE ?? './data/fluxa-store.json');

  return {
    async load() {
      try {
        const raw = await readFile(targetPath, 'utf8');
        return JSON.parse(raw) as FluxaDatabaseState;
      } catch {
        return null;
      }
    },
    async save(state) {
      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, JSON.stringify(state, null, 2), 'utf8');
    },
  };
}
