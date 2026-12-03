import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

/**
 * Provider-agnostic private file storage. Keys are generated server-side (never from
 * user input), and nothing here is ever exposed through a public URL — files are only
 * streamed by authorized API endpoints. Swap in an object-storage adapter later.
 */
export interface FileStorage {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

class LocalDiskStorage implements FileStorage {
  constructor(private readonly root: string) {}

  private resolve(key: string) {
    const full = path.resolve(this.root, key);
    // Defence in depth: keys are server-generated, but never allow escaping the root.
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async save(key: string, data: Buffer) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data, { flag: 'wx' });
  }

  read(key: string) {
    return readFile(this.resolve(key));
  }

  async remove(key: string) {
    await rm(this.resolve(key), { force: true });
  }
}

const serverRoot = path.resolve(import.meta.dirname, '../../..');
export const storageRoot = path.resolve(serverRoot, env.STORAGE_DIR);

export const fileStorage: FileStorage = new LocalDiskStorage(storageRoot);
