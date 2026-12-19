# Estados de envío y sincronización CargoTrack (T12)

**Goal:** Implementar la máquina de estados operativa de guías, WR/AWB manuales, entrega obligatoria y consulta XML interna de CargoTrack con Soft-Guard.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §2.1, §3.5–§3.8; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.1 y §11.1 (prevalece el handoff: `EN_PAIS_DESTINO`, `Tariff.isTaxable`, sin `applyTax`/`taxExempt`).

## Task 1: Cliente XML CargoTrack puro

- Crear `backend/src/integrations/cargotrack-client.ts`.
- `buildCargoTrackUrl(config, { className, reference })` arma `api_key`, `api_action=track`, `class=tracking|order|warehouse`, `reference`. Solo HTTPS, host `gc.cargotrack.net`, sin credenciales embebidas.
- `parseCargoTrackXml(xml)` con `fast-xml-parser` devuelve eventos normalizados `{ref,date,code,description,pod}` y `mapCargoTrackStatus(code)` con `1→REGISTRADO`, `4→EN_BODEGA_MIAMI`, `14→EN_TRANSITO`, `15→EN_PAIS_DESTINO`, `18→ENTREGADO`; códigos desconocidos devuelven `null`.
- `fetchCargoTrackTracking(config, query, fetchImpl?)` con timeout, devuelve `{ok:true, events}` o `{ok:false, error:'NOT_CONFIGURED'|'CARGOTRACK_HTTP_ERROR'|'CARGOTRACK_XML_PARSE_ERROR'}`. Scraping nunca se usa en producción; en desarrollo solo si `allowScrapeFallback=true` se intenta `POST https://gc.cargotrack.net/m/track.asp` con parser básico; si falla devuelve error estructurado.
- Tests unitarios `backend/tests/cargotrack-client.test.ts` (URL, parseo XML con namespaces/anidamiento, mapeo, error HTTP/XML, bloqueo de host y fallback solo dev).

## Task 2: Máquina de estados manual y entrega obligatoria

- `backend/src/services/shipment-status.service.ts`: `transitionShipmentStatus(prisma, shipmentId, input, auth)`.
- Transiciones permitidas: `REGISTRADO→EN_BODEGA_MIAMI`, `EN_BODEGA_MIAMI→EN_TRANSITO`, `EN_TRANSITO→EN_PAIS_DESTINO`, `EN_PAIS_DESTINO→EN_BODEGA_JINOTEGA`, `EN_BODEGA_JINOTEGA→EN_RUTA_ENTREGA|ENTREGADO`, `EN_RUTA_ENTREGA→ENTREGADO|EN_BODEGA_JINOTEGA`. Cualquier otra `409 INVALID_STATUS_TRANSITION`; estados terminales `409 SHIPMENT_TERMINAL_STATE`.
- Roles: `REPARTIDOR` solo `EN_RUTA_ENTREGA→ENTREGADO` o `EN_RUTA_ENTREGA→EN_BODEGA_JINOTEGA`; `OPERADOR_BODEGA` solo destinos hasta `EN_BODEGA_JINOTEGA`; `ADMIN`/`CAJERO` permitidos por grafo. Otro caso `403 ROLE_FORBIDDEN`.
- Bloqueo `SELECT ... FOR UPDATE`, incremento `version`, evento `ShipmentEvent` con `fromStatus/toStatus/location/notes/createdById`, auditoría `SHIPMENT_STATUS_CHANGED`, `enteredJinotegaAt` solo si es nulo (intento fallido no reinicia retención), `arrivedWarehouseAt` al primer `EN_BODEGA_MIAMI`.
- `warehouseReceipt` opcional: normaliza a mayúsculas, reutiliza o crea `WarehouseReceipt` (`pieces=1`, `grossWeight=declaredWeightLb`) y vincula. `awbNumber` opcional: reutiliza o crea `Manifest` (`modality`, `totalPieces=1`, `totalWeight=declaredWeightLb`, `shippedAt` ahora) y vincula. `reconciliationStatus = MATCHED` si tiene WR y manifiesto; si no, permanece `PENDING_VALIDATION`.
- `ENTREGADO` exige `deliveryRecord`: `channel` (`EN_CAJA_MOSTRADOR|MOTOMANDADO|ENCOMIENDA_DEPARTAMENTAL`), `receivedByName` 2..120, opcionales `receivedByDocument`, `deliveryNotes`, `gpsLat/gpsLng`; `MOTOMANDADO` exige ambos GPS y `proofPhotoUrl` (ruta `/api/v1/uploads/...` o URL http(s)). Guarda campos de entrega y `deliveredByUserId/deliveredAt`. Sin `deliveryRecord`: `400 VALIDATION_ERROR`.
- Ruta `PATCH /api/v1/shipments/:id/status` en `shipment.routes.ts` o router montado antes de `/:id`: roles `ADMIN,CAJERO,OPERADOR_BODEGA,REPARTIDOR`, `assertBranchAccess`, body Zod estricto (`toStatus`, `location` 2..100, `notes` máx 300, `warehouseReceipt` máx 40, `awbNumber` máx 40, `deliveryRecord`). Respuesta `{shipment}` serializado. Extender `GET /api/v1/shipments` con filtro `reconciliationStatus`.
- Tests DB `backend/tests/db/shipment-status.test.ts`: flujo completo, entrega sin registro 400, entrega válida con campos, AWB/WR, matcher, transición inválida 409, terminal 409, rol 403, sucursal 403, retención no se reinicia, auditoría/eventos.

