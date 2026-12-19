import crypto from 'node:crypto';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { processNotificationBatch } from '../../src/services/whatsapp.service';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const APP_SECRET = 'meta-test-secret-0123456789';
const VERIFY_TOKEN = 'verify-token-test';
const whatsapp = {
  enabled: true,
  graphVersion: 'v21.0',
  phoneNumberId: '123456789',
  accessToken: 'test-access-token',
  appSecret: APP_SECRET,
  verifyToken: VERIFY_TOKEN,
};
const app = createApp({ prisma, jwtSecret: 'whatsapp-test-secret-0123456789-01234', whatsapp });

const created = { customerIds: [] as string[], outboxIds: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}
function phone() {
  return `5058${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
}

async function makeCustomer(optIn = true) {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `WA-${tag}`.slice(0, 20),
      fullName: 'Cliente WhatsApp',
      phone: phone(),
      whatsappOptIn: optIn,
      whatsappOptInAt: optIn ? new Date() : null,
      optInSource: optIn ? 'MOSTRADOR' : null,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function makeOutbox(customerId: string, overrides: Record<string, unknown> = {}) {
  const row = await prisma.notificationOutbox.create({
    data: {
      customerId,
      milestone: 'EN_BODEGA_JINOTEGA',
      groupKey: `group-${suffix()}`,
      recipientPhone: (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).phone,
      templateName: 'paquete_listo_retiro_v1',
      payloadJson: ['Cliente', 'PJ-AIR-00001', 'Jinotega', 'C$ 100.00'],
      shipmentId: null,
      ...overrides,
    },
  });
  created.outboxIds.push(row.id);
  return row;
}

function sign(body: string) {
  return `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
}

afterEach(async () => {
  if (created.outboxIds.length) await prisma.notificationOutbox.deleteMany({ where: { id: { in: created.outboxIds } } });
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  created.outboxIds = [];
  created.customerIds = [];
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('WhatsApp worker and webhook', () => {
  it('sends a pending template notification and stores the wamid', async () => {
    const customer = await makeCustomer(true);
    const row = await makeOutbox(customer.id, { nextRetryAt: new Date('2000-01-01T00:00:00.000Z') });
    let calledUrl = '';
    let calledBody: Record<string, unknown> = {};
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrl = String(input);
      calledBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.test.1' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const result = await processNotificationBatch(prisma, { ...whatsapp, fetchImpl: fakeFetch });
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(calledUrl).toContain('/v21.0/123456789/messages');
    expect(calledBody).toMatchObject({ messaging_product: 'whatsapp', to: customer.phone, type: 'template', template: { name: 'paquete_listo_retiro_v1', language: { code: 'es' } } });
    const updated = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.status).toBe('SENT');
    expect(updated.wamid).toBe('wamid.test.1');
    expect(updated.attempts).toBe(1);
  });

  it('retries failed sends and skips customers without opt-in', async () => {
    const optedIn = await makeCustomer(true);
    const optedOut = await makeCustomer(false);
    const retryRow = await makeOutbox(optedIn.id, { nextRetryAt: new Date('2000-01-01T00:00:00.000Z') });
    const optedOutRow = await makeOutbox(optedOut.id, { nextRetryAt: new Date('2000-01-01T00:00:00.000Z') });
    let fetchCalls = 0;
    const failingFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: { code: 131000, message: 'Temporary failure' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const result = await processNotificationBatch(prisma, { ...whatsapp, fetchImpl: failingFetch });
    expect(result.optedOut).toBeGreaterThanOrEqual(1);
    expect(result.retried).toBeGreaterThanOrEqual(1);
    expect(fetchCalls).toBeGreaterThanOrEqual(1);
    const retried = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: retryRow.id } });
    expect(retried.status).toBe('PENDING');
    expect(retried.attempts).toBe(1);
    expect(retried.nextRetryAt.getTime()).toBeGreaterThan(Date.now());
    const opted = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: optedOutRow.id } });
    expect(opted.status).toBe('OPTED_OUT');
  });

  it('verifies the webhook challenge and rejects invalid signatures', async () => {
    const verify = await request(app).get('/api/v1/webhooks/whatsapp').query({
      'hub.mode': 'subscribe',
      'hub.verify_token': VERIFY_TOKEN,
      'hub.challenge': 'challenge-123',
    });
    expect(verify.status).toBe(200);
    expect(verify.text).toBe('challenge-123');
    const payload = JSON.stringify({ entry: [] });
    const bad = await request(app)
      .post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', 'sha256=deadbeef')
      .send(payload);
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe('INVALID_SIGNATURE');
  });

  it('updates delivery statuses and processes opt-out and inbound opt-in messages', async () => {
    const customer = await makeCustomer(true);
    const row = await makeOutbox(customer.id, { status: 'SENT', wamid: `wamid.${suffix()}` });
    const statusPayload = JSON.stringify({
      entry: [{ changes: [{ value: { statuses: [{ id: row.wamid, status: 'delivered' }] } }] }],
    });
    const delivered = await request(app)
      .post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', sign(statusPayload))
      .send(statusPayload);
    expect(delivered.status).toBe(200);
    expect(delivered.body.result.statusesUpdated).toBe(1);
    const updated = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.status).toBe('DELIVERED');
    expect(updated.deliveredAt).not.toBeNull();

    const pending = await makeOutbox(customer.id);
    const stopPayload = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ from: customer.phone, text: { body: 'BAJA' } }] } }] }],
    });
    const stopped = await request(app)
      .post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', sign(stopPayload))
      .send(stopPayload);
    expect(stopped.status).toBe(200);
    expect(stopped.body.result.optOuts).toBe(1);
    const optedOut = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(optedOut.whatsappOptIn).toBe(false);
    expect(optedOut.whatsappOptOutAt).not.toBeNull();
    const pendingAfter = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: pending.id } });
    expect(pendingAfter.status).toBe('OPTED_OUT');

    const helloPayload = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ from: customer.phone, text: { body: 'Hola' } }] } }] }],
    });
    const optedIn = await request(app)
      .post('/api/v1/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', sign(helloPayload))
      .send(helloPayload);
    expect(optedIn.status).toBe(200);
    expect(optedIn.body.result.optIns).toBe(1);
    const reactivated = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(reactivated.whatsappOptIn).toBe(true);
    expect(reactivated.optInSource).toBe('WHATSAPP_INBOUND');
    expect(reactivated.whatsappOptOutAt).toBeNull();
  });
});
