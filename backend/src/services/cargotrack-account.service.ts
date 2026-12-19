import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';

function sign(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createAccountCallbackToken(secret: string, externalTransactionId: string, expiresAt: Date): string {
  if (!secret) throw new Error('CARGO_TRACK_WEBHOOK_SECRET_REQUIRED');
  const expires = Math.floor(expiresAt.getTime() / 1000);
  const payload = Buffer.from(JSON.stringify({ id: externalTransactionId, exp: expires })).toString('base64url');
  return `${payload}.${sign(secret, payload)}`;
}

export function verifyAccountCallbackToken(secret: string, token: string): { externalTransactionId: string; expiresAt: Date } {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) throw new HttpError(401, 'INVALID_CALLBACK_TOKEN');
  const expected = sign(secret, payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'INVALID_CALLBACK_TOKEN');
  let parsed: { id?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { id?: unknown; exp?: unknown };
  } catch {
    throw new HttpError(401, 'INVALID_CALLBACK_TOKEN');
  }
  if (typeof parsed.id !== 'string' || typeof parsed.exp !== 'number') throw new HttpError(401, 'INVALID_CALLBACK_TOKEN');
  const expiresAt = new Date(parsed.exp * 1000);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() < Date.now()) throw new HttpError(401, 'CALLBACK_TOKEN_EXPIRED');
  return { externalTransactionId: parsed.id, expiresAt };
}

export interface CargotrackAccountCallback {
  status?: unknown;
  tid?: unknown;
  cod_control?: unknown;
  box_number?: unknown;
  email?: unknown;
  error?: unknown;
}

export async function processCargotrackAccountCallback(
  prisma: PrismaClient,
  token: string,
  secret: string,
  payload: CargotrackAccountCallback,
) {
  const { externalTransactionId } = verifyAccountCallbackToken(secret, token);
  return prisma.$transaction(async (tx) => {
    const request = await tx.cargotrackAccountRequest.findUnique({ where: { externalTransactionId } });
    if (!request) throw new HttpError(404, 'ACCOUNT_REQUEST_NOT_FOUND');
    if (request.status !== 'PENDING') {
      return { ok: true, ignored: true, status: request.status, boxNumber: request.boxNumber };
    }
    if (request.expiresAt.getTime() < Date.now()) throw new HttpError(401, 'CALLBACK_TOKEN_EXPIRED');
    const status = String(payload.status ?? '').trim();
    const tid = typeof payload.tid === 'string' ? payload.tid.trim() : '';
    if (!tid || tid.length > 25) throw new HttpError(422, 'INVALID_CALLBACK_TID');
    if (request.tid && request.tid !== tid) throw new HttpError(409, 'CALLBACK_TID_MISMATCH');
    if (status !== '0') {
      const errorCode = typeof payload.error === 'string' ? payload.error.slice(0, 120) : status || 'REJECTED';
      const failed = await tx.cargotrackAccountRequest.update({
        where: { id: request.id },
        data: { status: 'FAILED', tid, errorCode, processedAt: new Date() },
      });
      return { ok: false, ignored: false, status: failed.status, errorCode };
    }
    const updated = await tx.cargotrackAccountRequest.update({
      where: { id: request.id },
      data: {
        status: 'CONFIRMED',
        tid,
        codControl: typeof payload.cod_control === 'string' ? payload.cod_control.trim().slice(0, 40) : null,
        boxNumber: typeof payload.box_number === 'string' ? payload.box_number.trim().slice(0, 80) : null,
        email: typeof payload.email === 'string' ? payload.email.trim().slice(0, 160) : null,
        processedAt: new Date(),
        errorCode: null,
      },
    });
    return { ok: true, ignored: false, status: updated.status, boxNumber: updated.boxNumber };
  });
}
