import { useState, type ChangeEvent } from 'react';
import { api, ApiError, type ImportResult } from '../api';
import { describeError } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  CSV_TOO_MANY_ROWS: 'El CSV supera el máximo de 2000 filas. Divide el archivo en partes.',
  CSV_EMPTY: 'El CSV está vacío.',
  CSV_MISSING_COLUMNS: 'Faltan columnas obligatorias: se requiere peso y al menos un identificador.',
  CSV_MALFORMED: 'El CSV tiene comillas o columnas mal formadas.',
  PAYLOAD_TOO_LARGE: 'El archivo es demasiado grande para enviarlo en una sola solicitud.',
  VALIDATION_ERROR: 'El CSV o la sucursal no son válidos.',
  BRANCH_FORBIDDEN: 'No tienes acceso a la sucursal activa.',
  FORBIDDEN: 'Tu rol no permite importar manifiestos.',
  ROLE_FORBIDDEN: 'Tu rol no permite importar manifiestos.',
  TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un momento.',
};

const ROW_STATUS_LABELS: Record<string, string> = {
  NUEVA_GUIA: 'Nueva guía',
  CONCILIAR_INGRESO: 'Conciliar ingreso',
  DISCREPANCIA_PESO: 'Discrepancia de peso',
  ERROR: 'Error',
};

const CSV_PLACEHOLDER = `guia_pj,wr,tracking_tienda,awb,cliente,whatsapp,modalidad,peso_lb,descripcion,modo_pago
,PJ-WR-0001,CT-123456789,WR-0001,María López,88881111,AIR,3.25,Ropa,PREPAID`;

interface CsvImportModalProps {
  token: string;
  branchId: string;
  onClose: () => void;
  onImported: (result: ImportResult) => void;
  onUnauthorized: () => void;
}

export function CsvImportModal({
  token,
  branchId,
  onClose,
  onImported,
  onUnauthorized,
}: CsvImportModalProps) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [mode, setMode] = useState<'validate' | 'import' | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    setResult(null);
    setError(null);
  }

  async function run(dryRun: boolean) {
    if (!csv.trim()) {
      setError('Carga un archivo o pega el contenido del manifiesto CSV.');
      return;
    }
    setMode(dryRun ? 'validate' : 'import');
    setError(null);
    try {
      const response = await api.importCargotrackCsv(token, { csv, branchId, dryRun });
      setResult(response);
      if (!dryRun && response.summary.total > 0 && response.summary.errores < response.summary.total) {
        onImported(response);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(describeError(err, ERROR_MESSAGES, 'No se pudo procesar el manifiesto.'));
    } finally {
      setMode(null);
    }
  }

  return (
    <Modal
      title="Importar manifiesto de bodega"
      subtitle="Concilia WR, AWB y tracking de tienda. Valida primero en seco antes de escribir cambios."
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cerrar
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void run(true)}
            disabled={mode !== null || !csv.trim()}
          >
            {mode === 'validate' ? 'Validando…' : 'Validar (sin guardar)'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void run(false)}
            disabled={mode !== null || !csv.trim()}
          >
            {mode === 'import' ? 'Importando…' : 'Importar manifiesto'}
          </button>
        </>
      }
    >
      <div className="form-stack">
        {error && (
          <p className="alert alert-error" role="alert">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}

        <div className="form-section">
          <h3>Archivo CSV</h3>
          <div className="upload-row">
            <label className="file-button">
              <Icon name="upload" size={16} />
              Elegir archivo
              <input type="file" accept=".csv,text/csv" onChange={(event) => void handleFile(event)} />
            </label>
            <span className="muted">{fileName ?? 'También puedes pegar el contenido abajo.'}</span>
          </div>
          <div className="field section-top">
            <label htmlFor="csv-content">Contenido del manifiesto</label>
            <textarea
              id="csv-content"
              rows={7}
              value={csv}
              onChange={(event) => {
                setCsv(event.target.value);
                setResult(null);
                setError(null);
              }}
              placeholder={CSV_PLACEHOLDER}
              className="mono-input"
            />
            <span className="field-hint">
              Acepta coma o punto y coma, BOM y comillas. Máximo 2000 filas. El peso se toma como libras.
            </span>
          </div>
        </div>

        {result && (
          <div className="import-result">
            <div className="import-result-heading">
              <h3>{result.dryRun ? 'Vista previa (sin guardar)' : 'Resultado de la importación'}</h3>
              <span className={`badge ${result.summary.errores > 0 ? 'badge-warning' : 'badge-success'}`}>
                {result.summary.total} filas
              </span>
            </div>
            <div className="summary-grid">
              <div>
                <span>Nuevas guías</span>
                <strong>{result.summary.nuevasGuias}</strong>
              </div>
              <div>
                <span>Conciliadas</span>
                <strong>{result.summary.conciliadas}</strong>
              </div>
              <div>
                <span>Discrepancias de peso</span>
                <strong>{result.summary.discrepanciasPeso}</strong>
              </div>
              <div>
                <span>Errores</span>
                <strong>{result.summary.errores}</strong>
              </div>
            </div>
            {result.rows.length > 0 && (
              <div className="table-wrap result-table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Resultado</th>
                      <th>Guía</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td>{row.rowNumber}</td>
                        <td>
                          <span
                            className={`badge ${
                              row.status === 'ERROR'
                                ? 'badge-danger'
                                : row.status === 'DISCREPANCIA_PESO'
                                  ? 'badge-warning'
                                  : 'badge-info'
                            }`}
                          >
                            {ROW_STATUS_LABELS[row.status] ?? row.status}
                          </span>
                        </td>
                        <td className="mono">{row.trackingCode ?? '—'}</td>
                        <td>
                          {row.status === 'DISCREPANCIA_PESO' && row.weightBeforeLb && row.weightAfterLb && (
                            <span className="cell-sub">
                              Peso {row.weightBeforeLb} lb → {row.weightAfterLb} lb · Total {row.totalBeforeNio} →{' '}
                              {row.totalAfterNio} NIO
                            </span>
                          )}
                          {row.messages.length > 0 && (
                            <span className="cell-sub">{row.messages.join(' · ')}</span>
                          )}
                          {row.incidentCreated && (
                            <span className="cell-sub">Se registró incidente para revisión.</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
