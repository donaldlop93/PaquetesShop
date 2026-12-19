import crypto from 'node:crypto';
import type { NotificationOutbox, Prisma, PrismaClient } from '@prisma/client';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export interface WhatsappConfig {
  enabled: boolean;
  graphVersion: string;
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  fetchImpl?: typeof fetch;
}

export const MAX_WHATSAPP_ATTEMPTS = 5;
const OPT_OUT_WORDS = new Set(['BAJA', 'STOP', 'ALTO', 'CANCELAR']);
const MILESTONE_TEMPLATES: Record<string, string> = {
  EN_BODEGA_MIAMI: 'paquete_miami_wr_v1',
  EN_BODEGA_JINOTEGA: 'paquete_listo_retiro_v1',
  EN_RUTA_ENTREGA: 'paquete_en_ruta_v1',
  ENTREGADO: 'paquete_entregado_v1',
};
const CONSOLIDATION_WINDOW_MS = 90 * 1000;

export async function enqueueMilestoneNotification(
  tx: Prisma.TransactionClient,
  shipmentId: string,
  milestone: string,
  now: Date = new Date(),
) {
  const templateName = MILESTONE_TEMPLATES[milestone];
  if (!templateName) return null;
  const shipment = await tx.shipment.findUnique({
    where: { id: shipmentId },
    include: {
      customer: { select: { id: true, fullName: true, phone: true, whatsappOptIn: true, whatsappOptOutAt: true } },
      branch: { select: { address: true, name: true } },
    },
  });
  if (!shipment || !shipment.customerId || !shipment.customer) return null;
  const customer = shipment.customer;
  if (!customer.whatsappOptIn || customer.whatsappOptOutAt !== null) return null;

  const cutoff = new Date(now.getTime() - CONSOLIDATION_WINDOW_MS);
  const existing = await tx.notificationOutbox.findFirst({
    where: {
      customerId: customer.id,
      milestone,
      status: 'PENDING',
      createdAt: { gte: cutoff },
    },
    orderBy: { createdAt: 'desc' },
  });
  const existingPayload = existing?.payloadJson && typeof existing.payloadJson === 'object' && !Array.isArray(existing.payloadJson)
    ? (existing.payloadJson as Record<string, unknown>)
    : {};
  const shipmentIds = Array.from(
    new Set([...(Array.isArray(existingPayload.shipmentIds) ? existingPayload.shipmentIds.map(String) : []), existing?.shipmentId ?? shipment.id]),
  );
  if (!shipmentIds.includes(shipment.id)) shipmentIds.push(shipment.id);

  const grouped = await tx.shipment.findMany({
    where: { id: { in: shipmentIds } },
    select: {
      id: true,
      trackingCode: true,
      declaredWeightLb: true,
      verifiedWeightLb: true,
      totalBaseNio: true,
      paidBaseNio: true,
      receivedByName: true,
    },
  });
  let totalWeight = toDecimal(0);
  let totalBilled = toDecimal(0);
  let totalPaid = toDecimal(0);
  const listing = grouped.map((item) => {
    const weight = item.verifiedWeightLb ?? item.declaredWeightLb;
    totalWeight = totalWeight.plus(weight);
    totalBilled = totalBilled.plus(item.totalBaseNio);
    totalPaid = totalPaid.plus(item.paidBaseNio);
    return `${item.trackingCode} (${weight.toFixed(2)} lb)`;
  }).join(', ');
  const balance = roundHalfUp(totalBilled.minus(totalPaid));
  const publicBase = process.env.PUBLIC_TRACKING_BASE_URL ?? `${process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}` : ''}/rastreo`;
  const third =
    milestone === 'EN_BODEGA_MIAMI'
      ? `${roundHalfUp(totalWeight).toFixed(2)} lb`
      : milestone === 'EN_BODEGA_JINOTEGA'
        ? shipment.branch.address
        : milestone === 'EN_RUTA_ENTREGA'
          ? 'Motomandado asignado'
          : shipment.receivedByName ?? 'Receptor';
  const fourth =
    milestone === 'EN_BODEGA_MIAMI'
      ? publicBase
      : milestone === 'EN_BODEGA_JINOTEGA'
        ? `Saldo C$ ${balance.toFixed(2)}`
        : milestone === 'EN_RUTA_ENTREGA'
          ? `A pagar C$ ${balance.toFixed(2)}`
          : `Total C$ ${roundHalfUp(totalBilled).toFixed(2)} / Pagado C$ ${roundHalfUp(totalPaid).toFixed(2)} / Saldo C$ ${balance.toFixed(2)}`;
  const bodyParameters = [customer.fullName, listing || shipment.trackingCode, third, fourth];
  const payloadJson = { shipmentIds, bodyParameters };
  if (existing) {
    return tx.notificationOutbox.update({
      where: { id: existing.id },
      data: { payloadJson, recipientPhone: customer.phone },
    });
  }
  return tx.notificationOutbox.create({
    data: {
      customerId: customer.id,
      milestone,
      groupKey: `${customer.id}:${milestone}:${now.getTime()}`,
      recipientPhone: customer.phone,
      templateName,
      templateLang: 'es',
      payloadJson,
      shipmentId: shipment.id,
      status: 'PENDING',
      nextRetryAt: new Date(now.getTime() + CONSOLIDATION_WINDOW_MS),
    },
  });
}

export function bodyParameters(payloadJson: unknown): string[] {
  if (Array.isArray(payloadJson)) return payloadJson.map((item) => String(item));
  if (payloadJson && typeof payloadJson === 'object') {
    const record = payloadJson as Record<string, unknown>;
    if (Array.isArray(record.bodyParameters)) return record.bodyParameters.map((item) => String(item));
  }
  return [];
}

export function buildTemplateMessage(row: { recipientPhone: string; templateName: string; templateLang: string; payloadJson: unknown }) {
  const parameters = bodyParameters(row.payloadJson).map((text) => ({ type: 'text', text }));
  return {
    messaging_product: 'whatsapp',
    to: row.recipientPhone,
    type: 'template',
    template: {
      name: row.templateName,
      language: { code: row.templateLang },
      ...(parameters.length ? { components: [{ type: 'body', parameters }] } : {}),
    },
  };
}

async function claimBatch(prisma: PrismaClient, limit: number): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "NotificationOutbox"
      WHERE status = 'PENDING' AND "nextRetryAt" <= ${now}
      ORDER BY "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    `;
    for (const row of rows) {
      await tx.notificationOutbox.update({
        where: { id: row.id },
        data: { status: 'SENDING', attempts: { increment: 1 } },
      });
    }
    return rows.map((row) => row.id);
  });
}

