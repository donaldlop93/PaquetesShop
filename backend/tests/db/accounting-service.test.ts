import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HttpError } from '../../src/http/errors';
import {
  postJournalEntry,
  reverseJournalEntry,
  serializeJournalEntry,
} from '../../src/services/accounting.service';
import { pool, closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });

const created = {
  branchId: '',
  userId: '',
  periodCodes: [] as string[],
  customAccounts: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function setupBranchAndUser() {
  const branch = await prisma.branch.create({
    data: {
      code: `C${suffix()}`.slice(0, 12).toUpperCase(),
      name: 'Sucursal contable',
      address: 'Direccion prueba',
      phone: '555-0200',
      latitude: 13.0911,
      longitude: -86.0022,
    },
  });
  const user = await prisma.user.create({
    data: {
      username: `ac_${suffix()}`,
      email: `ac_${suffix()}@example.test`,
      passwordHash: 'not-used',
      fullName: 'Contador prueba',
      role: 'CONTADOR',
    },
  });
  created.branchId = branch.id;
  created.userId = user.id;
  return { branchId: branch.id, userId: user.id };
}

async function ensureAccounts() {
  const accounts = [
    { code: '1101.01', name: 'Caja General NIO', type: 'ASSET' as const },
    { code: '4101.02', name: 'Ingresos Flete', type: 'REVENUE' as const },
    { code: '5301.02', name: 'Ajuste por Redondeo', type: 'EXPENSE' as const },
  ];
  for (const account of accounts) {
    await prisma.account.upsert({
      where: { code: account.code },
      update: {},
      create: { ...account, isPostable: true, isActive: true },
    });
  }
}

function expectHttpError(error: unknown, code: string, status: number) {
  expect(error).toBeInstanceOf(HttpError);
  expect((error as HttpError).code).toBe(code);
  expect((error as HttpError).status).toBe(status);
}

async function cleanup() {
  const entries = created.branchId
    ? await prisma.journalEntry.findMany({ where: { branchId: created.branchId }, select: { id: true } })
    : [];
  const entryIds = entries.map((entry) => entry.id);
  const client = await pool.connect();
  try {
    await client.query("SET session_replication_role = 'replica'");
    if (entryIds.length) {
      await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = ANY($1::text[])', [entryIds]);
      await client.query('DELETE FROM "AuditLog" WHERE "entityId" = ANY($1::text[])', [entryIds]);
    }
    if (created.branchId) {
      await client.query('DELETE FROM "JournalEntry" WHERE "branchId" = $1', [created.branchId]);
    }
    if (created.periodCodes.length) {
      await client.query(
        `DELETE FROM "AccountingPeriod" p
         WHERE p."periodCode" = ANY($1::text[])
           AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."periodCode" = p."periodCode")`,
        [created.periodCodes],
      );
    }
    if (created.customAccounts.length) {
      await client.query('DELETE FROM "Account" WHERE code = ANY($1::text[])', [created.customAccounts]);
    }
    await client.query("SET session_replication_role = 'origin'");
  } finally {
    client.release();
  }
  if (created.userId) {
    await prisma.auditLog.deleteMany({ where: { userId: created.userId } });
    await prisma.user.deleteMany({ where: { id: created.userId } });
  }
  if (created.branchId) {
    await prisma.auditLog.deleteMany({ where: { entityId: created.branchId } });
    await prisma.branch.deleteMany({ where: { id: created.branchId } });
  }
  created.branchId = '';
  created.userId = '';
  created.periodCodes = [];
  created.customAccounts = [];
}

beforeAll(async () => {
  await prisma.$connect();
  await ensureAccounts();
});

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

const balancedLines = [
  { accountCode: '1101.01', debitBase: '100.00' },
  { accountCode: '4101.02', creditBase: '100.00' },
];

describe('postJournalEntry', () => {
  it('auto-opens the accounting period and posts a balanced entry', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-01');

    const entry = await postJournalEntry(prisma, {
      entryDate: '2099-01-15',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'src-1',
      description: 'Asiento de prueba',
      createdById: userId,
      lines: balancedLines,
    });

    expect(entry.status).toBe('POSTED');
    expect(entry.periodCode).toBe('2099-01');
    expect(entry.entryNumber).toBe('AS-209901-0001');
    expect(entry.lines).toHaveLength(2);
    const serialized = serializeJournalEntry(entry);
    expect(serialized.entryDate).toBe('2099-01-15');
    expect(serialized.lines[0]).toMatchObject({
      accountCode: '1101.01',
      debitBase: '100.00',
      creditBase: '0.00',
    });

    const period = await prisma.accountingPeriod.findUnique({ where: { periodCode: '2099-01' } });
    expect(period?.status).toBe('OPEN');
  });

  it('uses the highest existing entry suffix when the sequence has gaps', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-11');
    await prisma.accountingPeriod.create({
      data: {
        periodCode: '2099-11',
        startDate: new Date(Date.UTC(2099, 10, 1)),
        endDate: new Date(Date.UTC(2099, 10, 30)),
        status: 'OPEN',
      },
    });
    const [debitAccount, creditAccount] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { code: '1101.01' } }),
      prisma.account.findUniqueOrThrow({ where: { code: '4101.02' } }),
    ]);
    await prisma.journalEntry.create({
      data: {
        entryNumber: 'AS-209911-0005',
        entryDate: new Date(Date.UTC(2099, 10, 10)),
        periodCode: '2099-11',
        branchId,
        sourceModule: 'TEST',
        sourceId: 'gap-seed',
        description: 'gap seed',
        createdById: userId,
        lines: {
          create: [
            {
              accountId: debitAccount.id,
              currency: 'NIO',
              amountOriginal: '100.00',
              exchangeRate: '1.0000',
              debitBase: '100.00',
              creditBase: '0.00',
            },
            {
              accountId: creditAccount.id,
              currency: 'NIO',
              amountOriginal: '100.00',
              exchangeRate: '1.0000',
              debitBase: '0.00',
              creditBase: '100.00',
            },
          ],
        },
      },
    });

    const entry = await postJournalEntry(prisma, {
      entryDate: '2099-11-15',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'gap-next',
      description: 'Después de un hueco',
      createdById: userId,
      lines: balancedLines,
    });

    expect(entry.entryNumber).toBe('AS-209911-0006');
  });

  it('balances a residual of exactly 0.05 against 5301.02 and rejects 0.06', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-02', '2099-03');

    const adjusted = await postJournalEntry(prisma, {
      entryDate: '2099-02-01',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'src-2',
      description: 'Residuo permitido',
      createdById: userId,
      lines: [
        { accountCode: '1101.01', debitBase: '100.05' },
        { accountCode: '4101.02', creditBase: '100.00' },
      ],
    });
    expect(adjusted.lines).toHaveLength(3);
    const adjustment = adjusted.lines.find((line) => line.account.code === '5301.02');
    expect(adjustment?.creditBase.toFixed(2)).toBe('0.05');

    const error = await postJournalEntry(prisma, {
      entryDate: '2099-03-01',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'src-3',
      description: 'Residuo excedido',
      createdById: userId,
      lines: [
        { accountCode: '1101.01', debitBase: '100.06' },
        { accountCode: '4101.02', creditBase: '100.00' },
      ],
    }).catch((caught) => caught);
    expectHttpError(error, 'UNBALANCED_ENTRY', 422);
    expect(await prisma.journalEntry.count({ where: { branchId } })).toBe(1);
  });

  it('rejects malformed lines and invalid accounts without persisting anything', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-04');
    await prisma.account.create({
      data: { code: '9999.01', name: 'Cuenta inactiva', type: 'ASSET', isActive: false },
    });
    created.customAccounts.push('9999.01');

    const badLines = [
      [{ accountCode: '1101.01', debitBase: '10.00' }],
      [{ accountCode: '1101.01', debitBase: '0' }, { accountCode: '4101.02', creditBase: '0' }],
      [{ accountCode: '1101.01', debitBase: '10.00', creditBase: '10.00' }, { accountCode: '4101.02', creditBase: '10.00' }],
      [{ accountCode: '1101.01', debitBase: '-10.00' }, { accountCode: '4101.02', creditBase: '-10.00' }],
      [{ accountCode: '1101.01', debitBase: '10.00' }, { accountCode: '4101.02', creditBase: '10.00' }, { accountCode: '0000.00', debitBase: '1.00' }, { accountCode: '4101.02', creditBase: '1.00' }],
      [{ accountCode: '1101.01', debitBase: '10.00' }, { accountCode: '4101.02', creditBase: '10.00' }, { accountCode: '9999.01', debitBase: '1.00' }, { accountCode: '4101.02', creditBase: '1.00' }],
    ];

    for (const lines of badLines) {
      const error = await postJournalEntry(prisma, {
        entryDate: '2099-04-01',
        branchId,
        sourceModule: 'TEST',
        sourceId: `bad-${Math.random()}`,
        description: 'Asiento inválido',
        createdById: userId,
        lines: lines as never,
      }).catch((caught) => caught);
      expect(error).toBeInstanceOf(HttpError);
      expect([422]).toContain((error as HttpError).status);
    }
    expect(await prisma.journalEntry.count({ where: { branchId } })).toBe(0);
  });

  it('rejects posting in a closed period', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-05');
    await prisma.accountingPeriod.create({
      data: {
        periodCode: '2099-05',
        startDate: new Date('2099-05-01T00:00:00.000Z'),
        endDate: new Date('2099-05-31T00:00:00.000Z'),
        status: 'CLOSED',
      },
    });

    const error = await postJournalEntry(prisma, {
      entryDate: '2099-05-10',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'closed',
      description: 'Período cerrado',
      createdById: userId,
      lines: balancedLines,
    }).catch((caught) => caught);
    expectHttpError(error, 'ACCOUNTING_PERIOD_CLOSED', 422);
    expect(await prisma.journalEntry.count({ where: { branchId } })).toBe(0);
  });

  it('assigns unique consecutive numbers under concurrent posts in the same period', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-06');

    const [first, second] = await Promise.all([
      postJournalEntry(prisma, {
        entryDate: '2099-06-01',
        branchId,
        sourceModule: 'TEST',
        sourceId: 'concurrent-1',
        description: 'Concurrente 1',
        createdById: userId,
        lines: balancedLines,
      }),
      postJournalEntry(prisma, {
        entryDate: '2099-06-02',
        branchId,
        sourceModule: 'TEST',
        sourceId: 'concurrent-2',
        description: 'Concurrente 2',
        createdById: userId,
        lines: balancedLines,
      }),
    ]);

    expect(first.entryNumber).not.toBe(second.entryNumber);
    expect(new Set([first.entryNumber, second.entryNumber]).size).toBe(2);
    expect(first.entryNumber).toMatch(/^AS-209906-\d{4}$/);
    expect(second.entryNumber).toMatch(/^AS-209906-\d{4}$/);
  });

  it('reverses an entry, swaps sides, and refuses a second reversal', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-07', '2099-08');

    const original = await postJournalEntry(prisma, {
      entryDate: '2099-07-10',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'rev-1',
      description: 'Asiento original',
      createdById: userId,
      lines: balancedLines,
    });

    const result = await reverseJournalEntry(prisma, original.id, {
      createdById: userId,
      entryDate: '2099-08-01',
    });

    expect(result.original.status).toBe('REVERSED');
    expect(result.original.reversedByEntryId).toBe(result.reversal.id);
    expect(result.reversal.entryNumber).toBe('AS-209908-0001');
    expect(result.reversal.description).toBe('Reversión: Asiento original');
    const debitLine = result.reversal.lines.find((line) => line.account.code === '4101.02');
    const creditLine = result.reversal.lines.find((line) => line.account.code === '1101.01');
    expect(debitLine?.debitBase.toFixed(2)).toBe('100.00');
    expect(creditLine?.creditBase.toFixed(2)).toBe('100.00');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'JOURNAL_ENTRY_REVERSED', entityId: original.id },
    });
    expect(audit).not.toBeNull();

    const second = await reverseJournalEntry(prisma, original.id, {
      createdById: userId,
      entryDate: '2099-08-01',
    }).catch((caught) => caught);
    expectHttpError(second, 'JOURNAL_ENTRY_ALREADY_REVERSED', 409);
  });

  it('reverses an entry from a closed period into an open period', async () => {
    const { branchId, userId } = await setupBranchAndUser();
    created.periodCodes.push('2099-09', '2099-10');

    const original = await postJournalEntry(prisma, {
      entryDate: '2099-09-10',
      branchId,
      sourceModule: 'TEST',
      sourceId: 'rev-closed',
      description: 'Original período cerrado',
      createdById: userId,
      lines: balancedLines,
    });
    await prisma.accountingPeriod.update({
      where: { periodCode: '2099-09' },
      data: { status: 'CLOSED', closedAt: new Date(), closedById: userId },
    });

    const result = await reverseJournalEntry(prisma, original.id, {
      createdById: userId,
      entryDate: '2099-10-01',
    });
    expect(result.reversal.periodCode).toBe('2099-10');
    expect(result.original.status).toBe('REVERSED');

    const closedPeriodEntry = await prisma.journalEntry.findFirst({
      where: { periodCode: '2099-09', sourceId: 'rev-closed' },
      include: { lines: { include: { account: true } } },
    });
    expect(closedPeriodEntry?.status).toBe('REVERSED');
    const audit = await prisma.auditLog.count({
      where: { action: 'JOURNAL_ENTRY_REVERSED', entityId: original.id },
    });
    expect(audit).toBe(1);
  });

  it('returns 404 when reversing a missing entry', async () => {
    const { userId } = await setupBranchAndUser();
    const error = await reverseJournalEntry(prisma, 'does-not-exist', { createdById: userId }).catch((caught) => caught);
    expectHttpError(error, 'JOURNAL_ENTRY_NOT_FOUND', 404);
  });
});
