# HANDOFF MAESTRO DEL PROYECTO — PAQUETES JINOTEGA (`HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`)

> **Propósito de este documento:** Documento maestro de continuidad (contexto completo + arquitectura + reglas de negocio + estado real del código + auditoría técnica pendiente + plan de ejecución) para que cualquier **agente de IA** (OpenCode con `obra/superpowers`, Claude Code, Cursor, Gemini, etc.) continúe el desarrollo sin perder decisiones previas ni introducir regresiones.  
> **Última actualización:** 16 de diciembre de 2026  
> **Dominio objetivo:** Marca blanca parametrizable (`APP_DOMAIN`, ejemplo por defecto: `paquetes.shop`)  
> **Sucursal física inicial:** 3ra Avenida Noreste, Jinotega, Nicaragua · WhatsApp comercial: `+505 5862 1714` · Modelo preparado para múltiples sucursales de la misma empresa (§3.13)  
> **Casillero Miami (cara al cliente):** `8206 NW 30TH Terrace, Miami, FL 33122`

---

## 1. Mapa de Documentación del Repositorio

Antes de escribir código, el agente debe conocer qué archivo cumple cada función y su jerarquía:

| Archivo | Rol en el Proyecto | Estado |
| :--- | :--- | :--- |
| **`HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`** *(este archivo, en la raíz)* | Resumen integral actualizado con las decisiones validadas (Q1–Q35), reglas y brechas a resolver. | **Vigente — Punto de entrada** |
| **`prototipo/AGENTS.md`** | Reglas de operación para **OpenCode + `obra/superpowers`**. | §1–§2 (instalación y flujo) reutilizables; §3 contradice reglas validadas (`applyTax`, `EN_ADUANA`, 80 mm fijo) y debe reescribirse en Paso 0 |
| **`prototipo/REQUERIMIENTOS_TECNICOS_COMPLETOS.md`** *(1,535 líneas)* | Especificación técnica detallada: diseño visual, VPS 4 GB, catálogo NIIF, `schema.prisma`, triggers SQL, endpoints REST, Zod, Docker/Caddy, CargoTrack XML y plan `T01`–`T34`. | Fuente técnica base con brechas listadas en §7; limpiar en Paso 0 |
| **`prototipo/AUDITORIA_DOCUMENTAL.md`** *(481 líneas)* | Auditoría multidisciplinaria de solo lectura: 34 hallazgos `AUD-001`–`AUD-034` (`8` CRÍTICOS, `13` ALTOS, `8` MEDIOS, `3` BAJOS, `2` INFORMATIVOS). | **Disponible** — diagnóstico obligatorio antes de `T01`; `AUD-018` ya transcrito en §7.2 |
| **`prototipo/MATRIZ_TRAZABILIDAD.md`** | Trazabilidad `REQ-01`–`REQ-23` entre requerimientos, archivos, modelos Prisma, endpoints, pruebas y criterios de aceptación. | Parcial y desactualizada (`PENDIENTE DE DEFINICIÓN`, `applyTax`, 80 mm); actualizar en Paso 0 |
| **`prototipo/PROPUESTA_PAQUETES_JINOTEGA.md`** | Propuesta comercial ejecutiva inicial para gerencia. | Desactualizada (4 hitos WhatsApp, lotes, 80 mm, recargos especiales no validados); corregir en Paso 0 (`AUD-013`) |
| **`prototipo/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`** | Copia antigua del handoff dentro del prototipo. | **Obsoleta — no usar**; prevalece este archivo |
| **`prototipo/`** *(código y assets)* | Prototipo funcional AI Studio en memoria + documentos base. | Evaluación de reutilización en §9; no es repo Git ni código de producción |

> **Ubicación actual (16 dic 2026):** La carpeta raíz contiene `ai_studio_code (6).txt` (este handoff maestro) y `prototipo/` (prototipo AI Studio + documentos base). No hay repositorio Git ni monorepo todavía. Al iniciar programación se inicializa el repo en la raíz; este handoff manda sobre cualquier regla, estado o documento del prototipo. Lo reutilizable del prototipo está en §9.

---

## 2. Estado Real del Código Actual (Qué Ya Funciona Hoy)

> **Nota:** El prototipo real está en `prototipo/` y su reutilización se evaluó en §9. No es repositorio Git ni producción: es una referencia visual/funcional en memoria. No implementa íntegramente las reglas validadas; prevalecen las de §3.

El código existente **no es todavía el monorepo Docker + PostgreSQL final**, sino un **prototipo funcional full-stack ligero en Node/Express + React/TypeScript/Vite** con estado en memoria y un proxy hacia CargoTrack. Sirve como base visual/UX y para extraer utilidades con pruebas, no para copiar tal cual:

### 2.1 Backend Actual (`/server.ts` y `/server/*`)
- **`package.json`:**
  - `"dev": "tsx server.ts"` (puerto `3000`, `0.0.0.0`)
  - `"build": "vite build"`
  - `"start": "NODE_ENV=production tsx server.ts"`
  - `"lint": "tsc --noEmit"`
  - Dependencias clave actuales: `react 19.0.1`, `vite 8.3.0`, `@tailwindcss/vite 4.3.3`, `lucide-react`, `express 4.21.2`, `dotenv 17.2.3`, `fast-xml-parser`, `tsx 4.21.0`, `typescript 7.0.2`.
- **`server.ts`:**
  - Sirve `vite.middlewares` en desarrollo y `dist/` en producción.
  - `GET /api/v1/health`: devuelve `{ ok: true, xmlApiConfigured: boolean }`.
  - `POST /api/v1/integrations/cargotrack/validate`:
    - Rate limit en memoria (`30 req/min` por IP).
    - Verifica rol interno vía header `x-erp-role` (`ADMIN`, `CAJERO`, `OPERADOR_BODEGA`; devuelve `403` para `REPARTIDOR` u otros).
    - Valida formato del código (`^[A-Za-z0-9._\-\/\s]{2,64}$`).
    - Invoca `validatePackageWithCargoTrack` en el servidor (sin exponer claves ni CORS al navegador).
- **`server/cargotrackClient.ts`:**
  - Si `CARGOTRACK_API_KEY` está configurada en entorno, consulta por `POST`/`GET` `https://gc.cargotrack.net/appl2.0/auto/api.asp` y parsea XML con `fast-xml-parser`:
    - Tracking: `api_key`, `api_action=track`, `class=tracking|order|warehouse`, `reference=<tracking|order|warehouse number>`. Respuesta `<xml><shipment><event>` con `ref`, `date`, `code`, `description`, `pod`.
    - Shipment: `api_key`, `api_action=shipment`, `class=warehouse|house`, `reference=<agent_id|shipper_id|consignee_id>`. Respuesta `<xml><shipment>` con `number`, `pieces`, `gross_weight`, `tracking`, etc.
  - Solo en desarrollo, si `CARGOTRACK_ALLOW_SCRAPE_FALLBACK=true` y `api.asp` falla, ejecuta fallback por `POST` a `https://gc.cargotrack.net/m/track.asp` (`track=...&action2=process`) extrayendo estado, WR, AWB, peso y líneas de evento. En producción el scraping queda desactivado por defecto; si falla XML, marcar `PENDING_VALIDATION` y emitir alerta interna sin bloquear recepción, pesaje, cobro ni entrega.
  - Homologa códigos CargoTrack: `1` → `REGISTRADO`, `4` → `EN_BODEGA_MIAMI`, `14` → `EN_TRANSITO`, `15` → `EN_PAIS_DESTINO` (pasó de USA a Nicaragua), `18` → `ENTREGADO` (cliente recibió y pagó).

