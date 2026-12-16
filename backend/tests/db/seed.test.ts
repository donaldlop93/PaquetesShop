import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seed, SEED_ACCOUNT_CODES } from '../../prisma/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('TEST_DATABASE_URL is required for database integration tests');
}

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

const seedEnv = {
  NODE_ENV: 'test',
  JINOTEGA_LAT: '13.0911111',
  JINOTEGA_LNG: '-86.0022222',
  SEED_ADMIN_EMAIL: 'admin@paquetes.test',
  SEED_ADMIN_PASSWORD: 'TestAdmin123!',
} as NodeJS.ProcessEnv;

const seededDate = new Date('2026-01-01T00:00:00.000Z');

async function seededSnapshot() {
  const branch = await prisma.branch.findUnique({
    where: { code: 'JINOTEGA' },
    select: { id: true, code: true, isMain: true, latitude: true, longitude: true },
  });
  const rate = await prisma.exchangeRate.findUnique({
    where: { rateDate: seededDate },
    select: { id: true, officialRate: true },
  });
  const tariffs = await prisma.tariff.findMany({
    where: { code: { in: ['AIR', 'MAR'] } },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, ratePerLb: true, isTaxable: true, minWeight: true, roundUpWeight: true },
  });
  const accounts = await prisma.account.findMany({
    where: { code: { in: [...SEED_ACCOUNT_CODES] } },
    orderBy: { code: 'asc' },
    select: { id: true, code: true },
  });
  const setting = await prisma.systemSetting.findUnique({
    where: { id: 'default' },
    select: { id: true, autoLockerEnabled: true },
  });
  const payrollConfigs = await prisma.payrollConfig.findMany({
    where: { effectiveFrom: seededDate },
    select: { id: true, inssSalaryCapNio: true, minWageNio: true },
  });
  const users = await prisma.user.findMany({
    where: { email: { endsWith: '@paquetes.test' } },
    orderBy: { email: 'asc' },
    select: { id: true, email: true, role: true },
  });
  const userBranches = await prisma.userBranch.findMany({
    where: { userId: { in: users.map((u) => u.id) } },
    select: { userId: true, branchId: true },
  });

  return {
    branch,
    rate: rate ? { ...rate, officialRate: rate.officialRate.toString() } : null,
    tariffs: tariffs.map((t) => ({
      id: t.id,
      code: t.code,
      ratePerLb: t.ratePerLb.toString(),
      isTaxable: t.isTaxable,
      minWeight: t.minWeight.toString(),
      roundUpWeight: t.roundUpWeight,
    })),
    accounts,
    setting,
    payrollConfigs: payrollConfigs.map((p) => ({
      id: p.id,
      inssSalaryCapNio: p.inssSalaryCapNio?.toString() ?? null,
      minWageNio: p.minWageNio?.toString() ?? null,
    })),
    users,
    userBranches,
  };
}

describe('idempotent initial seed', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('seeds base data and remains idempotent on a second run', async () => {
    await seed(prisma, seedEnv);
    const first = await seededSnapshot();

    expect(first.branch).not.toBeNull();
    expect(first.branch?.isMain).toBe(true);
    expect(first.branch?.latitude).not.toBeNull();
    expect(first.branch?.longitude).not.toBeNull();

    expect(first.rate).not.toBeNull();
    expect(first.tariffs.map((t) => ({ code: t.code, rate: t.ratePerLb }))).toEqual([
      { code: 'AIR', rate: '6.5' },
      { code: 'MAR', rate: '2.5' },
    ]);
    for (const tariff of first.tariffs) {
      expect(tariff.isTaxable).toBe(false);
      expect(tariff.minWeight).toBe('0');
      expect(tariff.roundUpWeight).toBe(false);
    }

    expect(first.setting?.autoLockerEnabled).toBe(false);
    expect(first.payrollConfigs).toHaveLength(1);
    expect(first.payrollConfigs[0].inssSalaryCapNio).not.toBeNull();
    expect(first.payrollConfigs[0].minWageNio).not.toBeNull();

    const requiredAccounts = [
      '1101.01',
      '1101.02',
      '1102.01',
      '1103.01',
      '1103.02',
      '2102.01',
      '2103.02',
      '4101.04',
      '4202.01',
      '5301.02',
    ];
    const seededCodes = new Set(first.accounts.map((a) => a.code));
    for (const code of requiredAccounts) {
      expect(seededCodes.has(code), `falta cuenta ${code}`).toBe(true);
    }

    const devRoles = first.users
      .filter((u) => u.email !== 'admin@paquetes.test')
      .map((u) => u.role)
      .sort();
    expect(devRoles).toEqual(['CAJERO', 'CONTADOR', 'OPERADOR_BODEGA', 'REPARTIDOR']);
    expect(first.users.find((u) => u.email === 'admin@paquetes.test')?.role).toBe('ADMIN');

    await seed(prisma, seedEnv);
    const second = await seededSnapshot();
    expect(second).toEqual(first);
  });

  it('rejects a seed run without explicit NODE_ENV', async () => {
    const { NODE_ENV: _nodeEnv, ...envWithoutNodeEnv } = seedEnv;
    await expect(seed(prisma, envWithoutNodeEnv)).rejects.toThrow(/Configuración de seed inválida/);
  });

  it('rotates existing admin and dev password hashes when SEED_ADMIN_PASSWORD changes', async () => {
    const rotatedEnv = { ...seedEnv, SEED_ADMIN_PASSWORD: 'RotatedAdmin456!' };
    await seed(prisma, rotatedEnv);

    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@paquetes.test' },
      select: { passwordHash: true },
    });
    expect(await bcrypt.compare('RotatedAdmin456!', admin.passwordHash)).toBe(true);

    const dev = await prisma.user.findUniqueOrThrow({
      where: { email: 'cajero@paquetes.test' },
      select: { passwordHash: true },
    });
    expect(await bcrypt.compare('RotatedAdmin456!', dev.passwordHash)).toBe(true);
  });
});
