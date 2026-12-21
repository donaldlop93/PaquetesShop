import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import { generatePayslipPdf } from '../services/pdf.service.js';
import {
  createPayrollRun,
  getPayrollRun,
  listPayrollRuns,
  serializePayrollRun,
} from '../services/payroll.service.js';
import { toDecimal } from '../utils/decimal.js';

const money = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/));
const moneyPositive = money.refine((value) => toDecimal(value).gt(0), 'amount must be positive');

const adjustmentSchema = z.object({
  employeeId: z.string().trim().min(1),
  amountNio: money,
});
const positiveAdjustmentSchema = z.object({
  employeeId: z.string().trim().min(1),
  amountNio: moneyPositive,
});

const createPayrollRunSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    periodCode: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    commissions: z.array(adjustmentSchema).max(500).optional(),
    otherDeductions: z.array(positiveAdjustmentSchema).max(500).optional(),
  })
  .strict();

const listPayrollRunsSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    periodCode: z.string().trim().min(1).max(7).optional(),
  })
  .strict();

export function createPayrollRunRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listPayrollRunsSchema, req.query);
      const runs = await listPayrollRuns(deps.prisma, req.auth, query);
      res.status(200).json({ runs });
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const run = await getPayrollRun(deps.prisma, req.auth, req.params.id);
      res.status(200).json({ run });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createPayrollRunSchema, req.body);
      const result = await createPayrollRun(deps.prisma, req.auth, input);
      res.status(201).json({ run: serializePayrollRun(result.run), replayed: result.replayed });
    }),
  );

  router.get(
    '/:id/items/:itemId/payslip.pdf',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const runId = req.params.id;
      const itemId = req.params.itemId;

      const run = await deps.prisma.payrollRun.findUnique({
        where: { id: runId },
        include: { branch: { select: { code: true, name: true } }, items: true },
      });
      if (!run) throw new HttpError(404, 'PAYROLL_RUN_NOT_FOUND');
      assertBranchAccess(req.auth, run.branchId);

      const item = await deps.prisma.payrollItem.findUnique({
        where: { id: itemId },
        include: { employee: { include: { user: { select: { fullName: true } } } } },
      });
      if (!item || item.payrollRunId !== runId) {
        throw new HttpError(404, 'PAYROLL_ITEM_NOT_FOUND');
      }

      const employer = run.totalInssPatNio.plus(run.totalInatecNio);
      const provisions = run.items.reduce(
        (sum, line) => sum.plus(line.vacationProvNio).plus(line.aguinaldoProvNio).plus(line.severanceProvNio),
        toDecimal(0),
      );

      const pdf = await generatePayslipPdf({
        branch: { code: run.branch.code, name: run.branch.name },
        periodCode: run.periodCode,
        startDate: run.startDate.toISOString().slice(0, 10),
        endDate: run.endDate.toISOString().slice(0, 10),
        employee: {
          id: item.employee.id,
          fullName: item.employee.user.fullName,
          nationalId: item.employee.nationalId,
          inssNumber: item.employee.inssNumber,
          jobTitle: item.employee.jobTitle,
        },
        item: {
          id: item.id,
          employeeId: item.employeeId,
          employeeName: item.employee.user.fullName,
          baseSalaryNio: item.baseSalaryNio.toFixed(2),
          commissionsNio: item.commissionsNio.toFixed(2),
          grossIncomeNio: item.grossIncomeNio.toFixed(2),
          inssEmployeeNio: item.inssEmployeeNio.toFixed(2),
          irTaxNio: item.irTaxNio.toFixed(2),
          employeeReceivableDeductionNio: item.employeeReceivableDeductionNio.toFixed(2),
          otherDeductionsNio: item.otherDeductionsNio.toFixed(2),
          netPayNio: item.netPayNio.toFixed(2),
          inssEmployerNio: item.inssEmployerNio.toFixed(2),
          inatecNio: item.inatecNio.toFixed(2),
          vacationProvNio: item.vacationProvNio.toFixed(2),
          aguinaldoProvNio: item.aguinaldoProvNio.toFixed(2),
          severanceProvNio: item.severanceProvNio.toFixed(2),
        },
        totals: {
          gross: run.totalGrossNio.toFixed(2),
          net: run.totalNetNio.toFixed(2),
          employer: employer.toFixed(2),
          provisions: provisions.toFixed(2),
        },
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="boleta-${run.periodCode}-${item.id}.pdf"`);
      res.status(200).send(pdf);
    }),
  );

  return router;
}