### 2.2 Frontend Actual (`/src/*`)
- **`src/App.tsx`:** Orquesta 3 modos (`portal`, `website`, `erp`), 5 roles simulados (`ADMIN`, `CONTADOR`, `CAJERO`, `OPERADOR_BODEGA`, `REPARTIDOR`) y estado completo en memoria.
- **Vistas y Modales implementados en `/src/components/`:**
  - `ClientProposalPortal.tsx`: Portada de presentación ejecutiva y lanzador por rol.
  - `PublicWebsiteView.tsx` + `PublicTrackingView.tsx`: Sitio comercial **100% marca blanca** (`#00314A`, `#F46C38`, `#F4F7F9`), calculadora exacta AIR/MAR, rastreo público por `PJ-...` / `WR-...` / tracking tienda sin PII ni menciones a CargoTrack (`WR` es número de rastreo del proveedor permitido al cliente), y registro de casillero controlado por `autoLockerEnabled` (`false` por defecto).
  - `CashierDashboard.tsx`: KPIs en tiempo real, filtros, búsqueda, selección por lote **mono-cliente** (bloquea mezclar clientes distintos), upsert de clientes, visor Outbox WhatsApp, botón **Validar CSV Bodega** y botón **Validar Paquete API**.
  - `NewShipmentModal.tsx`: Alta de guía con peso exacto decimal (solo peso real, sin peso volumétrico), tarifa `$6.50/lb AIR` / `$2.50/lb MAR`, descuento fijo por cliente/tarifa antes de IVA, IVA 15% opcional según `Tariff.isTaxable` (`false` por defecto) y deduplicación no destructiva por WhatsApp E.164.
  - `PaymentModal.tsx`: Cobros mixtos (`NIO`/`USD`/transferencia/tarjeta), vuelto, retiro autorizado a `CREDIT` (`CxC 1103.01`), pago parcial + saldo a crédito si el cliente tiene crédito habilitado, cupo disponible y ningún saldo vencido (excepción solo con autorización `ADMIN` y motivo), y entrega múltiple con **1 sola factura consolidada (`REC-LOTE-...`)**.
  - `PrintLabelModal.tsx`: Impresión `@media print` de **Etiqueta Térmica** y **Comprobante de pago / Factura interna** con progreso de pago e historial calculados siempre en base `NIO` (2 decimales). Tamaño de impresión **editable por documento antes de imprimir**: presets Carta/Letter, A4, 80 mm, 58 mm y ancho/alto personalizado en mm; el selector ajusta `@page` y el diseño, se recuerda en `localStorage` por dispositivo y tiene un botón para restablecer. La etiqueta inicia en 80 mm y la factura en Carta, pero el operario puede cambiarlos según la impresora del cliente.
  - `BlindCashCloseModal.tsx`: Arqueo ciego de gavetas `NIO`/`USD` (el cajero no ve saldo esperado; todo faltante genera cargo `1103.02`; todo sobrante queda como pasivo pendiente de investigación, sin reconocerse como ingreso ni compensarse automáticamente).
  - `CsvManifestImportModal.tsx` + `src/utils/csvManifestValidator.ts`: Validación/carga CSV de entrada a bodega (`T12B` en Fase 1), conciliación de `WR`, detección de discrepancias de peso con recálculo automático del flete usando el peso verificado (§3.16), altas nuevas y WhatsApp consolidado.
  - `LiveApiValidationModal.tsx`: Validación en tiempo real contra `/api/v1/integrations/cargotrack/validate`, cruce automático con inventario local y conciliación en 1 clic.
  - `CouriersAndExpensesView.tsx`: Rutas de motomandados (`CASH_NIO`, `CASH_USD`, `TRANSFER_NIO`, `PREPAID_OR_CREDIT`; offline solo efectivo y prepagado/crédito autorizado), tarifa de entrega por zona cobrada aparte del flete, contador `deliveryAttemptCount` con 2 intentos incluidos, intento fallido con retorno a `EN_BODEGA_JINOTEGA`, liquidación de ruta con factura única (`REC-RUTA-...`), mandados generales (`2103.02` fondo tercero vs `4101.04` ingreso) y gastos operativos.
  - `HrMitrabView.tsx`: Alta de empleados, asistencia GPS con fórmula Haversine (`geocerca 120 m`; registra todo intento con banderas de fuera de geocerca/precisión baja para revisión), cálculo de beneficios MITRAB (Vacaciones, 13vo Mes, Art. 45, INSS, INATEC, IR) y liquidación de cuentas `1103.02`.
  - `ExecutiveDashboard.tsx`: PyG, flujo de caja, balanza de comprobación, libro diario, switch `NIO`/`USD` y toggle `ADMIN` para `autoLockerEnabled`.
- **Utilidades y tipos (`/src/utils/`, `/src/types/`, `/src/data/`):**
  - `mitrabAndAccounting.ts`, `customerAndNotifications.ts`, `csvManifestValidator.ts`, `erp.ts`, `initialErpData.ts`, `proposalMarkdown.ts`.

### 2.3 Qué Falta Construir para Producción
1. Separación/migración limpia a monorepo **`backend/` + `frontend/`** (preservando todo el frontend validado de `/src` y migrando/expandiendo `/server`).
2. Base de datos **PostgreSQL 16 + Prisma ORM** con triggers SQL de inmutabilidad en `JournalEntry` y bloqueo de períodos cerrados.
3. Autenticación real (**JWT + bcrypt/scrypt + RBAC middleware** en todos los endpoints; eliminar el selector simulado de roles en producción).
4. Persistencia real de todas las rutas `/api/v1/*` (paquetes, manifiestos, caja/arqueo, depósitos Caja→Banco, motomandados, mandados, gastos, RRHH/nómina, reportes contables).
5. Worker asíncrono **WhatsApp Meta Cloud API (`v21.0+`)** con `FOR UPDATE SKIP LOCKED`, consolidación por `groupKey` (`90 s`) y webhook `POST` validado con `X-Hub-Signature-256`.
6. Contingencia offline de campo en **IndexedDB** (`idempotencyKey`, `clientRecordedAt`, `isOfflineSync`) con comprobante provisional en ruta, sincronización idempotente, bloqueo de cierre hasta conciliar y resolución de conflictos por `ADMIN` (§3.15) + compresión de fotos en `<canvas>` (`<= 900px`, `< 150 KB`) servidas con URL firmada desde `/api/v1/uploads/:filename`.
7. Infraestructura **Docker Compose + Caddy TLS** dentro del presupuesto de **4 GB RAM** + backups `pg_dump`.
8. Modelo de **sucursales** desde el inicio (`Branch` + `branchId` en operación y `UserBranch` para accesos), con una sola sucursal activa en lanzamiento y sin `tenantId` (§3.13).

---

## 3. Reglas de Negocio Innegociables (Decisiones Cerradas)

1. **Pesos y Tarifas:**
   - Peso exacto en libras decimales (`minWeight = 0`, `roundUpWeight = false`, cero redondeos al entero superior ni mínimos).
   - **Cálculo del flete:** únicamente por peso real (`verifiedWeightLb × tarifa`; antes de verificación se usa el peso declarado). **No existe peso volumétrico en Fase 1**; largo, ancho y alto son datos informativos y no alteran el flete.
   - Tarifas por defecto: **`$6.50/lb` Aéreo (`AIR`)** y **`$2.50/lb` Marítimo (`MAR`)**.
   - **IVA 15% (`Tariff.isTaxable`):** Las tarifas anteriores son **finales por defecto (`Tariff.isTaxable = false`)**, con checkbox opcional en mostrador/admin. `taxOriginal` es solo el monto calculado cuando aplica IVA, no un flag.
   - **Descuentos (`DiscountRule`):** Solo `ADMIN` asigna un porcentaje fijo por cliente o por tarifa. Aplica sobre flete antes de IVA; si existen ambas reglas, prevalece la del cliente y no se suman. Se refleja como línea separada en el comprobante y no altera guías ya emitidas.
2. **Registro Único de Clientes:**
   - Deduplicación no destructiva por WhatsApp normalizado **E.164 Nicaragua (`505XXXXXXXX`)**.
   - Si ya existe, se reutiliza el `customerId` / `CLI-XXX` y solo se rellenan campos vacíos sin sobrescribir datos fiscales validados.
3. **Entregas Múltiples y Factura Única:**
   - Permitido cobrar y entregar N paquetes del **mismo cliente** en un solo evento con una sola firma.
   - **Bloqueo estricto de lotes mixtos:** Prohibido mezclar paquetes de distintos `customerId` en la misma transacción.
   - **1 sola factura / comprobante consolidado** (`REC-LOTE-...` en mostrador o `REC-RUTA-...` en motomandado).
   - **Retiro a Crédito (`CREDIT`):** Permitido retirar sin pago en efectivo manteniendo saldo en `CxC 1103.01` (validando `creditLimitNio`).
   - **Pago parcial + crédito:** Permitido combinar pago parcial con saldo a `CxC 1103.01` solo si el cliente tiene crédito habilitado. `ADMIN` habilita el crédito y fija `creditLimitNio` (0 = sin crédito). El saldo restante no puede superar el crédito disponible (`creditLimitNio - saldoActualCxC`); si lo supera, la operación se rechaza hasta cubrir el exceso o ajustar el límite. El comprobante muestra monto pagado y saldo a crédito. La validación se hace en backend y es atómica con el registro del pago.
   - **Vencimiento y bloqueo de crédito:** Cada saldo a crédito vence a **30 días calendario** desde la entrega (`dueDate`). Si el cliente tiene cualquier saldo vencido, no puede retirar a crédito ni usar pago parcial con crédito hasta regularizar. `ADMIN` puede autorizar una excepción con motivo y auditoría. Los pagos a CxC se aplican primero al saldo vencido más antiguo.
