import type { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { assertBranchAccess } from '../middleware/auth.js';
import type { AuthContext } from '../types/express.js';
import { formatDateOnly, periodBounds } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { calculateInss, calculateIrMonthly, type PayrollConfigRates } from './mitrab.service.js';

type DecimalLike = { toFixed: (digits: number) => string };

export interface PayrollAdjustment {
  employeeId: string;
  amountNio: string;
}

export interface CreatePayrollRunInput {
  branchId?: string;
  periodCode: string;
  commissions?: PayrollAdjustment[];
  otherDeductions?: PayrollAdjustment[];
}

export interface ListPayrollRunsQuery {
  branchId?: string;
  periodCode?: string;
}

export const payrollRunInclude = {
  branch: { select: { id: true, code: true } },
  items: {
    include: {
      employee: { include: { user: { select: { fullName: true } } } },
    },
  },
} satisfies Prisma.PayrollRunInclude;

export type PayrollRunRow = Prisma.PayrollRunGetPayload<{ include: typeof payrollRunInclude }>;

export interface SerializedPayrollItem {
  id: string;
  employeeId: string;
  employeeName: string;
  baseSalaryNio: string;
  commissionsNio: string;
  grossIncomeNio: string;
  inssEmployeeNio: string;
  irTaxNio: string;
  employeeReceivableDeductionNio: string;
  otherDeductionsNio: string;
  netPayNio: string;
  inssEmployerNio: string;
  inatecNio: string;
  vacationProvNio: string;
  aguinaldoProvNio: string;
  severanceProvNio: string;
}

export interface SerializedPayrollRun {
  id: string;
  branchId: string;
  periodCode: string;
  startDate: string;
  endDate: string;
  totalGrossNio: string;
  totalNetNio: string;
  totalInssEmpNio: string;
  totalInssPatNio: string;
  totalInatecNio: string;
  totalIrNio: string;
  journalEntryId: string | null;
  postedById: string;
  createdAt: string;
  items: SerializedPayrollItem[];
}

function money(value: DecimalLike): string {
  return roundHalfUp(value.toFixed(2)).toFixed(2);
}

export function serializePayrollRun(row: PayrollRunRow): SerializedPayrollRun {
  return {
    id: row.id,
    branchId: row.branchId,
    periodCode: row.periodCode,
    startDate: formatDateOnly(row.startDate),
    endDate: formatDateOnly(row.endDate),
    totalGrossNio: money(row.totalGrossNio),
    totalNetNio: money(row.totalNetNio),
    totalInssEmpNio: money(row.totalInssEmpNio),
    totalInssPatNio: money(row.totalInssPatNio),
    totalInatecNio: money(row.totalInatecNio),
    totalIrNio: money(row.totalIrNio),
    journalEntryId: row.journalEntryId,
    postedById: row.postedById,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((item) => ({
      id: item.id,
      employeeId: item.employeeId,
      employeeName: item.employee.user.fullName,
      baseSalaryNio: money(item.baseSalaryNio),
      commissionsNio: money(item.commissionsNio),
      grossIncomeNio: money(item.grossIncomeNio),
      inssEmployeeNio: money(item.inssEmployeeNio),
      irTaxNio: money(item.irTaxNio),
      employeeReceivableDeductionNio: money(item.employeeReceivableDeductionNio),
      otherDeductionsNio: money(item.otherDeductionsNio),
      netPayNio: money(item.netPayNio),
      inssEmployerNio: money(item.inssEmployerNio),
      inatecNio: money(item.inatecNio),
      vacationProvNio: money(item.vacationProvNio),
      aguinaldoProvNio: money(item.aguinaldoProvNio),
      severanceProvNio: money(item.severanceProvNio),
    })),
  };
}

function resolveBranch(actor: AuthContext, branchId?: string): string | undefined {
  if (branchId) {
    assertBranchAccess(actor, branchId);
    return branchId;
  }
  if (actor.role === 'ADMIN') return undefined;
  return actor.branchId;
}

interface ItemPlan {
  employeeId: string;
  baseSalaryNio: string;
  commissionsNio: string;
  grossIncomeNio: string;
  inssEmployeeNio: string;
  irTaxNio: string;
  employeeReceivableDeductionNio: string;
  otherDeductionsNio: string;
  netPayNio: string;
  inssEmployerNio: string;
  inatecNio: string;
  vacationProvNio: string;
  aguinaldoProvNio: string;
  severanceProvNio: string;
  settleIds: string[];
}

export async function createPayrollRun(
  prisma: PrismaClient,
  actor: AuthContext,
  input: CreatePayrollRunInput,
): Promise<{ run: PayrollRunRow; replayed: false }> {
  const branchId = input.branchId ?? actor.branchId;
  assertBranchAccess(actor, branchId);

  const bounds = periodBounds(input.periodCode);
  const startDate = bounds.startDate;
  const endDate = bounds.endDate;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-run:${branchId}:${input.periodCode}`}))::text AS lock`;

    const existing = await tx.payrollRun.findUnique({
      where: { branchId_periodCode: { branchId, periodCode: input.periodCode } },
    });
    if (existing) throw new HttpError(409, 'PAYROLL_RUN_ALREADY_EXISTS');

    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');

    const config = await tx.payrollConfig.findFirst({
      where: { isActive: true, effectiveFrom: { lte: endDate } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!config) throw new HttpError(422, 'PAYROLL_CONFIG_MISSING');

    const employees = await tx.employeeProfile.findMany({
      where: {
        branchId,
        hireDate: { lte: endDate },
        OR: [{ terminationDate: null }, { terminationDate: { gte: startDate } }],
      },
      orderBy: { createdAt: 'asc' },
    });
    if (employees.length === 0) throw new HttpError(422, 'PAYROLL_NO_EMPLOYEES');

    const eligibleIds = new Set(employees.map((employee) => employee.id));

    const commissionsByEmployee = new Map<string, ReturnType<typeof toDecimal>>();
    for (const commission of input.commissions ?? []) {
      if (!eligibleIds.has(commission.employeeId) || commissionsByEmployee.has(commission.employeeId)) {
        throw new HttpError(422, 'PAYROLL_EMPLOYEE_INVALID');
      }
      commissionsByEmployee.set(commission.employeeId, roundHalfUp(commission.amountNio));
    }
    const otherByEmployee = new Map<string, ReturnType<typeof toDecimal>>();
    for (const deduction of input.otherDeductions ?? []) {
      if (!eligibleIds.has(deduction.employeeId) || otherByEmployee.has(deduction.employeeId)) {
        throw new HttpError(422, 'PAYROLL_EMPLOYEE_INVALID');
      }
      otherByEmployee.set(deduction.employeeId, roundHalfUp(deduction.amountNio));
    }

    const configRates: PayrollConfigRates = {
      inssEmployeeRate: config.inssEmployeeRate,
      inssEmployerRate: config.inssEmployerRate,
      inatecRate: config.inatecRate,
      inssSalaryCapNio: config.inssSalaryCapNio,
      minWageNio: config.minWageNio,
      irBracketsJson: config.irBracketsJson,
    };

    const items: ItemPlan[] = [];
    let totalGross = toDecimal(0);
    let totalNet = toDecimal(0);
    let totalInssEmp = toDecimal(0);
    let totalInssPat = toDecimal(0);
    let totalInatec = toDecimal(0);
    let totalIr = toDecimal(0);
    let totalVacation = toDecimal(0);
    let totalAguinaldo = toDecimal(0);
    let totalSeverance = toDecimal(0);
    let totalOther = toDecimal(0);
    let totalReceivable = toDecimal(0);

    for (const employee of employees) {
      const commission = commissionsByEmployee.get(employee.id) ?? toDecimal(0);
      const grossIncomeNio = roundHalfUp(toDecimal(employee.baseSalaryNio).plus(commission));
      const inss = calculateInss({ grossNio: grossIncomeNio.toFixed(2), config: configRates });
      const inssEmp = roundHalfUp(inss.employeeNio);
      const inssPat = roundHalfUp(inss.employerNio);
      const inatec = roundHalfUp(inss.inatecNio);
      const irTax = roundHalfUp(calculateIrMonthly({ grossNio: grossIncomeNio.toFixed(2), config: configRates }));

      const otherDeductionsNio = otherByEmployee.get(employee.id) ?? toDecimal(0);
      const availableBeforeReceivable = grossIncomeNio.minus(inssEmp).minus(irTax).minus(otherDeductionsNio);
      if (availableBeforeReceivable.isNegative()) {
        throw new HttpError(422, 'PAYROLL_DEDUCTIONS_EXCEED_NET');
      }

      const vacationProvNio = roundHalfUp(
        grossIncomeNio.mul(config.vacationDaysPerMo).div(30),
      );
      const aguinaldoProvNio = roundHalfUp(grossIncomeNio.mul(config.aguinaldoMonthlyPct));
      const severanceProvNio = roundHalfUp(grossIncomeNio.div(12));

      let remainingBudget = availableBeforeReceivable;
      let employeeReceivableDeductionNio = toDecimal(0);
      const settleIds: string[] = [];
      if (remainingBudget.gt(0)) {
        const receivables = await tx.employeeReceivable.findMany({
          where: { employeeId: employee.id, branchId, status: 'OPEN' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        for (const receivable of receivables) {
          const amount = roundHalfUp(receivable.amountNio);
          if (amount.lte(remainingBudget)) {
            employeeReceivableDeductionNio = employeeReceivableDeductionNio.plus(amount);
            remainingBudget = remainingBudget.minus(amount);
            settleIds.push(receivable.id);
          }
        }
      }

      const netPayNio = roundHalfUp(availableBeforeReceivable.minus(employeeReceivableDeductionNio));

      items.push({
        employeeId: employee.id,
        baseSalaryNio: roundHalfUp(employee.baseSalaryNio).toFixed(2),
        commissionsNio: commission.toFixed(2),
        grossIncomeNio: grossIncomeNio.toFixed(2),
        inssEmployeeNio: inssEmp.toFixed(2),
        irTaxNio: irTax.toFixed(2),
        employeeReceivableDeductionNio: employeeReceivableDeductionNio.toFixed(2),
        otherDeductionsNio: otherDeductionsNio.toFixed(2),
        netPayNio: netPayNio.toFixed(2),
        inssEmployerNio: inssPat.toFixed(2),
        inatecNio: inatec.toFixed(2),
        vacationProvNio: vacationProvNio.toFixed(2),
        aguinaldoProvNio: aguinaldoProvNio.toFixed(2),
        severanceProvNio: severanceProvNio.toFixed(2),
        settleIds,
      });

      totalGross = totalGross.plus(grossIncomeNio);
      totalNet = totalNet.plus(netPayNio);
      totalInssEmp = totalInssEmp.plus(inssEmp);
      totalInssPat = totalInssPat.plus(inssPat);
      totalInatec = totalInatec.plus(inatec);
      totalIr = totalIr.plus(irTax);
      totalVacation = totalVacation.plus(vacationProvNio);
      totalAguinaldo = totalAguinaldo.plus(aguinaldoProvNio);
      totalSeverance = totalSeverance.plus(severanceProvNio);
      totalOther = totalOther.plus(otherDeductionsNio);
      totalReceivable = totalReceivable.plus(employeeReceivableDeductionNio);
    }

    const run = await tx.payrollRun.create({
      data: {
        branchId,
        periodCode: input.periodCode,
        startDate,
        endDate,
        totalGrossNio: totalGross.toFixed(2),
        totalNetNio: totalNet.toFixed(2),
        totalInssEmpNio: totalInssEmp.toFixed(2),
        totalInssPatNio: totalInssPat.toFixed(2),
        totalInatecNio: totalInatec.toFixed(2),
        totalIrNio: totalIr.toFixed(2),
        postedById: actor.userId,
        items: {
          create: items.map((item) => ({
            employeeId: item.employeeId,
            baseSalaryNio: item.baseSalaryNio,
            commissionsNio: item.commissionsNio,
            grossIncomeNio: item.grossIncomeNio,
            inssEmployeeNio: item.inssEmployeeNio,
            irTaxNio: item.irTaxNio,
            employeeReceivableDeductionNio: item.employeeReceivableDeductionNio,
            otherDeductionsNio: item.otherDeductionsNio,
            netPayNio: item.netPayNio,
            inssEmployerNio: item.inssEmployerNio,
            inatecNio: item.inatecNio,
            vacationProvNio: item.vacationProvNio,
            aguinaldoProvNio: item.aguinaldoProvNio,
            severanceProvNio: item.severanceProvNio,
          })),
        },
      },
    });

    const totalProvision = totalVacation.plus(totalAguinaldo).plus(totalSeverance);
    const withholdings = totalInssEmp
      .plus(totalIr)
      .plus(totalInssPat)
      .plus(totalInatec)
      .plus(totalOther);

    const lines: Array<Record<string, unknown>> = [
      {
        accountCode: '5201.02',
        debitBase: totalGross.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalGross.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Sueldos ${input.periodCode}`,
      },
      {
        accountCode: '5201.03',
        debitBase: totalInssPat.plus(totalInatec).toFixed(2),
        currency: 'NIO',
        amountOriginal: totalInssPat.plus(totalInatec).toFixed(2),
        exchangeRate: '1.0000',
        memo: `Cuota patronal ${input.periodCode}`,
      },
      {
        accountCode: '5201.04',
        debitBase: totalProvision.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalProvision.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Provisiones laborales ${input.periodCode}`,
      },
      {
        accountCode: '2104.01',
        creditBase: totalNet.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalNet.toFixed(2),
        exchangeRate: '1.0000',
        memo: 'Nómina neta por pagar',
      },
      {
        accountCode: '2104.02',
        creditBase: withholdings.toFixed(2),
        currency: 'NIO',
        amountOriginal: withholdings.toFixed(2),
        exchangeRate: '1.0000',
        memo: 'Retenciones y deducciones por pagar',
      },
    ];
    if (totalVacation.gt(0)) {
      lines.push({
        accountCode: '2105.01',
        creditBase: totalVacation.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalVacation.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Provisión vacaciones ${input.periodCode}`,
      });
    }
    if (totalAguinaldo.gt(0)) {
      lines.push({
        accountCode: '2105.02',
        creditBase: totalAguinaldo.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalAguinaldo.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Provisión aguinaldo ${input.periodCode}`,
      });
    }
    if (totalSeverance.gt(0)) {
      lines.push({
        accountCode: '2105.03',
        creditBase: totalSeverance.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalSeverance.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Provisión indemnización ${input.periodCode}`,
      });
    }
    if (totalReceivable.gt(0)) {
      lines.push({
        accountCode: '1103.02',
        creditBase: totalReceivable.toFixed(2),
        currency: 'NIO',
        amountOriginal: totalReceivable.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Deducción CxC empleados ${input.periodCode}`,
      });
    }

    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: endDate,
      branchId,
      sourceModule: 'PAYROLL',
      sourceId: run.id,
      description: `Planilla ${input.periodCode} ${branch.code}`,
      createdById: actor.userId,
      lines: lines as never,
    });

    for (const item of items) {
      for (const receivableId of item.settleIds) {
        await tx.employeeReceivable.update({
          where: { id: receivableId },
          data: {
            status: 'SETTLED',
            settlementJournalEntryId: entry.id,
            settlementCashSessionId: null,
            settledMethod: 'PAYROLL_DEDUCTION',
            settledAt: new Date(),
          },
        });
      }
    }

    const updatedRun = await tx.payrollRun.update({
      where: { id: run.id },
      data: { journalEntryId: entry.id },
      include: payrollRunInclude,
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'PAYROLL_RUN_POSTED',
      entityType: 'PayrollRun',
      entityId: run.id,
      metadata: {
        payrollRunId: run.id,
        branchId,
        periodCode: input.periodCode,
        gross: totalGross.toFixed(2),
        net: totalNet.toFixed(2),
        itemsCount: items.length,
        journalEntryId: entry.id,
      },
    });

    return { run: updatedRun, replayed: false };
  });
}

export async function listPayrollRuns(
  prisma: PrismaClient,
  actor: AuthContext,
  query: ListPayrollRunsQuery,
): Promise<SerializedPayrollRun[]> {
  const branchId = resolveBranch(actor, query.branchId);
  const rows = await prisma.payrollRun.findMany({
    where: {
      ...(branchId !== undefined ? { branchId } : {}),
      ...(query.periodCode ? { periodCode: query.periodCode } : {}),
    },
    include: payrollRunInclude,
    orderBy: [{ periodCode: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  return rows.map(serializePayrollRun);
}

export async function getPayrollRun(
  prisma: PrismaClient,
  actor: AuthContext,
  id: string,
): Promise<SerializedPayrollRun> {
  const run = await prisma.payrollRun.findUnique({ where: { id }, include: payrollRunInclude });
  if (!run) throw new HttpError(404, 'PAYROLL_RUN_NOT_FOUND');
  assertBranchAccess(actor, run.branchId);
  return serializePayrollRun(run);
}
