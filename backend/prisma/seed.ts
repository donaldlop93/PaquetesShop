import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { PrismaClient, type AccountType, type UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

const seedEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    JINOTEGA_LAT: z.coerce
      .number({ invalid_type_error: 'JINOTEGA_LAT es obligatoria y debe ser numérica' })
      .finite(),
    JINOTEGA_LNG: z.coerce
      .number({ invalid_type_error: 'JINOTEGA_LNG es obligatoria y debe ser numérica' })
      .finite(),
    SEED_ADMIN_EMAIL: z.string().email().optional(),
    SEED_ADMIN_PASSWORD: z.string().min(8).optional(),
    INSS_SALARY_CAP_NIO: z.coerce.number().positive().optional(),
    MIN_WAGE_NIO: z.coerce.number().positive().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.SEED_ADMIN_EMAIL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SEED_ADMIN_EMAIL'],
          message: 'SEED_ADMIN_EMAIL es obligatoria en producción',
        });
      }
      if (!data.SEED_ADMIN_PASSWORD) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SEED_ADMIN_PASSWORD'],
          message: 'SEED_ADMIN_PASSWORD es obligatoria en producción',
        });
      }
    }
  });

type SeedEnv = z.infer<typeof seedEnvSchema>;

function parseSeedEnv(env: NodeJS.ProcessEnv): SeedEnv {
  const parsed = seedEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuración de seed inválida: ${details}`);
  }
  return parsed.data;
}

const ACCOUNTS: Array<{ code: string; name: string; type: AccountType }> = [
  { code: '1101.01', name: 'Caja General NIO', type: 'ASSET' },
  { code: '1101.02', name: 'Caja General USD', type: 'ASSET' },
  { code: '1102.01', name: 'Bancos Cuenta Corriente NIO', type: 'ASSET' },
  { code: '1102.02', name: 'Bancos Cuenta Corriente USD', type: 'ASSET' },
  { code: '1103.01', name: 'Cuentas por Cobrar Clientes (CxC)', type: 'ASSET' },
  { code: '1103.02', name: 'Cuentas por Cobrar Empleados / Adelantos', type: 'ASSET' },
  { code: '1104.01', name: 'Crédito Fiscal IVA Acreditable', type: 'ASSET' },
  { code: '2101.01', name: 'Cuentas por Pagar Proveedores (CxP)', type: 'LIABILITY' },
  { code: '2102.01', name: 'IVA Débito Fiscal por Pagar (15%)', type: 'LIABILITY' },
  { code: '2103.01', name: 'Valores Recaudados COD por Liquidar', type: 'LIABILITY' },
  { code: '2103.02', name: 'Fondos de Terceros en Custodia (Mandados)', type: 'LIABILITY' },
  { code: '2104.01', name: 'Nómina Neta por Pagar', type: 'LIABILITY' },
  { code: '2104.02', name: 'Retenciones INSS Laboral + Patronal + INATEC + IR por Pagar', type: 'LIABILITY' },
  { code: '2104.03', name: 'Sobrantes de Caja por Identificar (pendiente revisión)', type: 'LIABILITY' },
  { code: '2105.01', name: 'Provisión Vacaciones por Pagar (MITRAB Art. 76)', type: 'LIABILITY' },
  { code: '2105.02', name: 'Provisión Décimo Tercer Mes / Aguinaldo (Art. 93)', type: 'LIABILITY' },
  { code: '2105.03', name: 'Provisión Indemnización Antigüedad (Art. 45)', type: 'LIABILITY' },
  { code: '3101.01', name: 'Capital Social y Resultados Acumulados', type: 'EQUITY' },
  { code: '4101.01', name: 'Ingresos por Servicios de Paquetería', type: 'REVENUE' },
  { code: '4101.02', name: 'Ingresos por Flete Aéreo (AIR) y Marítimo (MAR)', type: 'REVENUE' },
  { code: '4101.03', name: 'Ingresos por Comisiones de Recaudo COD', type: 'REVENUE' },
  { code: '4101.04', name: 'Ingresos por Servicios de Mandados Generales', type: 'REVENUE' },
  { code: '4109.01', name: 'Descuentos y Anulaciones sobre Servicios', type: 'REVENUE' },
  { code: '4201.01', name: 'Ganancia por Diferencial Cambiario Realizado', type: 'REVENUE' },
  { code: '4202.01', name: 'Sobrante en Arqueo de Caja', type: 'REVENUE' },
  { code: '5101.01', name: 'Costos Directos Flete Miami, Aerolínea y Aduana', type: 'EXPENSE' },
  { code: '5201.01', name: 'Gastos Operativos Generales (Alquiler, Energía, Empaques)', type: 'EXPENSE' },
  { code: '5201.02', name: 'Sueldos, Salarios y Comisiones', type: 'EXPENSE' },
  { code: '5201.03', name: 'Cuota Patronal INSS (21.5%) e INATEC (2%)', type: 'EXPENSE' },
  { code: '5201.04', name: 'Gasto por Provisiones Laborales (Vacaciones, 13vo, Art. 45)', type: 'EXPENSE' },
  { code: '5201.05', name: 'Combustible y Mantenimiento de Motocicletas', type: 'EXPENSE' },
  { code: '5201.06', name: 'Comisiones y Viáticos de Motomandados', type: 'EXPENSE' },
  { code: '5202.01', name: 'Faltante en Arqueo de Caja', type: 'EXPENSE' },
  { code: '5301.01', name: 'Pérdida por Diferencial Cambiario Realizado', type: 'EXPENSE' },
  { code: '5301.02', name: 'Ajuste por Redondeo Monetario', type: 'EXPENSE' },
];

export const SEED_ACCOUNT_CODES = ACCOUNTS.map((account) => account.code);

const TARIFFS = [
  { code: 'AIR', name: 'Flete Aéreo', modality: 'AIR' as const, ratePerLb: '6.50' },
  { code: 'MAR', name: 'Flete Marítimo', modality: 'MAR' as const, ratePerLb: '2.50' },
];

const DEV_USERS: Array<{ username: string; role: UserRole; fullName: string }> = [
  { username: 'contador', role: 'CONTADOR', fullName: 'Contador de prueba' },
  { username: 'cajero', role: 'CAJERO', fullName: 'Cajero de prueba' },
  { username: 'operador_bodega', role: 'OPERADOR_BODEGA', fullName: 'Operador de bodega de prueba' },
  { username: 'repartidor', role: 'REPARTIDOR', fullName: 'Repartidor de prueba' },
];

// Valores provisionales: la validación legal/fiscal definitiva está pendiente con CPA (AUD-018 / handoff §7.3#1).
const PROVISIONAL_IR_BRACKETS = [
  { upTo: 100000, rate: 0, base: 0 },
  { upTo: 200000, rate: 0.15, base: 0 },
  { upTo: 350000, rate: 0.2, base: 15000 },
  { upTo: 500000, rate: 0.25, base: 45000 },
  { upTo: null, rate: 0.3, base: 82500 },
];

export async function seed(prisma: PrismaClient, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const config = parseSeedEnv(env);
  const isProduction = config.NODE_ENV === 'production';

  const adminEmail = config.SEED_ADMIN_EMAIL ?? 'admin@paquetes.test';
  const adminPassword = config.SEED_ADMIN_PASSWORD ?? 'TestAdmin123!';
  const adminPasswordHash = await bcrypt.hash(adminPassword, 10);

  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  const admin = existingAdmin
    ? await prisma.user.update({
        where: { id: existingAdmin.id },
        data: { fullName: 'Administrador', role: 'ADMIN', isActive: true, passwordHash: adminPasswordHash },
      })
    : await prisma.user.create({
        data: {
          username: 'admin',
          email: adminEmail,
          passwordHash: adminPasswordHash,
          fullName: 'Administrador',
          role: 'ADMIN',
        },
      });

  const otherMainBranch = await prisma.branch.findFirst({
    where: { isMain: true, code: { not: 'JINOTEGA' } },
  });
  if (otherMainBranch) {
    throw new Error('Ya existe otra sucursal principal; revise los datos antes de ejecutar el seed');
  }

  const branch = await prisma.branch.upsert({
    where: { code: 'JINOTEGA' },
    update: {
      name: 'Paquetes Jinotega',
      address: '3ra Avenida Noreste, Jinotega, Nicaragua',
      phone: '+505 5862 1714',
      latitude: config.JINOTEGA_LAT,
      longitude: config.JINOTEGA_LNG,
      geofenceRadiusM: 120,
      active: true,
      isMain: true,
    },
    create: {
      code: 'JINOTEGA',
      name: 'Paquetes Jinotega',
      address: '3ra Avenida Noreste, Jinotega, Nicaragua',
      phone: '+505 5862 1714',
      latitude: config.JINOTEGA_LAT,
      longitude: config.JINOTEGA_LNG,
      geofenceRadiusM: 120,
      active: true,
      isMain: true,
    },
  });

  for (const account of ACCOUNTS) {
    await prisma.account.upsert({
      where: { code: account.code },
      update: { name: account.name, type: account.type, isPostable: true, isActive: true },
      create: account,
    });
  }

  const exchangeRateDate = new Date('2026-01-01T00:00:00.000Z');
  await prisma.exchangeRate.upsert({
    where: { rateDate: exchangeRateDate },
    update: {
      officialRate: '36.6243',
      buyRate: '36.6243',
      sellRate: '36.6243',
      source: 'BCN',
    },
    create: {
      rateDate: exchangeRateDate,
      officialRate: '36.6243',
      buyRate: '36.6243',
      sellRate: '36.6243',
      source: 'BCN',
      createdById: admin.id,
    },
  });

  for (const tariff of TARIFFS) {
    await prisma.tariff.upsert({
      where: { code: tariff.code },
      update: {
        name: tariff.name,
        modality: tariff.modality,
        currency: 'USD',
        weightUnit: 'LB',
        ratePerLb: tariff.ratePerLb,
        minWeight: '0',
        roundUpWeight: false,
        isTaxable: false,
        isActive: true,
      },
      create: {
        code: tariff.code,
        name: tariff.name,
        modality: tariff.modality,
        currency: 'USD',
        weightUnit: 'LB',
        ratePerLb: tariff.ratePerLb,
        minWeight: '0',
        roundUpWeight: false,
        isTaxable: false,
        isActive: true,
      },
    });
  }

  const payrollEffectiveFrom = new Date('2026-01-01T00:00:00.000Z');
  const existingPayrollConfig = await prisma.payrollConfig.findFirst({
    where: { effectiveFrom: payrollEffectiveFrom },
  });
  const payrollData = {
    effectiveFrom: payrollEffectiveFrom,
    inssEmployeeRate: '0.0700',
    inssEmployerRate: '0.2150',
    inatecRate: '0.0200',
    vacationDaysPerMo: '2.5000',
    aguinaldoMonthlyPct: '0.0833',
    severanceMaxMonths: 5,
    inssSalaryCapNio: config.INSS_SALARY_CAP_NIO ?? '50000.00',
    minWageNio: config.MIN_WAGE_NIO ?? '10000.00',
    irBracketsJson: PROVISIONAL_IR_BRACKETS,
    isActive: true,
  };
  if (existingPayrollConfig) {
    await prisma.payrollConfig.update({
      where: { id: existingPayrollConfig.id },
      data: payrollData,
    });
  } else {
    await prisma.payrollConfig.create({ data: payrollData });
  }

  await prisma.systemSetting.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default', autoLockerEnabled: false, cargotrackSyncEnabled: true },
  });

  await prisma.userBranch.upsert({
    where: { userId_branchId: { userId: admin.id, branchId: branch.id } },
    update: {},
    create: { userId: admin.id, branchId: branch.id },
  });

  if (!isProduction) {
    const devPasswordHash = await bcrypt.hash(adminPassword, 10);
    for (const user of DEV_USERS) {
      const email = `${user.username}@paquetes.test`;
      const devUser = await prisma.user.upsert({
        where: { email },
        update: { fullName: user.fullName, role: user.role, isActive: true, passwordHash: devPasswordHash },
        create: {
          username: user.username,
          email,
          passwordHash: devPasswordHash,
          fullName: user.fullName,
          role: user.role,
        },
      });
      await prisma.userBranch.upsert({
        where: { userId_branchId: { userId: devUser.id, branchId: branch.id } },
        update: {},
        create: { userId: devUser.id, branchId: branch.id },
      });
    }
  }
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const entryPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (entryPath && import.meta.url === entryPath) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Error ejecutando seed');
    process.exitCode = 1;
  });
}