4. **Regla Anti-Error Bimoneda en Comprobantes:**
   - Moneda funcional base: **`NIO`**.
   - Porcentaje de pago (`0%–100%`) y saldo pendiente en recibos/PDF/WhatsApp se calculan **siempre en `NIO`** (`totalPaidNio / totalBilledNio`, 2 decimales exactos).
   - Soft-Guard de tipo de cambio BCN (ref. `36.6243`): usa última tasa vigente (`rateDate <= CURRENT_DATE`) con bandera `rateStaleAlert = true` si no se cargó la del día, sin bloquear con HTTP 422.
5. **Contabilidad NIIF PYMES & Caja:**
   - Todo `JournalEntry` cuadra `SUM(debitNio) == SUM(creditNio)` al centavo; tolerancia de redondeo cambiario hacia `5301.02` unificada a **`<= C$ 0.05`** (ver `AUD-005`).
   - Trigger PostgreSQL prohíbe `DELETE` y cualquier `UPDATE` sobre `JournalEntry` excepto `POSTED -> REVERSED` con `reversedByEntry`.
   - **Arqueo ciego:** Cajero ingresa conteo físico sin ver saldo esperado; diferencia negativa carga automáticamente a `1103.02` (`EmployeeReceivable`), liquidable solo por `ADMIN`/`CONTADOR` vía reposición en caja o acuerdo salarial MITRAB.
   - **Sobrante de arqueo (`CashOverage`):** Se registra como pasivo **“Sobrantes de caja por identificar”** (código contable a confirmar con CPA), con monto, moneda, `cashSessionId`, `status = PENDING_REVIEW`. No es ingreso inmediato, no se entrega al cajero y **no se netea** contra faltantes de otra sesión o cajero. `ADMIN`/`CONTADOR` investiga y reclasifica con motivo y auditoría; si no se identifica, se reconoce como ingreso solo tras el plazo configurable definido con gerencia/CPA (propuesta: 30 días).
   - **Anulaciones pagadas:** reembolso por el medio original cuando sea posible (reverso POS, transferencia a la misma cuenta o efectivo si pagó en efectivo). Si no se puede revertir al medio original, emitir nota de crédito / saldo a favor aplicable a CxC o próximos paquetes. Reembolso en efectivo distinto al original solo con autorización `ADMIN` y motivo registrado. Toda anulación genera asiento de reversión y nunca borra el comprobante original.
6. **Motomandados y Mandados Generales:**
   - Cobro en calle exige `collectionMethod` explícito: `CASH_NIO`, `CASH_USD`, `TRANSFER_NIO`, `PREPAID_OR_CREDIT`.
   - `TRANSFER_NIO` (solo con conexión) acredita banco (`1102.01`) sin sumar a gaveta física; el efectivo ingresa a gaveta solo al liquidar ruta (`handleSettleRun`). Transferencia y tarjeta/`CARD_POS` están prohibidos sin conexión (§3.15).
   - **Intento fallido:** registra motivo + GPS y retorna el paquete a `EN_BODEGA_JINOTEGA`.
   - En `GeneralErrand`, `purchaseAdvanceNio` (fondo de tercero `2103.02`) jamás se mezcla con `serviceFeeNio` (ingreso `4101.04`).
7. **WhatsApp Meta Cloud API (`v21.0+`):**
   - **Opt-in explícito obligatorio:** al registrar el cliente en mostrador, el cajero marca la casilla solo si el cliente autoriza notificaciones; se guardan `whatsappOptIn=true`, `optInAt`, `optInSource=MOSTRADOR` y usuario que registró. Si el cliente escribe primero al WhatsApp comercial (salvo palabra de baja), el webhook activa el opt-in con `optInSource=WHATSAPP_INBOUND`. Palabras `BAJA`, `STOP`, `ALTO` o `CANCELAR` desactivan el opt-in y registran `whatsappOptOutAt`.
   - Sin opt-in vigente el worker **no envía** mensajes automáticos de hitos; el rastreo y el enlace al comprobante siguen disponibles y el cajero puede solicitar autorización más adelante. Los mensajes automáticos son solo transaccionales de los 4 hitos; no se envían promociones.
   - Únicamente **4 hitos** disparan WhatsApp automático: `EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO`.
   - `REGISTRADO`, `EN_TRANSITO` y `EN_PAIS_DESTINO` actualizan únicamente el rastreo web.
   - Agrupación por `groupKey` (ventana `90 s`) para despachar **1 solo mensaje consolidado** por hito/cliente con guías `PJ-...`, tracking tienda, peso exacto, receptor, resumen `USD/NIO` y enlace `/recibo/:token`.
   - **PDF por fase (Fase 1, `pdfkit`):** en `EN_BODEGA_JINOTEGA` se adjunta PDF **“Estado de cuenta / Pre-liquidación”** marcado **PENDIENTE DE PAGO** (guías, peso, flete, IVA si aplica, total y abonos). En `ENTREGADO` se adjunta PDF **“Comprobante de pago / Factura interna”** final e inmutable, no factura electrónica DGI (forma de pago, pagado, saldo o saldo a crédito, fecha, sello `PAGADO` o `ENTREGADO A CRÉDITO`). En `EN_BODEGA_MIAMI` y `EN_RUTA_ENTREGA` solo enlace `/recibo/:token`. El PDF se genera desde snapshot guardado al emitir o en el primer envío, se almacena en `/app/uploads/receipts/<receiptNumber>.pdf` y se reutiliza en reintentos y reenvíos; si falta o está corrupto, se regenera desde el snapshot. Prohibido emitir el comprobante final antes de entrega.
8. **Marca Blanca 100% y CargoTrack Interno:**
   - El cliente final **nunca** ve el nombre *CargoTrack*, `gc.cargotrack.net`, ni códigos internos de esa agencia en web pública, `/rastreo`, etiquetas, PDF o WhatsApp. La prohibición no aplica al número de rastreo `WR` del proveedor, que sí puede mostrarse y consultarse públicamente.
   - `autoLockerEnabled = false` por defecto (módulo propuesto a validar con gerencia), activable/pausable desde Panel `ADMIN`.
   - Conciliación desacoplada: falta temporal de `WR`/`AWB` marca `reconciliationStatus = PENDING_VALIDATION` sin bloquear recepción, pesaje, cobro ni entrega.
9. **Paquetes Huérfanos en Miami:**
   - Paquete sin cliente identificable se registra con `customerId` nullable en cola **Huérfanos**.
   - Permitido foto, peso y almacenamiento; prohibido cobro, factura, WhatsApp a cliente y entrega.
   - Asignar cliente antes de manifestar a Jinotega o al llegar a oficina; entrega bloqueada hasta tener cliente asignado.
   - Tras **10 días** sin reclamo pasa a estado `ABANDONADO`; destino final (donación, devolución u otro) queda a decisión de `ADMIN`.
10. **Valor Declarado y Cobertura:**
   - `Shipment.declaredValueUsd` es opcional e informativo (`Decimal(12,2)`, USD): se guarda para aduana y gestión de reclamos.
   - **No** genera prima, seguro automático ni cobertura; no se suma al flete ni se factura. La cobertura aplica solo según la política/contrato de la empresa.
   - Daños, pérdidas o extravíos se gestionan como reclamo manual aprobado por `ADMIN`, con monto y asiento contable registrados en `ShipmentIncident`; no existe cálculo ni pago automático de indemnización.
11. **Comprobantes Fiscales (DGI):**
   - En lanzamiento el sistema emite **comprobante interno de pago** (impreso/PDF y enlace público). No es factura electrónica DGI ni sustituye la obligación fiscal de la empresa.
   - Preparar en modelo y UI los campos fiscales del cliente (`fiscalName`, `taxId`/RUC, `fiscalAddress`) y numeración separada de comprobantes internos (`REC-...`) para no mezclarla con una serie DGI futura.
   - Integración con proveedor autorizado de factura electrónica DGI queda para **Fase 2**; no se implementa en lanzamiento. Cualquier texto visible debe decir "Comprobante de pago" o "Factura interna", nunca "Factura electrónica DGI" mientras no exista integración.
12. **Descuentos:**
   - Modelo `DiscountRule` (`scope`: `CUSTOMER` | `TARIFF`, `targetId`, `percent` `0`–`100`, `active`, `createdById`, `createdAt`, `updatedAt`) administrado **solo por `ADMIN`**. El cajero no puede crear ni modificar reglas ni aplicar descuentos manuales.
   - Precedencia: si existe regla activa del cliente, se usa esa; si no, la regla activa de la tarifa; si no hay ninguna, descuento `0`. Las reglas **no se acumulan**.
   - Base de cálculo: el descuento aplica al monto del flete antes de IVA. El IVA, si `Tariff.isTaxable = true`, se calcula sobre el flete neto (flete menos descuento).
   - El descuento se guarda como snapshot en la guía/comprobante (`discountPercent`, `discountAmountNio`, `discountAmountUsd` si aplica) y se muestra como línea separada con el porcentaje y monto.
   - Cambios de una regla solo afectan guías creadas después; las ya emitidas conservan el snapshot. El ingreso contable del flete se registra neto (sin descuento como gasto).