function retryDelayMs(attempts: number): number {
  const minutes = Math.min(60, 2 ** Math.max(0, attempts - 1));
  return minutes * 60 * 1000;
}

export async function processNotificationBatch(prisma: PrismaClient, config: WhatsappConfig, limit = 20) {
  if (!config.enabled) return { processed: 0, sent: 0, retried: 0, failed: 0, optedOut: 0 };
  const ids = await claimBatch(prisma, limit);
  const fetchImpl = config.fetchImpl ?? fetch;
  let sent = 0;
  let retried = 0;
  let failed = 0;
  let optedOut = 0;

  for (const id of ids) {
    const row = await prisma.notificationOutbox.findUnique({
      where: { id },
      include: { customer: { select: { whatsappOptIn: true, whatsappOptOutAt: true } } },
    });
    if (!row) continue;
    if (row.customer && (!row.customer.whatsappOptIn || row.customer.whatsappOptOutAt !== null)) {
      await prisma.notificationOutbox.update({ where: { id }, data: { status: 'OPTED_OUT', errorCode: 'CUSTOMER_OPTED_OUT' } });
      optedOut += 1;
      continue;
    }
    if (!config.phoneNumberId || !config.accessToken) {
      await prisma.notificationOutbox.update({
        where: { id },
        data: { status: 'PENDING', nextRetryAt: new Date(Date.now() + 5 * 60 * 1000), errorCode: 'WHATSAPP_NOT_CONFIGURED' },
      });
      retried += 1;
      continue;
    }
    try {
      const response = await fetchImpl(
        `https://graph.facebook.com/${encodeURIComponent(config.graphVersion)}/${encodeURIComponent(config.phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(buildTemplateMessage(row)),
        },
      );
      const body = (await response.json().catch(() => null)) as { messages?: Array<{ id?: string }>; error?: { code?: number; message?: string } } | null;
      if (!response.ok) {
        const message = body?.error?.message ?? `HTTP ${response.status}`;
        if (row.attempts >= MAX_WHATSAPP_ATTEMPTS) {
          await prisma.notificationOutbox.update({
            where: { id },
            data: { status: 'FAILED', errorCode: String(body?.error?.code ?? response.status), errorMessage: message.slice(0, 300) },
          });
          failed += 1;
        } else {
          await prisma.notificationOutbox.update({
            where: { id },
            data: {
              status: 'PENDING',
              nextRetryAt: new Date(Date.now() + retryDelayMs(row.attempts)),
              errorCode: String(body?.error?.code ?? response.status),
              errorMessage: message.slice(0, 300),
            },
          });
          retried += 1;
        }
        continue;
      }
      const wamid = body?.messages?.[0]?.id ?? null;
      await prisma.notificationOutbox.update({
        where: { id },
        data: { status: 'SENT', wamid, sentAt: new Date(), errorCode: null, errorMessage: null },
      });
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'network error';
      if (row.attempts >= MAX_WHATSAPP_ATTEMPTS) {
        await prisma.notificationOutbox.update({
          where: { id },
          data: { status: 'FAILED', errorCode: 'NETWORK_ERROR', errorMessage: message.slice(0, 300) },
        });
        failed += 1;
      } else {
        await prisma.notificationOutbox.update({
          where: { id },
          data: {
            status: 'PENDING',
            nextRetryAt: new Date(Date.now() + retryDelayMs(row.attempts)),
            errorCode: 'NETWORK_ERROR',
            errorMessage: message.slice(0, 300),
          },
        });
        retried += 1;
      }
    }
  }
  return { processed: ids.length, sent, retried, failed, optedOut };
}

export function startWhatsappWorker(prisma: PrismaClient, config: WhatsappConfig, intervalMs = 5000) {
  if (!config.enabled) return () => undefined;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    processNotificationBatch(prisma, config)
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export function verifyWhatsappSignature(appSecret: string, rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!appSecret || !signatureHeader?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const provided = signatureHeader.slice('sha256='.length);
  if (provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'));
  } catch {
    return false;
  }
}

interface MetaStatus {
  id?: string;
  status?: string;
  errors?: Array<{ code?: number; title?: string; message?: string }>;
}
interface MetaMessage {
  from?: string;
  text?: { body?: string };
}

function normalizeMetaPhone(from: string): string {
  const digits = from.replace(/\D+/g, '');
  return digits.startsWith('505') ? digits : digits.length === 8 ? `505${digits}` : digits;
}

export async function processWhatsappWebhook(prisma: PrismaClient, payload: unknown) {
  const result = { statusesUpdated: 0, optOuts: 0, optIns: 0, ignored: 0 };
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const entries = Array.isArray(root.entry) ? root.entry : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const changes = Array.isArray((entry as Record<string, unknown>).changes) ? ((entry as Record<string, unknown>).changes as unknown[]) : [];
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const value = ((change as Record<string, unknown>).value ?? {}) as Record<string, unknown>;
      const statuses = (Array.isArray(value.statuses) ? value.statuses : []) as MetaStatus[];
      for (const status of statuses) {
        if (!status?.id || !status.status) {
          result.ignored += 1;
          continue;
        }
        const row = await prisma.notificationOutbox.findUnique({ where: { wamid: status.id } });
        if (!row) {
          result.ignored += 1;
          continue;
        }
        const now = new Date();
        if (status.status === 'sent') {
          await prisma.notificationOutbox.update({ where: { id: row.id }, data: { status: 'SENT', sentAt: row.sentAt ?? now } });
        } else if (status.status === 'delivered') {
          await prisma.notificationOutbox.update({ where: { id: row.id }, data: { status: 'DELIVERED', deliveredAt: now } });
        } else if (status.status === 'read') {
          await prisma.notificationOutbox.update({ where: { id: row.id }, data: { status: 'READ', readAt: now } });
        } else if (status.status === 'failed') {
          const err = status.errors?.[0];
          await prisma.notificationOutbox.update({
            where: { id: row.id },
            data: { status: 'FAILED', errorCode: err?.code ? String(err.code) : 'META_FAILED', errorMessage: (err?.message ?? err?.title ?? 'Meta failed').slice(0, 300) },
          });
        }
        result.statusesUpdated += 1;
      }
      const messages = (Array.isArray(value.messages) ? value.messages : []) as MetaMessage[];
      for (const message of messages) {
        if (!message?.from) {
          result.ignored += 1;
          continue;
        }
        const phone = normalizeMetaPhone(message.from);
        const customer = await prisma.customer.findUnique({ where: { phone } });
        if (!customer) {
          result.ignored += 1;
          continue;
        }
        const body = (message.text?.body ?? '').trim().toUpperCase();
        if (OPT_OUT_WORDS.has(body)) {
          await prisma.$transaction([
            prisma.customer.update({
              where: { id: customer.id },
              data: { whatsappOptIn: false, whatsappOptOutAt: new Date(), optInSource: 'WHATSAPP_OPTOUT' },
            }),
            prisma.notificationOutbox.updateMany({
              where: { customerId: customer.id, status: { in: ['PENDING', 'SENDING'] } },
              data: { status: 'OPTED_OUT', errorCode: 'CUSTOMER_OPTED_OUT' },
            }),
          ]);
          result.optOuts += 1;
        } else {
          await prisma.customer.update({
            where: { id: customer.id },
            data: { whatsappOptIn: true, whatsappOptInAt: new Date(), whatsappOptOutAt: null, optInSource: 'WHATSAPP_INBOUND' },
          });
          result.optIns += 1;
        }
      }
    }
  }
  return result;
}

export type { NotificationOutbox };
