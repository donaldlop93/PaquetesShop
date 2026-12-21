# Estado del proyecto Paquetes Jinotega — corte 2026-12-21

> **Clasificación:** interno. No contiene credenciales ni secretos.
> **Ambiente:** producción controlada `https://paquetesshop.rinconmix.store`.
> **Commit de referencia en `main`:** `d39b88a` (`fix(cargotrack): parse real portal detail inputs and events`).
> **Propósito:** dejar registro de lo construido, verificado y pendiente antes de completar la semana de trabajo.

## 1. Resumen ejecutivo

El ERP de Paquetes Jinotega está desplegado y estable en producción controlada. Cubre operación de paquetería, punto de venta/caja, pagos y crédito, entregas y motomandados, gastos, contabilidad bimoneda, reportes, RRHH/MITRAB, CxP formal, liquidaciones COD y planilla mensual. Se añadió un módulo aislado de contingencia de solo lectura para consultar el portal interno de CargoTrack cuando falte o falle el API XML oficial.

El **fallback del portal CargoTrack** está implementado, probado y desplegado, pero **apagado por defecto y sin pantalla/ruta en la aplicación**. Se decidió dejarlo fuera de la app por ahora y retomarlo durante la semana si se necesita consulta manual desde el sitio.

## 2. Estado verificado al corte

| Verificación | Resultado |
|---|---|
| Backend tests | **57 archivos / 331 tests PASS** |
| Frontend tests | **5 archivos / 46 tests PASS** |
| Backend typecheck / build | PASS |
| Frontend build | PASS |
| Migraciones | **13 aplicadas** en producción, esquema al día |
| `node scripts/check-safe-tracked.mjs` | PASS |
| Health producción | `200 {"ok":true}` |
| Backups | Cron diario 02:30 activo; restauración probada contra producción |

Comandos de verificación local:

```powershell
$env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'
npm.cmd --workspace backend test -- --run
npm.cmd --workspace backend run typecheck
npm.cmd --workspace backend run build
npm.cmd --workspace frontend test -- --run
npm.cmd --workspace frontend run build
node scripts/check-safe-tracked.mjs
```

## 3. Construido y desplegado

### 3.1 Fase 1 — núcleo ERP

- Autenticación, usuarios, roles y sucursales; RBAC por sucursal.
- Clientes, tarifas AIR/MAR, IVA por `Tariff.isTaxable`, descuentos con snapshot, cotizador, guías, importación CSV, estados CargoTrack, rastreo público sin PII, casilleros y recibos públicos con PDF Carta.
- Pagos mixtos NIO/USD, vuelto, crédito con límite y saldo vencido, CxC, estado de cuenta e historial.
- Caja con arqueo ciego, sobrantes como pasivo pendiente, faltantes a `1103.02`, gastos y cierres.
- Entregas, rutas de motomandado, zonas separadas del flete, cola offline IndexedDB, dos intentos, gastos de ruta y mandados generales.
- Contabilidad bimoneda NIO, asientos balanceados, período cerrado bloqueado por trigger, inmutabilidad, tasas Soft-Guard BCB, asientos manuales y reversión.
- Reportes gerenciales, estado de resultados, balance, balanza, CxC/CxP y envejecimiento.
- RRHH: empleados, asistencia GPS con geocerca y flags, permisos, prestaciones MITRAB, cuentas por cobrar de empleados y liquidaciones.
- WhatsApp: outbox, consolidación, worker `SKIP LOCKED`, webhook HMAC y plantillas; activación real pendiente de Meta.
- Web pública de marca blanca, solicitud de casillero y rastreo.
- Respaldos automáticos de base y uploads, checksums y prueba de restauración.

### 3.2 Fase 2 — bloques cerrados

- **CxP formal:** proveedores, cuotas múltiples, pagos parciales/totales, FIFO, idempotencia, diferencias cambiarias `4201.01/5301.01`, caja y reporte de antigüedad.
- **CodSettlement:** cobro COD en mostrador y ruta, separación flete/IVA/mercadería `2103.01`, liquidación formal al comercio con comisión `4101.03`, banco o caja, descuento en arqueo de caja y pantalla de liquidaciones.
- **PayrollRun mensual:** cálculo configurable INSS/INATEC/IR, provisiones, deducciones de cuentas de empleados, asiento contable `PAYROLL`, boletas PDF y pantalla de planilla.
- **Corrección `nextEntryNumber`:** secuencia derivada del máximo sufijo existente.
- **Manual de operación para pruebas reales con datos controlados:** PDF de 27 páginas para el cliente.
- **Fallback portal CargoTrack:** módulo aislado de solo lectura, analizador de HAR, documentación de contingencia y pruebas sintéticas + prueba real controlada.

