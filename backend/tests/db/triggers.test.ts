import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { PoolClient } from 'pg';
import {
  closePool,
  insertAccount,
  insertBranch,
  insertEntry,
  insertLine,
  insertPeriod,
  insertUser,
  pool,
} from './helpers.js';

const id = (prefix: string) => `${prefix}-${randomUUID()}`;

async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

async function seedJournalBase(
  client: PoolClient,
  status: 'OPEN' | 'CLOSED' = 'OPEN',
  periodCode = id('PER'),
) {
  const branchId = id('BR');
  const userId = id('USR');
  const periodId = id('AP');
  const accountA = id('ACC');
  const accountB = id('ACC');

  await insertBranch(client, branchId, id('CODE'));
  await insertUser(client, userId, id('user').replace(/-/g, ''));
  await insertPeriod(client, periodId, periodCode, status);
  await insertAccount(client, accountA, id('A').slice(0, 20));
  await insertAccount(client, accountB, id('B').slice(0, 20));

  return { branchId, userId, periodId, periodCode, accountA, accountB };
}

type JournalBase = Awaited<ReturnType<typeof seedJournalBase>> & { entryId: string };

async function createCommittedJournalBase(): Promise<JournalBase> {
  const client = await pool.connect();
  const branchId = id('BR');
  const userId = id('USR');
  const periodId = id('AP');
  const periodCode = id('PER');
  const accountA = id('ACC');
  const accountB = id('ACC');
  const entryId = id('JE');

  try {
    await client.query('BEGIN');
    await insertBranch(client, branchId, id('CODE'));
    await insertUser(client, userId, id('user').replace(/-/g, ''));
    await insertPeriod(client, periodId, periodCode, 'OPEN');
    await insertAccount(client, accountA, id('A').slice(0, 20));
    await insertAccount(client, accountB, id('B').slice(0, 20));
    await insertEntry(client, entryId, id('E'), periodCode, branchId, userId);
    await insertLine(client, id('JL'), entryId, accountA, '100.00', '0');
    await insertLine(client, id('JL'), entryId, accountB, '0', '100.00');
    await client.query('COMMIT');
    return { branchId, userId, periodId, periodCode, accountA, accountB, entryId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupCommittedJournalBase(base: JournalBase): Promise<void> {
  await withClient(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = $1', [base.entryId]);
      await client.query('DELETE FROM "JournalEntry" WHERE id = $1', [base.entryId]);
      await client.query('DELETE FROM "Account" WHERE id = ANY($1::text[])', [
        [base.accountA, base.accountB],
      ]);
      await client.query('DELETE FROM "AccountingPeriod" WHERE id = $1', [base.periodId]);
      await client.query('DELETE FROM "User" WHERE id = $1', [base.userId]);
      await client.query('DELETE FROM "Branch" WHERE id = $1', [base.branchId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

describe('PostgreSQL integrity triggers', () => {
  afterAll(async () => {
    await closePool();
  });

  it('rejects a journal entry with fewer than two lines at commit', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await expect(client.query('COMMIT')).rejects.toThrow(/al menos 2 líneas/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects a journal entry with zero lines at commit', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await expect(client.query('COMMIT')).rejects.toThrow(/al menos 2 líneas/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects an unbalanced journal entry at commit', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '99.99');
        await expect(client.query('COMMIT')).rejects.toThrow(/descuadrado/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects deleting a journal entry', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');

        await expect(
          client.query('DELETE FROM "JournalEntry" WHERE id = $1', [entryId]),
        ).rejects.toThrow(/Prohibido eliminar asientos contables/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects mutating description of a POSTED journal entry', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');

        await expect(
          client.query('UPDATE "JournalEntry" SET description = $2 WHERE id = $1', [
            entryId,
            'Descripción alterada',
          ]),
        ).rejects.toThrow(/inmutables/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('accepts only POSTED -> REVERSED with reversedByEntryId on a journal entry', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      const reversalId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');
        await insertEntry(client, reversalId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), reversalId, base.accountA, '0', '100.00');
        await insertLine(client, id('JL'), reversalId, base.accountB, '100.00', '0');

        await expect(
          client.query(
            `UPDATE "JournalEntry" SET status = 'REVERSED', "reversedByEntryId" = $2 WHERE id = $1`,
            [entryId, reversalId],
          ),
        ).resolves.toBeDefined();

        const result = await client.query(
          'SELECT status, "reversedByEntryId" FROM "JournalEntry" WHERE id = $1',
          [entryId],
        );
        expect(result.rows[0]).toEqual({ status: 'REVERSED', reversedByEntryId: reversalId });
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('allows marking an entry REVERSED in a CLOSED period with the contra-entry in an OPEN period', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      const reversalId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        const reversalPeriodCode = id('PER');
        await insertPeriod(client, id('AP'), reversalPeriodCode, 'OPEN');
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');
        await client.query(
          'UPDATE "AccountingPeriod" SET status = $2 WHERE id = $1',
          [base.periodId, 'CLOSED'],
        );
        await insertEntry(
          client,
          reversalId,
          id('E'),
          reversalPeriodCode,
          base.branchId,
          base.userId,
        );
        await insertLine(client, id('JL'), reversalId, base.accountA, '0', '100.00');
        await insertLine(client, id('JL'), reversalId, base.accountB, '100.00', '0');

        await expect(
          client.query(
            `UPDATE "JournalEntry" SET status = 'REVERSED', "reversedByEntryId" = $2 WHERE id = $1`,
            [entryId, reversalId],
          ),
        ).resolves.toBeDefined();
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects appending lines to a committed POSTED entry', async () => {
    const base = await createCommittedJournalBase();
    try {
      await withClient(async (client) => {
        await client.query('BEGIN');
        try {
          await expect(
            (async () => {
              await insertLine(client, id('JL'), base.entryId, base.accountA, '1.00', '0');
              await insertLine(client, id('JL'), base.entryId, base.accountB, '0', '1.00');
              await client.query('COMMIT');
            })(),
          ).rejects.toThrow(/ya registrado|no se pueden agregar líneas|inmutable/i);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    } finally {
      await cleanupCommittedJournalBase(base);
    }
  });

  it('rejects appending lines to a committed POSTED entry in a CLOSED period', async () => {
    const base = await createCommittedJournalBase();
    try {
      await withClient(async (client) => {
        await client.query(
          'UPDATE "AccountingPeriod" SET status = $2 WHERE id = $1',
          [base.periodId, 'CLOSED'],
        );
        await client.query('BEGIN');
        try {
          await expect(
            (async () => {
              await insertLine(client, id('JL'), base.entryId, base.accountA, '1.00', '0');
              await insertLine(client, id('JL'), base.entryId, base.accountB, '0', '1.00');
              await client.query('COMMIT');
            })(),
          ).rejects.toThrow(/período cerrado|periodo cerrado|ya registrado|no se pueden agregar líneas/i);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    } finally {
      await cleanupCommittedJournalBase(base);
    }
  });

  it('rejects updating or deleting journal lines', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      const lineId = id('JL');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, lineId, entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');

        await client.query('SAVEPOINT sp_update_line');
        await expect(
          client.query('UPDATE "JournalLine" SET memo = $2 WHERE id = $1', [lineId, 'alterada']),
        ).rejects.toThrow(/inmutables/);
        await client.query('ROLLBACK TO SAVEPOINT sp_update_line');
        await expect(
          client.query('DELETE FROM "JournalLine" WHERE id = $1', [lineId]),
        ).rejects.toThrow(/inmutables/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects inserting a journal entry in a CLOSED accounting period', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client, 'CLOSED');
        await expect(
          insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId),
        ).rejects.toThrow(/período cerrado|periodo cerrado/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('allows only one main branch via partial unique index', async () => {
    await withClient(async (client) => {
      await client.query('BEGIN');
      try {
        // The seed test may already have inserted the main branch; avoid deleting shared fixtures.
        const existingMain = await client.query(
          'SELECT 1 FROM "Branch" WHERE "isMain" = true LIMIT 1',
        );
        if (existingMain.rowCount === 0) {
          await insertBranch(client, id('BR'), id('MAIN'), { isMain: true });
        }
        await expect(
          insertBranch(client, id('BR'), id('MAIN2'), { isMain: true }),
        ).rejects.toThrow(/uq_branch_single_main|duplicate key|llave duplicada/i);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('allows two shipments to share one WarehouseReceipt', async () => {
    await withClient(async (client) => {
      const branchId = id('BR');
      const userId = id('USR');
      const wrId = id('WR');
      await client.query('BEGIN');
      try {
        await insertBranch(client, branchId, id('CODE'));
        await insertUser(client, userId, id('user').replace(/-/g, ''));
        await client.query(
          `INSERT INTO "WarehouseReceipt" (id, number, pieces, "grossWeight", "updatedAt")
           VALUES ($1, $2, 2, 10.50, now())`,
          [wrId, `WR-${randomUUID()}`],
        );

        for (const suffix of ['A', 'B']) {
          await client.query(
            `INSERT INTO "Shipment"
               (id, "idempotencyKey", "trackingCode", "warehouseReceiptId", "branchId", modality,
                "declaredWeightLb", description, "exchangeRateUsed", "createdById", "updatedAt")
             VALUES ($1, $2, $3, $4, $5, 'AIR', 1.25, 'Paquete prueba', 36.6243, $6, now())`,
            [
              id(`SH-${suffix}`),
              id('IDEMP'),
              `PJ-TEST-${suffix}-${randomUUID()}`,
              wrId,
              branchId,
              userId,
            ],
          );
        }

        const result = await client.query(
          'SELECT COUNT(*)::int AS count FROM "Shipment" WHERE "warehouseReceiptId" = $1',
          [wrId],
        );
        expect(result.rows[0].count).toBe(2);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects a journal line with both debit and credit greater than zero', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await expect(
          insertLine(client, id('JL'), entryId, base.accountA, '1.00', '1.00'),
        ).rejects.toThrow(/chk_journal_line_one_side|check constraint|restricción/i);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects REVERSED -> POSTED transition', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      const reversalId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');
        await insertEntry(client, reversalId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), reversalId, base.accountA, '0', '100.00');
        await insertLine(client, id('JL'), reversalId, base.accountB, '100.00', '0');
        await client.query(
          `UPDATE "JournalEntry" SET status = 'REVERSED', "reversedByEntryId" = $2 WHERE id = $1`,
          [entryId, reversalId],
        );

        await expect(
          client.query(
            `UPDATE "JournalEntry" SET status = 'POSTED', "reversedByEntryId" = NULL WHERE id = $1`,
            [entryId],
          ),
        ).rejects.toThrow(/inmutables/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects POSTED -> POSTED status rewrite', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await insertEntry(client, entryId, id('E'), base.periodCode, base.branchId, base.userId);
        await insertLine(client, id('JL'), entryId, base.accountA, '100.00', '0');
        await insertLine(client, id('JL'), entryId, base.accountB, '0', '100.00');

        await expect(
          client.query(`UPDATE "JournalEntry" SET status = 'POSTED' WHERE id = $1`, [entryId]),
        ).rejects.toThrow(/inmutables/);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });

  it('rejects inserting a REVERSED entry without reversedByEntryId', async () => {
    await withClient(async (client) => {
      const entryId = id('JE');
      await client.query('BEGIN');
      try {
        const base = await seedJournalBase(client);
        await expect(
          client.query(
            `INSERT INTO "JournalEntry"
               (id, "entryNumber", "entryDate", "periodCode", "branchId", "sourceModule", "sourceId", description, status, "createdById")
             VALUES ($1, $2, '2026-12-16', $3, $4, 'TEST', $2, 'Asiento de prueba', 'REVERSED', $5)`,
            [entryId, id('E'), base.periodCode, base.branchId, base.userId],
          ),
        ).rejects.toThrow(/chk_journal_entry_reversed_requires_reversal|check constraint|restricción/i);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });
});
