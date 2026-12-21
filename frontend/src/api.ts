export interface Branch {
  id: string;
  code: string;
  name: string;
  active: boolean;
  isMain: boolean;
}

export interface BranchDetail extends Branch {
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
}

export interface CreateBranchInput {
  code: string;
  name: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM?: number;
  isMain?: boolean;
}

export interface UpdateBranchInput {
  code?: string;
  name?: string;
  address?: string;
  phone?: string;
  latitude?: number;
  longitude?: number;
  geofenceRadiusM?: number;
  isMain?: boolean;
  active?: boolean;
}

export interface SystemSettings {
  autoLockerEnabled: boolean;
  cargotrackSyncEnabled: boolean;
  updatedById: string | null;
  updatedAt: string;
}

export interface LockerAdminRequest {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  address: string | null;
  notes: string | null;
  status: 'PENDING_REVIEW' | 'PENDING_PROVIDER' | 'ASSIGNED' | 'REJECTED';
  boxNumber: string | null;
  customerId: string | null;
  processedById: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface ManagedUserBranch {
  id: string;
  code: string;
  name: string;
  active: boolean;
  isMain: boolean;
}

export interface ManagedUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
  branches: ManagedUserBranch[];
}

export interface CreateUserInput {
  username: string;
  email: string;
  fullName: string;
  role: string;
  password: string;
  branchIds: string[];
}

export interface UpdateUserInput {
  username?: string;
  email?: string;
  fullName?: string;
  role?: string;
  isActive?: boolean;
  branchIds?: string[];
}

export interface UploadResult {
  upload: { filename: string; url: string; size: number; mimeType: string };
}

export interface Expense {
  id: string;
  branchId: string;
  cashSessionId: string | null;
  expenseDate: string;
  category: string;
  expenseAcctCode: string;
  paymentAcctCode: string;
  description: string;
  currency: 'NIO' | 'USD';
  exchangeRate: string;
  amountOriginal: string;
  amountBaseNio: string;
  receiptImageUrl: string | null;
  journalEntryId: string | null;
  payableId: string | null;
  createdById: string;
  createdAt: string;
}

export interface CreateExpenseInput {
  branchId: string;
  cashSessionId?: string | null;
  expenseDate: string;
  category: string;
  expenseAcctCode: string;
  paymentAcctCode: string;
  description: string;
  currency: 'NIO' | 'USD';
  amountOriginal: string;
  receiptImageUrl?: string | null;
  payable?: {
    supplierId: string;
    invoiceNumber: string;
    installments: Array<{ dueDate: string; amountOriginal: string }>;
  };
}

