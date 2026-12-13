import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { loadConfig } from '../config';

const SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];

/** Works out what kind of picture a file really is from its first bytes (never trusts the name or label). */
export function sniffImage(buf: Buffer): { mime: string; ext: string } | null {
  return SIGNATURES.find((s) => s.test(buf)) ?? null;
}

/**
 * Keeps photos and signatures. For now they're files in a folder on the server (UPLOAD_DIR);
 * when hosting is set up this is the one place to change to use Amazon S3 in Sydney.
 */
@Injectable()
export class FileStorageService {
  private readonly root = resolve(loadConfig().UPLOAD_DIR);

  private pathFor(key: string): string {
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('Bad storage key');
    return full;
  }

  async put(folder: string, ext: string, data: Buffer): Promise<string> {
    const key = join(folder, `${randomUUID()}.${ext}`).split(sep).join('/');
    const full = this.pathFor(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data, { flag: 'wx' });
    return key;
  }

  get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}
