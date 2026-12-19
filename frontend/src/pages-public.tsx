import { useEffect, useState, type FormEvent } from 'react';
import {
  publicApi,
  ApiError,
  type PublicReceiptResponse,
  type PublicTrackingResponse,
} from './api';
import {
  describeError,
  formatDateTime,
  formatMoney,
  MODALITY_LABELS,
  shipmentStatusLabel,
  statusTone,
} from './lib/format';

function publicError(err: unknown): string {
  if (err instanceof ApiError && err.status === 404) return 'No se encontrÃ³ el paquete o comprobante. Revisa el cÃ³digo.';
  if (err instanceof ApiError && err.status === 429) return 'Demasiadas consultas. Espera un minuto e intÃ©ntalo de nuevo.';
  return describeError(err, {}, 'No se pudo consultar en este momento.');
}

export function PublicTrackingPage() {
  const params = new URLSearchParams(window.location.search);
  const initialCode = params.get('code') ?? '';
  const [code, setCode] = useState(initialCode);
  const [result, setResult] = useState<PublicTrackingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(rawCode: string) {
    const trimmed = rawCode.trim();
    if (!trimmed) {
      setError('Ingresa un cÃ³digo de guÃ­a o WR.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await publicApi.track(trimmed));
    } catch (err) {
      setError(publicError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialCode) void search(initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(code);
  }

  return (
    <div className="public-page">
      <header className="public-header">
        <div className="brand-lockup light">
          <img src="/logo-paquetes.svg" alt="Paquetes Jinotega" className="brand-logo" />
          <div>
            <strong>Paquetes Jinotega</strong>
            <span>Rastreo de paquetes</span>
          </div>
        </div>
      </header>
      <main className="public-content">
        <section className="public-card">
          <h1>Rastrea tu paquete</h1>
          <p className="muted">Consulta con tu guÃ­a PJ, nÃºmero WR o tracking de tienda. No mostramos datos personales.</p>
          <form className="public-search" onSubmit={handleSubmit}>
            <input
              aria-label="CÃ³digo de rastreo"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="PJ-AIR-00001, WR-... o tracking"
              maxLength={80}
            />
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Consultandoâ€¦' : 'Rastrear'}
            </button>
          </form>
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          {result && (
            <div className="public-result">
              {result.warehouseReceipt && (
                <p className="muted">
                  WR <strong>{result.warehouseReceipt.number}</strong> Â· {result.warehouseReceipt.pieces} pieza(s) Â·{' '}
                  {result.warehouseReceipt.grossWeightLb} lb
                </p>
              )}
              {result.shipments.map((shipment) => (
                <article key={shipment.trackingCode} className="public-shipment">
                  <div className="public-shipment-head">
                    <div>
                      <h2>{shipment.trackingCode}</h2>
                      <p className="muted">
                        {(MODALITY_LABELS[shipment.modality] ?? shipment.modality)} Â· {shipment.weightLb} lb
                      </p>
                    </div>
                    <span className={`badge ${statusTone(shipment.status)}`}>{shipmentStatusLabel(shipment.status)}</span>
                  </div>
                  <ol className="public-timeline">
                    {shipment.events.map((event, index) => (
                      <li key={`${event.status}-${event.date}-${index}`}>
                        <strong>{shipmentStatusLabel(event.status)}</strong>
                        <span>{formatDateTime(event.date)}</span>
                      </li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export function PublicReceiptPage({ token }: { token: string }) {
  const [data, setData] = useState<PublicReceiptResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .receipt(token)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(publicError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const receipt = data?.receipt;

  return (
    <div className="public-page">
      <header className="public-header">
        <div className="brand-lockup light">
          <img src="/logo-paquetes.svg" alt="Paquetes Jinotega" className="brand-logo" />
          <div>
            <strong>Paquetes Jinotega</strong>
            <span>Comprobante digital</span>
          </div>
        </div>
      </header>
      <main className="public-content">
        <section className="public-card">
          {loading && <div className="loading-block">Cargando comprobanteâ€¦</div>}
          {error && <p className="alert alert-error" role="alert">{error}</p>}
          {receipt && (
            <>
              <h1>Comprobante {receipt.receiptNumber}</h1>
              <p className="muted">Emitido {formatDateTime(receipt.issuedAt)}</p>
              <div className="public-shipment">
                {receipt.shipments.map((shipment) => (
                  <p key={shipment.trackingCode}>
                    <strong>{shipment.trackingCode}</strong> Â· {shipment.weightLb} lb Â·{' '}
                    {shipmentStatusLabel(shipment.status)}
                  </p>
                ))}
              </div>
              <dl className="public-receipt-grid">
                {receipt.receivedByName && (
                  <><dt>Recibido por</dt><dd>{receipt.receivedByName}</dd></>
                )}
                {receipt.shipmentTotalBaseNio && (
                  <><dt>Paquete</dt><dd>{formatMoney(receipt.shipmentTotalBaseNio, 'NIO')}</dd></>
                )}
                {receipt.deliveryFeeNio && (
                  <><dt>Entrega a domicilio</dt><dd>{formatMoney(receipt.deliveryFeeNio, 'NIO')}</dd></>
                )}
                {receipt.collectedBaseNio && (
                  <><dt>Total cobrado</dt><dd><strong>{formatMoney(receipt.collectedBaseNio, 'NIO')}</strong></dd></>
                )}
                {receipt.deliveredAt && (
                  <><dt>Entregado</dt><dd>{formatDateTime(receipt.deliveredAt)}</dd></>
                )}
              </dl>
              <p className="muted">Comprobante interno de pago. No es factura electrÃ³nica DGI.</p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