export interface ExpenseListQuery {
  branchId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface CashOverage {
  id: string;
  branchId: string;
  cashSessionId: string;
  cashSessionClosedAt: string | null;
  currency: 'NIO' | 'USD';
  amountNio: string;
  amountUsd: string;
  status: 'PENDING_REVIEW' | 'RECLASSIFIED' | 'RECOGNIZED_AS_INCOME';
  journalEntryId: string | null;
  resolutionJournalEntryId: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionReason: string | null;
  createdAt: string;
}

export type AttendanceType = 'CHECK_IN' | 'LUNCH_OUT' | 'LUNCH_IN' | 'CHECK_OUT';
export type LeaveType = 'VACATION' | 'SICK' | 'UNPAID' | 'MATERNITY';

export interface Employee {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  username: string;
  branchId: string;
  branch: { id: string; code: string; name: string };
  nationalId: string;
  inssNumber: string | null;
  birthDate: string | null;
  gender: string | null;
  maritalStatus: string | null;
  nationality: string | null;
  address: string | null;
  mobilePhone: string | null;
  homePhone: string | null;
  jobTitle: string | null;
  emergencyContactName: string | null;
  emergencyContactRelationship: string | null;
  emergencyContactPhone: string | null;
  dependentsCount: number | null;
  hireDate: string;
  terminationDate: string | null;
  baseSalaryNio: string;
  vacationDaysTaken: string;
  isCourier: boolean;
  vehiclePlate: string | null;
  outsideGeofenceOk: boolean;
}

export interface EmployeePersonalDetailsInput {
  birthDate?: string | null;
  gender?: string | null;
  maritalStatus?: string | null;
  nationality?: string | null;
  address?: string | null;
  mobilePhone?: string | null;
  homePhone?: string | null;
  jobTitle?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelationship?: string | null;
  emergencyContactPhone?: string | null;
  dependentsCount?: number | null;
}

export interface CreateEmployeeInput extends EmployeePersonalDetailsInput {
  userId: string;
  branchId: string;
  nationalId: string;
  inssNumber?: string | null;
  hireDate: string;
  baseSalaryNio: string;
  isCourier?: boolean;
  vehiclePlate?: string | null;
  outsideGeofenceOk?: boolean;
}

export interface UpdateEmployeeInput extends EmployeePersonalDetailsInput {
  nationalId?: string;
  inssNumber?: string | null;
  hireDate?: string;
  terminationDate?: string | null;
  baseSalaryNio?: string;
  vacationDaysTaken?: string;
  isCourier?: boolean;
  vehiclePlate?: string | null;
  outsideGeofenceOk?: boolean;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  branchId: string;
  type: AttendanceType;
  clientRecordedAt: string | null;
  recordedAt: string;
  isOfflineSync: boolean;
  latitude: string;
  longitude: string;
  accuracyMeters: string;
  distanceMeters: string;
  outOfGeofenceFlag: boolean;
  lowAccuracyFlag: boolean;
  replayed?: boolean;
}

export interface AttendanceInput {
  idempotencyKey: string;
  type: AttendanceType;
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  clientRecordedAt?: string | null;
  isOfflineSync?: boolean;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  daysCount: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvedById: string | null;
  createdAt: string;
}

export interface LeaveRequestInput {
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
}

export interface BenefitsPreview {
  employeeId: string;
  employee: Employee;
  asOfDate: string;
  monthlySalaryNio: string;
  configEffectiveFrom: string;
  vacationBalance: { daysWorked: number; accruedDays: string; takenDays: string; balanceDays: string };
  severance: { totalDays: number; fullYears: number; days: string; amountNio: string | null };
  aguinaldo: { periodStart: string; periodEnd: string; daysInPeriod: number; accruedNio: string };
  inss: { grossNio: string; contributionBaseNio: string; employeeNio: string; employerNio: string; inatecNio: string; minimumWageWarning: boolean };
  ir: { monthlyRetentionNio: string; netNio: string };
}

export interface EmployeeReceivable {
  id: string;
  employeeId: string;
  employeeName: string;
  branchId: string;
  sourceType: string;
  cashSessionId: string | null;
  deliveryRunId: string | null;
  generalErrandId: string | null;
  generalErrandCode: string | null;
  amountNio: string;
  status: 'OPEN' | 'SETTLED';
  originJournalEntryId: string | null;
  settlementJournalEntryId: string | null;
  settlementCashSessionId: string | null;
  settledMethod: string | null;
  notes: string | null;
  createdAt: string;
  settledAt: string | null;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  employeeId?: string | null;
}

export interface LoginResponse {
  token: string;
  expiresIn: string;
  user: AuthUser;
  branches: Branch[];
}

export interface MeResponse {
  user: AuthUser;
  branches: Branch[];
  activeBranchId: string;
}

export interface Customer {
  id: string;
  code: string;
  fullName: string;
  fiscalName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  nationalIdOrRuc: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  creditLimitNio: string;
  creditEnabled: boolean;
  whatsappOptIn: boolean;
  optInAt: string | null;
  whatsappOptOutAt: string | null;
  optInSource: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerInput {
  fullName: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  fiscalName?: string | null;
  taxId?: string | null;
  nationalIdOrRuc?: string | null;
  fiscalAddress?: string | null;
  whatsappOptIn?: boolean;
  creditEnabled?: boolean;
  creditLimitNio?: string;
}

export interface Tariff {
  id: string;
  code: string;
  name: string;
  modality: string;
  currency: 'USD' | 'NIO';
  ratePerLb: string;
  taxRate: string;
  specialArticleFee: string;
  isTaxable: boolean;
  isActive: boolean;
}

export interface ShipmentQuote {
  weightLb: string;
  ratePerLb: string;
  billableWeightLb: string;
  currency: 'USD' | 'NIO';
  exchangeRateUsed: string;
  freightOriginal: string;
  specialFeeOriginal: string;
  discountPercent: string;
  discountAmountOriginal: string;
  subtotalOriginal: string;
  taxOriginal: string;
  totalOriginal: string;
  freightNio: string;
  specialFeeNio: string;
  discountAmountNio: string;
  subtotalNio: string;
  taxNio: string;
  totalNio: string;
  freightUsd: string;
  specialFeeUsd: string;
  discountAmountUsd: string;
  subtotalUsd: string;
  taxUsd: string;
  totalUsd: string;
  tariff: {
    id: string;
    code: string;
    name: string;
    modality: string;
    currency: 'USD' | 'NIO';
    ratePerLb: string;
    taxRate: string;
    specialArticleFee: string;
    isTaxable: boolean;
  };
  customerId: string | null;
  discountRuleId: string | null;
  discountScope: 'CUSTOMER' | 'TARIFF' | null;
  exchangeRateDate: string;
  rateStaleAlert: boolean;
}

export interface ShipmentEvent {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  location: string;
  notes: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface Shipment {
  id: string;
  trackingCode: string;
  cargotrackRef: string | null;
  warehouseReceiptId: string | null;
  warehouseReceipt: {
    id: string;
    number: string;
    pieces: number;
    grossWeight: string;
    notes: string | null;
  } | null;
  carrierTracking: string | null;
  reconciliationStatus: string;
  branchId: string;
  customerId: string | null;
  tariffId: string;
  modality: string;
  declaredWeightLb: string;
  verifiedWeightLb: string | null;
  weightDifferenceLb: string | null;
  lengthIn: string | null;
  widthIn: string | null;
  heightIn: string | null;
  isSpecialArticle: boolean;
  specialFeeAmount: string;
  declaredValueUsd: string | null;
  description: string;
  currency: 'USD' | 'NIO';
  exchangeRateUsed: string;
  tariffRateSnapshot: string | null;
  isTaxableSnapshot: boolean;
  discountPercent: string;
  discountAmountNio: string;
  discountAmountUsd: string;
  subtotalOriginal: string;
  taxOriginal: string;
  totalOriginal: string;
  totalBaseNio: string;
  paidBaseNio: string;
  codAmountNio: string;
  codCollectedNio: string;
  paymentMode: string;
  status: string;
  deliveryAddress: string | null;
  deliveryFeeNio: string;
  deliveryAttemptCount: number;
  whatsappOptIn: boolean;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  events: ShipmentEvent[];
}

export interface CreateShipmentInput {
  idempotencyKey: string;
  branchId: string;
  customerId?: string | null;
  tariffId: string;
  weightLb: string;
  lengthIn?: string | null;
  widthIn?: string | null;
  heightIn?: string | null;
  isSpecialArticle?: boolean;
  declaredValueUsd?: string | null;
  codAmountNio?: string | null;
  paymentMode?: 'PREPAID' | 'FREIGHT_COLLECT' | 'CREDIT' | 'COD';
  description: string;
  warehouseReceipt?: {
    number: string;
    pieces: number;
    grossWeightLb: string;
    notes?: string | null;
  } | null;
  carrierTracking?: string | null;
}

export interface ShipmentListQuery {
  branchId?: string;
  status?: string;
  customerId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export type CodPaymentAcctCode = '1101.01' | '1102.01';
export interface CodSettlement {
  id: string;
  shipmentId: string;
  trackingCode: string;
  customerId: string;
  customerName: string;
  branchId: string;
  grossCodNio: string;
  commissionNio: string;
  netPayableNio: string;
  paymentAcctCode: CodPaymentAcctCode;
  cashSessionId: string | null;
  journalEntryId: string | null;
  settledById: string;
  settledAt: string;
}
export interface PendingCodSettlement {
  shipmentId: string;
  trackingCode: string;
  customerId: string | null;
  customerName: string | null;
  branchId: string;
  totalBaseNio: string;
  paidBaseNio: string;
  codAmountNio: string;
  codCollectedNio: string;
  deliveredAt: string | null;
}
export interface CreateCodSettlementInput {
  shipmentId: string;
  commissionNio?: string;
  paymentAcctCode: CodPaymentAcctCode;
  cashSessionId?: string | null;
}

export interface ImportRowResult {
  rowNumber: number;
  status: 'NUEVA_GUIA' | 'CONCILIAR_INGRESO' | 'DISCREPANCIA_PESO' | 'ERROR';
  trackingCode?: string;
  shipmentId?: string;
  warehouseReceipt?: string;
  messages: string[];
  changed?: boolean;
  weightBeforeLb?: string;
  weightAfterLb?: string;
  totalBeforeNio?: string;
  totalAfterNio?: string;
  incidentCreated?: boolean;
}

export interface ImportResult {
  dryRun: boolean;
  summary: {
    total: number;
    nuevasGuias: number;
    conciliadas: number;
    discrepanciasPeso: number;
    errores: number;
  };
  rows: ImportRowResult[];
}

export type TenderMethod =
  | 'CASH_NIO'
  | 'CASH_USD'
  | 'TRANSFER_NIO'
  | 'TRANSFER_USD'
  | 'CARD_POS'
  | 'CHANGE_RETURN';

export interface CashSession {
  id: string;
  branchId: string;
  cashierUserId: string;
  status: string;
  openingCashNio: string;
  openingCashUsd: string;
  openedAt: string;
  closedAt: string | null;
}

export interface ClosedCashSession extends CashSession {
  expectedCashNio: string;
  expectedCashUsd: string;
  countedCashNio: string | null;
  countedCashUsd: string | null;
  varianceNio: string | null;
  varianceUsd: string | null;
}

export interface PaymentTender {
  id: string;
  method: TenderMethod;
  currency: 'NIO' | 'USD';
  amountOrig: string;
  exchangeRate: string;
  amountBaseNio: string;
  referenceCode: string | null;
}

export interface PaymentAllocation {
  id: string;
  shipmentId: string;
  shipmentTrackingCode?: string | null;
  allocatedBaseNio: string;
}

export interface PaymentLedgerEntry {
  id: string;
  shipmentId: string | null;
  entryType: string;
  dueDate: string | null;
  amountBaseNio: string;
  paidBaseNio: string;
  balanceNio: string;
  status: string;
}

export interface PaymentCustomerSummary {
  id: string;
  code: string;
  fullName: string;
}

export interface Payment {
  id: string;
  receiptNumber: string;
  branchId: string;
  cashSessionId: string | null;
  customerId: string;
  exchangeRate: string;
  totalAppliedNio: string;
  totalTenderedNio: string;
  creditAmountNio: string;
  dueDate: string | null;
  journalEntryId: string | null;
  createdAt: string;
  tenders: PaymentTender[];
  allocations: PaymentAllocation[];
  ledgerEntries: PaymentLedgerEntry[];
  customer?: PaymentCustomerSummary;
}

export interface PaymentListItem extends Payment {
  customer: PaymentCustomerSummary;
}

export interface CreatePaymentInput {
  idempotencyKey: string;
  branchId?: string | null;
  cashSessionId?: string | null;
  customerId: string;
  allocations: Array<{ shipmentId: string; amountBaseNio: string }>;
  tenders: Array<{
    method: TenderMethod;
    currency: 'NIO' | 'USD';
    amountOrig: string;
    referenceCode?: string | null;
  }>;
  useCredit?: boolean;
  creditExceptionReason?: string | null;
}

export interface ExchangeRate {
  id: string;
  rateDate: string;
  officialRate: string;
  buyRate: string;
  sellRate: string;
  source: string;
  createdById: string | null;
  createdAt: string;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  parentCode: string | null;
  isPostable: boolean;
  isActive: boolean;
}

export interface JournalLine {
  id: string;
  accountCode: string;
  accountName: string;
  employeeId: string | null;
  currency: 'NIO' | 'USD';
  amountOriginal: string;
  exchangeRate: string;
  debitBase: string;
  creditBase: string;
  memo: string | null;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  entryDate: string;
  periodCode: string;
  branchId: string;
  sourceModule: string;
  sourceId: string;
  description: string;
  status: 'POSTED' | 'REVERSED';
  reversedByEntryId: string | null;
  createdById: string;
  createdAt: string;
  lines: JournalLine[];
}

export interface JournalLineInput {
  accountCode: string;
  debitBase?: string;
  creditBase?: string;
  currency?: 'NIO' | 'USD';
  amountOriginal?: string;
  exchangeRate?: string;
  memo?: string | null;
}

export interface JournalEntryInput {
  entryDate: string;
  branchId: string;
  description: string;
  lines: JournalLineInput[];
}

export interface JournalEntryListQuery {
  branchId?: string;
  page?: number;
  limit?: number;
}

export interface PaymentListQuery {
  branchId?: string;
  customerId?: string;
  page?: number;
  limit?: number;
}

export interface CustomerLedgerEntry {
  id: string;
  branchId: string;
  shipmentId: string | null;
  shipmentTrackingCode: string | null;
  paymentId: string | null;
  receiptNumber: string | null;
  entryType: string;
  description: string | null;
  dueDate: string | null;
  amountBaseNio: string;
  paidBaseNio: string;
  balanceNio: string;
  status: string;
  isOverdue: boolean;
  createdAt: string;
}

export interface CustomerLedger {
  customer: {
    id: string;
    code: string;
    fullName: string;
    creditEnabled: boolean;
    creditLimitNio: string;
  };
  summary: {
    totalBalanceNio: string;
    overdueBalanceNio: string;
    openEntries: number;
  };
  entries: CustomerLedgerEntry[];
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  rucOrEin: string | null;
  currency: 'NIO' | 'USD';
  phone: string | null;
  createdAt: string;
}

export interface CreateSupplierInput {
  code: string;
  name: string;
  rucOrEin?: string | null;
  currency?: 'NIO' | 'USD';
  phone?: string | null;
}

export interface UpdateSupplierInput {
  name?: string;
  rucOrEin?: string | null;
  currency?: 'NIO' | 'USD';
  phone?: string | null;
}

export interface PayableInstallment {
  id: string;
  installmentNumber: number;
  dueDate: string;
  amountOriginal: string;
  amountBaseNio: string;
  paidOriginal: string;
  paidBaseNio: string;
  balanceBaseNio: string;
}

export type PayableStatus = 'OPEN' | 'PARTIAL' | 'PAID';

export interface Payable {
  id: string;
  supplierId: string;
  supplierName: string | null;
  branchId: string | null;
  invoiceNumber: string;
  currency: 'NIO' | 'USD';
  exchangeRate: string;
  totalOriginal: string;
  totalBaseNio: string;
  paidBaseNio: string;
  balanceBaseNio: string;
  status: PayableStatus;
  dueDate: string;
  nextDueDate: string;
  journalEntryId: string | null;
  createdAt: string;
  installments: PayableInstallment[];
}

export interface PayablePaymentAllocation {
  id: string;
  installmentId: string;
  installmentNumber: number | null;
  amountOriginal: string;
  amountBaseNio: string;
}

export interface PayablePayment {
  id: string;
  payableId: string;
  branchId: string;
  cashSessionId: string | null;
  idempotencyKey: string;
  paymentDate: string;
  paymentAcctCode: string;
  currency: 'NIO' | 'USD';
  exchangeRate: string;
  amountOriginal: string;
  amountBaseNio: string;
  principalBaseNio: string;
  fxGainBaseNio: string;
  fxLossBaseNio: string;
  reference: string | null;
  journalEntryId: string | null;
  createdById: string;
  createdAt: string;
  allocations: PayablePaymentAllocation[];
}

export interface CreatePayablePaymentInput {
  idempotencyKey: string;
  paymentDate: string;
  paymentAcctCode: '1101.01' | '1101.02' | '1102.01' | '1102.02';
  cashSessionId?: string | null;
  amountOriginal: string;
  reference?: string | null;
}

export interface PayableListQuery {
  branchId?: string;
  supplierId?: string;
  status?: 'OPEN' | 'PAID' | 'ALL';
  page?: number;
  limit?: number;
}

export interface PayrollRunItem {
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

export interface PayrollRun {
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
  items: PayrollRunItem[];
}

export interface PayrollAdjustmentInput {
  employeeId: string;
  amountNio: string;
}

export interface CreatePayrollRunInput {
  branchId?: string;
  periodCode: string;
  commissions?: PayrollAdjustmentInput[];
  otherDeductions?: PayrollAdjustmentInput[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers });
  const body = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(response.status, body.error ?? 'REQUEST_FAILED');
  }
  return body;
}

function post<T>(path: string, token: string | null, payload: unknown): Promise<T> {
  return request<T>(
    path,
    { method: 'POST', body: JSON.stringify(payload) },
    token ?? undefined,
  );
}

function patch<T>(path: string, token: string, payload: unknown): Promise<T> {
  return request<T>(path, { method: 'PATCH', body: JSON.stringify(payload) }, token);
}


export interface DeliveryZone { id: string; branchId: string; name: string; feeNio: string; active: boolean; }
export interface DeliveryCourier { id: string; userId: string; fullName: string; vehiclePlate: string | null; }
export interface DeliveryStop {
  id: string; sequence: number; shipmentId: string; trackingCode: string; outcome: 'PENDING' | 'DELIVERED' | 'FAILED_ATTEMPT';
  collectionMethod: TenderMethod | 'PREPAID_OR_CREDIT' | null; collectedNio: string; collectedUsd: string; collectedTransferNio: string;
  transferReference: string | null; settledInCashSession: boolean; receivedByName: string | null; failureReason: string | null;
  latitude: string | null; longitude: string | null; proofPhotoUrl: string | null; isOfflineSync: boolean; syncConflict: boolean;
  deliveryZoneId: string | null; deliveryFeeNio: string; deliveryReceipt: { id: string; receiptNumber: string; provisional: boolean; issuedAt: string } | null;
  shipment: { id: string; trackingCode: string; status: string; currency: string; paymentMode: string; totalBaseNio: string; paidBaseNio: string; codAmountNio: string; codCollectedNio: string; deliveryFeeNio: string; deliveryAttemptCount: number; deliveryAddress: string | null; warehouseReceiptNumber: string | null; customer: { id: string; code: string; fullName: string; phone: string; address: string | null } | null };
}
export interface DeliveryRun {
  id: string; runCode: string; branchId: string; status: 'IN_PROGRESS' | 'SETTLED'; collectionMethod: string | null; vehiclePlate: string | null;
  collectedCashNio: string; collectedCashUsd: string; collectedTransferNio: string; expectedCashNio: string; courierFeeNio: string; journalEntryId: string | null;
  settledInCashSession: boolean; settledCashSessionId: string | null; startedAt: string; settledAt: string | null;
  courier: { id: string; userId: string; fullName: string; vehiclePlate: string | null }; stops: DeliveryStop[];
}
export interface CompleteDeliveryStopInput {
  idempotencyKey: string; outcome: 'DELIVERED' | 'FAILED_ATTEMPT'; collectionMethod?: 'CASH_NIO' | 'CASH_USD' | 'TRANSFER_NIO' | 'PREPAID_OR_CREDIT';
  collectedNio?: string; collectedUsd?: string; collectedTransferNio?: string; transferReference?: string; receivedByName?: string; failureReason?: string;
  latitude?: number; longitude?: number; proofPhotoUrl?: string; clientRecordedAt?: string; isOfflineSync?: boolean;
}

export type ErrandType = 'COMPRA_ENCARGO' | 'MENSAJERIA_LOCAL' | 'TRAMITE_BANCARIO' | 'DILIGENCIA_INTERNA';
export type ErrandStatus = 'ASIGNADO' | 'EN_PROCESO' | 'COMPLETADO' | 'ANULADO';
export interface GeneralErrand {
  id: string;
  errandCode: string;
  branchId: string;
  branch: { id: string; code: string; name: string };
  courier: { id: string; userId: string; fullName: string; vehiclePlate: string | null };
  type: ErrandType;
  requesterName: string;
  requesterPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  description: string;
  purchaseAdvanceNio: string;
  serviceFeeNio: string;
  isInternalCompany: boolean;
  status: ErrandStatus;
  completionLat: string | null;
  completionLng: string | null;
  proofPhotoUrl: string | null;
  completionNotes: string | null;
  journalEntryId: string | null;
  advanceJournalEntryId: string | null;
  createdById: string;
  createdAt: string;
  completedAt: string | null;
}
export interface CreateErrandInput {
  branchId: string;
  courierId: string;
  type: ErrandType;
  requesterName: string;
  requesterPhone?: string;
  pickupAddress: string;
  dropoffAddress: string;
  description: string;
  purchaseAdvanceNio?: string;
  serviceFeeNio?: string;
  isInternalCompany?: boolean;
}
export interface CompleteErrandInput {
  completionLat: number;
  completionLng: number;
  proofPhotoUrl?: string;
  completionNotes?: string;
}

export interface ReportQuery {
  branchId?: string;
  from?: string;
  to?: string;
  asOf?: string;
}
export interface ReportAccountRow {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  debit: string;
  credit: string;
  balance: string;
}
export interface TrialBalanceReport {
  from: string | null;
  to: string;
  rows: ReportAccountRow[];
  totals: { debit: string; credit: string };
}
export interface IncomeStatementReport {
  from: string;
  to: string;
  revenue: ReportAccountRow[];
  expenses: ReportAccountRow[];
  totals: { revenueNio: string; expenseNio: string; netNio: string; marginPct: string };
}
export interface BalanceSheetReport {
  asOf: string;
  assets: ReportAccountRow[];
  liabilities: ReportAccountRow[];
  equity: ReportAccountRow[];
  totals: {
    assetsNio: string;
    liabilitiesNio: string;
    equityNio: string;
    resultNio: string;
    liabilitiesAndEquityNio: string;
    balanced: boolean;
  };
}
export interface AgingTotals {
  CURRENT: string;
  DAYS_1_30: string;
  DAYS_31_60: string;
  DAYS_61_90: string;
  DAYS_OVER_90: string;
  total: string;
}
export interface ArAgingRow {
  id: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  shipmentTrackingCode: string | null;
  description: string | null;
  dueDate: string | null;
  daysOverdue: number;
  bucket: string;
  balanceNio: string;
  status: string;
}
export interface ApAgingRow {
  id: string;
  payableId?: string;
  installmentNumber?: number;
  supplierName: string;
  invoiceNumber: string;
  currency: string;
  dueDate: string;
  daysOverdue: number;
  bucket: string;
  balanceNio: string;
}
export interface ArAgingReport {
  asOf: string;
  rows: ArAgingRow[];
  totals: AgingTotals;
}
export interface ApAgingReport {
  asOf: string;
  rows: ApAgingRow[];
  totals: AgingTotals;
}
export interface CashierDashboardReport {
  branchId: string;
  asOfDate: string;
  jinotega: { total: number; air: number; mar: number; national: number; over7Days: number };
  enTransito: number;
  enRuta: { count: number; pendingCollectionNio: string };
  deliveredToday: number;
  activeErrands: number;
  openCashSession: { open: boolean; sessionId: string | null; expectedCashNio: string; expectedCashUsd: string };
}
export interface ExecutiveDashboardReport {
  from: string;
  to: string;
  kpis: { revenueNio: string; expensesNio: string; netNio: string; marginPct: string; cashFlowNio: string };
  byModality: Array<{ modality: string; count: number; totalBaseNio: string; paidBaseNio: string }>;
  errands: { count: number; serviceFeesNio: string };
}
function reportQueryString(query: ReportQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `?${suffix}` : '';
}

export const api = {
  login(identifier: string, password: string, branchId?: string): Promise<LoginResponse> {
    return post<LoginResponse>('/api/v1/auth/login', null, {
      identifier,
      password,
      ...(branchId ? { branchId } : {}),
    });
  },
  me(token: string): Promise<MeResponse> {
    return request<MeResponse>('/api/v1/auth/me', { method: 'GET' }, token);
  },
  listBranches(token: string): Promise<{ branches: BranchDetail[] }> {
    return request('/api/v1/branches', { method: 'GET' }, token);
  },
  getSettings(token: string): Promise<{ settings: SystemSettings }> {
    return request('/api/v1/admin/settings', { method: 'GET' }, token);
  },
  updateSettings(token: string, input: { autoLockerEnabled?: boolean; cargotrackSyncEnabled?: boolean }): Promise<{ settings: SystemSettings }> {
    return patch('/api/v1/admin/settings', token, input);
  },
  listLockerRequests(token: string): Promise<{ requests: LockerAdminRequest[] }> {
    return request('/api/v1/admin/locker-requests', { method: 'GET' }, token);
  },
  updateLockerRequest(
    token: string,
    id: string,
    input: { status: 'PENDING_REVIEW' | 'ASSIGNED' | 'REJECTED'; boxNumber?: string | null; customerId?: string | null },
  ): Promise<{ request: LockerAdminRequest }> {
    return patch(`/api/v1/admin/locker-requests/${encodeURIComponent(id)}`, token, input);
  },
  createBranch(token: string, input: CreateBranchInput): Promise<{ branch: BranchDetail }> {
    return post('/api/v1/branches', token, input);
  },
  updateBranch(token: string, id: string, input: UpdateBranchInput): Promise<{ branch: BranchDetail }> {
    return patch(`/api/v1/branches/${encodeURIComponent(id)}`, token, input);
  },
  listUsers(token: string): Promise<{ users: ManagedUser[] }> {
    return request('/api/v1/users', { method: 'GET' }, token);
  },
  createUser(token: string, input: CreateUserInput): Promise<{ user: ManagedUser }> {
    return post('/api/v1/users', token, input);
  },
  updateUser(token: string, id: string, input: UpdateUserInput): Promise<{ user: ManagedUser }> {
    return patch(`/api/v1/users/${encodeURIComponent(id)}`, token, input);
  },
  resetUserPassword(token: string, id: string, password: string): Promise<{ ok: boolean }> {
    return post(`/api/v1/users/${encodeURIComponent(id)}/reset-password`, token, { password });
  },
  uploadReceipt(token: string, file: Blob, mimeType: string, branchId: string): Promise<UploadResult> {
    const headers = new Headers({ Authorization: `Bearer ${token}`, 'Content-Type': mimeType });
    const url = `/api/v1/uploads?branchId=${encodeURIComponent(branchId)}`;
    return fetch(url, { method: 'POST', headers, body: file }).then(async (response) => {
      const body = (await response.json().catch(() => ({}))) as { error?: string } & UploadResult;
      if (!response.ok) throw new ApiError(response.status, body.error ?? 'REQUEST_FAILED');
      return body;
    });
  },
  listExpenses(token: string, query: ExpenseListQuery = {}): Promise<{ expenses: Expense[]; pagination: Pagination }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/expenses${suffix}`, { method: 'GET' }, token);
  },
  createExpense(token: string, input: CreateExpenseInput): Promise<{ expense: Expense; journalEntryId: string }> {
    return post('/api/v1/expenses', token, input);
  },
  listSuppliers(token: string, q?: string): Promise<{ suppliers: Supplier[] }> {
    const term = q?.trim();
    const query = term ? `?q=${encodeURIComponent(term)}` : '';
    return request(`/api/v1/suppliers${query}`, { method: 'GET' }, token);
  },
  createSupplier(token: string, input: CreateSupplierInput): Promise<{ supplier: Supplier }> {
    return post('/api/v1/suppliers', token, input);
  },
  updateSupplier(token: string, id: string, input: UpdateSupplierInput): Promise<{ supplier: Supplier }> {
    return patch(`/api/v1/suppliers/${encodeURIComponent(id)}`, token, input);
  },
  listPayables(
    token: string,
    query: PayableListQuery = {},
  ): Promise<{ payables: Payable[]; pagination: Pagination }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/payables${suffix}`, { method: 'GET' }, token);
  },
  getPayable(token: string, id: string): Promise<{ payable: Payable; payments: PayablePayment[] }> {
    return request(`/api/v1/payables/${encodeURIComponent(id)}`, { method: 'GET' }, token);
  },
  createPayablePayment(
    token: string,
    payableId: string,
    input: CreatePayablePaymentInput,
  ): Promise<{ payment: PayablePayment; replayed: boolean }> {
    return post(`/api/v1/payables/${encodeURIComponent(payableId)}/payments`, token, input);
  },
  listCashOverages(
    token: string,
    query: { branchId?: string; status?: CashOverage['status'] } = {},
  ): Promise<{ overages: CashOverage[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/cash-overages${suffix}`, { method: 'GET' }, token);
  },
  resolveCashOverage(
    token: string,
    id: string,
    input: { resolution: 'RECLASSIFIED' | 'RECOGNIZED_AS_INCOME'; targetAccountCode?: string; reason: string },
  ): Promise<{ overage: CashOverage }> {
    return post(`/api/v1/cash-overages/${encodeURIComponent(id)}/resolve`, token, input);
  },
  listEmployeeReceivables(
    token: string,
    query: { branchId?: string; status?: 'OPEN' | 'SETTLED'; employeeId?: string } = {},
  ): Promise<{ receivables: EmployeeReceivable[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/hr/employee-ar${suffix}`, { method: 'GET' }, token);
  },
  settleEmployeeReceivable(
    token: string,
    id: string,
    input: { method: 'CASH_REPLENISHMENT' | 'BANK_TRANSFER'; cashSessionId?: string },
  ): Promise<{ receivable: EmployeeReceivable }> {
    return post(`/api/v1/hr/employee-ar/${encodeURIComponent(id)}/settle`, token, input);
  },
  listEmployees(token: string, branchId?: string): Promise<{ employees: Employee[] }> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return request(`/api/v1/hr/employees${query}`, { method: 'GET' }, token);
  },
  createEmployee(token: string, input: CreateEmployeeInput): Promise<{ employee: Employee }> {
    return post('/api/v1/hr/employees', token, input);
  },
  updateEmployee(token: string, id: string, input: UpdateEmployeeInput): Promise<{ employee: Employee }> {
    return patch(`/api/v1/hr/employees/${encodeURIComponent(id)}`, token, input);
  },
  recordAttendance(token: string, input: AttendanceInput): Promise<{ record: AttendanceRecord }> {
    return post('/api/v1/hr/attendance', token, input);
  },
  listAttendance(
    token: string,
    query: { branchId?: string; employeeId?: string; from?: string; to?: string; limit?: number } = {},
  ): Promise<{ records: AttendanceRecord[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/hr/attendance${suffix}`, { method: 'GET' }, token);
  },
  correctAttendance(
    token: string,
    id: string,
    input: { reason: string; type?: AttendanceType; clientRecordedAt?: string | null },
  ): Promise<{ record: AttendanceRecord }> {
    return post(`/api/v1/hr/attendance/${encodeURIComponent(id)}/correct`, token, input);
  },
  createLeaveRequest(token: string, input: LeaveRequestInput): Promise<{ leaveRequest: LeaveRequest }> {
    return post('/api/v1/hr/leave-requests', token, input);
  },
  listLeaveRequests(
    token: string,
    query: { branchId?: string; employeeId?: string; status?: LeaveRequest['status']; limit?: number } = {},
  ): Promise<{ leaveRequests: LeaveRequest[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/hr/leave-requests${suffix}`, { method: 'GET' }, token);
  },
  resolveLeaveRequest(
    token: string,
    id: string,
    decision: 'APPROVED' | 'REJECTED',
  ): Promise<{ leaveRequest: LeaveRequest }> {
    return post(`/api/v1/hr/leave-requests/${encodeURIComponent(id)}/approve`, token, { decision });
  },
  getBenefitsPreview(token: string, employeeId: string, asOfDate?: string): Promise<{ preview: BenefitsPreview }> {
    const query = asOfDate ? `?asOfDate=${encodeURIComponent(asOfDate)}` : '';
    return request(`/api/v1/hr/employees/${encodeURIComponent(employeeId)}/benefits-preview${query}`, { method: 'GET' }, token);
  },
  listPayrollRuns(
    token: string,
    query: { branchId?: string; periodCode?: string } = {},
  ): Promise<PayrollRun[]> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request<{ runs: PayrollRun[] }>(`/api/v1/hr/payroll-runs${suffix}`, { method: 'GET' }, token).then(
      (body) => body.runs,
    );
  },
  getPayrollRun(token: string, id: string): Promise<PayrollRun> {
    return request<{ run: PayrollRun }>(
      `/api/v1/hr/payroll-runs/${encodeURIComponent(id)}`,
      { method: 'GET' },
      token,
    ).then((body) => body.run);
  },
  createPayrollRun(
    token: string,
    input: CreatePayrollRunInput,
  ): Promise<{ run: PayrollRun; replayed: boolean }> {
    return post('/api/v1/hr/payroll-runs', token, input);
  },
  async downloadPayrollPayslip(token: string, runId: string, itemId: string): Promise<Blob> {
    const response = await fetch(
      `/api/v1/hr/payroll-runs/${encodeURIComponent(runId)}/items/${encodeURIComponent(itemId)}/payslip.pdf`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new ApiError(response.status, data?.error ?? 'REQUEST_FAILED');
    }
    return response.blob();
  },
  listCustomers(token: string, search?: string): Promise<{ customers: Customer[]; total: number }> {
    const query = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return request(`/api/v1/customers${query}`, { method: 'GET' }, token);
  },
  createCustomer(token: string, input: CustomerInput): Promise<{ customer: Customer; created: boolean }> {
    return post('/api/v1/customers', token, input);
  },
  updateCustomer(token: string, id: string, input: Partial<CustomerInput>): Promise<{ customer: Customer }> {
    return patch(`/api/v1/customers/${encodeURIComponent(id)}`, token, input);
  },
  listTariffs(token: string): Promise<{ tariffs: Tariff[] }> {
    return request('/api/v1/tariffs', { method: 'GET' }, token);
  },
  quoteShipment(
    token: string,
    input: { tariffId: string; weightLb: string; customerId?: string | null; isSpecialArticle?: boolean },
  ): Promise<{ quote: ShipmentQuote }> {
    return post('/api/v1/shipments/quote', token, input);
  },
  createShipment(token: string, input: CreateShipmentInput): Promise<{ shipment: Shipment; replayed: boolean }> {
    return post('/api/v1/shipments', token, input);
  },
  listShipments(
    token: string,
    query: ShipmentListQuery = {},
  ): Promise<{ shipments: Shipment[]; pagination: Pagination }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/shipments${suffix}`, { method: 'GET' }, token);
  },
  listPendingShipments(token: string, branchId: string, customerId: string): Promise<{ shipments: Shipment[] }> {
    const params = new URLSearchParams({ branchId, customerId });
    return request(`/api/v1/shipments/pending?${params.toString()}`, { method: 'GET' }, token);
  },
  getShipment(token: string, id: string): Promise<{ shipment: Shipment }> {
    return request(`/api/v1/shipments/${encodeURIComponent(id)}`, { method: 'GET' }, token);
  },
  cancelShipment(token: string, id: string, reason: string): Promise<{ shipment: Shipment }> {
    return post(`/api/v1/shipments/${encodeURIComponent(id)}/cancel`, token, { reason });
  },
  importCargotrackCsv(
    token: string,
    input: { csv: string; branchId?: string; dryRun?: boolean },
  ): Promise<ImportResult> {
    return post('/api/v1/shipments/import-cargotrack', token, input);
  },
  getCurrentCashSession(token: string, branchId: string): Promise<{ session: CashSession | null }> {
    return request(
      `/api/v1/cash-sessions/current?branchId=${encodeURIComponent(branchId)}`,
      { method: 'GET' },
      token,
    );
  },
  openCashSession(
    token: string,
    input: { branchId: string; openingCashNio: string; openingCashUsd: string },
  ): Promise<{ session: CashSession }> {
    return post('/api/v1/cash-sessions/open', token, input);
  },
  closeCashSession(
    token: string,
    id: string,
    input: { countedCashNio: string; countedCashUsd: string },
  ): Promise<{ session: ClosedCashSession }> {
    return post(`/api/v1/cash-sessions/${encodeURIComponent(id)}/close`, token, input);
  },
  createPayment(token: string, input: CreatePaymentInput): Promise<{ payment: Payment; replayed: boolean }> {
    return post('/api/v1/payments', token, input);
  },
  getPayment(token: string, id: string): Promise<{ payment: Payment }> {
    return request(`/api/v1/payments/${encodeURIComponent(id)}`, { method: 'GET' }, token);
  },
  listPayments(
    token: string,
    query: PaymentListQuery = {},
  ): Promise<{ payments: PaymentListItem[]; pagination: Pagination }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/payments${suffix}`, { method: 'GET' }, token);
  },
  getCustomerLedger(token: string, customerId: string, branchId?: string): Promise<CustomerLedger> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return request(`/api/v1/customers/${encodeURIComponent(customerId)}/ledger${query}`, { method: 'GET' }, token);
  },
  getExchangeRateToday(token: string): Promise<{ exchangeRate: ExchangeRate; rateStaleAlert: boolean }> {
    return request('/api/v1/exchange-rates/today', { method: 'GET' }, token);
  },
  listExchangeRates(token: string): Promise<{ exchangeRates: ExchangeRate[] }> {
    return request('/api/v1/exchange-rates', { method: 'GET' }, token);
  },
  upsertExchangeRate(
    token: string,
    input: { rateDate: string; officialRate: string; buyRate: string; sellRate: string; source?: string },
  ): Promise<{ exchangeRate: ExchangeRate }> {
    return post('/api/v1/exchange-rates', token, input);
  },
  listAccounts(token: string): Promise<{ accounts: Account[] }> {
    return request('/api/v1/accounts', { method: 'GET' }, token);
  },
  listJournalEntries(
    token: string,
    query: JournalEntryListQuery = {},
  ): Promise<{ journalEntries: JournalEntry[]; pagination: Pagination }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/journal-entries${suffix}`, { method: 'GET' }, token);
  },
  createJournalEntry(token: string, input: JournalEntryInput): Promise<{ journalEntry: JournalEntry }> {
    return post('/api/v1/journal-entries', token, input);
  },
  getJournalEntry(token: string, id: string): Promise<{ journalEntry: JournalEntry }> {
    return request(`/api/v1/journal-entries/${encodeURIComponent(id)}`, { method: 'GET' }, token);
  },
  reverseJournalEntry(
    token: string,
    id: string,
    input: { entryDate?: string; description?: string } = {},
  ): Promise<{ original: JournalEntry; reversal: JournalEntry }> {
    return post(`/api/v1/journal-entries/${encodeURIComponent(id)}/reverse`, token, input);
  },
  batchDeliver(
    token: string,
    input: {
      idempotencyKey: string;
      customerId: string;
      branchId?: string;
      shipmentIds: string[];
      receivedByName: string;
      receivedByDocument?: string | null;
      deliveryNotes?: string | null;
    },
  ): Promise<{ receipt: { id: string; receiptNumber: string; publicToken: string; issuedAt: string; shipments: Array<{ id: string; trackingCode: string }> }; replayed: boolean }> {
    return post('/api/v1/shipments/batch-deliver', token, input);
  },
  async downloadShipmentPdf(token: string, id: string): Promise<Blob> {
    const response = await fetch(`/api/v1/shipments/${encodeURIComponent(id)}/pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new ApiError(response.status, data?.error ?? 'REQUEST_FAILED');
    }
    return response.blob();
  },
  getTrialBalance(token: string, query: ReportQuery): Promise<{ report: TrialBalanceReport }> {
    return request(`/api/v1/reports/trial-balance${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getIncomeStatement(token: string, query: ReportQuery): Promise<{ report: IncomeStatementReport }> {
    return request(`/api/v1/reports/income-statement${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getBalanceSheet(token: string, query: ReportQuery): Promise<{ report: BalanceSheetReport }> {
    return request(`/api/v1/reports/balance-sheet${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getArAging(token: string, query: ReportQuery): Promise<{ report: ArAgingReport }> {
    return request(`/api/v1/reports/ar-aging${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getApAging(token: string, query: ReportQuery): Promise<{ report: ApAgingReport }> {
    return request(`/api/v1/reports/ap-aging${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getCashierDashboard(token: string, query: ReportQuery): Promise<{ report: CashierDashboardReport }> {
    return request(`/api/v1/dashboard/cashier${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  getExecutiveDashboard(token: string, query: ReportQuery): Promise<{ report: ExecutiveDashboardReport }> {
    return request(`/api/v1/reports/dashboard/executive${reportQueryString(query)}`, { method: 'GET' }, token);
  },
  listDeliveryZones(token: string, branchId: string, includeInactive = false): Promise<{ zones: DeliveryZone[] }> {
    return request(`/api/v1/delivery-zones?branchId=${encodeURIComponent(branchId)}${includeInactive ? '&includeInactive=true' : ''}`, { method: 'GET' }, token);
  },
  createDeliveryZone(token: string, input: { branchId: string; name: string; feeNio: string }): Promise<{ zone: DeliveryZone }> {
    return post('/api/v1/delivery-zones', token, input);
  },
  updateDeliveryZone(token: string, id: string, input: { name?: string; feeNio?: string; active?: boolean }): Promise<{ zone: DeliveryZone }> {
    return request(`/api/v1/delivery-zones/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }, token);
  },
  listDeliveryCouriers(token: string, branchId: string): Promise<{ couriers: DeliveryCourier[] }> {
    return request(`/api/v1/delivery-runs/couriers?branchId=${encodeURIComponent(branchId)}`, { method: 'GET' }, token);
  },
  listDeliveryRuns(token: string, query: { branchId?: string; status?: string } = {}): Promise<{ runs: DeliveryRun[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/delivery-runs${suffix}`, { method: 'GET' }, token);
  },
  createDeliveryRun(token: string, input: { branchId: string; courierId: string; vehiclePlate?: string; stops: Array<{ shipmentId: string; deliveryZoneId?: string | null }> }): Promise<{ run: DeliveryRun }> {
    return post('/api/v1/delivery-runs', token, input);
  },
  completeDeliveryStop(token: string, stopId: string, input: CompleteDeliveryStopInput): Promise<{ stop: DeliveryStop; replayed: boolean }> {
    return request(`/api/v1/delivery-stops/${encodeURIComponent(stopId)}/complete`, { method: 'PATCH', body: JSON.stringify(input) }, token);
  },
  settleDeliveryRun(token: string, id: string, input: { cashSessionId: string; courierFeeNio?: string }): Promise<{ run: DeliveryRun; journalEntryId: string | null; replayed: boolean }> {
    return post(`/api/v1/delivery-runs/${encodeURIComponent(id)}/settle`, token, input);
  },
  listCodSettlements(
    token: string,
    query: { branchId?: string; customerId?: string } = {},
  ): Promise<{ settlements: CodSettlement[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/cod-settlements${suffix}`, { method: 'GET' }, token);
  },
  listPendingCodSettlements(token: string, branchId?: string): Promise<{ pending: PendingCodSettlement[] }> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return request(`/api/v1/cod-settlements/pending${query}`, { method: 'GET' }, token);
  },
  createCodSettlement(
    token: string,
    input: CreateCodSettlementInput,
  ): Promise<{ settlement: CodSettlement; replayed: boolean }> {
    return post('/api/v1/cod-settlements', token, input);
  },
  listErrands(token: string, query: { branchId?: string; status?: ErrandStatus; courierId?: string } = {}): Promise<{ errands: GeneralErrand[] }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/v1/errands${suffix}`, { method: 'GET' }, token);
  },
  createErrand(token: string, input: CreateErrandInput): Promise<{ errand: GeneralErrand }> {
    return post('/api/v1/errands', token, input);
  },
  completeErrand(token: string, id: string, input: CompleteErrandInput): Promise<{ errand: GeneralErrand; replayed: boolean }> {
    return request(`/api/v1/errands/${encodeURIComponent(id)}/complete`, { method: 'PATCH', body: JSON.stringify(input) }, token);
  },
};

export const login = api.login;
export interface PublicTrackingEvent {
  status: string;
  date: string;
}
export interface PublicTrackingShipment {
  trackingCode: string;
  modality: string;
  status: string;
  weightLb: string;
  deliveredAt: string | null;
  events: PublicTrackingEvent[];
}
export interface PublicTrackingResponse {
  query: string;
  type: 'SHIPMENT' | 'WAREHOUSE_RECEIPT';
  warehouseReceipt?: { number: string; pieces: number; grossWeightLb: string };
  shipments: PublicTrackingShipment[];
}
export interface PublicReceiptResponse {
  receipt: {
    receiptNumber: string;
    issuedAt: string;
    channel: string | null;
    provisional: boolean;
    deliveredAt: string | null;
    receivedByName: string | null;
    collectionMethod: string | null;
    shipmentTotalBaseNio: string | null;
    deliveryFeeNio: string | null;
    collectedNio: string | null;
    collectedUsd: string | null;
    collectedTransferNio: string | null;
    collectedBaseNio: string | null;
    exchangeRate: string | null;
    shipments: Array<{ trackingCode: string; modality: string; status: string; weightLb: string; deliveredAt: string | null }>;
  };
}

export interface LockerRequestResponse {
  request: {
    id: string;
    fullName: string;
    phone: string;
    status: string;
    boxNumber: string | null;
    createdAt: string;
  };
  duplicated: boolean;
  message: string;
}

export const publicApi = {
  async requestLocker(input: { fullName: string; phone: string; email?: string | null; address?: string | null; notes?: string | null }): Promise<LockerRequestResponse> {
    const response = await fetch('/api/v1/public/lockers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, data?.error ?? 'REQUEST_FAILED');
    return data as LockerRequestResponse;
  },
  async track(code: string): Promise<PublicTrackingResponse> {
    const response = await fetch(`/api/v1/public/tracking/${encodeURIComponent(code)}`);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, data?.error ?? 'REQUEST_FAILED');
    return data as PublicTrackingResponse;
  },
  async receipt(token: string): Promise<PublicReceiptResponse> {
    const response = await fetch(`/api/v1/public/receipts/${encodeURIComponent(token)}`);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, data?.error ?? 'REQUEST_FAILED');
    return data as PublicReceiptResponse;
  },
};
