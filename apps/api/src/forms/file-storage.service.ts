import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';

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
 * Keeps photos, signatures and training videos. Normally they're files in a folder on the server (UPLOAD_DIR);
 * with FILE_STORAGE=database they're kept inside PostgreSQL instead (for hosting with no lasting disk, like the
 * free test version). This is the one place to change to use Amazon S3 in Sydney.
 */
@Injectable()
export class FileStorageService {
  private readonly root = resolve(loadConfig().UPLOAD_DIR);
  private readonly inDatabase = loadConfig().FILE_STORAGE === 'database';

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  private db(): PrismaService {
    if (!this.prisma) throw new Error('Database file storage needs the database');
    return this.prisma;
  }

  private async dbRead(key: string): Promise<Buffer> {
    const f = await this.db().storedFile.findUnique({ where: { key } });
    if (!f) throw Object.assign(new Error(`File not found: ${key}`), { code: 'ENOENT' });
    return Buffer.from(f.data);
  }

  private pathFor(key: string): string {
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('Bad storage key');
    return full;
  }

  async put(folder: string, ext: string, data: Buffer): Promise<string> {
    const key = join(folder, `${randomUUID()}.${ext}`).split(sep).join('/');
    const full = this.pathFor(key);
    if (this.inDatabase) {
      await this.db().storedFile.create({ data: { key, data: new Uint8Array(data), sizeBytes: data.length } });
      return key;
    }
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data, { flag: 'wx' });
    return key;
  }

  /**
   * Saves a large upload (a training video) straight to disk without holding it in memory.
   * `check` looks at the first bytes and returns the file extension, or null to refuse the file.
   * Stops and throws `TooLargeError` past `maxBytes`.
   */
  async putStream(folder: string, source: Readable, maxBytes: number, check: (head: Buffer) => string | null): Promise<{ key: string; size: number; ext: string }> {
    if (this.inDatabase) return this.putStreamToDatabase(folder, source, maxBytes, check);
    const tmpKey = join(folder, `${randomUUID()}.part`).split(sep).join('/');
    const tmp = this.pathFor(tmpKey);
    await mkdir(dirname(tmp), { recursive: true });
    let size = 0;
    let head = Buffer.alloc(0);
    let ext: string | null = null;
    const limiter = async function* (src: AsyncIterable<Buffer>) {
      for await (const chunk of src) {
        size += chunk.length;
        if (size > maxBytes) throw new TooLargeError();
        if (ext === null) {
          head = Buffer.concat([head, chunk]).subarray(0, 64);
          if (head.length >= 16) {
            ext = check(head);
            if (!ext) throw new UnsupportedFileError();
          }
        }
        yield chunk;
      }
    };
    try {
      await pipeline(source, limiter, createWriteStream(tmp, { flags: 'wx' }));
      if (ext === null) ext = head.length ? check(head) : null;
      if (!ext) throw new UnsupportedFileError();
      const key = join(folder, `${randomUUID()}.${ext}`).split(sep).join('/');
      await rename(tmp, this.pathFor(key));
      return { key, size, ext };
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  /** The database version of putStream: collects the upload in memory (within maxBytes), then saves it. */
  private async putStreamToDatabase(folder: string, source: Readable, maxBytes: number, check: (head: Buffer) => string | null) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of source as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) {
        source.destroy();
        throw new TooLargeError();
      }
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const ext = data.length ? check(data.subarray(0, 64)) : null;
    if (!ext) throw new UnsupportedFileError();
    const key = await this.put(folder, ext, data);
    return { key, size, ext };
  }

  async size(key: string): Promise<number> {
    if (this.inDatabase) {
      const f = await this.db().storedFile.findUnique({ where: { key }, select: { sizeBytes: true } });
      if (!f) throw Object.assign(new Error(`File not found: ${key}`), { code: 'ENOENT' });
      return f.sizeBytes;
    }
    return (await stat(this.pathFor(key))).size;
  }

  /** Reads part of a file (for video playback, which asks for pieces as it plays). `end` is included. */
  stream(key: string, start?: number, end?: number): Readable {
    if (this.inDatabase) {
      const out = new Readable({ read() {} });
      this.dbRead(key).then(
        (data) => {
          out.push(data.subarray(start ?? 0, end === undefined ? undefined : end + 1));
          out.push(null);
        },
        (e: Error) => out.destroy(e),
      );
      return out;
    }
    return createReadStream(this.pathFor(key), { start, end });
  }

  get(key: string): Promise<Buffer> {
    if (this.inDatabase) return this.dbRead(key);
    return readFile(this.pathFor(key));
  }

  async remove(key: string): Promise<void> {
    if (this.inDatabase) {
      await this.db().storedFile.deleteMany({ where: { key } });
      return;
    }
    await rm(this.pathFor(key), { force: true });
  }
}

export class TooLargeError extends Error {}
export class UnsupportedFileError extends Error {}
