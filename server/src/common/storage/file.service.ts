import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { StoredFilePurpose, type StoredFile } from '@prisma/client';
import { env } from '../../config/env.js';
import type { TransactionClient } from '../../database/prisma.js';
import { prisma } from '../../database/prisma.js';
import { AppError, ErrorCode } from '../errors.js';
import { fileStorage } from './file-storage.js';

type AllowedMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

/** Detects the real file type from magic bytes — the client-supplied MIME type is never trusted. */
export function detectMimeType(buf: Buffer): AllowedMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

const RULES: Record<StoredFilePurpose, { allowed: AllowedMime[]; maxBytes: number; label: string }> = {
  [StoredFilePurpose.IDENTITY_DOCUMENT]: {
    allowed: ['application/pdf', 'image/jpeg', 'image/png'],
    maxBytes: env.MAX_DOCUMENT_UPLOAD_MB * 1024 * 1024,
    label: 'PDF, JPEG or PNG',
  },
  [StoredFilePurpose.PROFILE_PHOTO]: {
    allowed: ['image/jpeg', 'image/png', 'image/webp'],
    maxBytes: env.MAX_PHOTO_UPLOAD_MB * 1024 * 1024,
    label: 'JPEG, PNG or WebP',
  },
};

export const MAX_UPLOAD_BYTES = Math.max(...Object.values(RULES).map((r) => r.maxBytes));

const EXTENSIONS: Record<AllowedMime, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function sanitizeFileName(name: string, mime: AllowedMime) {
  const base = name.replace(/\.[^.]*$/, '').replace(/[^\w.-]+/g, '_').slice(0, 100) || 'file';
  return `${base}.${EXTENSIONS[mime]}`;
}

export interface UploadedFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/**
 * Validates and stores an upload, returning the StoredFile row. Bytes are written before
 * the DB row; if the surrounding transaction fails the orphaned blob is removed.
 */
export async function storeUpload(
  tx: TransactionClient,
  file: UploadedFile | undefined,
  purpose: StoredFilePurpose,
  uploadedByUserId: string,
  onRollback: (key: string) => void,
): Promise<StoredFile> {
  const rule = RULES[purpose];
  if (!file || file.size === 0) throw new AppError(400, ErrorCode.INVALID_FILE, 'A file is required');
  if (file.size > rule.maxBytes) {
    throw new AppError(400, ErrorCode.INVALID_FILE, `File is too large (max ${Math.round(rule.maxBytes / 1024 / 1024)} MB)`);
  }
  const mimeType = detectMimeType(file.buffer);
  if (!mimeType || !rule.allowed.includes(mimeType)) {
    throw new AppError(400, ErrorCode.INVALID_FILE, `Unsupported file type. Allowed: ${rule.label}`);
  }

  const now = new Date();
  const key = `${purpose.toLowerCase()}/${now.getUTCFullYear()}/${randomUUID()}`;
  await fileStorage.save(key, file.buffer);
  onRollback(key);

  return tx.storedFile.create({
    data: {
      purpose,
      storageKey: key,
      originalName: sanitizeFileName(file.originalname, mimeType),
      mimeType,
      sizeBytes: file.size,
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
      uploadedByUserId,
    },
  });
}

/** Runs `work` in a transaction and deletes any blobs it stored if the transaction fails. */
export async function withFileTransaction<T>(work: (tx: TransactionClient, track: (key: string) => void) => Promise<T>) {
  const written: string[] = [];
  try {
    return await prisma.$transaction((tx) => work(tx, (key) => written.push(key)));
  } catch (err) {
    await Promise.all(written.map((key) => fileStorage.remove(key).catch(() => undefined)));
    throw err;
  }
}

/** Streams a private file with headers that prevent caching by shared caches and MIME sniffing. */
export async function sendStoredFile(
  res: Response,
  file: Pick<StoredFile, 'storageKey' | 'mimeType' | 'originalName'>,
  disposition: 'inline' | 'attachment',
) {
  const data = await fileStorage.read(file.storageKey);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', data.length);
  res.setHeader('Content-Disposition', `${disposition}; filename="${file.originalName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(data);
}