## Task 3: Sincronización CargoTrack Soft-Guard

- Config inyectable: `AppOptions.cargotrack?: CargoTrackConfig` y `AppLocals.cargotrack`; `server.ts` construye desde env (`CARGOTRACK_BASE_URL`, `CARGOTRACK_API_KEY`, `CARGOTRACK_AGENT_ID`, `CARGOTRACK_ALLOW_SCRAPE_FALLBACK`) usando defaults del `.env.example`; `NODE_ENV` se lee de `process.env` (`development` por defecto).
- `backend/src/services/cargotrack-sync.service.ts`: `syncShipmentWithCargoTrack(prisma, shipmentId, options)` consulta tracking (referencia explícita o `carrierTracking`/WR/trackingCode; clase `tracking` por defecto o `warehouse` si referencia es WR), ordena eventos y aplica avance de estado:
  - Código mapeado adelante en la cadena principal `REGISTRADO→EN_BODEGA_MIAMI→EN_TRANSITO→EN_PAIS_DESTINO→EN_BODEGA_JINOTEGA→EN_RUTA_ENTREGA→ENTREGADO` avanza con evento y auditoría `CARGO_TRACK_SYNCED`; nunca retrocede.
  - Código `18` (`ENTREGADO`) sin registro de entrega no cambia a `ENTREGADO`: deja estado actual, marca `PENDING_VALIDATION` y crea `ShipmentIncident` tipo `OTHER` con descripción de entrega pendiente de registro (evita duplicados abiertos).
  - Códigos desconocidos registran `ShipmentEvent` conservando estado actual con nota `CargoTrack <code>: <description>` (deduplicado por nota/fecha) sin bloquear.
  - Respuesta XML sin coincidencia/error: no lanza 500; `reconciliationStatus=PENDING_VALIDATION`, incidente `OTHER` `CARGOTRACK_SYNC_FAILED` y resultado `{synced:false, pendingValidation:true, error}`.
- Ruta `POST /api/v1/integrations/cargotrack/sync` roles `ADMIN,CAJERO,OPERADOR_BODEGA`, body `{shipmentId, reference?, className?}` estricto, `assertBranchAccess`, respuesta `{synced, pendingValidation, shipment}` 200 aun en fallo XML. Montar en `app.ts`.
- Tests DB `backend/tests/db/cargotrack-sync.test.ts` con cliente falso inyectado: avance por evento 4/14/15, no retroceso, 18 bloqueado con incidente, XML fallido marca PENDING_VALIDATION y no bloquea status, desconocido crea evento sin cambiar estado, RBAC/sucursal.

## Verificación

`npm.cmd --workspace backend run typecheck`, suite backend completa con `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`, build backend/frontend y `node scripts/check-safe-tracked.mjs`. Luego merge a `main`, push y redeploy Coolify con verificación pública de health y `401` sin token en `PATCH /api/v1/shipments/:id/status` y `POST /api/v1/integrations/cargotrack/sync`.
