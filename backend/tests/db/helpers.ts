import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;

if (!url) {
  throw new Error('TEST_DATABASE_URL is required for database integration tests');
}

export const pool = new Pool({ connectionString: url });

export async function closePool(): Promise<void> {
  await pool.end();
}

export async function insertBranch(
  client: PoolClient,
  id: string,
  code: string,
  overrides: { isMain?: boolean } = {},
): Promise<void> {
  await client.query(
    `INSERT INTO "Branch" (id, code, name, address, phone, latitude, longitude, "isMain", "updatedAt")
     VALUES ($1, $2, 'Sucursal prueba', 'Dirección prueba', '555-0100', 13.0911111, -86.0022222, $3, now())`,
    [id, code, overrides.isMain ?? false],
  );
}

export async function insertUser(client: PoolClient, id: string, username: string): Promise<void> {
  await client.query(
    `INSERT INTO "User" (id, username, email, "passwordHash", "fullName", role, "updatedAt")
     VALUES ($1, $2, $3, 'test-hash', 'Usuario prueba', 'ADMIN', now())`,
    [id, username, `${username}@example.test`],
  );
}

export async function insertPeriod(
  client: PoolClient,
  id: string,
  periodCode: string,
  status: 'OPEN' | 'CLOSED' = 'OPEN',
): Promise<void> {
  await client.query(
    `INSERT INTO "AccountingPeriod" (id, "periodCode", "startDate", "endDate", status)
     VALUES ($1, $2, '2026-12-01', '2026-12-31', $3)`,
    [id, periodCode, status],
  );
}

export async function insertAccount(client: PoolClient, id: string, code: string): Promise<void> {
  await client.query(
    `INSERT INTO "Account" (id, code, name, type)
     VALUES ($1, $2, $3, 'ASSET')`,
    [id, code, `Cuenta ${code}`],
  );
}

export async function insertEntry(
  client: PoolClient,
  id: string,
  entryNumber: string,
  periodCode: string,
  branchId: string,
  createdById: string,
): Promise<void> {
  await client.query(
    `INSERT INTO "JournalEntry"
       (id, "entryNumber", "entryDate", "periodCode", "branchId", "sourceModule", "sourceId", description, status, "createdById")
     VALUES ($1, $2, '2026-12-16', $3, $4, 'TEST', $2, 'Asiento de prueba', 'POSTED', $5)`,
    [id, entryNumber, periodCode, branchId, createdById],
  );
}

export async function insertLine(
  client: PoolClient,
  id: string,
  journalEntryId: string,
  accountId: string,
  debitBase: string,
  creditBase: string,
): Promise<void> {
  await client.query(
    `INSERT INTO "JournalLine" (id, "journalEntryId", "accountId", currency, "amountOriginal", "exchangeRate", "debitBase", "creditBase")
     VALUES ($1, $2, $3, 'NIO', 100, 36.6243, $4, $5)`,
    [id, journalEntryId, accountId, debitBase, creditBase],
  );
}
