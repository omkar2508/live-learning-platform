import type { RequestHandler } from 'express';
import multer from 'multer';
import { AppError, ErrorCode } from '../common/errors.js';
import { MAX_UPLOAD_BYTES } from '../common/storage/file.service.js';

const parser = multer({
  storage: multer.memoryStorage(),
  // Hard ceiling; per-purpose type/size rules are enforced in file.service.
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 },
});

/** Parses a single multipart file field named `file`, converting multer errors to API errors. */
export function singleFileUpload(): RequestHandler {
  const handler = parser.single('file');
  return (req, res, next) => {
    handler(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : `Upload rejected: ${err.message}`;
        return next(new AppError(400, ErrorCode.INVALID_FILE, message));
      }
      next(err);
    });
  };
}