13. **Sucursales (una empresa, varias sucursales):**
   - Lanzamiento con **una sola sucursal activa** (`Branch` con `id`, `code`, `name`, `address`, `phone`, `latitude`, `longitude`, `active`, `isMain`). Una sola empresa, mismo dominio, mismo `BRAND_NAME` y una sola base de datos; **no es multi-tenant** y no usa `tenantId`.
   - `branchId` obligatorio desde el inicio en datos operativos: `Shipment`, `CashSession`, `DeliveryRun`, `Expense`, movimientos de inventario, empleados y asientos contables operativos. Cada tabla usa FK a `Branch`; la sucursal no se elimina si tiene datos históricos (`active = false`).
   - `UserBranch` (N:M) define acceso por sucursal. `ADMIN` ve y opera todas las sucursales; los demás roles solo las asignadas. El backend valida `branchId` en cada request; la sucursal activa del frontend es solo un selector y nunca una fuente de autorización.
   - Son **globales**: clientes, tarifas, `DiscountRule`, CxC, marca, numeración (`PJ-...`, `REC-...`) y rastreo público. La sucursal queda como dato, filtro de reportes y centro de costo; no cambia el formato de los números.
   - Caja, arqueos, gastos, rutas y reportes operativos se filtran por sucursal. La contabilidad general es única; los asientos operativos llevan `branchId` para reportes por sucursal.
   - Queda reservado para al abrir la segunda sucursal: traslados de inventario entre sucursales, tarifas o inventario independiente por local y flujos de consolidación. No se implementan en Fase 1, pero el modelo `branchId` evita migración destructiva.
   - Seed inicial crea la sucursal principal `JINOTEGA` con `isMain = true`; índice único parcial garantiza como máximo una sucursal principal.
14. **Asistencia GPS (Geocerca):**
   - Geocerca por sucursal con radio de referencia de **120 m** (`Branch` coordinates) y distancia Haversine. La sucursal del marcaje queda registrada en `branchId`.
   - **Todo intento de marcaje autenticado se registra**, incluso fuera de geocerca o con GPS impreciso. No se rechaza ni se pierde por precisión del dispositivo.
   - Campos obligatorios: `distanceMeters`, `accuracyMeters`, `outOfGeofenceFlag` (distancia > 120 m) y `lowAccuracyFlag` (`accuracyMeters > 150` o precisión ausente). `AttendancePunchSchema` no aplica `.max(150)`; acepta el valor y activa la bandera.
   - El marcaje queda visible para empleado y `ADMIN`/supervisor con la alerta correspondiente. La bandera es evidencia para revisión; no descuenta horas ni genera sanción automática. Empleado no puede editar ni borrar marcajes; corrección solo `ADMIN` con motivo y auditoría.
   - Marcaje offline en IndexedDB guarda `clientRecordedAt`, coordenadas y precisión; al sincronizar conserva `isOfflineSync = true` para revisión.
15. **Contingencia Offline en Ruta:**
   - Entrega y cobro en ruta **sí se permiten sin conexión**. El móvil guarda entrega, cobro, fotos y firma en IndexedDB con `idempotencyKey` único y `clientRecordedAt`.
   - **Medios permitidos offline:** solo `CASH_NIO`, `CASH_USD` y `PREPAID_OR_CREDIT` (crédito ya autorizado). `TRANSFER_NIO` y tarjeta/`CARD_POS` quedan bloqueados sin conexión; si el cliente solo puede transferir, se registra intento fallido o se espera señal. No se crean cobros offline pendientes de conciliación bancaria.
   - Se muestra/entrega al cliente un **comprobante provisional** con identificador temporal y leyenda visible **“PENDIENTE DE SINCRONIZAR”**. No usa ni simula numeración oficial `REC-RUTA-...` y no genera token público definitivo.
   - Al recuperar señal, el servidor procesa la cola de forma idempotente (`idempotencyKey` único; reintento devuelve el mismo resultado), asigna el `REC-RUTA-...` oficial y emite el comprobante/WhatsApp oficial. El provisional queda marcado como reemplazado.
   - La ruta **no puede cerrarse ni liquidarse** hasta que la cola pendiente esté vacía y conciliada.
   - Conflicto de sincronización (guía anulada, ya entregada o ya cobrada): no se sobrescribe. Se guarda la evidencia local, se marca `SYNC_CONFLICT` y se alerta a `ADMIN` para resolver con reversión/reembolso según §3.5.
   - El efectivo cobrado offline permanece bajo custodia del repartidor y solo ingresa a caja al liquidar la ruta (`handleSettleRun`); una sincronización duplicada nunca duplica el cobro.
16. **Peso Verificado en Bodega:**
   - El peso declarado al crear la guía es referencial para cotizar. El peso verificado al recibir el paquete en bodega (`verifiedWeightLb`) es el definitivo para facturar.
   - Si difiere del declarado, el sistema recalcula automáticamente flete, descuento e IVA con la tarifa y reglas ya congeladas en la guía, y guarda `declaredWeightLb`, `verifiedWeightLb`, diferencia, usuario que registró el peso y fecha/hora. El registro del peso verificado es auditable.
   - Los pagos previos se aplican como abonos al nuevo total. Si lo pagado supera el total, el exceso queda como saldo a favor; si lo pagado es menor, se genera saldo pendiente.
   - El ajuste se refleja en el rastreo y en la pre-liquidación de `EN_BODEGA_JINOTEGA`. No crea un hito WhatsApp nuevo: los avisos automáticos siguen limitados a los cuatro hitos de §3.7.
   - Si la guía ya está `ENTREGADO` o `ANULADO`, no se recalcula automáticamente: se registra un incidente para revisión de `ADMIN`.
17. **Retención de Paquetes en Jinotega:**
   - El paquete permanece en `EN_BODEGA_JINOTEGA` sin cobro de bodegaje durante **30 días calendario** contados desde su ingreso a esa bodega. Los intentos fallidos de entrega que retornan el paquete no reinician el plazo.
   - Al cumplir 30 días, entra a la cola de revisión `REVISION_RETENCION` para `ADMIN`. No cambia de estado automáticamente ni pasa a `ABANDONADO` por vencimiento.
   - Solo `ADMIN` decide el destino (reprogramar entrega, devolución, donación u otro) con motivo registrado y auditoría. Si decide abandono, recién entonces se marca `ABANDONADO`.
   - No se genera ningún cargo de almacenamiento en Fase 1. El vencimiento es visible en el rastreo interno y en la bandeja de revisión; no crea un hito WhatsApp nuevo.
18. **Intentos de Entrega a Domicilio:**
   - Cada servicio de entrega a domicilio incluye **2 intentos de entrega** sin recargo adicional sobre la tarifa de entrega. Cada intento se programa manualmente desde caja/operación; no hay reintento automático.
   - Todo intento fallido registra motivo y GPS, incrementa `deliveryAttemptCount` y devuelve el paquete a `EN_BODEGA_JINOTEGA`. El contador persiste entre rutas y no se reinicia.
   - Si falla el segundo intento, el cliente debe retirar en oficina. Un nuevo envío a domicilio se cobra con la tarifa de zona vigente o una tarifa especial definida por `ADMIN`, y debe registrarse antes del despacho.
   - Un intento fallido no marca la guía como `ENTREGADO` ni mueve dinero; el efectivo solo se registra al entregar.
