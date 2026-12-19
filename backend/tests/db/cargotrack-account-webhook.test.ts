import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { createAccountCallbackToken } from '../../src/services/cargotrack-account.service';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'cargotrack-webhook-secret-0123456789-012345';
const app = createApp({ prisma, jwtSecret: 'cargotrack-webhook-jwt-0123456789-012345', cargotrackWebhookSecret: SECRET });
const created: string[] = [];

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}
async function createPending(expiresAt = new Date(Date.now() + 10 * 60 * 1000)) {
  const tx = `TX-${suffix()}`.toUpperCase();
  const row = await prisma.cargotrackAccountRequest.create({
    data: { externalTransactionId: tx, expiresAt },
  });
  created.push(row.id);
  return { tx, row, token: createAccountCallbackToken(SECRET, tx, expiresAt) };
}

afterEach(async () => {
  if (created.length) await prisma.cargotrackAccountRequest.deleteMany({ where: { id: { in: created } } });
  created.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('CargoTrack account confirmation webhook', () => {
  it('confirms a pending request with a signed token and ignores duplicates without storing password', async () => {
    const { tx, row, token } = await createPending();
    const response = await request(app).get(`/api/v1/webhooks/cargotrack-account/${token}`).query({
      status: '0',
      tid: `TID-${suffix()}`.slice(0, 25),
      cod_control: '778899',
      box_number: 'BOX-001',
      email: 'cliente@example.test',
      password: 'super-secret-password',
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: true, ignored: false, status: 'CONFIRMED', boxNumber: 'BOX-001' });
    const updated = await prisma.cargotrackAccountRequest.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.status).toBe('CONFIRMED');
    expect(updated.boxNumber).toBe('BOX-001');
    expect(updated.email).toBe('cliente@example.test');
    expect(JSON.stringify(updated)).not.toContain('super-secret-password');

    const duplicate = await request(app)
      .post(`/api/v1/webhooks/cargotrack-account/${token}`)
      .send({ status: '0', tid: updated.tid, box_number: 'BOX-OTHER' });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ ok: true, ignored: true, status: 'CONFIRMED', boxNumber: 'BOX-001' });
    expect(duplicate.body.boxNumber).not.toBe('BOX-OTHER');

    const failed = await request(app).get(`/api/v1/webhooks/cargotrack-account/${token}`).query({
      status: '1',
      tid: updated.tid,
    });
    expect(failed.status).toBe(200);
    expect(failed.body.ignored).toBe(true);
  });

  it('rejects invalid, expired and tampered tokens', async () => {
    const { token, row } = await createPending(new Date(Date.now() - 60_000));
    const invalid = await request(app).get('/api/v1/webhooks/cargotrack-account/not-a-valid-token').query({ status: '0', tid: 'T1' });
    expect(invalid.status).toBe(401);
    expect(invalid.body.error).toBe('INVALID_CALLBACK_TOKEN');
    const expired = await request(app).get(`/api/v1/webhooks/cargotrack-account/${token}`).query({ status: '0', tid: 'T1' });
    expect(expired.status).toBe(401);
    expect(expired.body.error).toBe('CALLBACK_TOKEN_EXPIRED');

    const valid = await createPending();
    const tampered = `${valid.token.slice(0, -1)}x`;
    const badSig = await request(app).get(`/api/v1/webhooks/cargotrack-account/${tampered}`).query({ status: '0', tid: 'T2' });
    expect(badSig.status).toBe(401);
    await prisma.cargotrackAccountRequest.deleteMany({ where: { id: row.id } });
  });

  it('marks rejected statuses as FAILED and validates tid', async () => {
    const { token, row } = await createPending();
    const missingTid = await request(app).post(`/api/v1/webhooks/cargotrack-account/${token}`).send({ status: '0' });
    expect(missingTid.status).toBe(422);
    expect(missingTid.body.error).toBe('INVALID_CALLBACK_TID');

    const failed = await request(app).post(`/api/v1/webhooks/cargotrack-account/${token}`).send({ status: '12', tid: `TID-${suffix()}`.slice(0, 25), error: 'DUPLICATE_EMAIL' });
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ ok: false, status: 'FAILED', errorCode: 'DUPLICATE_EMAIL' });
    const updated = await prisma.cargotrackAccountRequest.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.status).toBe('FAILED');
    expect(updated.errorCode).toBe('DUPLICATE_EMAIL');
  });
});
