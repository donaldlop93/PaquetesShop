# QA de cierre — Fase 1 Paquetes Jinotega

Fecha: 2026-12-19

## Alcance validado

- Autenticación, RBAC y alcance por sucursal.
- Motor contable, inmutabilidad, períodos cerrados y triggers SQL.
- Tasas de cambio Soft-Guard.
- Cotizador exacto de peso, descuentos e IVA.
- Clientes y guías con snapshots, WR y anulaciones.
- CargoTrack XML/CSV, máquina de estados y webhook de cuenta firmado.
- Caja, arqueo ciego, faltantes y sobrantes como pasivo.
- Pagos mixtos, crédito, CxC, vencimiento a 30 días y excepciones auditadas.
- Entregas, zonas, motomandados, intentos, offline IndexedDB y liquidación.
- Mandados generales y reclasificación de anticipos.
- Gastos, uploads privados, sobrantes y CxC empleados.
- RRHH: asistencia GPS, permisos, empleados, prestaciones MITRAB.
- Reportes gerenciales y dashboards.
- Rastreo público, recibos digitales y PDFs.
- WhatsApp: outbox, consolidación 90 s, worker `SKIP LOCKED`, webhook HMAC y opt-in/out.
- Entrega en mostrador por lote mono-cliente con `REC-LOTE`.
- Sitio web público con diseño Stitch, logo original y páginas públicas.
- Hardening nginx y runbook de backups.

## Evidencia ejecutada

- Backend: 50 archivos / 253 tests PASS con PostgreSQL 16 local.
- Frontend: 4 archivos / 32 tests PASS.
- Backend `tsc --noEmit`: OK.
- Backend build: OK.
- Frontend build: OK (aviso no bloqueante de chunk > 500 kB).
- `node scripts/check-safe-tracked.mjs`: PASS, 231 archivos rastreados, sin rutas sensibles.
- Migraciones aplicadas en local: 9.
- Migraciones aplicadas en laboratorio Coolify: 9.

## Verificación pública

- `GET /api/v1/health` → 200.
- `GET /` → 200.
- `GET /rastreo` → 200.
- `GET /app` → 200.
- Tracking inexistente → 404.
- Recibo inexistente → 404.
- `/api/v1/reports/trial-balance` sin token → 401.
- `/api/v1/admin/settings` sin token → 401.
- Webhook CargoTrack con token inválido → 401.
- Headers: CSP activo, `X-Frame-Options: DENY`.

## Pendientes externos controlados (no bloquean Fase 1)

1. **CargoTrack:** confirmar URL real del API, API key activa y `agent_id`; probar XML real y rotar clave. Mientras tanto sync devuelve `PENDING_VALIDATION`.
2. **Meta WhatsApp:** cargar variables en Coolify, aprobar las 4 plantillas y activar `WHATSAPP_ENABLED=true`. Mientras tanto webhook responde `503 WHATSAPP_NOT_CONFIGURED`.
3. **Backups:** programar cron en Coolify usando `scripts/backup-db.sh` y completar una restauración de prueba.
4. **Operación:** revisar logs y monitoreo tras uso real.

## Riesgos menores / seguimiento

- Frontend bundle > 500 kB después de minificación; no bloquea operación, considerar code splitting en siguiente iteración.
- PDFs cacheados en `uploads` requieren respaldo junto con la base.
- Almacenamiento de respaldos debe estar fuera del servidor y con permisos restringidos.
- Fase 2: `PayrollRun` mensual, CxP formal y factura electrónica DGI.
