import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('attaches bearer token and encodes search query', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ customers: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await api.listCustomers('token-123', 'José Pérez');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/customers?search=Jos%C3%A9%20P%C3%A9rez');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-123');
  });

  it('posts shipment payload as JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ shipment: { id: 's1', trackingCode: 'PJ-AIR-00001' }, replayed: false }, 201),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await api.createShipment('token-123', {
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
      branchId: 'b1',
      tariffId: 't1',
      weightLb: '2.5000',
      description: 'Paquete de prueba',
      paymentMode: 'PREPAID',
    });

    expect(result.shipment.trackingCode).toBe('PJ-AIR-00001');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      branchId: 'b1',
      tariffId: 't1',
      weightLb: '2.5000',
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('returns total alongside customers and surfaces authorization errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ customers: [], total: 120 }))
      .mockResolvedValueOnce(jsonResponse({ error: 'UNAUTHENTICATED' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const listing = await api.listCustomers('');
    expect(listing.total).toBe(120);
    await expect(api.listShipments('expired-token')).rejects.toEqual(new ApiError(401, 'UNAUTHENTICATED'));
  });

  it('ignores non-json error bodies and maps backend error codes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad gateway', { status: 502 })));

    await expect(api.cancelShipment('token', 's1', 'motivo válido')).rejects.toEqual(
      new ApiError(502, 'REQUEST_FAILED'),
    );
  });

  it('throws ApiError with backend code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'INVALID_PHONE' }, 422)));

    await expect(api.createCustomer('token', { fullName: 'Ana', phone: '123' })).rejects.toEqual(
      new ApiError(422, 'INVALID_PHONE'),
    );
  });

  it('reads the current cash session and posts payments with idempotency', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ session: null }))
      .mockResolvedValueOnce(jsonResponse({ payment: { id: 'p1', receiptNumber: 'REC-202612-000001' }, replayed: false }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const current = await api.getCurrentCashSession('token-123', 'b 1');
    expect(current.session).toBeNull();
    const [currentUrl, currentInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(currentUrl).toBe('/api/v1/cash-sessions/current?branchId=b%201');
    expect(currentInit.method).toBe('GET');

    const payment = await api.createPayment('token-123', {
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
      branchId: 'b1',
      cashSessionId: 'cs1',
      customerId: 'c1',
      allocations: [{ shipmentId: 's1', amountBaseNio: '100.00' }],
      tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '100.00' }],
    });
    expect(payment.payment.receiptNumber).toBe('REC-202612-000001');
    const [paymentUrl, paymentInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(paymentUrl).toBe('/api/v1/payments');
    expect(paymentInit.method).toBe('POST');
    expect(JSON.parse(String(paymentInit.body))).toMatchObject({
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
      cashSessionId: 'cs1',
      allocations: [{ shipmentId: 's1', amountBaseNio: '100.00' }],
    });
  });

  it('manages branches and users with the expected endpoints and payloads', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ branches: [{ id: 'b1', code: 'JIN', name: 'Jinotega', active: true, isMain: true }] }))
      .mockResolvedValueOnce(jsonResponse({ branch: { id: 'b2', code: 'EST', name: 'Estelí', active: true, isMain: false } }, 201))
      .mockResolvedValueOnce(jsonResponse({ branch: { id: 'b2', code: 'EST', name: 'Estelí', active: false, isMain: false } }))
      .mockResolvedValueOnce(jsonResponse({ users: [{ id: 'u1', username: 'admin', role: 'ADMIN', isActive: true, branches: [] }] }))
      .mockResolvedValueOnce(jsonResponse({ user: { id: 'u2', username: 'cajero', role: 'CAJERO', isActive: true, branches: [] } }, 201))
      .mockResolvedValueOnce(jsonResponse({ user: { id: 'u2', username: 'cajero', role: 'CAJERO', isActive: false, branches: [] } }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const branches = await api.listBranches('token-123');
    expect(branches.branches[0].id).toBe('b1');
    await api.createBranch('token-123', {
      code: 'EST',
      name: 'Estelí',
      address: 'Calle Central',
      phone: '555-0100',
      latitude: 13.0919,
      longitude: -86.355,
      geofenceRadiusM: 120,
      isMain: false,
    });
    await api.updateBranch('token-123', 'b 2', { active: false });
    const users = await api.listUsers('token-123');
    expect(users.users[0].username).toBe('admin');
    await api.createUser('token-123', {
      username: 'cajero',
      email: 'cajero@example.test',
      fullName: 'Nuevo Cajero',
      role: 'CAJERO',
      password: 'Password1234!',
      branchIds: ['b1'],
    });
    await api.updateUser('token-123', 'u 2', { isActive: false, branchIds: ['b1'] });
    await api.resetUserPassword('token-123', 'u 2', 'NuevaClave123!');

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/branches');
    expect(calls[1][0]).toBe('/api/v1/branches');
    expect(calls[1][1].method).toBe('POST');
    expect(JSON.parse(String(calls[1][1].body))).toMatchObject({ code: 'EST', geofenceRadiusM: 120 });
    expect(calls[2][0]).toBe('/api/v1/branches/b%202');
    expect(calls[2][1].method).toBe('PATCH');
    expect(calls[3][0]).toBe('/api/v1/users');
    expect(calls[4][0]).toBe('/api/v1/users');
    expect(calls[4][1].method).toBe('POST');
    expect(JSON.parse(String(calls[4][1].body))).toMatchObject({ username: 'cajero', role: 'CAJERO', branchIds: ['b1'] });
    expect(calls[5][0]).toBe('/api/v1/users/u%202');
    expect(calls[5][1].method).toBe('PATCH');
    expect(calls[6][0]).toBe('/api/v1/users/u%202/reset-password');
    expect(JSON.parse(String(calls[6][1].body))).toEqual({ password: 'NuevaClave123!' });
  });

  it('builds payment history and customer ledger queries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ payments: [], pagination: { page: 2, limit: 20, total: 0, pages: 0 } }))
      .mockResolvedValueOnce(jsonResponse({ customer: {}, summary: {}, entries: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await api.listPayments('token-123', { branchId: 'b1', customerId: 'c1', page: 2, limit: 20 });
    await api.getCustomerLedger('token-123', 'c 1', 'b 1');

    const [listUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(listUrl).toBe('/api/v1/payments?branchId=b1&customerId=c1&page=2&limit=20');
    const [ledgerUrl, ledgerInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(ledgerUrl).toBe('/api/v1/customers/c%201/ledger?branchId=b%201');
    expect(ledgerInit.method).toBe('GET');
  });

  it('handles expenses, private receipt upload and cash close endpoints', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ upload: { filename: 'a.jpg', url: '/api/v1/uploads/a.jpg', size: 4, mimeType: 'image/jpeg' } }, 201))
      .mockResolvedValueOnce(jsonResponse({ expenses: [], pagination: { page: 1, limit: 100, total: 0, pages: 0 } }))
      .mockResolvedValueOnce(jsonResponse({ expense: { id: 'e1', amountBaseNio: '20.00' }, journalEntryId: 'j1' }, 201))
      .mockResolvedValueOnce(jsonResponse({ overages: [] }))
      .mockResolvedValueOnce(jsonResponse({ overage: { id: 'o1', status: 'RECLASSIFIED' } }))
      .mockResolvedValueOnce(jsonResponse({ receivables: [] }))
      .mockResolvedValueOnce(jsonResponse({ receivable: { id: 'r1', status: 'SETTLED' } }));
    vi.stubGlobal('fetch', fetchMock);

    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
    await api.uploadReceipt('token-123', file, 'image/jpeg', 'b1');
    await api.listExpenses('token-123', { branchId: 'b1', limit: 100 });
    await api.createExpense('token-123', {
      branchId: 'b1',
      cashSessionId: 'cs1',
      expenseDate: '2026-12-19',
      category: 'Combustible',
      expenseAcctCode: '5201.05',
      paymentAcctCode: '1101.01',
      description: 'Gasolina moto',
      currency: 'NIO',
      amountOriginal: '20.00',
    });
    await api.listCashOverages('token-123', { branchId: 'b1', status: 'PENDING_REVIEW' });
    await api.resolveCashOverage('token-123', 'o 1', { resolution: 'RECLASSIFIED', targetAccountCode: '1103.01', reason: 'Cobro no registrado' });
    await api.listEmployeeReceivables('token-123', { branchId: 'b1', status: 'OPEN' });
    await api.settleEmployeeReceivable('token-123', 'r 1', { method: 'CASH_REPLENISHMENT', cashSessionId: 'cs1' });

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/uploads?branchId=b1');
    expect(calls[0][1].method).toBe('POST');
    expect(new Headers(calls[0][1].headers).get('Content-Type')).toBe('image/jpeg');
    expect(calls[1][0]).toBe('/api/v1/expenses?branchId=b1&limit=100');
    expect(calls[2][0]).toBe('/api/v1/expenses');
    expect(calls[3][0]).toBe('/api/v1/cash-overages?branchId=b1&status=PENDING_REVIEW');
    expect(calls[4][0]).toBe('/api/v1/cash-overages/o%201/resolve');
    expect(calls[5][0]).toBe('/api/v1/hr/employee-ar?branchId=b1&status=OPEN');
    expect(calls[6][0]).toBe('/api/v1/hr/employee-ar/r%201/settle');
    expect(JSON.parse(String(calls[6][1].body))).toEqual({ method: 'CASH_REPLENISHMENT', cashSessionId: 'cs1' });
  });

  it('calls HR attendance, leave and benefits endpoints', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ records: [] }))
      .mockResolvedValueOnce(jsonResponse({ record: { id: 'a1', replayed: false } }, 201))
      .mockResolvedValueOnce(jsonResponse({ leaveRequests: [] }))
      .mockResolvedValueOnce(jsonResponse({ leaveRequest: { id: 'l1', status: 'PENDING' } }, 201))
      .mockResolvedValueOnce(jsonResponse({ leaveRequest: { id: 'l1', status: 'APPROVED' } }))
      .mockResolvedValueOnce(jsonResponse({ preview: { employeeId: 'e1' } }))
      .mockResolvedValueOnce(jsonResponse({ employees: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await api.listAttendance('token-123', { branchId: 'b1', from: '2026-12-19', to: '2026-12-19' });
    await api.recordAttendance('token-123', {
      idempotencyKey: '33333333-3333-4333-8333-333333333333',
      type: 'CHECK_IN',
      latitude: 13.0919,
      longitude: -86.0,
    });
    await api.listLeaveRequests('token-123', { branchId: 'b1', status: 'PENDING' });
    await api.createLeaveRequest('token-123', {
      type: 'VACATION',
      startDate: '2026-12-22',
      endDate: '2026-12-24',
      reason: 'Viaje familiar',
    });
    await api.resolveLeaveRequest('token-123', 'l 1', 'APPROVED');
    await api.getBenefitsPreview('token-123', 'e1', '2026-12-19');
    await api.listEmployees('token-123', 'b1');

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/hr/attendance?branchId=b1&from=2026-12-19&to=2026-12-19');
    expect(calls[1][0]).toBe('/api/v1/hr/attendance');
    expect(calls[1][1].method).toBe('POST');
    expect(calls[2][0]).toBe('/api/v1/hr/leave-requests?branchId=b1&status=PENDING');
    expect(calls[3][0]).toBe('/api/v1/hr/leave-requests');
    expect(calls[4][0]).toBe('/api/v1/hr/leave-requests/l%201/approve');
    expect(JSON.parse(String(calls[4][1].body))).toEqual({ decision: 'APPROVED' });
    expect(calls[5][0]).toBe('/api/v1/hr/employees/e1/benefits-preview?asOfDate=2026-12-19');
    expect(calls[6][0]).toBe('/api/v1/hr/employees?branchId=b1');
  });

  it('lista y crea proveedores con la ruta correcta', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ suppliers: [{ id: 's1', code: 'P1', name: 'Proveedor', currency: 'USD' }] }))
      .mockResolvedValueOnce(jsonResponse({ supplier: { id: 's2', code: 'P1', name: 'Proveedor', currency: 'USD' } }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const suppliers = await api.listSuppliers('token-123', 'PROV');
    expect(suppliers.suppliers[0].id).toBe('s1');
    const created = await api.createSupplier('token-123', { code: 'P1', name: 'Proveedor', currency: 'USD' });
    expect(created.supplier.id).toBe('s2');

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/suppliers?q=PROV');
    expect(calls[0][1].method).toBe('GET');
    expect(new Headers(calls[0][1].headers).get('Authorization')).toBe('Bearer token-123');
    expect(calls[1][0]).toBe('/api/v1/suppliers');
    expect(calls[1][1].method).toBe('POST');
    expect(JSON.parse(String(calls[1][1].body))).toEqual({ code: 'P1', name: 'Proveedor', currency: 'USD' });
  });

  it('lista payables, obtiene detalle y registra pago', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ payables: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } }))
      .mockResolvedValueOnce(jsonResponse({ payable: { id: 'pay/1' }, payments: [] }))
      .mockResolvedValueOnce(jsonResponse({ payment: { id: 'pp1' }, replayed: false }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await api.listPayables('token-123', { branchId: 'b1', status: 'OPEN', page: 1, limit: 50 });
    await api.getPayable('token-123', 'pay/1');
    await api.createPayablePayment('token-123', 'p1', {
      idempotencyKey: 'uuid',
      paymentDate: '2026-12-19',
      paymentAcctCode: '1101.01',
      cashSessionId: 's1',
      amountOriginal: '10.00',
    });

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/payables?branchId=b1&status=OPEN&page=1&limit=50');
    expect(calls[0][1].method).toBe('GET');
    expect(calls[1][0]).toBe('/api/v1/payables/pay%2F1');
    expect(calls[1][1].method).toBe('GET');
    expect(calls[2][0]).toBe('/api/v1/payables/p1/payments');
    expect(calls[2][1].method).toBe('POST');
    expect(JSON.parse(String(calls[2][1].body))).toEqual({
      idempotencyKey: 'uuid',
      paymentDate: '2026-12-19',
      paymentAcctCode: '1101.01',
      cashSessionId: 's1',
      amountOriginal: '10.00',
    });
  });

  it('envia datos de payable al crear gasto CxP', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ expense: { id: 'e1', payableId: 'pay1' }, journalEntryId: 'j1' }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await api.createExpense('token-123', {
      branchId: 'b1',
      expenseDate: '2026-12-19',
      category: 'Mercadería',
      expenseAcctCode: '5101.01',
      paymentAcctCode: '2101.01',
      description: 'Factura proveedor',
      currency: 'USD',
      amountOriginal: '100.00',
      payable: {
        supplierId: 'sup1',
        invoiceNumber: 'F-001',
        installments: [
          { dueDate: '2026-12-31', amountOriginal: '50.00' },
          { dueDate: '2027-01-31', amountOriginal: '50.00' },
        ],
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/expenses');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      paymentAcctCode: '2101.01',
      payable: {
        supplierId: 'sup1',
        invoiceNumber: 'F-001',
        installments: [
          { dueDate: '2026-12-31', amountOriginal: '50.00' },
          { dueDate: '2027-01-31', amountOriginal: '50.00' },
        ],
      },
    });
  });

  it('lista liquidaciones COD por sucursal con bearer token', async () => {
    const settlement = {
      id: 'cs1',
      shipmentId: 's1',
      trackingCode: 'PJ-AIR-00001',
      customerId: 'c1',
      customerName: 'Cliente Prueba',
      branchId: 'b1',
      grossCodNio: '100.00',
      commissionNio: '5.00',
      netPayableNio: '95.00',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
      journalEntryId: 'je1',
      settledById: 'u1',
      settledAt: '2026-12-20T12:00:00.000Z',
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ settlements: [settlement] }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await api.listCodSettlements('token-123', { branchId: 'b1' });

    expect(result.settlements).toHaveLength(1);
    expect(result.settlements[0].id).toBe('cs1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/cod-settlements?branchId=b1');
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-123');
  });

  it('lista liquidaciones COD pendientes por sucursal', async () => {
    const pending = {
      shipmentId: 's1',
      trackingCode: 'PJ-AIR-00001',
      customerId: null,
      customerName: null,
      branchId: 'b1',
      totalBaseNio: '100.00',
      paidBaseNio: '0.00',
      codAmountNio: '100.00',
      codCollectedNio: '100.00',
      deliveredAt: '2026-12-20T12:00:00.000Z',
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ pending: [pending] }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await api.listPendingCodSettlements('token-123', 'b1');

    expect(result.pending).toHaveLength(1);
    expect(result.pending[0].customerId).toBeNull();
    expect(result.pending[0].customerName).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/cod-settlements/pending?branchId=b1');
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-123');
  });

  it('crea liquidación COD con pago por banco', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({ settlement: { id: 'cs1', netPayableNio: '95.00' }, replayed: false }, 201),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await api.createCodSettlement('token-123', {
      shipmentId: 's1',
      commissionNio: '5.00',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
    });

    expect(result.settlement.id).toBe('cs1');
    expect(result.replayed).toBe(false);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/cod-settlements');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-123');
    expect(JSON.parse(String(init.body))).toEqual({
      shipmentId: 's1',
      commissionNio: '5.00',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
    });
  });

  it('lista planillas por sucursal y período, obtiene detalle y crea planilla', async () => {
    const run = {
      id: 'pr1',
      branchId: 'b1',
      periodCode: '2026-12',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      totalGrossNio: '1000.00',
      totalNetNio: '900.00',
      totalInssEmpNio: '50.00',
      totalInssPatNio: '200.00',
      totalInatecNio: '15.00',
      totalIrNio: '0.00',
      journalEntryId: 'je1',
      postedById: 'u1',
      createdAt: '2026-12-31T12:00:00.000Z',
      items: [],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ runs: [run] }))
      .mockResolvedValueOnce(jsonResponse({ run }))
      .mockResolvedValueOnce(jsonResponse({ run, replayed: false }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const runs = await api.listPayrollRuns('token-123', { branchId: 'b1', periodCode: '2026-12' });
    expect(runs).toHaveLength(1);
    expect(runs[0].id).toBe('pr1');

    const detail = await api.getPayrollRun('token-123', 'pr 1');
    expect(detail.periodCode).toBe('2026-12');

    const created = await api.createPayrollRun('token-123', {
      branchId: 'b1',
      periodCode: '2026-12',
      commissions: [{ employeeId: 'e1', amountNio: '150.00' }],
      otherDeductions: [{ employeeId: 'e1', amountNio: '25.00' }],
    });
    expect(created.run.id).toBe('pr1');
    expect(created.replayed).toBe(false);

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[0][0]).toBe('/api/v1/hr/payroll-runs?branchId=b1&periodCode=2026-12');
    expect(calls[0][1].method).toBe('GET');
    expect(new Headers(calls[0][1].headers).get('Authorization')).toBe('Bearer token-123');
    expect(calls[1][0]).toBe('/api/v1/hr/payroll-runs/pr%201');
    expect(calls[1][1].method).toBe('GET');
    expect(calls[2][0]).toBe('/api/v1/hr/payroll-runs');
    expect(calls[2][1].method).toBe('POST');
    expect(new Headers(calls[2][1].headers).get('Authorization')).toBe('Bearer token-123');
    expect(JSON.parse(String(calls[2][1].body))).toEqual({
      branchId: 'b1',
      periodCode: '2026-12',
      commissions: [{ employeeId: 'e1', amountNio: '150.00' }],
      otherDeductions: [{ employeeId: 'e1', amountNio: '25.00' }],
    });
  });

  it('descarga boleta de planilla como Blob con bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(['%PDF-1.3'], { type: 'application/pdf' }), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const blob = await api.downloadPayrollPayslip('token-123', 'pr 1', 'it 2');

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/pdf');
    expect(await blob.text()).toBe('%PDF-1.3');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/hr/payroll-runs/pr%201/items/it%202/payslip.pdf');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-123');
  });

  it('mapea error de boleta de planilla a ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'PAYROLL_ITEM_NOT_FOUND' }, 404)),
    );

    await expect(api.downloadPayrollPayslip('token-123', 'pr1', 'it1')).rejects.toEqual(
      new ApiError(404, 'PAYROLL_ITEM_NOT_FOUND'),
    );
  });
});
