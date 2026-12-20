import path from 'node:path';
import express from 'express';
import type { PrismaClient } from '@prisma/client';
import { getPrisma } from './db/prisma.js';
import { errorHandler } from './http/errors.js';
import { createGlobalLimiter, createLockerLimiter, createPublicLimiter } from './middleware/rateLimit.js';
import { createLockerAdminRouter, createLockerRouter } from './routes/locker.routes.js';
import { createPublicRouter } from './routes/public.routes.js';
import { createWhatsappRouter } from './routes/whatsapp.routes.js';
import { createCargotrackAccountWebhookRouter } from './routes/cargotrackAccountWebhook.routes.js';
import { createCodSettlementRouter } from './routes/codSettlement.routes.js';
import type { WhatsappConfig } from './services/whatsapp.service.js';
import { createAccountRouter } from './routes/account.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import type { CargoTrackConfig } from './integrations/cargotrack-client.js';
import { createBranchRouter } from './routes/branch.routes.js';
import { createCashOverageRouter } from './routes/cashOverage.routes.js';
import { createCashSessionRouter } from './routes/cashSession.routes.js';
import { createCargoTrackSyncRouter } from './routes/cargotrackSync.routes.js';
import { createCustomerRouter } from './routes/customer.routes.js';
import { createDashboardRouter } from './routes/dashboard.routes.js';
import { createCargotrackImportRouter } from './routes/cargotrackImport.routes.js';
import { createDeliveryRunRouter } from './routes/deliveryRun.routes.js';
import { createDeliveryStopRouter } from './routes/deliveryStop.routes.js';
import { createDeliveryZoneRouter } from './routes/deliveryZone.routes.js';
import { createEmployeeReceivableRouter } from './routes/employeeReceivable.routes.js';
import { createErrandRouter } from './routes/errand.routes.js';
import { createExpenseRouter } from './routes/expense.routes.js';
import { createHrRouter } from './routes/hr.routes.js';
import { createExchangeRateRouter } from './routes/exchangeRate.routes.js';
import { createJournalRouter } from './routes/journal.routes.js';
import { createPaymentRouter } from './routes/payment.routes.js';
import { createPayableRouter, createSupplierRouter } from './routes/payable.routes.js';
import { createPayrollRunRouter } from './routes/payrollRun.routes.js';
import { createReportsRouter } from './routes/reports.routes.js';
import { createSettingsRouter } from './routes/settings.routes.js';
import { createShipmentRouter } from './routes/shipment.routes.js';
import { createTariffRouter } from './routes/tariff.routes.js';
import { createUploadRouter } from './routes/upload.routes.js';
import { createUserRouter } from './routes/user.routes.js';

export interface AppOptions {
  prisma?: PrismaClient;
  jwtSecret?: string;
  jwtExpiresIn?: string;
  cargotrack?: CargoTrackConfig;
  cargotrackFetch?: typeof fetch;
  uploadDir?: string;
  overageIncomeHoldDays?: number;
  whatsapp?: WhatsappConfig;
  cargotrackWebhookSecret?: string;
}

export interface AppLocals {
  prisma: PrismaClient;
  jwtSecret?: string;
  jwtExpiresIn: string;
  cargotrack?: CargoTrackConfig;
  cargotrackFetch?: typeof fetch;
  uploadDir: string;
  overageIncomeHoldDays: number;
  whatsapp?: WhatsappConfig;
  cargotrackWebhookSecret?: string;
}

export function createApp(options: AppOptions = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const locals: AppLocals = {
    prisma: options.prisma ?? getPrisma(),
    jwtSecret: options.jwtSecret,
    jwtExpiresIn: options.jwtExpiresIn ?? '8h',
    cargotrack: options.cargotrack,
    cargotrackFetch: options.cargotrackFetch,
    uploadDir: options.uploadDir ?? process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads'),
    overageIncomeHoldDays: options.overageIncomeHoldDays ?? 30,
    whatsapp: options.whatsapp,
    cargotrackWebhookSecret: options.cargotrackWebhookSecret,
  };
  app.locals.appDeps = locals;

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.use('/api/v1', createGlobalLimiter());
  app.use('/api/v1/public/lockers', createLockerLimiter(), createLockerRouter(locals));
  app.use('/api/v1/public', createPublicLimiter(), createPublicRouter(locals));
  app.use('/api/v1/webhooks', createWhatsappRouter(locals));
  app.use('/api/v1/webhooks', createCargotrackAccountWebhookRouter(locals));
  if (locals.jwtSecret) {
    app.use('/api/v1/auth', createAuthRouter(locals));
    app.use('/api/v1/branches', createBranchRouter(locals));
    app.use('/api/v1/users', createUserRouter(locals));
    app.use('/api/v1/accounts', createAccountRouter(locals));
  app.use('/api/v1/journal-entries', createJournalRouter(locals));
    app.use('/api/v1/exchange-rates', createExchangeRateRouter(locals));
    app.use('/api/v1/shipments', createCargotrackImportRouter(locals));
    app.use('/api/v1/shipments', createShipmentRouter(locals));
    app.use('/api/v1/tariffs', createTariffRouter(locals));
    app.use('/api/v1/customers', createCustomerRouter(locals));
    app.use('/api/v1/cash-sessions', createCashSessionRouter(locals));
    app.use('/api/v1/expenses', createExpenseRouter(locals));
    app.use('/api/v1/suppliers', createSupplierRouter(locals));
    app.use('/api/v1/payables', createPayableRouter(locals));
    app.use('/api/v1/cod-settlements', createCodSettlementRouter(locals));
    app.use('/api/v1/uploads', createUploadRouter(locals));
    app.use('/api/v1/cash-overages', createCashOverageRouter(locals));
    app.use('/api/v1/hr/employee-ar', createEmployeeReceivableRouter(locals));
    app.use('/api/v1/hr/payroll-runs', createPayrollRunRouter(locals));
    app.use('/api/v1/hr', createHrRouter(locals));
    app.use('/api/v1/payments', createPaymentRouter(locals));
    app.use('/api/v1/reports', createReportsRouter(locals));
    app.use('/api/v1/dashboard', createDashboardRouter(locals));
    app.use('/api/v1/admin/locker-requests', createLockerAdminRouter(locals));
    app.use('/api/v1/admin', createSettingsRouter(locals));
    app.use('/api/v1/delivery-zones', createDeliveryZoneRouter(locals));
    app.use('/api/v1/delivery-runs', createDeliveryRunRouter(locals));
    app.use('/api/v1/delivery-stops', createDeliveryStopRouter(locals));
    app.use('/api/v1/errands', createErrandRouter(locals));
    app.use('/api/v1/integrations/cargotrack', createCargoTrackSyncRouter(locals));
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });
  app.use(errorHandler);

  return app;
}
