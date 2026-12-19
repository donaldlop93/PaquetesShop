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
});