19. **Tarifa de Entrega a Domicilio:**
   - La entrega a domicilio se cobra **siempre por separado del flete**. `ADMIN` define zonas (`DeliveryZone`: `id`, `branchId`, `name`, `feeNio`, `active`) y su tarifa; la tarifa se congela en la parada de entrega (`deliveryZoneId`, `deliveryFeeNio`) al programarla.
   - Se cobra **una sola tarifa por parada de entrega** (mismo cliente y dirección), aunque se entreguen varias guías juntas. Esa tarifa cubre hasta 2 intentos (§3.18); si falla el segundo intento, un nuevo envío requiere una nueva tarifa.
   - La tarifa se muestra como línea separada **“Entrega a domicilio”** en cotización y comprobante. No se suma al flete ni a la base de IVA del flete; se registra como ingreso de entrega distinto del flete. Su tratamiento de IVA (si aplica) queda a confirmación del CPA; por defecto no se asume IVA sobre esta línea (§7.3#19).
   - Puede pagarse antes del despacho o al entregar, siguiendo las reglas de pago parcial/crédito (§3.3). Si queda impaga al entregar sin crédito autorizado, la entrega no se completa.
   - Si la dirección no está en una zona activa, no se programa entrega a domicilio: el cliente retira en oficina o `ADMIN` autoriza una tarifa especial.
   - El retiro en oficina no genera tarifa de entrega a domicilio.
20. **Cambio de Dirección de Entrega:**
   - Se permite cambiar la dirección mientras el paquete está en `EN_BODEGA_JINOTEGA` y antes de despachar la ruta. Caja u operador de bodega puede hacerlo; cada cambio guarda dirección anterior/nueva, zona, usuario, fecha y motivo en `DeliveryAddressChange`.
   - El cambio recalcula y vuelve a congelar la tarifa de entrega según la zona nueva (`deliveryZoneId`, `deliveryFeeNio`). Si ya había un pago de entrega, la diferencia se registra como saldo a favor o pendiente, igual que un recálculo de peso (§3.16).
   - Después de despachar la ruta no se cambia la dirección. Si la entrega falla y el paquete retorna a `EN_BODEGA_JINOTEGA`, la dirección puede corregirse antes de programar el siguiente intento.
   - La dirección nunca se expone en el rastreo público.

---

## 4. Arquitectura Objetivo y Límites de Infraestructura (VPS 4 GB RAM)

- **Servidor destino:** VPS Hostinger KVM 1 (`4 GB RAM`, `50 GB NVMe`, Ubuntu + Docker Compose, sin Coolify).
- **Presupuesto estricto de RAM:**
  - `postgres` (PostgreSQL 16 Alpine): `1024M`
  - `backend` (Node 22 + Express + Prisma + `fast-xml-parser`): `640M` (`NODE_OPTIONS=--max-old-space-size=448`)
  - `caddy` (Caddy 2 TLS automático para `APP_DOMAIN`): `128M`
  - `frontend` (estáticos Vite compilados servidos por Caddy): `~64M`
  - **Swap obligatorio en host Ubuntu:** `2 GB` (especialmente para compilación).
- **Prohibición estricta:** Cero Puppeteer / Chromium headless en el servidor. Etiquetas y comprobante de pago imprimible se imprimen en navegador vía `@media print` (operario, manual), con tamaño editable por documento: Carta/Letter, A4, 80 mm, 58 mm o ancho/alto personalizado en mm. El PDF de estado de cuenta/comprobante de pago se genera en backend con `pdfkit` ligero desde Fase 1 en formato Carta; sin navegador headless.

---

## 5. Variables de Entorno y Seguridad

Toda clave privada vive **exclusivamente en `.env` del servidor** (o Secrets del entorno), jamás en el frontend ni en Git (`.env.example` solo declara nombres sin valores secretos):

```dotenv
APP_DOMAIN=paquetes.shop
BRAND_NAME="Paquetes Jinotega"
# Derivadas de APP_DOMAIN en backend y compose (no se definen aquí):
# CORS_ORIGIN = https://${APP_DOMAIN}
# PUBLIC_TRACKING_BASE_URL = https://${APP_DOMAIN}/rastreo

POSTGRES_DB=paqueteria_erp
POSTGRES_USER=erp_app
POSTGRES_PASSWORD=
DATABASE_URL=postgresql://erp_app:<password>@postgres:5432/paqueteria_erp
JWT_SECRET=
BASE_CURRENCY=NIO
PORT=3000
UPLOAD_DIR=/app/uploads
UPLOAD_SIGNING_SECRET=
RECEIPT_TOKEN_SECRET=

WHATSAPP_ENABLED=true
META_GRAPH_VERSION=v21.0
META_PHONE_NUMBER_ID=
META_WABA_ID=
META_ACCESS_TOKEN=
META_APP_SECRET=
META_WEBHOOK_VERIFY_TOKEN=

CARGOTRACK_BASE_URL=https://gc.cargotrack.net/appl2.0/auto/api.asp
CARGOTRACK_API_KEY=
CARGOTRACK_AGENT_ID=
CARGOTRACK_ACCOUNT_CONFIRM_URL=https://paquetes.shop/api/v1/webhooks/cargotrack-account
CARGOTRACK_WEBHOOK_SECRET=
CARGOTRACK_ALLOW_SCRAPE_FALLBACK=false
```

> **Nota:** `CARGOTRACK_ACCOUNT_CONFIRM_URL` queda explícita porque se registra como callback del lado de CargoTrack. Al cambiar `APP_DOMAIN`, actualizar también esa URL en CargoTrack. El backend valida al arranque que sea `https://`, absoluta, y que su host coincida con `APP_DOMAIN` (advertencia si no coincide).
>
> **API key CargoTrack:** por decisión del propietario se mantiene la clave actual durante la validación; se rota al iniciar la programación, antes de producción (§7.4#3). La clave vive solo en `.env`; nunca en Git, documentos, logs ni capturas.

---

## 6. Fases de Implementación (Orden Actualizado)

- **Fase 1 (`T01`–`T34` + `T12B`):**
  - `T01`–`T05`: Monorepo `backend/` + `frontend/` + Docker/Caddy, esquema Prisma completo + triggers SQL, seed NIIF/MITRAB y sucursal principal `JINOTEGA`, modelo `Branch` / `UserBranch` y `branchId` operativo (§3.13).
  - `T06`–`T14` + `T12B`: Auth/RBAC con alcance por sucursal, motor contable `postJournalEntry`, Soft-Guard TC, cotizador exacto, clientes upsert, máquina de estados + conciliación CargoTrack XML (`api.asp`) + importador/validador CSV bodega (`T12B`), arqueo ciego, entregas múltiples mono-cliente + factura única.
  - `T15`–`T23`: Gastos, motomandados (`collectionMethod` + offline IndexedDB con recibo provisional, sincronización idempotente y cierre bloqueado hasta conciliar, §3.15), mandados generales, motor MITRAB, asistencia GPS + liquidación `1103.02`, reportes gerenciales, worker WhatsApp Meta `SKIP LOCKED` + webhook HMAC, rastreo público marca blanca.
  - `T24`–`T34`: Conexión completa del frontend validado (`/src`) contra API real, impresión `@media print`, pruebas unitarias/integración/concurrencia, hardening VPS y backups `pg_dump`.
- **Fase 2 (`T14B`, `T15B`, `T19B`):**
  - Submayores formales `CodSettlement` / `Payable` y contabilización mensual masiva `PayrollRun`.
  - Integración de factura electrónica DGI con proveedor autorizado, serie/numeración fiscal y notas de crédito fiscales; fuera del lanzamiento (§3.11).

---

## 7. Bloqueadores de Auditoría a Resolver Antes de `T01`

La auditoría (`AUDITORIA_DOCUMENTAL.md`) emitió dictamen **`APTO CON OBSERVACIONES`** y detectó brechas que el agente **DEBE corregir en la documentación/esquema antes de implementar backend y DB**:

### 7.1 Los 8 Hallazgos CRÍTICOS (`AUD-001` a `AUD-008`)
1. **`AUD-001`:** Agregar modelo `EmployeeReceivable` (`1103.02`) a `prisma/schema.prisma` para soportar faltantes de arqueo/ruta y `POST /api/v1/hr/employee-ar/:id/settle`.
2. **`AUD-002`:** Agregar modelo `DeliveryReceipt` (`receiptNumber` único `REC-LOTE-...` / `REC-RUTA-...`, `publicToken` firmado, `shipments[]`) y endpoint público `GET /api/v1/public/receipts/:token` (sin él, los enlaces `/recibo/:token` de WhatsApp devuelven 404).
3. **`AUD-003`:** Agregar a `DeliveryStop` y `DeliveryRun` los campos `collectionMethod` (`FieldCollectionMethod`), `collectedTransferNio`, `transferReference` y `settledInCashSession`.
4. **`AUD-004`:** Asegurar `GET`/`POST` `/api/v1/webhooks/cargotrack-account/:token` usando `api_confirmation` único por solicitud (`:token` = HMAC con `CARGOTRACK_WEBHOOK_SECRET` + id de transacción + expiración). Validar firma, expiración, `status=0` y que `tid` coincida con la transacción pendiente; ignorar duplicados. No loguear `password`/`email` ni query string del callback; desactivar access log de Caddy para esa ruta. Nota: PDFs de CargoTrack no documentan firma HMAC, método ni soporte de query string; el campo `api_confirmation` es una URL por solicitud. Si prueba real no respeta path/query, usar URL fija y conciliación estricta por `tid` pendiente antes de crear cuenta.
5. **`AUD-005`:** Unificar tolerancia de ajuste cambiario `5301.02` a **`<= C$ 0.05`** (eliminar `±0.01 NIO` de §4.5) y agregar `idempotencyKey` a `CreatePaymentSchema`.
6. **`AUD-006`:** Corregir cálculo de Indemnización Art. 45 (tramo 2 es años 4–6 para alcanzar 150 días: `90 + 60`, no `90 + 40 = 130`) y validar con Contador Público Autorizado (CPA) en Nicaragua el cálculo de IR sobre comisiones variables y techo INSS.
7. **`AUD-007`:** Documentar asientos y flujos contables de **Depósito Caja → Banco (`1101 -> 1102`)**, **liquidación `CARD_POS` con cuenta puente y comisiones bancarias**, y **reembolso/nota de crédito en anulaciones pagadas**.
8. **`AUD-008`:** Blindar trigger SQL `fn_prevent_journal_entry_mutation()` (incluir `description`, `createdById`, `createdAt`) y añadir trigger que impida insertar asientos en `AccountingPeriod = CLOSED`.

### 7.2 Hallazgos ALTOS Clave (`AUD-009` a `AUD-021`)
- **`AUD-009`:** Quitar `.max(150)` de `AttendancePunchSchema` para permitir marcajes con alerta `lowAccuracyFlag` cuando `accuracyMeters > 150` sin perder el intento. Todo intento se registra con `outOfGeofenceFlag` y `lowAccuracyFlag` y queda para revisión (`§3.14`).
- **`AUD-010` / `AUD-011` / `AUD-012`:** Definir ciclo de vida completo de `Manifest` (recepción parcial, faltantes/sobrantes), ubicaciones físicas en bodega / daños / extravíos (`ShipmentIncident`), y manejo de paquetes "huérfanos" en Miami: `customerId` nullable, cola Huérfanos, foto de ingreso, sin cobro/WhatsApp/entrega, asignación antes de manifestar, `ABANDONADO` a los 10 días con destino decidido por `ADMIN`.
- **`AUD-013`:** Corregir `PROPUESTA_PAQUETES_JINOTEGA.md` (solo 4 hitos disparan WhatsApp, no `REGISTRADO`) y confirmar `pdfkit` en Fase 1 para PDF de estado de cuenta/factura.
- **`AUD-014`:** Completar los esquemas Zod faltantes en §7.2 (`batch-deliver`, `delivery-stops/:id/fail`, `delivery-runs/:id/settle`, `cash-sessions/open|close`, `admin/settings`, `public/lockers`, `shipments/:id/cancel`, `hr/employee-ar/:id/settle`) y añadir `ANULADO` a `TransitionShipmentStatusSchema`.
- **`AUD-015`:** Definir firma temporal HMAC (`?exp=...&sig=...`) o descarga vía `fetch` + Bearer para `GET /api/v1/uploads/:filename` (evitar fallo 401 en `<img src>`).
- **`AUD-016`:** Crear modelo `WarehouseReceipt` con `number` único (`WR`), `pieces`, `grossWeight` y relación 1:N con `Shipment` (`PJ`). `Shipment.warehouseReceipt` deja de ser `@unique` (usar `@@index`/FK) para permitir varios `PJ` por `WR`. Rastreo público por `WR` devuelve todos los `PJ` de ese `WR` sin PII; por `PJ` devuelve solo ese bulto. CSV de bodega concilia por `WR` y reparte por `package_number`/`label_number`/`tracking`.
- **`AUD-017`:** Aclarar en matrices §5.1 que `2102.01 IVA Débito Fiscal` aplica solo cuando `Tariff.isTaxable = true` y `taxOriginal > 0`.
- **`AUD-018`:** Falta validación legal/fiscal de topes y tasas de Nicaragua: techo salarial máximo cotizable del INSS, salario mínimo vigente, tratamiento de ausencias injustificadas, licencias `UNPAID`, subsidios `SICK`/`MATERNITY` y viáticos en vacaciones, 13vo mes e INSS, y descuento de acuerdos por faltantes `1103.02` en nómina. Agregar `otherDeductionsNio` y detalle de deducciones `1103.02` en `PayrollItem`; `inssSalaryCapNio` y `minWageNio` en `PayrollConfig`; someter tablas y políticas a validación CPA/abogado laboral (§7.3#1).
- **`AUD-019` / `AUD-020`:** Actualizar `AGENTS.md` (ruta de migración `/src` → `/frontend/src` y `T12B` en Fase 1) y reparar columnas desplazadas de `T24`–`T34` en `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`.
- **`AUD-021`:** Añadir `healthcheck` a `backend`, `frontend` y `caddy` en `docker-compose.yml`, streaming/límite de filas en CSV (`<= 2,000 filas`) y runbook de rollback SQL.

### 7.3 Decisiones de Gerencia / CPA (Estado de Confirmación)
1. Validación CPA/Legal Nicaragua: techo máximo cotizable INSS, salario mínimo, método oficial IR sobre comisiones variables, ausencias/subsidios y Art. 45.
2. Confirmado: `autoLockerEnabled` inicia en `false` (validación manual) al lanzar producción; se activa después desde `ADMIN` cuando el flujo esté probado.
3. Confirmado: paquetes "huérfanos" en Miami se retienen 10 días y pasan a `ABANDONADO` con destino a decisión de `ADMIN`. `declaredValueUsd` es opcional e informativo, sin seguro automático; reclamos manuales aprobados por `ADMIN` (§3.10).
4. Confirmado: `pdfkit` en backend desde Fase 1. Dos PDF por fase: pre-liquidación pendiente de pago en `EN_BODEGA_JINOTEGA` y comprobante de pago/factura interna final en `ENTREGADO`. PDF backend fijo en tamaño Carta; la impresión en navegador usa tamaño editable por documento (Carta/Letter, A4, 80 mm, 58 mm o personalizado). DGI: comprobante interno en lanzamiento; factura electrónica DGI en Fase 2.
5. Cuentas puente/comisiones `CARD_POS` pendientes de confirmar con CPA. Política de anulaciones pagadas confirmada en §3.5 (medio original, nota de crédito como fallback, efectivo solo con autorización `ADMIN`).
6. Confirmado: una sola empresa con modelo listo para varias sucursales (mismo nombre y propietarios, un dominio y una base, sin `tenantId`). Lanzamiento con una sucursal principal; `Branch`/`branchId` y `UserBranch` se incluyen desde el esquema inicial (§3.13).
7. Confirmado: asistencia GPS registra todo intento, incluso fuera de la geocerca de 120 m o con precisión > 150 m, con banderas para revisión de `ADMIN`/supervisor (§3.14).
8. Confirmado: sobrantes de arqueo se registran como pasivo pendiente de investigación (`CashOverage`), sin reconocerse como ingreso ni netearse contra faltantes (§3.5). Código contable del pasivo y plazo de reconocimiento a confirmar con CPA.
9. Confirmado: entrega y cobro offline en ruta permitidos con comprobante provisional; el servidor asigna `REC-RUTA-...` al sincronizar. La ruta no cierra hasta conciliar; conflictos los resuelve `ADMIN` (§3.15).
10. Confirmado: pago parcial + saldo a crédito permitido si el cliente tiene crédito habilitado y cupo disponible en `CxC 1103.01`. `ADMIN` habilita crédito y fija `creditLimitNio`; backend valida el cupo de forma atómica. Cada saldo vence a 30 días calendario desde la entrega y un saldo vencido bloquea nuevo crédito; `ADMIN` puede autorizar excepción con motivo y auditoría (§3.3).
11. Confirmado: el peso verificado en bodega prevalece sobre el declarado; recálculo automático de flete, descuento e IVA con la tarifa congelada de la guía, pagos previos como abonos, saldo a favor o pendiente, y trazabilidad de usuario/fecha (§3.16).
12. Confirmado: paquetes en `EN_BODEGA_JINOTEGA` se retienen 30 días calendario sin bodegaje. Al vencimiento pasan a revisión de `ADMIN`; ningún paquete pasa a `ABANDONADO` automáticamente y solo `ADMIN` decide el destino con motivo y auditoría (§3.17).
13. Confirmado: cada envío incluye 2 intentos de entrega a domicilio sin recargo; cada fallo registra motivo/GPS, incrementa `deliveryAttemptCount` y devuelve a `EN_BODEGA_JINOTEGA`; tras el segundo fallo el retiro es en oficina y un nuevo envío se cobra con tarifa definida por `ADMIN` (§3.18).
14. Confirmado: el flete se calcula solo por peso real (`verifiedWeightLb` o declarado antes de verificar). No se usa peso volumétrico en Fase 1; las dimensiones son informativas (§3.1).
15. Confirmado: sin conexión el repartidor solo cobra efectivo NIO/USD o entrega prepagada/a crédito ya autorizado. Transferencia y tarjeta/`CARD_POS` quedan bloqueados offline; no se crean cobros pendientes de conciliación bancaria (§3.15).
16. Confirmado: opt-in explícito de WhatsApp desde el registro en mostrador y también automático cuando el cliente escribe primero (salvo palabra de baja). Sin opt-in vigente no se envían plantillas automáticas de hitos; el rastreo y el comprobante por enlace siguen disponibles (§3.7).
17. Confirmado: la entrega a domicilio se cobra aparte del flete según la zona configurada por `ADMIN`; una tarifa por parada cubre 2 intentos. El segundo fallo obliga a retiro en oficina; un nuevo envío se cobra de nuevo. La tarifa es línea separada y no integra la base de IVA del flete (§3.19).
18. Confirmado: la dirección de entrega se puede cambiar mientras el paquete está en `EN_BODEGA_JINOTEGA` antes de despachar la ruta; el cambio recalcula la tarifa de zona y queda auditado. Después de despachar no se edita; si falla, se corrige antes del siguiente intento (§3.20).
19. Pendiente CPA: tratamiento de IVA de la tarifa de entrega a domicilio. Por defecto se registra como ingreso separado sin IVA y no integra la base de IVA del flete (§3.19).

### 7.4 Pendientes Externos (No Resolubles desde Este Handoff)
1. **Repositorio y documentos base:** el repositorio se inicializará al comenzar la fase de programación (Paso 1). Los documentos base ya están disponibles en `prototipo/`: `AUDITORIA_DOCUMENTAL.md`, `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, `AGENTS.md`, `MATRIZ_TRAZABILIDAD.md`, `PROPUESTA_PAQUETES_JINOTEGA.md`; el prototipo está en `prototipo/src` y `prototipo/server`. Al iniciar, incorporarlos al repo según §9, sin copiar el `HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` obsoleto de `prototipo/` ni sus assets sensibles. `AUD-018` ya está transcrito en §7.2.
2. **Confirmaciones CPA/Legal:** §7.3#1, #5, cuenta contable/plazo de sobrantes en #8 y #19. Bloquean configuración fiscal/contable definitiva y nómina; no bloquean montar monorepo, esquema base ni UI si esos valores quedan configurables y marcados como pendientes.
3. **Seguridad CargoTrack:** por decisión del propietario se mantiene la `API key` actual durante la validación y se rota al iniciar la programación cuando el entorno esté listo. No guardar la clave en Git, documentos, logs ni capturas. La rotación debe completarse antes de producción.
4. **Prueba real de callback CargoTrack:** se realizará en la fase de programación e implementación, cuando existan endpoint y credenciales reales. Hasta entonces se usa el contrato documentado en `AUD-004`; si la prueba real no respeta path/query, usar URL fija y conciliación por `tid`. No bloquea la validación del handoff; bloquea webhook en producción.
5. **Activaciones controladas:** `autoLockerEnabled` inicia en `false`; activar solo tras validar el flujo. La factura electrónica DGI queda para Fase 2.

---

## 8. Instrucciones Exactas de Arranque para el Agente de IA (`OpenCode + obra/superpowers`)

1. **Verificar entorno y plugin `obra/superpowers`:**
   - Leer `AGENTS.md` §1 y verificar con `Tell me about your superpowers` que estén cargadas: `using-git-worktrees`, `brainstorming`, `writing-plans`, `test-driven-development`, `executing-plans`, `verification-before-completion`.
2. **Paso 0 — Saneamiento Documental (obligatorio antes de `T01`):**
   - Aplicar las correcciones de `prototipo/AUDITORIA_DOCUMENTAL.md` (`AUD-001`–`AUD-034`) sobre `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, `AGENTS.md` y `PROPUESTA_PAQUETES_JINOTEGA.md` y actualizar `MATRIZ_TRAZABILIDAD.md` (revisar §7.3: pendientes CPA/Legal 1, 5, cuenta contable/plazo de sobrantes en 8 y IVA de entrega en 19; confirmadas 2–18 en lo operativo). Reconciliar cada regla con las decisiones de §3 de este handoff; si hay conflicto, manda este handoff.
   - El prototipo y los documentos base están en `prototipo/` (§9). El repositorio se crea en el Paso 1 (§7.4).
3. **Paso 1 — `T01` Migración a Monorepo + Docker:**
   - Inicializar Git en la raíz e incorporar los documentos base corregidos; mover solo lo reutilizable de `prototipo/src` hacia `/frontend/src` según §9 (sin perder los 13 componentes visuales; reemplazando lógica, datos demo y reglas viejas).
   - Excluir de Git y del build todo `prototipo/public/assets/aistudio/`, `prototipo/.aistudio/`, `.env*` y capturas/PDF sensibles; rotar la API key de CargoTrack al iniciar la programación (§7.4#3).
   - Crear `/backend` independiente (Node 22 + TypeScript `5.x` + Express + Prisma `6.x` + Zod + `fast-xml-parser`), usando `prototipo/server/cargotrackClient.ts` solo como referencia de allowlist/timeouts/parser; reescribir parámetros, mapeo de estados y bloqueo de scraping según §2.1.
   - Configurar `docker-compose.yml` y `Caddyfile` con `healthcheck` en todos los servicios y límites de RAM exactos.
4. **Paso 2 — `T02`–`T05` Esquema Prisma + Triggers SQL + Seed:**
   - Implementar el esquema corregido (incluyendo `Branch` con seed `JINOTEGA` principal y coordenadas, `UserBranch`, `branchId` operativo, `AttendancePunch` con `distanceMeters`/`accuracyMeters`/`outOfGeofenceFlag`/`lowAccuracyFlag`, `EmployeeReceivable`, `CashOverage`, `DeliveryReceipt`, `ManifestStatus`, `ShipmentIncident`, `WarehouseReceipt`, `DiscountRule`, `declaredValueUsd` opcional, `declaredWeightLb`/`verifiedWeightLb` con auditoría de peso, timestamp de ingreso a `EN_BODEGA_JINOTEGA` para retención de 30 días, `deliveryAttemptCount`, `DeliveryZone` con `branchId` y `feeNio`, `DeliveryStop` con `deliveryZoneId`/`deliveryFeeNio` congelados, `DeliveryAddressChange` auditado, `dueDate`/estado de vencimiento en CxC, campos de opt-in/opt-out WhatsApp del cliente (`whatsappOptIn`, `optInAt`, `optInSource`, `whatsappOptOutAt`), `collectionMethod`, `version` optimista) y probar triggers de inmutabilidad y unicidad de sucursal principal.
5. **Paso 3 — `T06`–`T23` + `T12B` Backend con TDD estricto (Red → Green → Refactor):**
   - Escribir pruebas unitarias e integración primero para: cálculo exacto de fletes solo por peso real sin peso volumétrico, recálculo por peso verificado con abonos y saldo a favor/pendiente, descuentos por cliente/tarifa con precedencia y base IVA, `postJournalEntry` cuadrado en `NIO`, aislamiento por sucursal (empleado no accede a otra sucursal; `ADMIN` sí), asistencia GPS con y sin geocerca/precisión baja (todo intento se guarda con banderas), `EmployeeReceivable`, arqueo ciego con faltante y sobrante (`CashOverage` como pasivo, sin neteo ni ingreso automático), bloqueo mono-cliente, pago parcial + crédito con validación atómica de cupo y rechazo al exceder `creditLimitNio`, vencimiento de CxC a 30 días con bloqueo de nuevo crédito y excepción auditada de `ADMIN`, retención de 30 días en Jinotega sin abandono automático ni bodegaje (solo `ADMIN` decide destino), contador de intentos con 2 incluidos y cobro obligatorio antes del tercer envío, tarifa de entrega separada del flete y del IVA del flete con una sola tarifa por parada, cambio de dirección solo antes de despachar con recálculo de zona y auditoría, opt-in/opt-out de WhatsApp (no enviar plantillas sin permiso vigente), liquidación motomandado, MITRAB/DGI, deduplicación WhatsApp `505`, worker `SKIP LOCKED` + HMAC Meta, generación PDF de estado de cuenta/comprobante (`pdfkit`) desde snapshot, parser XML CargoTrack + CSV `T12B`, sincronización offline idempotente (reintento sin doble cobro, cierre de ruta bloqueado con cola pendiente, conflicto `SYNC_CONFLICT` sin sobrescribir, bloqueo offline de transferencia/tarjeta), y concurrencia (`SELECT FOR UPDATE` / `version`).
6. **Paso 4 — `T24`–`T34` Integración Frontend, Offline y Despliegue:**
   - Conectar `/frontend/src` al backend real con JWT en memoria (o cookie segura según diseño), selector de sucursal filtrado por `UserBranch`, cola offline IndexedDB con comprobante provisional y estado de sincronización, fotos `<canvas>`, impresión `@media print` con selector de tamaño editable por documento y persistencia local, tests end-to-end y prueba de restauración `pg_dump`.
   - Prohibido cerrar cualquier tarea sin correr `tsc --noEmit`, `npm run build` y suite completa de tests en verde.

---

## 9. Evaluación de Reutilización del Prototipo (`prototipo/`)

Revisión realizada el 16 de diciembre de 2026 contra las decisiones validadas en este handoff.

### 9.1 Veredicto

- `prototipo/` es una **referencia visual, UX y de flujos**, no una base de producción.
- Se **conserva con refactor**: UI/UX de los 13 componentes, estilos/marca, imágenes propias de `src/assets/images/`, funciones puras seleccionadas y documentos base como insumo del Paso 0.
- Se **rehace**: backend/server, autenticación/RBAC, esquema de datos, cálculos financieros/MITRAB, arqueo, GPS, offline, CSV, rastreo público, impresión, PDF, pruebas.
- **No existe suite de tests, Prisma, Zod, Docker ni autenticación real** en el prototipo. `package.json` no tiene script `test`; el estado vive en memoria.

### 9.2 Reutilizable (con refactor y pruebas)

1. **Frontend visual (13 componentes en `prototipo/src/components/`):** `ClientProposalPortal.tsx`, `PublicWebsiteView.tsx`, `PublicTrackingView.tsx`, `CashierDashboard.tsx`, `NewShipmentModal.tsx`, `PaymentModal.tsx`, `PrintLabelModal.tsx`, `BlindCashCloseModal.tsx`, `CsvManifestImportModal.tsx`, `LiveApiValidationModal.tsx`, `CouriersAndExpensesView.tsx`, `HrMitrabView.tsx`, `ExecutiveDashboard.tsx`. Sirven como base de diseño, distribución, formularios y flujo; deben conectarse a API real y perder datos/estado demo.
2. **Estilos y marca:** `src/index.css`, paleta `#00314A` / `#F46C38` / `#F4F7F9`, tipografía y componentes visuales; revisar textos comerciales y reemplazar referencias fijas a `paquetes.shop` por `APP_DOMAIN`/`BRAND_NAME`.
3. **Utilidades puras a extraer y probar primero:** `round2` y formatos de moneda/fecha; base Haversine; normalización de teléfono Nicaragua E.164 (corregir para exigir exactamente 8 dígitos); aliases de columnas CSV; `parseBooleanFlag`; allowlist de hosts, timeouts y parseo XML con `fast-xml-parser`; estructura de plantillas de los 4 hitos WhatsApp. No copiar la lógica de negocio vieja sin corregirla.
4. **Flujo de trabajo:** `prototipo/AGENTS.md` §1–§2 (instalación de `obra/superpowers`, pipeline TDD/worktrees) es reutilizable; §3 debe reescribirse.
5. **Documentos base:** `AUDITORIA_DOCUMENTAL.md` (fuente de `AUD-001`–`AUD-034`), `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, `PROPUESTA_PAQUETES_JINOTEGA.md` y `MATRIZ_TRAZABILIDAD.md` como insumos para el Paso 0. Son documentos a corregir, no verdad final.

### 9.3 No reutilizable tal cual (contradice reglas validadas)

1. **Backend `server.ts`:** header `x-erp-role` falsificable; sin JWT, RBAC, CORS, `trust proxy`, rate limit persistente ni validación Zod; health expone configuración; solo se reutiliza el patrón de manejo de timeouts/errores. Reemplazar por backend Express + JWT + RBAC + Zod + Prisma.
2. **`server/cargotrackClient.ts`:** parámetros incorrectos (`tracking`/`ref` sin `class`), mapeo `15 → EN_ADUANA` y omisión de `14 → EN_TRANSITO`; scraping se ejecuta aunque exista API key y sin flag de entorno. Corregir a `api_action=track&class=tracking|order|warehouse&reference=...`, `api_action=shipment&class=...`, homologar `1/4/14/15/18`, flag `CARGOTRACK_ALLOW_SCRAPE_FALLBACK=false` y fallo XML como `PENDING_VALIDATION`.
3. **Tipos y dominio:** `src/types/erp.ts` y `initialErpData.ts` usan `EN_ADUANA` (no `EN_PAIS_DESTINO`/`ANULADO`), `taxExempt`/`applyTax` (no `Tariff.isTaxable`), `whatsappOptIn` implícito `true`, y no tienen `Branch`, `UserBranch`, `WarehouseReceipt` 1:N, `DeliveryReceipt`, `DiscountRule`, `DeliveryZone`, `CashOverage`, `deliveryAttemptCount`, `dueDate`, opt-in/opt-out ni campos de contingencia offline.
4. **Lógica financiera (`mitrabAndAccounting.ts`, `PaymentModal.tsx`, etc.):** `ratePerLb` y tasa `36.6243` fijos, fechas fijas `2026-11-27`; cálculo Art. 45 incorrecto (`90 + (years-3)*20` en vez de tramo 4–6 = 150 días); sin techo INSS, salario mínimo, `otherDeductionsNio`, IVA sobre flete neto con descuento, pago parcial real, cupo atómico de CxC, vencimiento a 30 días ni idempotencia. Rehacer con TDD.
5. **Arqueo (`BlindCashCloseModal.tsx`):** precarga el saldo esperado en el conteo (rompe arqueo ciego) y reconoce sobrante de inmediato en `4202.01` (debe ser pasivo `CashOverage` pendiente, sin ingreso automático). Rehacer.
6. **GPS y asistencia (`HrMitrabView.tsx`, `App.tsx`):** si falla GPS inventa coordenadas de sucursal; no guarda `accuracyMeters` real ni banderas `lowAccuracyFlag`/`outOfGeofenceFlag`; cola offline en estado React y sin `isOfflineSync`. Rehacer con geocerca Haversine real y IndexedDB.
7. **Offline de ruta (`CouriersAndExpensesView.tsx`, `App.tsx`):** simulado en memoria, permite transferencia/tarjeta offline, sin `idempotencyKey`, sin comprobante provisional, sin bloqueo de cierre con cola pendiente, sin `deliveryAttemptCount` ni `DeliveryZone`; GPS fijo. Rehacer según §3.15, §3.18–§3.20.
8. **CSV bodega (`csvManifestValidator.ts`):** trata `WR` como clave única y concilia por `WR`; debe crear `WarehouseReceipt` 1:N y repartir por `package_number`/`label_number`/`tracking`; `applyTax`/`taxExempt` viejos; parser por líneas sin streaming y sin límite `<= 2,000` filas. Rehacer en backend.
9. **Rastreo público (`PublicTrackingView.tsx`):** dominio fijo, estados viejos, devuelve solo el primer paquete por `WR`, sin API real. Debe devolver todos los `PJ` de un `WR`, solo el bulto por `PJ`, sin PII ni `awbNumber`/manifiesto interno; `WR` sí permitido. Rehacer.
10. **Impresión/PDF (`PrintLabelModal.tsx`):** solo `80mm`/`letter`, sin selector Carta/Letter/A4/80/58/personalizado; QR/código de barras no estándar; sin snapshot, sin `pdfkit`, sin token público. Conservar UI y rehacer impresión/PDF según §3.7, §4 y §7.3#4.
11. **Documentos viejos:** `prototipo/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` obsoleto; `prototipo/AGENTS.md` §3, `MATRIZ_TRAZABILIDAD.md` y `PROPUESTA_PAQUETES_JINOTEGA.md` con reglas viejas (aplicar Paso 0).
12. **Assets sensibles:** `prototipo/public/assets/aistudio/` contiene capturas con API key, PDFs y factura; `prototipo/.aistudio/` contiene artefactos temporales. Excluir de Git y del build; rotar la clave al iniciar programación y nunca incluir estos archivos en el repo.

### 9.4 Tareas obligatorias al iniciar programación

1. Inicializar Git en la raíz con `.gitignore` que excluya `node_modules/`, `dist/`, `coverage/`, `.env*` (salvo `.env.example`), `prototipo/.aistudio/` y `prototipo/public/assets/aistudio/`.
2. Copiar solo los documentos base a `docs/` del repo y corregirlos en Paso 0; no copiar el handoff obsoleto ni assets sensibles.
3. Copiar `prototipo/src` a `frontend/src` como base visual, retirar `initialErpData.ts` de producción, reemplazar URLs/tasas/fechas fijas y eliminar dependencias no usadas (`@google/genai`).
4. Extraer utilidades puras y cubrirlas con tests antes de integrarlas; agregar Vitest/RTL y tests backend (Supertest/Prisma contra Postgres de prueba). No hay tests existentes.
5. Validar build Node 22 + Docker en VPS; no asumir que las versiones `TypeScript 7`/`Vite 8` del prototipo son compatibles con el backend `TS 5.x`/Prisma 6 (ver `AUD-033`).