### 3.3 Documentación relevante

- `docs/qa/cierre-fase1-2026-12-19.md`
- `docs/qa/cierre-fase2-cxp-2026-12-19.md`
- `docs/qa/cierre-fase2-cod-2026-12-20.md`
- `docs/qa/cierre-fase2-payroll-2026-12-20.md`
- `docs/manuales/Manual-Piloto-Controlado-Cliente.pdf`
- `docs/manuales/manual-piloto-controlado-cliente.md`
- `docs/manuales/backups-y-recuperacion.md`
- `docs/manuales/configuracion-whatsapp-meta.md`
- `docs/manuales/Manual-Configuracion-WhatsApp-Meta-Cliente.pdf`
- `docs/manuales/cargotrack-portal-fallback.md`

## 4. Fallback portal CargoTrack — estado y decisión

### 4.1 Implementado

- Ruta del código: `backend/src/integrations/cargotrack-portal/`.
- Archivos: `config.ts`, `client.ts`, `parser.ts`, `types.ts`, `logger.ts`, `index.ts`.
- `fetch` nativo; sin navegador, Puppeteer, Playwright ni Chromium.
- Solo lectura: `searchWarehouse` y `getWarehouseDetail`.
- Límites: timeout 15 s, concurrencia 1, separación mínima 1.5 s, reintentos con backoff solo 429/502/503/504, máximo 3 intentos.
- Errores: `CARGOTRACK_PORTAL_DISABLED`, `NOT_CONFIGURED`, `SESSION_EXPIRED`, `RATE_LIMITED`, `PARSE_ERROR`, `INVALID_CONFIG`, `INVALID_INPUT`, `TIMEOUT`, `NETWORK_ERROR`, `HTTP_ERROR`.
- Logs saneados: nunca cookie, Authorization, tokens, body completo ni HTML con PII.
- Analizador: `scripts/analyze-cargotrack-har.mjs`.
- Variables: `CARGOTRACK_PORTAL_FALLBACK_ENABLED=false`, `CARGOTRACK_PORTAL_BASE_URL=https://gc.cargotrack.net`, `CARGOTRACK_PORTAL_COOKIE=`.
- `.gitignore` bloquea `*.har`, `cookies.json`, `*.cookie`, `storage-state.json`, `har/`, `dumps/`, `*.dump.html`.
- Cliente XML oficial `backend/src/integrations/cargotrack-client.ts` y flujo de sincronización **sin cambios**.

### 4.2 Prueba real controlada

Se probó contra el portal con sesión autorizada del navegador, sin guardar ni exponer la cookie:

- Búsqueda `spxmia013672612110001436`: WR `363207`, 1 pieza, `8.3 lb`.
- Detalle real: tracking correcto, 1 pieza, `8.25 lb`, dimensiones `18x16x10`, estado `On Hand`, evento `12/18/2026 16:27 MIA Received`.
- La prueba detectó que el detalle real usa inputs HTML y tabla de eventos sin encabezados. Se corrigió el parser y se agregó fixture sintético de regresión.
- Los archivos temporales con HTML real fueron eliminados.

### 4.3 Decisión actual

**Dejar el fallback fuera de la aplicación por ahora.** El módulo queda disponible como herramienta aislada, apagado y sin rutas ni UI. No está conectado a sincronización, rutas públicas ni flujo principal.

### 4.4 Cómo retomarlo durante la semana

Si se decide exponerlo desde el sitio, implementación recomendada:

1. Endpoints internos:
   - `POST /api/v1/integrations/cargotrack/portal/search`
   - `GET /api/v1/integrations/cargotrack/portal/detail/:id`
   - Roles internos (`ADMIN` y `OPERADOR_BODEGA`; evaluar `CONTADOR`), validación Zod, rate limit y auditoría `CARGOTRACK_PORTAL_QUERY`.
   - Flag apagado responde `503 CARGOTRACK_PORTAL_DISABLED`.
2. Pantalla interna en el panel admin, por ejemplo pestaña “CargoTrack (contingencia)” en Configuración o vista de Integraciones:
   - búsqueda por tracking/warehouse/referencia;
   - tabla de resultados y panel de detalle con eventos;
   - aviso de “solo lectura / contingencia / API XML sigue siendo primario”.
3. Cookie solo en variables de entorno de Coolify; nunca frontend, base de datos, logs, Git ni capturas.
4. Sin escritura al portal, sin sincronización masiva automática, sin ruta pública y sin modificación automática de guías en la primera versión.
5. Activación manual en Coolify:
   - `CARGOTRACK_PORTAL_FALLBACK_ENABLED=true`
   - `CARGOTRACK_PORTAL_COOKIE=<cookie temporal>`
   - Reiniciar/redeploy del backend.
   - Apagar y limpiar cookie al terminar la contingencia.
