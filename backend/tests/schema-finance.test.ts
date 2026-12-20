import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getDMMF } from '@prisma/internals';
import { beforeAll, describe, expect, it } from 'vitest';

const schemaPath = fileURLToPath(new URL('../prisma/schema.prisma', import.meta.url));

let dmmf: Awaited<ReturnType<typeof getDMMF>>;
let schemaText: string;

beforeAll(async () => {
  schemaText = await readFile(schemaPath, 'utf8');
  dmmf = await getDMMF({ datamodel: schemaText });
});

function model(name: string) {
  const found = dmmf.datamodel.models.find((item) => item.name === name);
  if (!found) throw new Error(`Modelo ausente: ${name}`);
  return found;
}

function field(modelName: string, fieldName: string) {
  const found = model(modelName).fields.find((item) => item.name === fieldName);
  if (!found) throw new Error(`Campo ausente: ${modelName}.${fieldName}`);
  return found;
}

describe('schema Prisma — contabilidad, caja/pagos, RRHH y notificaciones', () => {
  const financeModels = [
    'ExchangeRate',
    'AccountingPeriod',
    'Account',
    'JournalEntry',
    'JournalLine',
    'CashRegisterSession',
    'CashOverage',
    'Payment',
    'PaymentTender',
    'PaymentAllocation',
    'CustomerLedgerEntry',
    'Supplier',
    'Payable',
    'BusinessExpense',
    'EmployeeProfile',
    'EmployeeReceivable',
    'AttendanceRecord',
    'LeaveRequest',
    'PayrollConfig',
    'PayrollRun',
    'PayrollItem',
    'NotificationOutbox',
    'CodSettlement',
  ];

  it('define los 23 modelos financieros, de caja, RRHH y notificaciones', () => {
    const names = dmmf.datamodel.models.map((item) => item.name);
    for (const name of financeModels) expect(names).toContain(name);
  });

  it('define los enums requeridos por finanzas y RRHH', () => {
    const enums = dmmf.datamodel.enums.map((item) => item.name);
    for (const name of [
      'Currency',
      'AccountType',
      'EntryStatus',
      'PeriodStatus',
      'CashOverageStatus',
      'EmployeeReceivableStatus',
      'AttendanceType',
      'LeaveType',
      'LeaveStatus',
      'ErrandType',
      'ErrandStatus',
      'NotificationStatus',
    ]) {
      expect(enums).toContain(name);
    }
  });

  it('modela arqueo ciego con sobrante pendiente y no como ingreso', () => {
    expect(field('CashOverage', 'branchId')).toBeDefined();
    expect(field('CashOverage', 'cashSessionId')).toBeDefined();
    expect(field('CashOverage', 'amountNio')).toBeDefined();
    expect(field('CashOverage', 'amountUsd')).toBeDefined();
    expect(field('CashOverage', 'status').type).toBe('CashOverageStatus');
    expect(field('CashOverage', 'resolvedById').isRequired).toBe(false);
    expect(field('CashOverage', 'resolvedAt').isRequired).toBe(false);
    expect(field('CashOverage', 'resolutionReason').isRequired).toBe(false);
  });

  it('modela cuentas por cobrar de empleados y asistencia con banderas GPS', () => {
    expect(field('EmployeeReceivable', 'employeeId')).toBeDefined();
    expect(field('EmployeeReceivable', 'branchId')).toBeDefined();
    expect(field('EmployeeReceivable', 'amountNio')).toBeDefined();
    expect(field('EmployeeReceivable', 'status').type).toBe('EmployeeReceivableStatus');
    expect(field('AttendanceRecord', 'lowAccuracyFlag').type).toBe('Boolean');
    expect(field('AttendanceRecord', 'outOfGeofenceFlag').type).toBe('Boolean');
    expect(field('AttendanceRecord', 'distanceMeters')).toBeDefined();
    expect(field('AttendanceRecord', 'accuracyMeters')).toBeDefined();
    expect(field('AttendanceRecord', 'clientRecordedAt')).toBeDefined();
    expect(field('AttendanceRecord', 'isOfflineSync')).toBeDefined();
    expect(field('AttendanceRecord', 'branchId')).toBeDefined();
    expect(field('AttendanceRecord', 'employeeId')).toBeDefined();
  });

  it('incluye campos de nómina exigidos por AUD-018', () => {
    expect(field('PayrollConfig', 'inssSalaryCapNio')).toBeDefined();
    expect(field('PayrollConfig', 'minWageNio')).toBeDefined();
    expect(field('PayrollItem', 'otherDeductionsNio')).toBeDefined();
    expect(field('PayrollItem', 'employeeReceivableDeductionNio')).toBeDefined();
  });

  it('acota planilla por sucursal con unicidad de sucursal y período', async () => {
    expect(field('PayrollRun', 'branchId').isRequired).toBe(true);
    expect(field('PayrollRun', 'branch').kind).toBe('object');
    expect(field('Branch', 'payrollRuns').kind).toBe('object');
    const payrollRun = model('PayrollRun');
    const uniqueIndexes = (payrollRun as unknown as {
      uniqueIndexes?: Array<{ name: string | null; fields: string[] }>;
    }).uniqueIndexes ?? [];
    expect(uniqueIndexes.some((index) => index.fields.join(',') === 'branchId,periodCode')).toBe(true);
    expect(schemaText).toContain('@@unique([branchId, periodCode])');
    expect(schemaText).toContain('@@index([periodCode])');
    const migrationSql = await readFile(
      fileURLToPath(new URL('../prisma/migrations/20261220130000_payroll_run_branch/migration.sql', import.meta.url)),
      'utf8',
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX "PayrollRun_branchId_periodCode_key" ON "PayrollRun"("branchId", "periodCode");',
    );
  });

  it('hace idempotente el pago y permite caja nula y vencimiento de crédito', () => {
    expect(field('Payment', 'idempotencyKey').isUnique).toBe(true);
    expect(field('Payment', 'receiptNumber').isUnique).toBe(true);
    expect(field('Payment', 'cashSessionId').isRequired).toBe(false);
    expect(field('Payment', 'dueDate').isRequired).toBe(false);
    expect(field('Payment', 'branchId')).toBeDefined();
    expect(field('CustomerLedgerEntry', 'customerId')).toBeDefined();
    expect(field('CustomerLedgerEntry', 'branchId')).toBeDefined();
    expect(field('CustomerLedgerEntry', 'dueDate')).toBeDefined();
    expect(field('CustomerLedgerEntry', 'balanceNio')).toBeDefined();
    expect(field('CustomerLedgerEntry', 'status')).toBeDefined();
  });

  it('modela journal con sucursal y reversión trazable', () => {
    expect(field('JournalEntry', 'branchId')).toBeDefined();
    expect(field('JournalEntry', 'sourceModule')).toBeDefined();
    expect(field('JournalEntry', 'sourceId')).toBeDefined();
    expect(field('JournalEntry', 'reversedByEntryId').isRequired).toBe(false);
    expect(field('JournalEntry', 'reversedByEntry').kind).toBe('object');
    expect(field('JournalLine', 'debitBase')).toBeDefined();
    expect(field('JournalLine', 'creditBase')).toBeDefined();
    expect(field('JournalLine', 'currency')).toBeDefined();
    expect(field('JournalLine', 'amountOriginal')).toBeDefined();
    expect(field('JournalLine', 'exchangeRate')).toBeDefined();
    expect(field('JournalLine', 'employeeId')).toBeDefined();
  });

  it('defines formal cod settlements and COD collected accumulators', () => {
    expect(model('CodSettlement')).toBeTruthy();
    for (const name of ['shipmentId', 'customerId', 'branchId', 'grossCodNio', 'commissionNio', 'netPayableNio', 'paymentAcctCode', 'settledById', 'settledAt']) {
      expect(field('CodSettlement', name)).toBeTruthy();
    }
    expect(field('CodSettlement', 'shipmentId')?.isUnique).toBe(true);
    expect(field('Shipment', 'codCollectedNio')).toBeTruthy();
    expect(field('DeliveryStop', 'codCollectedNio')).toBeTruthy();
  });

  it('no introduce tenantId ni flags viejos de IVA', () => {
    for (const item of dmmf.datamodel.models) {
      expect(item.fields.map((fieldDef) => fieldDef.name)).not.toContain('tenantId');
    }
    expect(schemaText).not.toContain('taxExempt');
    expect(schemaText).not.toContain('applyTax');
  });
});
