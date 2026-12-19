import { HttpError } from '../http/errors.js';

export function normalizeNicaraguaPhone(raw: string): string {
  const digits = raw.replace(/\D+/g, '');
  let national: string;
  if (digits.length === 8) {
    national = digits;
  } else if (digits.length === 11 && digits.startsWith('505')) {
    national = digits.slice(3);
  } else {
    throw new HttpError(422, 'INVALID_PHONE');
  }
  if (!/^[2578]\d{7}$/.test(national)) {
    throw new HttpError(422, 'INVALID_PHONE');
  }
  return `505${national}`;
}