6. Rotar cookie ante expiración, cambio de contraseña o sospecha de exposición.

## 5. Pendientes para completar la semana

| Pendiente | Detalle | Bloqueo actual |
|---|---|---|
| CargoTrack portal UI/endpoints | Exponer consulta manual interna si se decide usar desde el sitio | Decisión de producto; el módulo ya está listo |
| CargoTrack API XML oficial | Confirmar URL real, `API key` y `agent_id`; rotar credenciales; prueba real XML | Dependencia externa CargoTrack |
| Validación CPA/abogado laboral (AUD-018) | Confirmar tope INSS, salario mínimo, ausencias injustificadas, permisos no pagados, subsidios enfermedad/maternidad, viático vacaciones, aguinaldo/INSS y deducción de cuentas de empleados en planilla | Valores de `PayrollConfig` e IR son configurables y provisionales; requieren revisión profesional |
| Factura electrónica DGI | Proveedor externo y flujo de emisión | Dependencia externa DGI/proveedor |
| WhatsApp Meta real | Variables reales, plantillas aprobadas y activación de envíos | Dependencia externa Meta |
| Respaldo fuera del servidor | Copia externa de dumps/uploads además del backup local | Definir destino y credenciales |
| Monitoreo y alertas | Logs centralizados, alertas de errores, backups y salud | Definir herramienta/credenciales |
| Piloto con datos controlados | Ejecutar manual PDF con equipo administrativo/caja/bodega/reparto/contabilidad y recoger ajustes | Coordinación con cliente |
| Limpieza metadatos Git | Advertencias no fatales `.git/worktrees/<nombre>: Permission denied` al borrar worktrees viejos | Cosmético; no afecta commits ni push |

## 6. Riesgos y observaciones menores registradas

- Redondeo USD en rutas COD mixtas puede diferir hasta C$ 0.05 y generar línea de ajuste `5301.02`; asientos siguen cuadrados.
- Filtro de pendientes COD se hace en memoria; correcto, pero conviene optimizar si crece el volumen.
- Comisión negativa devuelve `400 VALIDATION_ERROR` de Zod en lugar de `422 INVALID_COD_COMMISSION`; comisión mayor al bruto sí devuelve el error específico.
- En pantalla de liquidaciones COD, “Liquidado por” muestra el UUID del usuario; mejora cosmética pendiente.
- Filas COD históricas sin `codCollectedNio` quedan en `0.00`; no se hizo backfill y una guía COD antigua no se liquida hasta registrar su cobro.
- Ajustes sub-centavo en pagos FX pueden generar línea de ajuste; el asiento permanece balanceado.
- `settledById` y `journalEntryId` en modelos operativos son strings sin FK por diseño del plan.
- `check-safe-tracked` debe ejecutarse antes de cada commit; nunca versionar cookies, HAR, HTML real con PII ni `.env`.

## 7. Operación y despliegue

- Repositorio: `C:\Users\Donald\OneDrive - GERMAN ULICES LAZO MOLINA\IT\Varias\PaquetesShot`.
- Remoto: `https://github.com/donaldlop93/PaquetesShop.git`.
- Rama principal: `main`, commit `d39b88a`.
- Coolify app id: `scwpm6rlxyn2dpv5onmu8exw`; compose base `/deploy/coolify`.
- El contenedor backend no aplica migraciones automáticamente. Cuando una entrega incluya migración nueva, ejecutar en terminal del backend:
  `/app/node_modules/.bin/prisma migrate deploy`
  y verificar con `/app/node_modules/.bin/prisma migrate status`.
- Despliegue actual: `d39b88a` en Coolify **Finished**, health `200`.
- El fallback portal está desplegado con flag apagado. Producción no consulta el portal.
- Respaldos: script `/usr/local/bin/paquetes-backup.sh`, cron `/etc/cron.d/paquetes-backup` diario 02:30, salida `/var/backups/paquetes`.

## 8. Siguiente punto de partida

1. Revisar con el cliente el resultado del piloto controlado y decidir si se expone la consulta manual del portal CargoTrack en el panel admin.
2. Cerrar pendientes externos (CargoTrack XML, WhatsApp Meta, DGI, respaldo externo, monitoreo).
3. Obtener validación CPA/abogado laboral para fijar parámetros definitivos de planilla.
4. Si se retoma CargoTrack portal UI: crear plan en `docs/superpowers/plans/`, rama/worktree desde `main`, TDD, revisión, merge/push y redeploy.
