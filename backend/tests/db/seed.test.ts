import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { seed } from '../../prisma/seed.js';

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

describe('idempotent initial seed', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('seeds base data and remains idempotent on a second run', async () => {
    await seed(prisma, seedEnv);

    const firstCounts = {
      branches: await prisma.branch.count(),
      rates: await prisma.exchangeRate.count(),
      tariffs: await prisma.tariff.count(),
      accounts: await prisma.account.count(),
      payrollConfigs: await prisma.payrollConfig.count(),
      settings: await prisma.systemSetting.count(),
      users: await prisma.user.count(),
      userBranches: await prisma.userBranch.count(),
    };

    const branch = await prisma.branch.findUnique({ where: { code: 'JINOTEGA' } });
    expect(branch).not.toBeNull();
    expect(branch?.isMain).toBe(true);
    expect(branch?.latitude).not.toBeNull();
    expect(branch?.longitude).not.toBeNull();

    const rate = await prisma.exchangeRate.findFirst({ where: { officialRate: '36.6243' } });
    expect(rate).not.toBeNull();

    const tariffs = await prisma.tariff.findMany({
      where: { code: { in: ['AIR', 'MAR'] } },
      orderBy: { code: 'asc' },
    });
    expect(tariffs).toHaveLength(2);
    expect(tariffs.map((t) => ({ code: t.code, rate: t.ratePerLb.toString() }))).toEqual([
      { code: 'AIR', rate: '6.5' },
      { code: 'MAR', rate: '2.5' },
    ]);
    for (const tariff of tariffs) {
      expect(tariff.isTaxable).toBe(false);
      expect(tariff.minWeight.toString()).toBe('0');
      expect(tariff.roundUpWeight).toBe(false);
    }

    const setting = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    expect(setting?.autoLockerEnabled).toBe(false);

    const payrollConfig = await prisma.payrollConfig.findFirst();
    expect(payrollConfig?.inssSalaryCapNio).not.toBeNull();
    expect(payrollConfig?.minWageNio).not.toBeNull();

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
    const accounts = await prisma.account.findMany({
      where: { code: { in: requiredAccounts } },
      select: { code: true },
    });
    expect(accounts.map((a) => a.code).sort()).toEqual(requiredAccounts.sort());

    const devUsers = await prisma.user.findMany({
      where: { email: { endsWith: '@paquetes.test' } },
      select: { role: true },
    });
    expect(devUsers.map((u) => u.role).sort()).toEqual(
      ['ADMIN', 'CAJERO', 'CONTADOR', 'OPERADOR_BODEGA', 'REPARTIDOR'].sort(),
    );

    await seed(prisma, seedEnv);

    const secondCounts = {
      branches: await prisma.branch.count(),
      rates: await prisma.exchangeRate.count(),
      tariffs: await prisma.tariff.count(),
      accounts: await prisma.account.count(),
      payrollConfigs: await prisma.payrollConfig.count(),
      settings: await prisma.systemSetting.count(),
      users: await prisma.user.count(),
      userBranches: await prisma.userBranch.count(),
    };
    expect(secondCounts).toEqual(firstCounts);
  });
});
