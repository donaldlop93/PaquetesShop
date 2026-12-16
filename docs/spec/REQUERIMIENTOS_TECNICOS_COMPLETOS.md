> Documento base heredado. Ante conflicto, aplica HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md ?3 y ?7.

# Especificación Completa de Requerimientos Técnicos y Arquitectura
## Sistema Integral de Paquetería, Motomandados, RRHH (MITRAB/GPS) y Contabilidad Bimoneda — **Paquetes Jinotega (`https://paquetes.shop/`)**

> **Propósito del documento:** Especificación técnica integral para diseño, desarrollo, despliegue y paso a producción (sin omisiones) del ERP logístico, operativo, laboral y contable bimoneda (`NIO` / `USD`) de **Paquetes Jinotega**.

---

## 1. Visión General, Identidad de Marca y Parámetros del Negocio

- **Razón comercial:** Paquetes Jinotega (`paquetes.shop`)
- **Dominio de producción:** `https://paquetes.shop/` (redirección 301 permanente desde `www.paquetes.shop`)
- **Sucursal Destino (Nicaragua):** `3XVW+MW5, 3ra Avenida Noreste, Jinotega, Nicaragua` · Tel/WhatsApp: `+505 5862 1714` · Coordenadas geocerca base: `13.09104, -86.00238`
- **Bodega Origen / Casillero (EE. UU.):** `8206 NW 30TH Terrace, Miami, FL 33122 / 33198` · Tel: `+1 (305) 647-0008`
- **Sistema de Consolidación Origen:** CargoTrack (`https://gc.cargotrack.net/m/track.asp`)
- **Moneda Funcional Contable:** `NIO` (Córdoba nicaragüense)
- **Moneda Extranjera Operativa:** `USD` (Dólar estadounidense)
- **Política Comercial de Peso:** *"Cobramos el peso exacto, sin redondeos, sin mínimos"* (`minWeight = 0.0000`, `roundUpWeight = false`).

### 1.1 Sistema Visual y Marca (`paquetes.shop`)
| Token | Valor Exacto | Uso en UI / Impresión |
| :--- | :--- | :--- |
| Primario | `#00314A` | Barra lateral, encabezados de tablas, acciones administrativas y header público |
| Secundario / Acento | `#F46C38` | CTAs principales, etapa activa de rastreo, alertas de rezago y foco de controles |
| Tinta Principal | `#2D2D2D` | Tipografía principal en formularios, tablas e impresiones |
| Lienzo / Superficie | `#F4F7F9` / `#FFFFFF` | Fondo neutro frío con tarjetas blancas de borde fino `1px solid #E2E8F0` |
| Tipografía Display | `Bebas Neue` | Títulos ejecutivos, branding y etiquetas |
| Tipografía UI / Tablas | `Poppins` | Formularios, menús, tablas y cuerpo de texto |
| Tipografía Códigos / Cifras | `JetBrains Mono` | Guías `PJ-...`, códigos `WR`, tracking, montos (`font-variant-numeric: tabular-nums`) |

---

## 2. Stack Tecnológico y Presupuesto de Infraestructura (VPS Hostinger KVM 1)

**Servidor destino:** Ubuntu 24.04 LTS · **1 vCPU · 4,096 MB RAM · 50 GB NVMe**.

### 2.1 Stack Obligatorio
- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS v4 (compilado a estáticos puros y servido por `nginx:1.27-alpine`).
- **Backend:** Node.js 22 LTS + TypeScript + Express + Zod + Prisma ORM (`bcryptjs`, `jsonwebtoken`, `express-rate-limit`, `multer`, `fast-xml-parser`).
- **Base de Datos:** PostgreSQL 16 (`postgres:16-alpine`).
- **Proxy Inverso y SSL:** Caddy v2 (`caddy:2.8-alpine`) con certificados Let's Encrypt automáticos y HTTP/3.
- **Orquestación:** Docker y Docker Compose v2.

### 2.2 Presupuesto Estricto de RAM, CPU y Almacenamiento
| Contenedor | `mem_limit` | `mem_reservation` | `cpus` | Parámetros Críticos de Optimización |
| :--- | :--- | :--- | :--- | :--- |
| `postgres` | `1024M` | `512M` | `0.75` | `shared_buffers=384MB`, `effective_cache_size=1024MB`, `work_mem=4MB`, `maintenance_work_mem=64MB`, `wal_buffers=16MB`, `max_connections=40`, `random_page_cost=1.1` |
| `backend` | `640M` | `256M` | `0.60` | `NODE_OPTIONS="--max-old-space-size=448"`, `connection_limit=15&pool_timeout=20` en `DATABASE_URL` |
| `caddy` | `128M` | `64M` | `0.25` | Compresión `zstd` + `gzip`, `max_size 15MB`, TLS automático |
| `frontend` | `64M` | `24M` | `0.20` | Estáticos puros + cache inmutable `1 year` en `/assets/` |
| **Total Contenedores** | **1,856 MB** | **856 MB** | — | **~2,240 MB libres** para kernel Linux, Page Cache NVMe y procesos `pg_dump` |

### 2.3 Decisiones de Eficiencia Obligatorias (Reglas de Diseño VPS 4 GB)
1. **Cero Redis / RabbitMQ:** La cola de mensajería WhatsApp opera sobre PostgreSQL (`NotificationOutbox` + `SELECT ... FOR UPDATE SKIP LOCKED` ejecutado por `setInterval` cada `5,000 ms` dentro del proceso backend).
2. **Cero Puppeteer / Chromium Headless:** Etiquetas térmicas de **80 mm** y recibos **Carta** se generan 100% en el navegador con HTML + CSS `@media print` (`@page`) + gráficos SVG locales (`Code128` y `QR`).
3. **Compresión de imágenes en el cliente (cero `sharp`/`canvas` en backend):** Las fotografías de prueba de entrega (POD) y comprobantes de gastos se redimensionan y comprimen en el navegador vía `<canvas>` (ancho máximo `900 px`, formato `image/webp` o `image/jpeg`, calidad `0.72`, peso final ~`80–120 KB`) antes de subirse mediante `multipart/form-data` hacia `/app/uploads` (límite estricto en `multer`: `2 MB`).
4. **Swap y Rotación de Logs:** Archivo `swap` de `2 GB` en el host Ubuntu (`vm.swappiness=10`) y rotación Docker `json-file` (`max-size: "10m"`, `max-file: "3"`).
5. **Aislamiento de Red:** Red Docker interna `internal_net` (`internal: true`) compartida exclusivamente por `postgres` y `backend`; red `edge_net` entre `caddy`, `frontend` y `backend`. Únicamente `caddy` expone puertos `80` y `443` al exterior.

---

## 3. Control de Acceso por Rol (RBAC) y Reglas Transversales de Seguridad

### 3.1 Autenticación y Sesión
- Login mediante `POST /api/v1/auth/login` con usuario/correo y contraseña validada contra hash `bcrypt` (cost `10`).
- Emisión de JWT (`HS256`, expiración configurable `8h`–`12h`) con claims mínimos: `{ sub: userId, role, branchId, employeeId }`.
- Middleware `requireAuth` verifica token vigente y usuario activo (`isActive = true`).
- Middleware `requireRole(...roles)` protege cada ruta en backend antes de cualquier consulta a Prisma.
- Rate limiting global e independiente para login (`10 intentos / 15 min` por IP) y rastreo público (`30 req / min` por IP).

### 3.2 Matriz Estricta de Acceso por Rol (Backend + Frontend DB/Vistas)

| Rol (`Role`) | Panel Principal (DB) | Datos y Acciones Permitidas | Restricciones Estrictas (403 Forbidden) |
| :--- | :--- | :--- | :--- |
| **`ADMIN`** | Informe Gerencial | Acceso total: flujo de caja, ganancia neta, estados financieros, supervisión de caja, RRHH/MITRAB completo, motomandados, mandados generales, gastos, tasas de cambio, cierre de periodos y bitácora de auditoría. | No puede editar ni eliminar asientos `POSTED` (solo emitir contra-asientos `REVERSED`). |
| **`CONTADOR`** | Estados Financieros | PyG, Balance General, Balanza de Comprobación, Libro Diario, asientos manuales, reversiones, CxC, CxP, gastos, planilla MITRAB, provisiones y tasas de cambio. | No abre ni cierra gavetas físicas de caja ni despacha rutas de motomandados. |
| **`CAJERO`** | Panel Cajero | Dashboard en tiempo real (paquetes en bodega Jinotega, alertas `>7 días`, tránsito/aduana, ruta motomandados, entregados del día, mandados activos, saldo gavetas NIO/USD), registro de guías, transición de estados CargoTrack, entrega en mostrador, cobros mixtos, arqueo ciego, registro de gastos menores, liquidación de rutas y *su propia* marcación GPS. | **No** ve utilidades netas, Balance General, PyG ni salarios/datos MITRAB de otros empleados. |
| **`OPERADOR_BODEGA`** | Bodega e Inventario | Recepción, pesaje exacto, creación de guías, cambio de estados hasta bodega Jinotega, impresión de etiquetas 80 mm, despacho de rutas a motomandados y *su propia* marcación GPS. | **No** ve saldos de gaveta, cobros, gastos ni reportes gerenciales o financieros. |
| **`REPARTIDOR`** | Ruta y Mandados | Vista móvil exclusiva: *únicamente sus* paquetes en ruta (`EN_RUTA_ENTREGA`), *únicamente sus* mandados generales asignados, *su propia* marcación GPS, registro de entregas/intentos fallidos con GPS + foto y resumen de su propio efectivo recaudado por entregar en caja. | **No** ve rutas de otros repartidores, caja general, gastos del negocio, reportes ejecutivos ni datos de clientes ajenos a su ruta. |

### 3.3 Controles Transversales de Integridad ("Soft-Guard + Cola de Auditoría")
1. **`ExchangeRate` vigente no bloqueante (`Soft-Guard`):** Almacena `officialRate` (BCN fijo `36.6243`, con verificación mensual), `buyRate` y `sellRate` por `rateDate`. Si no existe fila exacta para `CURRENT_DATE`, el backend resuelve automáticamente la última tasa vigente (`rateDate <= CURRENT_DATE ORDER BY rateDate DESC LIMIT 1`) e incluye `rateStaleAlert: true` en la respuesta para notificación administrativa, **sin bloquear** la operación en caja con `422`.
2. **`AccountingPeriod` (`YYYY-MM`):** Si el mes contable en curso aún no existe en base de datos, se inicializa automáticamente en estado `OPEN`. Si un período ya fue cerrado (`CLOSED`), el backend sí rechaza modificaciones (`422`) salvo reapertura auditada en `AuditLog` por `ADMIN` o `CONTADOR`.
3. **Idempotencia:** `idempotencyKey` (UUID v4) obligatorio en `Shipment` (`POST /api/v1/shipments`), `Payment` (`POST /api/v1/payments`), `DeliveryStop` y `AttendanceRecord` para permitir reintentos de red y sincronización offline sin duplicar registros ni asientos.

---

## 4. Requerimientos Funcionales Detallados por Módulo

### 4.1 Paquetería, Casillero Miami y Homologación CargoTrack (`gc.cargotrack.net/m/track.asp`)
1. **Tarifas Oficiales `paquetes.shop`:**
   - **Aéreo (`AIR`):** `$6.50 / lb` (tiempo estimado 2–5 días hábiles).
   - **Marítimo (`MAR`):** `$2.50 / lb` (tiempo estimado 15–20 días hábiles).
   - **Nacional (`NATIONAL`):** Tarifa local parametrizable en `NIO` o `USD`.
2. **Pesaje Exacto (Regla Comercial Obligatoria):**
   - `minWeight = 0.0000`, `roundUpWeight = false`.
   - Fórmula base: `fleteUsd = DECIMAL(weightLb * ratePerLb, 2)`. Ejemplo: `1.45 lb * $6.50 = $9.43`.
   - Soporte de peso volumétrico opcional configurable por `Tariff`: `volWeight = (lengthIn * widthIn * heightIn) / volFactor` (`useVolumetric = false` por defecto).
3. **Artículos Especiales y Artículos Prohibidos:**
   - Flag `isSpecialArticle` + `specialFeeAmount` para electrónicos (celulares, tablets, laptops, relojes), consolas/computadoras, joyería, repuestos/autopartes `> $100`, equipo médico o carga de gran tamaño.
   - Lista de advertencia/bloqueo para artículos prohibidos en casillero (`licor`, `drones`, `cigarrillos electrónicos/vapes`, `armas`, `municiones`, `miras telescópicas`, `explosivos`).
4. **Identificadores Homologados con CargoTrack y Conciliación Desacoplada:**
   - `trackingCode`: Guía interna única `PJ-{AIR|MAR|NAC}-{SECUENCIA}` (ej. `PJ-AIR-20418`).
   - `warehouseReceipt`: Recibo de bodega CargoTrack Miami (ej. `WR-448912`).
   - `carrierTracking`: Tracking de tienda/carrier origen (`TBA...`, `1Z...`, `9400...`).
   - `awbNumber`: Número de guía aérea o manifiesto marítimo CargoTrack (`AWB-...` / `BL-...`).
   - **`reconciliationStatus` desacoplado:** `MATCHED | PENDING_VALIDATION | RESOLVED`. Si un paquete físico llega a Jinotega antes de registrarse su `WR`/`AWB` o de importarse el manifiesto de CargoTrack, el flujo operativo (`pesaje → cobro → entrega`) **no se bloquea**; el paquete queda marcado como `PENDING_VALIDATION` en una cola de auditoría interna para conciliación posterior por `ADMIN` o `OPERADOR_BODEGA`.
   - **IVA 15% por Tarifa (`Tariff.isTaxable` + Check Opcional):** Las tarifas base (`$6.50/lb AIR`, `$2.50/lb MAR`) operan como **tarifa final (sin IVA adicional por defecto, `Tariff.isTaxable = false`)**, con un **check opcional (`applyTax = false` por defecto)** en el formulario de registro de guía por si el cajero o el administrador requieren sumar 15% de IVA puntualmente (respetando siempre `Customer.isTaxExempt`).
5. **Máquina de Estados Completa (Operada por Cajero / Bodega / Repartidor):**
   ```
   REGISTRADO
     └─► EN_BODEGA_MIAMI        (Cajero/Bodega registra WR Miami)
           └─► EN_TRANSITO      (Cajero/Bodega asigna AWB / Manifiesto)
                 └─► EN_ADUANA  (Ingreso a Aduana Nicaragua — CargoTrack)
                       └─► EN_BODEGA_JINOTEGA  (Recepción física y pesaje exacto + WhatsApp retiro)
                             ├─► EN_RUTA_ENTREGA  (Despacho en DeliveryRun a motomandado + WhatsApp ruta)
                             │     ├─► ENTREGADO  (Motomandado en campo / GPS + foto)
                             │     └─► EN_BODEGA_JINOTEGA (Retorno por intento fallido)
                             └─► ENTREGADO  (Entrega directa en Caja Mostrador o Encomienda)
   Estados terminales excepcionales: DEVUELTO | ANULADO (requiere motivo + contra-asiento si aplica)
   ```
6. **Trazabilidad Obligatoria de Entrega (Inclusive Paquetes `PREPAID`):**
   - Ningún paquete pasa a `ENTREGADO` sin crear su registro de entrega (`deliveryChannel`, `deliveredBy`, `receivedByName`, `receivedByDoc`, `deliveryNotes`, `deliveredAt`, y `deliveryLat`/`deliveryLng` + `proofPhotoUrl` si fue `MOTOMANDADO`).
   - Canales válidos (`DeliveryChannel`): `EN_CAJA_MOSTRADOR`, `MOTOMANDADO`, `ENCOMIENDA_DEPARTAMENTAL`.
7. **Modalidades de Pago (`PaymentMode`):**
   - `PREPAID`: Cobrado al registrar/recibir; genera ingreso inmediato y libera retiro (aun así exige registro de entrega).
   - `FREIGHT_COLLECT`: Por cobrar contra entrega en caja o domicilio.
   - `CREDIT`: Cuenta corriente (`CxC 1103.01`) validando `customer.creditLimitNio`; no permite superar límite salvo autorización `ADMIN`.
   - `COD`: Flete + valor mercadería de tercero (`codAmountNio`) recaudado y custodiado en pasivo `2103.01` hasta liquidación (`CodSettlement`).
8. **Registro Único de Clientes (`Customer`), Upsert y Entrega Múltiple:**
   - **Deduplicación no destructiva por WhatsApp E.164 (`505XXXXXXXX`):** Todo cliente se almacena en `Customer` con código único (`CLI-XXX`) y teléfono único normalizado. Si desde Caja, Nueva Guía o Sitio Web Público se intenta registrar un WhatsApp ya existente, el backend ejecuta un **upsert no destructivo**: reutiliza la ficha existente (`customerId`) y completa únicamente campos vacíos o nuevos (`nationalIdOrRuc`, `email`, `address`, `cargotrackBoxNumber`), sin duplicar registros ni sobrescribir datos fiscales ya validados.
   - **Entrega y cobro múltiple consolidado (`N` paquetes del mismo cliente):**
     - *En Mostrador (`Caja`) — Bloqueo Mono-Cliente:* El cajero selecciona múltiples guías del **mismo cliente** (el sistema bloquea mezclar paquetes de distintos clientes en un mismo lote). Para guías `FREIGHT_COLLECT`/`COD` suma el saldo total en un único cobro mixto (`POST /api/v1/payments` + `PaymentAllocation[]`); para guías **`CREDIT`**, permite **retiro en mostrador sin exigir efectivo hoy** (conservando abierto `1103.01 CxC`, salvo que el cliente decida abonar en el acto). Se captura un único receptor y se emite un solo registro de entrega (`POST /api/v1/shipments/batch-deliver`), **una única factura / comprobante consolidado (`REC-LOTE-...`)** y un único mensaje WhatsApp.
     - *Por Motomandado (`DeliveryRun`):* El despachador agrupa múltiples paquetes en ruta; el repartidor puede entregar de forma consolidada los paquetes de un mismo cliente en una sola parada con receptor, foto POD, **una sola factura consolidada (`REC-RUTA-...`)** y WhatsApp unificado compartidos.

### 4.2 Panel Operativo del Cajero, Cobros Mixtos y Arqueo Ciego
- **Dashboard Cajero:** Contadores filtrables en tiempo real:
  - En Bodega Jinotega listos para retiro (desglose `AIR` vs `MAR` + badge de rezago `> 7 días`).
  - En Bodega Miami / Tránsito / Aduana (`CargoTrack`).
  - En Ruta con Motomandados (cantidad + monto `NIO` por recaudar).
  - Entregados del día (`Mostrador` vs `Motomandado` vs `Encomienda`).
  - Mandados Generales activos.
  - Saldos de gaveta en tiempo real (`NIO` y `USD`).
- **Sesión de Caja (`CashRegisterSession`) y Transferencias Bancarias:** Apertura con saldo inicial `openingCashNio` y `openingCashUsd`. Cada cobro en efectivo suma y cada gasto pagado desde gaveta resta atómicamente. Para cobros exclusivos por transferencia bancaria o tarjeta sobre cuentas `CREDIT` ejecutados por `ADMIN`/`CONTADOR`, `Payment.cashSessionId` es opcional (`nullable`) para no exigir una gaveta física abierta.
- **Pagos Mixtos (`PaymentTender`):** Un solo pago soporta múltiples medios simultáneos: `CASH_NIO`, `CASH_USD`, `TRANSFER_NIO`, `TRANSFER_USD`, `CARD_POS` y cálculo de vuelto `CHANGE_RETURN` en `NIO` o `USD`.
- **Arqueo Ciego (Responsabilidad por Empleado en `1103.02` — MITRAB):** Al cerrar turno, el cajero declara el efectivo contado físicamente sin ver el esperado calculado por el sistema (mostrando solo un aviso si hubo diferencia al cerrar). Diferencias generan automáticamente:
  - Faltante (`contado < esperado`): Debe `1103.02 Cuentas por Cobrar Empleados` (vinculado a `employeeId` del cajero y `cashSessionId`). El saldo queda abierto en el auxiliar del empleado y se liquida únicamente por `ADMIN` o `CONTADOR` cuando el trabajador **repone el efectivo en caja** o firma **acuerdo de deducción salarial** conforme a la Ley 185 (MITRAB).
  - Sobrante (`contado > esperado`): Debe `1101.01|1101.02` / Haber `4202.01 Sobrante de Caja`.

### 4.3 Motomandados: Entregas de Paquetes, Mandados Generales y Contingencia Offline
1. **Rutas de Paquetes (`DeliveryRun` + `DeliveryStop`):**
   - Múltiples motomandados activos simultáneamente (`isCourier = true`).
   - El despacho mueve los paquetes seleccionados a `EN_RUTA_ENTREGA` y dispara notificación WhatsApp consolidada por cliente (`paquete_en_ruta_v1`).
   - En campo, el repartidor registra `DELIVERED` indicando método real de cobro (`CASH_NIO`, `CASH_USD`, `TRANSFER_NIO` o `PREPAID_OR_CREDIT`), receptor, GPS y foto; el recaudo queda pendiente de liquidación (`settledInCashSession = false`) hasta el cierre de ruta en sucursal para no descuadrar la gaveta ni confundir transferencias bancarias con efectivo físico. Ante `FAILED_ATTEMPT`, registra motivo y retorna automáticamente el paquete a `EN_BODEGA_JINOTEGA`.
2. **Contingencia Offline en Campo (IndexedDB + Service Worker):**
   - Ante pérdida de señal celular en ruta, las entregas (`DeliveryStop`) y marcaciones GPS (`AttendanceRecord`) se encolan localmente en **IndexedDB** junto con su `idempotencyKey`, `clientRecordedAt` (timestamp local) y la fotografía comprimida.
   - Si el token JWT expira mientras hay registros pendientes en cola local, la UI conserva intacta la cola en IndexedDB y solicita reautenticación al recuperar señal antes de reenviar.
   - El backend marca automáticamente dichos registros con `isOfflineSync = true` y registra la latencia contra `now()` del servidor para auditoría anti-manipulación de reloj.
3. **Mandados Generales No Relacionados con Paquetería (`GeneralErrand`):**
   - Tipos (`ErrandType`): `COMPRA_ENCARGO` (supermercado, farmacia, ferretería), `MENSAJERIA_LOCAL` (sobres, facturas, llaves), `TRAMITE_BANCARIO` y `DILIGENCIA_INTERNA` (empresa).
   - **Regla Contable Crítica:** El efectivo entregado al motomandado para comprar artículos de terceros (`purchaseAdvanceNio`) se contabiliza como fondo transitorio (`2103.02 Fondos de Terceros Mandados`); anticipos no rendidos se reclasifican al auxiliar `1103.02` del empleado; **únicamente la tarifa del mandado (`serviceFeeNio`)** se reconoce como ingreso (`4101.04 Ingresos por Mandados Generales`). Las diligencias internas (`isInternalCompany = true`) tienen tarifa `0` y pueden imputar viático a gasto `5201.06`.
4. **Liquidación de Ruta (`POST /api/v1/delivery-runs/:id/settle`):**
   - Cuadra efectivo recaudado de paquetes + mandados contra la gaveta de caja abierta y registra la comisión/viático del repartidor (`5201.06` contra `1101.01` o `2104.01`).

### 4.4 Control de Personal, Asistencia GPS y Motor MITRAB / DGI (Nicaragua)
1. **Asistencia con Geolocalización Automática (`AttendanceRecord`):**
   - Tipos (`AttendanceType`): `CHECK_IN`, `LUNCH_OUT`, `LUNCH_IN`, `CHECK_OUT`.
   - El navegador solicita `navigator.geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 })` sobre HTTPS (`paquetes.shop`). En ausencia de red, se encola en IndexedDB con `clientRecordedAt` y `isOfflineSync = true`.
   - Se registra `latitude`, `longitude` y `accuracyMeters`. Si `accuracyMeters > 150`, se marca alerta de revisión en bitácora sin perder el intento.
   - Cálculo de distancia **Haversine** en metros contra `(branch.latitude, branch.longitude)` y comparación booleana contra `branch.geofenceRadiusM` (`120 m` por defecto).
   - Los empleados marcados como `isCourier = true` permiten marcaje en ruta fuera de geocerca si la política lo autoriza (`outsideGeofenceAllowed`), quedando igualmente auditadas sus coordenadas exactas.
2. **Fórmulas Laborales Oficiales — Código del Trabajo de Nicaragua (Ley 185) y Ley 822 (DGI):**
   - **Vacaciones Ordinarias (Art. 76):**
     - Acumulación: `2.5 días` por cada mes continuo trabajado (`15 días` por cada `6 meses`).
     - Fórmula exacta por días transcurridos: `acumulados = (diasTrabajados / 30) * 2.5`.
     - Saldo disponible: `saldoVacaciones = ROUND(acumulados - vacationDaysTaken, 2)`.
   - **Décimo Tercer Mes / Aguinaldo (Art. 93–95):**
     - Período legal: `1 de diciembre` del año anterior al `30 de noviembre` del año en curso.
     - Provisión mensual: `8.3333%` (`1 / 12`) sobre salario ordinario mensual.
     - Fórmula acumulada del período: `aguinaldoAcumulado = (salarioMensual / 360) * diasPeriodoActual` (o `salarioMensual * mesesPeriodo / 12`).
     - **Regla Fiscal:** Exento de deducción de INSS Laboral e IR (hasta el equivalente a un mes de salario ordinario).
   - **Indemnización por Antigüedad (Art. 45):**
     - Primeros `3 años`: `1 mes` de salario (`30 días`) por cada año trabajado (`90 días` máx. por tramo 1).
     - Años `4 y 5`: `20 días` de salario por cada año adicional (`40 días` máx. por tramo 2).
     - Fracciones de año: proporcionales por días exactos trabajados sobre base `360 días/año`.
     - **Tope Legal Absoluto:** Máximo **5 meses (`150 días`)** de salario. (A partir de 6 años exactos de antigüedad se alcanza el tope de `150 días` salvo convenio superior).
     - Cálculo monetario: `indemnizacionNio = (salarioMensual / 30) * MIN(diasIndemnizacionCalculados, 150)`.
   - **Seguridad Social e INATEC (Parametrizables en tabla `PayrollConfig`):**
     - `INSS Laboral`: `7.00%` sobre salario bruto devengado (incluye salario, horas extras, comisiones).
     - `INSS Patronal`: `21.50%` (régimen estándar `< 50` trabajadores; `22.50%` configurable si `>= 50`).
     - `INATEC`: `2.00%` sobre nómina bruta devengada.
   - **IR Rentas del Trabajo (Tabla Anual DGI Art. 23 Ley 822):**
     - Base imponible anual proyectada: `ingresoAnualGravable = (salarioMensual - inssLaboralMensual) * 12`.
     - Tabla progresiva oficial en `NIO`:
       | Desde (`C$`) | Hasta (`C$`) | Impuesto Base (`C$`) | Porcentaje Aplicable | Sobre Exceso de (`C$`) |
       | :--- | :--- | :--- | :--- | :--- |
       | `0.01` | `100,000.00` | `0.00` | `0%` | `0.00` |
       | `100,000.01` | `200,000.00` | `0.00` | `15%` | `100,000.00` |
       | `200,000.01` | `350,000.00` | `15,000.00` | `20%` | `200,000.00` |
       | `350,000.01` | `500,000.00` | `45,000.00` | `25%` | `350,000.00` |
       | `500,000.01` | En adelante | `82,500.00` | `30%` | `500,000.00` |
     - Retención mensual: `irMensual = ROUND(irAnual / 12, 2)`.

### 4.5 Gastos del Negocio, Contabilidad de Partida Doble e Informe Gerencial
- **Gastos (`BusinessExpense` y `Payable`):** Registro de combustible moto, alquiler local, energía/internet, material de empaque, mantenimiento, publicidad y facturas de aerolíneas/transportistas Miami (`CxP`), con soporte opcional de comprobante comprimido en WebP/JPEG.
- **Inmutabilidad y Balance Contable:**
  - Todo evento financiero (`SHIPMENT`, `PAYMENT`, `EXPENSE`, `PAYROLL`, `COURIER_SETTLEMENT`, `ERRAND`, `COD_SETTLEMENT`, `PERIOD_CLOSE`) postea un `JournalEntry` dentro de `prisma.$transaction`.
  - Validación estricta: `SUM(debitBase) === SUM(creditBase)` en `NIO` con precisión `Decimal(14,2)`. Residuos de conversión cambiaria de `±0.01 NIO` se balancean automáticamente contra `5301.02 Ajuste por Redondeo`.
  - Reforzado a nivel PostgreSQL con `CHECK` y `CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED`.
  - Prohibido `UPDATE`/`DELETE` sobre líneas o asientos `POSTED`; correcciones únicamente vía contra-asiento (`POST /api/v1/journal-entries/:id/reverse`).
- **Diferencial Cambiario Realizado:** Al cobrar `CxC` o pagar `CxP` pactados en `USD` a una tasa distinta a la tasa histórica de origen, la diferencia en `NIO` se imputa automáticamente a `4201.01 Ganancia Diferencial Cambiario` o `5301.01 Pérdida Diferencial Cambiario`.
- **Informe Gerencial (`ADMIN` / `CONTADOR`):**
  - KPIs ejecutivos: Ingresos Brutos, Flujo de Caja Real (entradas vs salidas en gavetas y bancos), Ganancia Neta y Margen `%`.
  - Comparativa de volumen y rentabilidad `AIR` vs `MAR` vs `NATIONAL` + Mandados Generales.
  - Estados financieros en tiempo real: Estado de Resultados (PyG), Balance General, Balanza de Comprobación, Libro Diario auditado, Antigüedad de saldos `CxC` / `CxP`, costo laboral MITRAB (incluyendo provisiones) y ranking de productividad de motomandados.

### 4.6 Notificaciones Meta WhatsApp Cloud API, Impresión y Rastreo Público
1. **Meta WhatsApp Cloud API (`v21.0+`) — 4 Hitos Clave y Consolidación por Cliente:**
   - Endpoint saliente: `POST https://graph.facebook.com/v21.0/{META_PHONE_NUMBER_ID}/messages` con Bearer `{META_ACCESS_TOKEN}`.
   - **Regla de Disparo Selectivo (4 Hitos) y Agrupación (`groupKey`):** Únicamente los 4 hitos de alto valor disparan WhatsApp automático (`EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO`); las etapas intermedias (`REGISTRADO`, `EN_TRANSITO`, `EN_ADUANA`) actualizan únicamente el rastreador web público para optimizar costos Meta API. Cuando un mismo cliente recibe, sale a ruta o retira múltiples guías simultáneamente (o dentro de una ventana de agrupación de `90 s` vía `groupKey`), el worker despacha **un único mensaje consolidado** listando todas las guías y el saldo total.
    - Plantillas categoría `UTILITY` en español (`es`) en **1 solo mensaje consolidado por hito/cliente**:
      1. `paquete_miami_wr_v1`: `{{1}}` cliente, `{{2}}` lista `Guía PJ + Tracking tienda + peso exacto`, `{{3}}` peso exacto total, `{{4}}` enlace rastreo `https://${APP_DOMAIN}/rastreo`.
      2. `paquete_listo_retiro_v1`: `{{1}}` cliente, `{{2}}` lista `Guía PJ + Tracking tienda + peso exacto`, `{{3}}` dirección sucursal Jinotega, `{{4}}` saldo consolidado en `USD` y `NIO` (`$X.XX (C$ Y.YY)`).
      3. `paquete_en_ruta_v1`: `{{1}}` cliente, `{{2}}` lista `Guía PJ + Tracking tienda`, `{{3}}` nombre motomandado, `{{4}}` monto total bimoneda a pagar al recibir.
      4. `paquete_entregado_v1`: **único mensaje unificado de entrega + resumen de factura** con `{{1}}` cliente, `{{2}}` lista `Guía PJ + Tracking tienda + peso`, `{{3}}` nombre/cédula de quien recibió, `{{4}}` resumen bimoneda exacto (`Total facturado`, `Total pagado USD/NIO`, `Saldo pendiente $0.00 / C$ 0.00` o `Crédito CxC`) y enlace firmado `https://${APP_DOMAIN}/recibo/:token` (opcionalmente adjuntando PDF ligero generado con `pdfkit`, sin Puppeteer).
    - **Regla Anti-Error Bimoneda en Notificaciones y Recibos:** Todo porcentaje de pago y saldo pendiente se calcula estrictamente en moneda base `NIO` (`totalPaidNio / totalBilledNio`, redondeo a 2 decimales y tolerancia de ajuste cambiario `<= C$ 0.05` hacia cuenta `5301.02`), evitando discrepancias entre el mensaje WhatsApp (`"Saldo C$ 0.00"`) y el comprobante PDF (`"0% pagado"` cuando se cobró en Córdobas).
    - Worker `NotificationOutbox`: consulta cada `5 s` con `FOR UPDATE SKIP LOCKED` hasta 10 mensajes elegibles (`PENDING` o `FAILED` con `nextRetryAt <= NOW()`). Backoff exponencial (`1m`, `5m`, `15m`, `1h`, máx. 5 intentos) ante códigos transitorios (`429`, `5xx`, `130429`, `131000`); fallo definitivo sin reintento ante códigos permanentes (`131026`, `132000`, `132012`).
    - Normalización E.164 Nicaragua: números locales de 8 dígitos se normalizan a `505XXXXXXXX`.
    - Webhook entrante `GET`/`POST /api/v1/webhooks/whatsapp`:
      - `GET`: valida `hub.mode === 'subscribe'` y `hub.verify_token === META_WEBHOOK_VERIFY_TOKEN`, responde `hub.challenge` como texto plano.
      - `POST`: exige firma `X-Hub-Signature-256` validada con `crypto.timingSafeEqual` HMAC-SHA256 sobre `rawBody` (`META_APP_SECRET`). Actualiza `wamid` respetando jerarquía monotónica `SENT < DELIVERED < READ` y activa opt-out automático (`whatsappOptIn = false`, `whatsappOptOutAt = NOW()`) si el cliente responde `STOP`, `BAJA` o `NO`.
2. **Impresión 80 mm y Factura / Comprobante Digital Carta PDF:**
   - **Etiqueta 80 mm (`@page { size: 80mm auto; margin: 2mm; }`):** Monocromática alto contraste, encabezado Paquetes Jinotega (`${APP_DOMAIN}`), código de barras SVG `Code128` + `QR` con `https://${APP_DOMAIN}/rastreo/{trackingCode}`, tracking de tienda (`TBA...`/`1Z...`), cliente, modalidad `AIR`/`MAR`, **peso exacto sin redondeo**, desglose `USD`/`NIO` y estado (`CANCELADO`, `CRÉDITO CxC`, `POR COBRAR`).
   - **Factura / Comprobante Digital Carta & PDF (`@page { size: letter; margin: 12mm; }`):** Al entregar 1 o N paquetes en lote (Caja o Motomandado), el sistema emite e imprime **una única factura consolidada** (`REC-LOTE-...` / `REC-RUTA-...`) —nunca N facturas sueltas—, con encabezado corporativo `#00314A`, tabla desglosada de todos los paquetes del lote (Guía PJ + Tracking tienda + peso exacto + tarifa + total `USD`/`NIO`), barra de **Progreso de Pago (`0%–100%` en base `NIO`)**, **Historial de Pagos Mixtos (`USD` + `NIO` + TC BCN)**, QR de verificación y firma única de recibido conforme.
3. **Rastreo Público (`https://${APP_DOMAIN}/rastreo`) — Marca Blanca 100%:**
   - Búsqueda sin login por guía interna `PJ-...`, Recibo de Bodega Miami (`WR`) o tracking de tienda (`TBA...`/`1Z...`).
   - Stepper visual de 6 etapas (`Registrado` → `Miami WR` → `Tránsito` → `Aduana` → `Bodega Jinotega` → `En Ruta / Entregado`), historial de eventos con timestamps.
   - **Cero PII y Cero Exposición de CargoTrack:** El cliente final jamás ve nombres, enlaces (`gc.cargotrack.net`) ni códigos de la agencia CargoTrack en web pública, etiquetas, comprobantes PDF o mensajes WhatsApp; CargoTrack es de uso estrictamente interno. Protegido por rate limit `30 req/min` por IP.

---

## 5. Catálogo Base de Cuentas Contables (NIIF PYMES / Nicaragua)

| Código | Cuenta Contable | Tipo (`AccountType`) | Naturaleza |
| :--- | :--- | :--- | :--- |
| `1101.01` | Caja General NIO | `ASSET` | Deudora |
| `1101.02` | Caja General USD | `ASSET` | Deudora |
| `1102.01` | Bancos Cuenta Corriente NIO | `ASSET` | Deudora |
| `1102.02` | Bancos Cuenta Corriente USD | `ASSET` | Deudora |
| `1103.01` | Cuentas por Cobrar Clientes (CxC) | `ASSET` | Deudora |
| `1103.02` | Cuentas por Cobrar Empleados / Adelantos | `ASSET` | Deudora |
| `1104.01` | Crédito Fiscal IVA Acreditable | `ASSET` | Deudora |
| `2101.01` | Cuentas por Pagar Proveedores (CxP) | `LIABILITY` | Acreedora |
| `2102.01` | IVA Débito Fiscal por Pagar (15%) | `LIABILITY` | Acreedora |
| `2103.01` | Valores Recaudados COD por Liquidar | `LIABILITY` | Acreedora |
| `2103.02` | Fondos de Terceros en Custodia (Mandados) | `LIABILITY` | Acreedora |
| `2104.01` | Nómina Neta por Pagar | `LIABILITY` | Acreedora |
| `2104.02` | Retenciones INSS Laboral + Patronal + INATEC + IR por Pagar | `LIABILITY` | Acreedora |
| `2105.01` | Provisión Vacaciones por Pagar (MITRAB Art. 76) | `LIABILITY` | Acreedora |
| `2105.02` | Provisión Décimo Tercer Mes / Aguinaldo (Art. 93) | `LIABILITY` | Acreedora |
| `2105.03` | Provisión Indemnización Antigüedad (Art. 45) | `LIABILITY` | Acreedora |
| `3101.01` | Capital Social y Resultados Acumulados | `EQUITY` | Acreedora |
| `4101.01` | Ingresos por Servicios de Paquetería | `REVENUE` | Acreedora |
| `4101.02` | Ingresos por Flete Aéreo (`AIR`) y Marítimo (`MAR`) | `REVENUE` | Acreedora |
| `4101.03` | Ingresos por Comisiones de Recaudo COD | `REVENUE` | Acreedora |
| `4101.04` | Ingresos por Servicios de Mandados Generales | `REVENUE` | Acreedora |
| `4109.01` | Descuentos y Anulaciones sobre Servicios | `REVENUE` *(contra)* | Deudora |
| `4201.01` | Ganancia por Diferencial Cambiario Realizado | `REVENUE` | Acreedora |
| `4202.01` | Sobrante en Arqueo de Caja | `REVENUE` | Acreedora |
| `5101.01` | Costos Directos Flete Miami, Aerolínea y Aduana | `EXPENSE` | Deudora |
| `5201.01` | Gastos Operativos Generales (Alquiler, Energía, Empaques) | `EXPENSE` | Deudora |
| `5201.02` | Sueldos, Salarios y Comisiones | `EXPENSE` | Deudora |
| `5201.03` | Cuota Patronal INSS (21.5%) e INATEC (2%) | `EXPENSE` | Deudora |
| `5201.04` | Gasto por Provisiones Laborales (Vacaciones, 13vo, Art. 45) | `EXPENSE` | Deudora |
| `5201.05` | Combustible y Mantenimiento de Motocicletas | `EXPENSE` | Deudora |
| `5201.06` | Comisiones y Viáticos de Motomandados | `EXPENSE` | Deudora |
| `5202.01` | Faltante en Arqueo de Caja | `EXPENSE` | Deudora |
| `5301.01` | Pérdida por Diferencial Cambiario Realizado | `EXPENSE` | Deudora |
| `5301.02` | Ajuste por Redondeo Monetario | `EXPENSE` | Deudora |

### 5.1 Matrices Automáticas de Asientos Contables (Todo expresado en `NIO`)

1. **Guía `PREPAID` cobrada en efectivo `USD` (con IVA 15%):**
   - `Debe 1101.02 Caja General USD`: Total cobrado (`USD * tasaDia`)
   - `Haber 4101.02 Ingresos por Flete AIR/MAR`: Subtotal neto (`NIO`)
   - `Haber 2102.01 IVA Débito Fiscal por Pagar`: IVA 15% (`NIO`)
2. **Guía `FREIGHT_COLLECT` / `CREDIT` emitida (`CxC` en `USD`):**
   - `Debe 1103.01 Cuentas por Cobrar Clientes`: Total en `NIO` a tasa histórica de emisión
   - `Haber 4101.02 Ingresos por Flete`: Subtotal (`NIO`)
   - `Haber 2102.01 IVA Débito Fiscal por Pagar`: IVA 15% (`NIO`)
3. **Cobro Mixto de `CxC` (`USD` + `NIO` + vuelto + diferencial cambiario favorable):**
   - `Debe 1101.02 Caja USD`: Efectivo USD recibido (`* tasaDia`)
   - `Debe 1101.01 Caja NIO`: Efectivo NIO neto recibido (descontando vuelto entregado)
   - `Haber 1103.01 Cuentas por Cobrar Clientes`: Saldo histórico exacto en `NIO`
   - `Haber 4201.01 Ganancia Diferencial Cambiario` *(o `Debe 5301.01` si es desfavorable)*: Diferencia entre tasa de cobro y tasa histórica.
4. **Entrega `COD` (Flete + Valor mercadería tercero) y posterior Liquidación al Comercio:**
   - Al recaudar en entrega:
     - `Debe 1101.01 Caja NIO`: `Flete + COD`
     - `Haber 4101.02 Ingresos por Flete`: Flete neto
     - `Haber 2102.01 IVA Débito Fiscal`: IVA del flete
     - `Haber 2103.01 Valores Recaudados COD por Liquidar`: Valor mercadería tercero
   - Al liquidar al comercio (`CodSettlement`):
     - `Debe 2103.01 Valores Recaudados COD`: Valor bruto COD
     - `Haber 4101.03 Ingresos por Comisiones COD`: Comisión pactada
     - `Haber 1102.01 / 1101.01 Bancos o Caja NIO`: Neto transferido al comercio
5. **Mandado General (`GeneralErrand` — Compra por encargo con tarifa):**
   - Entrega de anticipo tercero: `Debe 1103.02 / Caja Moto` vs `Haber 2103.02 Fondos de Terceros Mandados` (neutro en PyG).
   - Al completar mandado y cobrar tarifa `serviceFeeNio`:
     - `Debe 1101.01 Caja NIO`: `serviceFeeNio`
     - `Haber 4101.04 Ingresos por Servicios de Mandados Generales`: `serviceFeeNio`
6. **Gasto Operativo (`BusinessExpense`, ej. Combustible moto pagado desde Caja NIO):**
   - `Debe 5201.05 Combustible y Mantenimiento` *(+ `1104.01 IVA Acreditable` si aplica)*
   - `Haber 1101.01 Caja General NIO` *(o `1102.01 Banco` / `2101.01 CxP`)*
7. **Planilla Mensual MITRAB + Provisiones (`PayrollRun`):**
   - `Debe 5201.02 Sueldos y Salarios`: Salario Bruto
   - `Debe 5201.03 Cuota Patronal INSS e INATEC`: `21.5% + 2.0% = 23.5%` del Bruto
   - `Debe 5201.04 Gasto por Provisiones Laborales`: Vacaciones (`8.33%`) + 13vo Mes (`8.33%`) + Art. 45 (`8.33%`)
   - `Haber 2104.01 Nómina Neta por Pagar`: Bruto `-` INSS Lab (`7%`) `-` IR DGI
   - `Haber 2104.02 Retenciones e Impuestos por Pagar`: INSS Lab (`7%`) `+` IR `+` INSS Pat (`21.5%`) `+` INATEC (`2%`)
   - `Haber 2105.01 / 2105.02 / 2105.03 Provisiones Laborales`: Montos provisionados.
8. **Cierre / Arqueo Ciego de Caja:**
   - Faltante: `Debe 1103.02 Cuentas por Cobrar Empleados` *(asignado a `employeeId` del cajero para gestión/deducción MITRAB)* / `Haber 1101.01|1101.02`
   - Sobrante: `Debe 1101.01|1101.02` / `Haber 4202.01 Sobrante en Arqueo de Caja`

---

## 6. Esquema Completo de Base de Datos (`prisma/schema.prisma`) y Triggers PostgreSQL

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ==========================================
// ENUMS DEL SISTEMA
// ==========================================

enum Currency {
  NIO
  USD
}

enum UserRole {
  ADMIN
  CONTADOR
  CAJERO
  OPERADOR_BODEGA
  REPARTIDOR
}

enum ServiceModality {
  AIR
  MAR
  NATIONAL
}

enum WeightUnit {
  LB
  KG
}

enum ShipmentStatus {
  REGISTRADO
  EN_BODEGA_MIAMI
  EN_TRANSITO
  EN_ADUANA
  EN_BODEGA_JINOTEGA
  EN_RUTA_ENTREGA
  ENTREGADO
  DEVUELTO
  ANULADO
}

enum ReconciliationStatus {
  MATCHED
  PENDING_VALIDATION
  RESOLVED
}

enum DeliveryChannel {
  EN_CAJA_MOSTRADOR
  MOTOMANDADO
  ENCOMIENDA_DEPARTAMENTAL
}

enum PaymentMode {
  PREPAID
  FREIGHT_COLLECT
  CREDIT
  COD
}

enum TenderMethod {
  CASH_NIO
  CASH_USD
  TRANSFER_NIO
  TRANSFER_USD
  CARD_POS
  CHANGE_RETURN
}

enum CashSessionStatus {
  OPEN
  CLOSED
}

enum AccountType {
  ASSET
  LIABILITY
  EQUITY
  REVENUE
  EXPENSE
}

enum EntryStatus {
  POSTED
  REVERSED
}

enum PeriodStatus {
  OPEN
  CLOSED
}

enum NotificationStatus {
  PENDING
  SENDING
  SENT
  DELIVERED
  READ
  FAILED
  OPTED_OUT
}

enum AttendanceType {
  CHECK_IN
  LUNCH_OUT
  LUNCH_IN
  CHECK_OUT
}

enum LeaveType {
  VACATION
  SICK
  UNPAID
  MATERNITY
}

enum LeaveStatus {
  PENDING
  APPROVED
  REJECTED
}

enum DeliveryRunStatus {
  IN_PROGRESS
  SETTLED
}

enum DeliveryStopOutcome {
  PENDING
  DELIVERED
  FAILED_ATTEMPT
}

enum ErrandType {
  COMPRA_ENCARGO
  MENSAJERIA_LOCAL
  TRAMITE_BANCARIO
  DILIGENCIA_INTERNA
}

enum ErrandStatus {
  ASIGNADO
  EN_PROCESO
  COMPLETADO
  ANULADO
}

// ==========================================
// SEGURIDAD, SUCURSALES Y TASAS DE CAMBIO
// ==========================================

model Branch {
  id              String   @id @default(cuid())
  code            String   @unique
  name            String
  address         String
  phone           String
  latitude        Decimal  @db.Decimal(10, 7)
  longitude       Decimal  @db.Decimal(10, 7)
  geofenceRadiusM Int      @default(120)
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())

  users           User[]
  employees       EmployeeProfile[]
  cashSessions    CashRegisterSession[]
  shipments       Shipment[]
  attendanceLogs  AttendanceRecord[]
  expenses        BusinessExpense[]
  deliveryRuns    DeliveryRun[]
  errands         GeneralErrand[]
}

model User {
  id           String    @id @default(cuid())
  branchId     String
  branch       Branch    @relation(fields: [branchId], references: [id])
  username     String    @unique
  email        String    @unique
  passwordHash String
  fullName     String
  role         UserRole
  isActive     Boolean   @default(true)
  lastLoginAt  DateTime?
  createdAt    DateTime  @default(now())

  employee     EmployeeProfile?
  cashSessions CashRegisterSession[]
  auditLogs    AuditLog[]
}

model ExchangeRate {
  id           String   @id @default(cuid())
  rateDate     DateTime @unique @db.Date
  officialRate Decimal  @db.Decimal(12, 4) // Tasa oficial BCN
  buyRate      Decimal  @db.Decimal(12, 4) // Compra ventanilla
  sellRate     Decimal  @db.Decimal(12, 4) // Venta ventanilla
  source       String   @default("BCN")
  createdById  String
  createdAt    DateTime @default(now())
}

model AccountingPeriod {
  id         String       @id @default(cuid())
  periodCode String       @unique // "YYYY-MM"
  startDate  DateTime     @db.Date
  endDate    DateTime     @db.Date
  status     PeriodStatus @default(OPEN)
  closedAt   DateTime?
  closedById String?
}

model AuditLog {
  id         String   @id @default(cuid())
  userId     String?
  user       User?    @relation(fields: [userId], references: [id])
  action     String
  entityType String
  entityId   String
  metadata   Json?
  ipAddress  String?
  createdAt  DateTime @default(now())

  @@index([entityType, entityId])
  @@index([createdAt])
}

model SystemSetting {
  id                     String   @id @default("default")
  autoLockerEnabled      Boolean  @default(false) // Propuesto a validar con gerencia; activable por ADMIN
  cargotrackSyncEnabled  Boolean  @default(true)
  updatedById            String?
  updatedAt              DateTime @updatedAt
}

// ==========================================
// CLIENTES, TARIFAS Y PAQUETERÍA CARGOTRACK
// ==========================================

model Customer {
  id                    String    @id @default(cuid())
  code                  String    @unique
  fullName              String
  nationalIdOrRuc       String?
  phone                 String    @unique // Normalizado E.164 (505XXXXXXXX)
  email                 String?
  address               String?
  cargotrackControlCode String?   @unique // cod_control retornado por CargoTrack account_create
  cargotrackBoxNumber   String?   @unique // box_number asignado para casillero Miami
  isTaxExempt           Boolean   @default(false)
  creditLimitNio        Decimal   @default(0) @db.Decimal(14, 2)
  whatsappOptIn         Boolean   @default(true)
  whatsappOptOutAt      DateTime?
  createdAt             DateTime  @default(now())

  shipments             Shipment[]
  payments              Payment[]
  codSettlements        CodSettlement[]
}

model Tariff {
  id                String          @id @default(cuid())
  code              String          @unique // "PAQ_AIR", "PAQ_MAR", "NAC_LOCAL"
  name              String
  modality          ServiceModality
  currency          Currency        @default(USD)
  weightUnit        WeightUnit      @default(LB)
  ratePerUnit       Decimal         @db.Decimal(12, 4) // 6.50 AIR, 2.50 MAR
  minWeight         Decimal         @default(0) @db.Decimal(10, 4) // 0 = peso exacto
  roundUpWeight     Boolean         @default(false) // false = sin redondeos
  useVolumetric     Boolean         @default(false)
  volumetricFactor  Int             @default(166)
  specialArticleFee Decimal         @default(0) @db.Decimal(12, 2)
  isTaxable         Boolean         @default(false) // Control explícito IVA 15% por tarifa
  estimatedDaysText String
  isActive          Boolean         @default(true)

  shipments         Shipment[]
}

model Manifest {
  id          String          @id @default(cuid())
  awbNumber   String          @unique // CargoTrack AWB / BL
  modality    ServiceModality
  originCode  String          @default("MIA")
  destCode    String          @default("JIN")
  totalPieces Int             @default(0)
  totalWeight Decimal         @default(0) @db.Decimal(12, 4)
  shippedAt   DateTime?
  arrivedAt   DateTime?
  createdAt   DateTime        @default(now())

  shipments   Shipment[]
}

model Shipment {
  id                   String               @id @default(cuid())
  idempotencyKey       String               @unique
  trackingCode         String               @unique // PJ-AIR-XXXXX
  cargotrackRef        String?              @unique // Tag XML <ref> entero de CargoTrack
  warehouseReceipt     String?              @unique // CargoTrack WR-XXXXXX
  carrierTracking      String?              // TBA..., 1Z..., 9400...
  manifestId           String?
  manifest             Manifest?            @relation(fields: [manifestId], references: [id])
  reconciliationStatus ReconciliationStatus @default(PENDING_VALIDATION)
  branchId             String
  branch               Branch               @relation(fields: [branchId], references: [id])
  customerId           String
  customer             Customer             @relation(fields: [customerId], references: [id])
  tariffId             String
  tariff               Tariff               @relation(fields: [tariffId], references: [id])

  modality             ServiceModality
  weightLb             Decimal              @db.Decimal(10, 4) // Peso exacto decimal
  lengthIn             Decimal?             @db.Decimal(8, 2)
  widthIn              Decimal?             @db.Decimal(8, 2)
  heightIn             Decimal?             @db.Decimal(8, 2)
  isSpecialArticle     Boolean              @default(false)
  specialFeeAmount     Decimal              @default(0) @db.Decimal(12, 2)
  declaredValueUsd     Decimal              @default(0) @db.Decimal(12, 2)
  description          String

  currency             Currency
  exchangeRateUsed     Decimal              @db.Decimal(12, 4)
  subtotalOriginal     Decimal              @db.Decimal(14, 2)
  taxOriginal          Decimal              @db.Decimal(14, 2)
  totalOriginal        Decimal              @db.Decimal(14, 2)
  totalBaseNio         Decimal              @db.Decimal(14, 2)
  paidBaseNio          Decimal              @default(0) @db.Decimal(14, 2)
  codAmountNio         Decimal              @default(0) @db.Decimal(14, 2)

  paymentMode          PaymentMode
  status               ShipmentStatus       @default(REGISTRADO)
  arrivedWarehouseAt   DateTime?

  // Trazabilidad obligatoria de entrega (inclusive PREPAID)
  deliveryChannel     DeliveryChannel?
  deliveredByUserId   String?
  receivedByName      String?
  receivedByDocument  String?
  deliveryNotes       String?
  deliveredAt         DateTime?
  deliveryLat         Decimal?         @db.Decimal(10, 7)
  deliveryLng         Decimal?         @db.Decimal(10, 7)
  proofPhotoUrl       String?

  createdById         String
  createdAt           DateTime         @default(now())
  updatedAt           DateTime         @updatedAt

  events              ShipmentEvent[]
  allocations         PaymentAllocation[]
  deliveryStops       DeliveryStop[]
  codSettlement       CodSettlement?

  @@index([status, branchId])
  @@index([carrierTracking])
  @@index([customerId])
}

model ShipmentEvent {
  id          String         @id @default(cuid())
  shipmentId  String
  shipment    Shipment       @relation(fields: [shipmentId], references: [id])
  fromStatus  ShipmentStatus?
  toStatus    ShipmentStatus
  location    String
  notes       String?
  createdById String
  createdAt   DateTime       @default(now())

  @@index([shipmentId, createdAt])
}

model CodSettlement {
  id              String   @id @default(cuid())
  shipmentId      String   @unique
  shipment        Shipment @relation(fields: [shipmentId], references: [id])
  customerId      String
  customer        Customer @relation(fields: [customerId], references: [id])
  grossCodNio     Decimal  @db.Decimal(14, 2)
  commissionNio   Decimal  @db.Decimal(14, 2)
  netPayableNio   Decimal  @db.Decimal(14, 2)
  journalEntryId  String?
  settledById     String
  settledAt       DateTime @default(now())
}

// ==========================================
// CAJA, PAGOS MIXTOS, GASTOS Y PROVEEDORES
// ==========================================

model CashRegisterSession {
  id               String            @id @default(cuid())
  branchId         String
  branch           Branch            @relation(fields: [branchId], references: [id])
  cashierUserId    String
  cashier          User              @relation(fields: [cashierUserId], references: [id])
  status           CashSessionStatus @default(OPEN)
  openingCashNio   Decimal           @db.Decimal(14, 2)
  openingCashUsd   Decimal           @db.Decimal(14, 2)
  expectedCashNio  Decimal           @default(0) @db.Decimal(14, 2)
  expectedCashUsd  Decimal           @default(0) @db.Decimal(14, 2)
  countedCashNio   Decimal?          @db.Decimal(14, 2)
  countedCashUsd   Decimal?          @db.Decimal(14, 2)
  varianceNio      Decimal?          @db.Decimal(14, 2)
  varianceUsd      Decimal?          @db.Decimal(14, 2)
  openedAt         DateTime          @default(now())
  closedAt         DateTime?

  payments         Payment[]
  expenses         BusinessExpense[]
}

model Payment {
  id              String               @id @default(cuid())
  receiptNumber   String               @unique
  idempotencyKey  String               @unique
  cashSessionId   String?
  cashSession     CashRegisterSession? @relation(fields: [cashSessionId], references: [id])
  customerId      String
  customer        Customer             @relation(fields: [customerId], references: [id])
  exchangeRate    Decimal              @db.Decimal(12, 4)
  totalAppliedNio Decimal              @db.Decimal(14, 2)
  journalEntryId  String?
  receivedById    String
  createdAt       DateTime             @default(now())

  tenders         PaymentTender[]
  allocations     PaymentAllocation[]
}

model PaymentTender {
  id            String       @id @default(cuid())
  paymentId     String
  payment       Payment      @relation(fields: [paymentId], references: [id])
  method        TenderMethod
  currency      Currency
  amountOrig    Decimal      @db.Decimal(14, 2)
  exchangeRate  Decimal      @db.Decimal(12, 4)
  amountBaseNio Decimal      @db.Decimal(14, 2)
  referenceCode String?
}

model PaymentAllocation {
  id               String   @id @default(cuid())
  paymentId        String
  payment          Payment  @relation(fields: [paymentId], references: [id])
  shipmentId       String
  shipment         Shipment @relation(fields: [shipmentId], references: [id])
  allocatedBaseNio Decimal  @db.Decimal(14, 2)
}

model Supplier {
  id        String    @id @default(cuid())
  code      String    @unique
  name      String
  rucOrEin  String?
  currency  Currency  @default(USD)
  phone     String?
  payables  Payable[]
}

model Payable {
  id             String   @id @default(cuid())
  supplierId     String
  supplier       Supplier @relation(fields: [supplierId], references: [id])
  invoiceNumber  String
  currency       Currency
  exchangeRate   Decimal  @db.Decimal(12, 4)
  totalOriginal  Decimal  @db.Decimal(14, 2)
  totalBaseNio   Decimal  @db.Decimal(14, 2)
  paidBaseNio    Decimal  @default(0) @db.Decimal(14, 2)
  dueDate        DateTime @db.Date
  journalEntryId String?
  createdAt      DateTime @default(now())
}

model BusinessExpense {
  id              String               @id @default(cuid())
  branchId        String
  branch          Branch               @relation(fields: [branchId], references: [id])
  cashSessionId   String?
  cashSession     CashRegisterSession? @relation(fields: [cashSessionId], references: [id])
  expenseDate     DateTime             @db.Date
  category        String
  expenseAcctCode String
  paymentAcctCode String
  description     String
  currency        Currency
  exchangeRate    Decimal              @db.Decimal(12, 4)
  amountOriginal  Decimal              @db.Decimal(14, 2)
  amountBaseNio   Decimal              @db.Decimal(14, 2)
  receiptImageUrl String?
  journalEntryId  String?
  createdById     String
  createdAt       DateTime             @default(now())
}

// ==========================================
// MOTOMANDADOS Y MANDADOS GENERALES
// ==========================================

model DeliveryRun {
  id               String            @id @default(cuid())
  runCode          String            @unique
  branchId         String
  branch           Branch            @relation(fields: [branchId], references: [id])
  courierId        String
  courier          EmployeeProfile   @relation(fields: [courierId], references: [id])
  vehiclePlate     String
  status           DeliveryRunStatus @default(IN_PROGRESS)
  expectedCashNio  Decimal           @default(0) @db.Decimal(14, 2)
  collectedCashNio Decimal           @default(0) @db.Decimal(14, 2)
  collectedCashUsd Decimal           @default(0) @db.Decimal(14, 2)
  courierFeeNio    Decimal           @default(0) @db.Decimal(14, 2)
  journalEntryId   String?
  startedAt        DateTime          @default(now())
  settledAt        DateTime?

  stops            DeliveryStop[]
}

model DeliveryStop {
  id               String              @id @default(cuid())
  idempotencyKey   String              @unique
  deliveryRunId    String
  deliveryRun      DeliveryRun         @relation(fields: [deliveryRunId], references: [id])
  shipmentId       String
  shipment         Shipment            @relation(fields: [shipmentId], references: [id])
  sequence         Int
  outcome          DeliveryStopOutcome @default(PENDING)
  collectedNio     Decimal             @default(0) @db.Decimal(14, 2)
  collectedUsd     Decimal             @default(0) @db.Decimal(14, 2)
  receivedByName   String?
  failureReason    String?
  latitude         Decimal?            @db.Decimal(10, 7)
  longitude        Decimal?            @db.Decimal(10, 7)
  proofPhotoUrl    String?
  clientRecordedAt DateTime?
  isOfflineSync    Boolean             @default(false)
  completedAt      DateTime?

  @@unique([deliveryRunId, shipmentId])
}

model GeneralErrand {
  id                 String          @id @default(cuid())
  errandCode         String          @unique
  branchId           String
  branch             Branch          @relation(fields: [branchId], references: [id])
  courierId          String
  courier            EmployeeProfile @relation(fields: [courierId], references: [id])
  type               ErrandType
  requesterName      String
  requesterPhone     String?
  pickupAddress      String
  dropoffAddress     String
  description        String
  purchaseAdvanceNio Decimal         @default(0) @db.Decimal(14, 2) // Fondo tercero
  serviceFeeNio      Decimal         @default(0) @db.Decimal(14, 2) // Ingreso 4101.04
  isInternalCompany  Boolean         @default(false)
  status             ErrandStatus    @default(ASIGNADO)
  completionLat      Decimal?        @db.Decimal(10, 7)
  completionLng      Decimal?        @db.Decimal(10, 7)
  proofPhotoUrl      String?
  completionNotes    String?
  journalEntryId     String?
  createdById        String
  createdAt          DateTime        @default(now())
  completedAt        DateTime?

  @@index([courierId, status])
}

// ==========================================
// RRHH, ASISTENCIA GPS Y PLANILLA MITRAB
// ==========================================

model EmployeeProfile {
  id                 String             @id @default(cuid())
  userId             String             @unique
  user               User               @relation(fields: [userId], references: [id])
  branchId           String
  branch             Branch             @relation(fields: [branchId], references: [id])
  nationalId         String             @unique
  inssNumber         String?            @unique
  hireDate           DateTime           @db.Date
  terminationDate    DateTime?          @db.Date
  baseSalaryNio      Decimal            @db.Decimal(14, 2)
  vacationDaysTaken  Decimal            @default(0) @db.Decimal(8, 2)
  isCourier          Boolean            @default(false)
  vehiclePlate       String?
  outsideGeofenceOk  Boolean            @default(false)

  attendanceLogs     AttendanceRecord[]
  leaveRequests      LeaveRequest[]
  payrollItems       PayrollItem[]
  deliveryRuns       DeliveryRun[]
  errands            GeneralErrand[]
}

model AttendanceRecord {
  id               String          @id @default(cuid())
  idempotencyKey   String          @unique
  employeeId       String
  employee         EmployeeProfile @relation(fields: [employeeId], references: [id])
  branchId         String
  branch           Branch          @relation(fields: [branchId], references: [id])
  type             AttendanceType
  clientRecordedAt DateTime?
  recordedAt       DateTime        @default(now())
  isOfflineSync    Boolean         @default(false)
  latitude         Decimal         @db.Decimal(10, 7)
  longitude        Decimal         @db.Decimal(10, 7)
  accuracyMeters   Decimal         @db.Decimal(8, 2)
  distanceMeters   Decimal         @db.Decimal(10, 2)
  insideGeofence   Boolean
  userAgent        String?

  @@index([employeeId, recordedAt])
}

model LeaveRequest {
  id           String          @id @default(cuid())
  employeeId   String
  employee     EmployeeProfile @relation(fields: [employeeId], references: [id])
  type         LeaveType
  startDate    DateTime        @db.Date
  endDate      DateTime        @db.Date
  daysCount    Decimal         @db.Decimal(6, 2)
  reason       String
  status       LeaveStatus     @default(PENDING)
  approvedById String?
  createdAt    DateTime        @default(now())
}

model PayrollConfig {
  id                  String   @id @default(cuid())
  effectiveFrom       DateTime @db.Date
  inssEmployeeRate    Decimal  @default(0.0700) @db.Decimal(6, 4) // 7.00%
  inssEmployerRate    Decimal  @default(0.2150) @db.Decimal(6, 4) // 21.50%
  inatecRate          Decimal  @default(0.0200) @db.Decimal(6, 4) // 2.00%
  vacationDaysPerMo   Decimal  @default(2.5000) @db.Decimal(6, 4) // Art. 76
  aguinaldoMonthlyPct Decimal  @default(0.0833) @db.Decimal(6, 4) // Art. 93
  severanceMaxMonths  Int      @default(5)                        // Art. 45 (150 días)
  irBracketsJson      Json
  isActive            Boolean  @default(true)
}

model PayrollRun {
  id              String        @id @default(cuid())
  periodCode      String        // "2026-11"
  startDate       DateTime      @db.Date
  endDate         DateTime      @db.Date
  totalGrossNio   Decimal       @db.Decimal(14, 2)
  totalNetNio     Decimal       @db.Decimal(14, 2)
  totalInssEmpNio Decimal       @db.Decimal(14, 2)
  totalInssPatNio Decimal       @db.Decimal(14, 2)
  totalInatecNio  Decimal       @db.Decimal(14, 2)
  totalIrNio      Decimal       @db.Decimal(14, 2)
  journalEntryId  String?
  postedById      String
  createdAt       DateTime      @default(now())

  items           PayrollItem[]
}

model PayrollItem {
  id                String          @id @default(cuid())
  payrollRunId      String
  payrollRun        PayrollRun      @relation(fields: [payrollRunId], references: [id])
  employeeId        String
  employee          EmployeeProfile @relation(fields: [employeeId], references: [id])
  baseSalaryNio     Decimal         @db.Decimal(14, 2)
  commissionsNio    Decimal         @default(0) @db.Decimal(14, 2)
  grossIncomeNio    Decimal         @db.Decimal(14, 2)
  inssEmployeeNio   Decimal         @db.Decimal(14, 2)
  irTaxNio          Decimal         @db.Decimal(14, 2)
  netPayNio         Decimal         @db.Decimal(14, 2)
  inssEmployerNio   Decimal         @db.Decimal(14, 2)
  inatecNio         Decimal         @db.Decimal(14, 2)
  vacationProvNio   Decimal         @db.Decimal(14, 2)
  aguinaldoProvNio  Decimal         @db.Decimal(14, 2)
  severanceProvNio  Decimal         @db.Decimal(14, 2)
}

// ==========================================
// CONTABILIDAD PARTIDA DOBLE Y NOTIFICACIONES
// ==========================================

model Account {
  id         String        @id @default(cuid())
  code       String        @unique
  name       String
  type       AccountType
  parentCode String?
  isPostable Boolean       @default(true)
  isActive   Boolean       @default(true)

  lines      JournalLine[]
}

model JournalEntry {
  id               String        @id @default(cuid())
  entryNumber      String        @unique
  entryDate        DateTime      @db.Date
  periodCode       String
  sourceModule     String
  sourceId         String
  description      String
  status           EntryStatus   @default(POSTED)
  reversedByEntry  String?
  createdById      String
  createdAt        DateTime      @default(now())

  lines            JournalLine[]

  @@index([periodCode, entryDate])
  @@index([sourceModule, sourceId])
}

model JournalLine {
  id             String       @id @default(cuid())
  journalEntryId String
  journalEntry   JournalEntry @relation(fields: [journalEntryId], references: [id])
  accountId      String
  account        Account      @relation(fields: [accountId], references: [id])
  employeeId     String?      // Auxiliar por empleado (ej. 1103.02 faltantes/adelantos)
  currency       Currency
  amountOriginal Decimal      @db.Decimal(14, 2)
  exchangeRate   Decimal      @db.Decimal(12, 4)
  debitBase      Decimal      @default(0) @db.Decimal(14, 2) // NIO
  creditBase     Decimal      @default(0) @db.Decimal(14, 2) // NIO
  memo           String?

  @@index([employeeId])
}

model NotificationOutbox {
  id             String             @id @default(cuid())
  channel        String             @default("WHATSAPP_META")
  customerId     String?
  milestone      String?
  groupKey       String?            // Clave customerId:milestone:ventana para consolidar N guías en 1 mensaje
  recipientPhone String
  templateName   String
  templateLang   String             @default("es")
  payloadJson    Json
  shipmentId     String?
  status         NotificationStatus @default(PENDING)
  wamid          String?            @unique
  attempts       Int                @default(0)
  nextRetryAt    DateTime           @default(now())
  errorCode      String?
  errorMessage   String?
  sentAt         DateTime?
  deliveredAt    DateTime?
  readAt         DateTime?
  createdAt      DateTime           @default(now())

  @@index([status, nextRetryAt])
  @@index([groupKey])
}
```

### 6.1 Restricciones y Triggers SQL Obligatorios en Migración PostgreSQL
Agregar en la migración SQL inicial de Prisma:
```sql
-- 1. Cada línea debe tener Debe o Haber no negativo y no ambos > 0 simultáneamente
ALTER TABLE "JournalLine"
  ADD CONSTRAINT chk_journal_line_non_negative CHECK ("debitBase" >= 0 AND "creditBase" >= 0),
  ADD CONSTRAINT chk_journal_line_one_side CHECK (("debitBase" > 0 AND "creditBase" = 0) OR ("creditBase" > 0 AND "debitBase" = 0));

-- 2. Trigger diferido que garantiza cuadre exacto SUM(debitBase) = SUM(creditBase) al finalizar cada transacción
CREATE OR REPLACE FUNCTION fn_verify_journal_entry_balance()
RETURNS TRIGGER AS $$
DECLARE
  v_entry_id TEXT;
  v_debit    NUMERIC(14,2);
  v_credit   NUMERIC(14,2);
  v_count    INT;
BEGIN
  v_entry_id := COALESCE(NEW."journalEntryId", OLD."journalEntryId");
  SELECT COALESCE(SUM("debitBase"), 0), COALESCE(SUM("creditBase"), 0), COUNT(*)
    INTO v_debit, v_credit, v_count
    FROM "JournalLine"
   WHERE "journalEntryId" = v_entry_id;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'Asiento contable % debe tener al menos 2 líneas', v_entry_id;
  END IF;

  IF v_debit <> v_credit THEN
    RAISE EXCEPTION 'Asiento contable % descuadrado: Debe=% Haber=%', v_entry_id, v_debit, v_credit;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_verify_journal_entry_balance
AFTER INSERT OR UPDATE OR DELETE ON "JournalLine"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_verify_journal_entry_balance();

-- 3. Inmutabilidad estricta sobre asientos POSTED (solo permite transición POSTED -> REVERSED)
CREATE OR REPLACE FUNCTION fn_prevent_journal_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Prohibido eliminar asientos contables. Utilice un contra-asiento de reversión.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'POSTED' AND NEW.status = 'REVERSED'
       AND NEW."entryNumber" = OLD."entryNumber"
       AND NEW."entryDate" = OLD."entryDate"
       AND NEW."periodCode" = OLD."periodCode"
       AND NEW."sourceModule" = OLD."sourceModule"
       AND NEW."sourceId" = OLD."sourceId"
       AND NEW."reversedByEntry" IS NOT NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Los asientos contables son inmutables; solo se admite transición POSTED -> REVERSED.';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fn_prevent_journal_line_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Las líneas de asientos contables son inmutables. Utilice un contra-asiento de reversión.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_immutable_journal_entry
BEFORE UPDATE OR DELETE ON "JournalEntry"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_journal_entry_mutation();

CREATE TRIGGER trg_no_mutate_journal_line
BEFORE UPDATE OR DELETE ON "JournalLine"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_journal_line_mutation();
```

---

## 7. Contratos API REST (`/api/v1`) y Esquemas Zod

### 7.1 Listado Completo de Endpoints y Permisos
| Módulo | Método & Ruta | Roles Autorizados | Descripción |
| :--- | :--- | :--- | :--- |
| Auth | `POST /api/v1/auth/login` | Público | Autenticación + emisión JWT |
| Clientes | `GET / POST / PATCH /api/v1/customers` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA`, `CONTADOR` | Búsqueda por nombre/teléfono/código, alta rápida y gestión de crédito/exención |
| Tasas | `POST /api/v1/exchange-rates` | `ADMIN`, `CONTADOR` | Registra tasa diaria BCN / compra / venta |
| Tasas | `GET /api/v1/exchange-rates/today` | Autenticado | Consulta tasa vigente del día |
| Paquetería | `POST /api/v1/shipments/quote` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Cotiza peso exacto + recargo especial + IVA |
| Paquetería | `POST /api/v1/shipments` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Crea guía (idempotente) + asiento + WhatsApp |
| CargoTrack | `POST /api/v1/integrations/cargotrack/sync` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Sincroniza embarques/eventos XML desde `gc.cargotrack.net/appl2.0/auto/api.asp` |
| Bodega CSV | `POST /api/v1/shipments/import-cargotrack` *(Fase 1)* | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Valida entrada a bodega vía CSV (conciliación WR, discrepancia de peso y altas nuevas) |
| Paquetería | `PATCH /api/v1/shipments/:id/status` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA`, `REPARTIDOR` | Transición de estado + registro obligatorio entrega |
| Paquetería | `POST /api/v1/shipments/batch-deliver` | `ADMIN`, `CAJERO` | Entrega consolidada de `N` paquetes a un mismo cliente con receptor único y `PaymentAllocation[]` |
| Paquetería | `POST /api/v1/shipments/:id/cancel` | `ADMIN`, `CAJERO` | Anulación auditada + contra-asiento |
| Admin | `PATCH /api/v1/admin/settings` | `ADMIN` | Activa o pausa módulos configurables (ej. `autoLockerEnabled`) |
| Web Pública | `POST /api/v1/public/lockers` | Público (`10 req/min`) | Si `autoLockerEnabled=true`, aprovisiona casillero interno; si `false`, registra solicitud manual |
| Web Pública | `POST /api/v1/webhooks/cargotrack-account` | Callback CargoTrack | Recibe `status`, `tid`, `cod_control`, `box_number` y actualiza `Customer` internamente |
| Rastreo | `GET /api/v1/public/tracking/:code` | Público (`30 req/min`) | Rastreo marca blanca por `PJ-...`, `WR-...` o `carrierTracking` sin PII ni mención a CargoTrack |
| Caja | `POST /api/v1/cash-sessions/open` | `ADMIN`, `CAJERO` | Abre gavetas `NIO` y `USD` |
| Caja | `POST /api/v1/cash-sessions/:id/close` | `ADMIN`, `CAJERO` | Arqueo ciego + asiento automático diferencia |
| Cobros | `POST /api/v1/payments` | `ADMIN`, `CAJERO` | Cobro mixto (idempotente) + diferencial cambiario |
| Archivos | `GET /api/v1/uploads/:filename` | Autenticado (`JWT`) | Descarga privada de fotos POD y comprobantes |
| COD | `POST /api/v1/cod-settlements` *(Fase 2)* | `ADMIN`, `CAJERO`, `CONTADOR` | Liquidación COD formal a comercio cliente |
| Gastos | `POST /api/v1/expenses` | `ADMIN`, `CONTADOR`, `CAJERO` | Registra gasto operativo + adjunto + asiento |
| Moto | `POST /api/v1/delivery-runs` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Crea ruta y asigna paquetes a repartidor |
| Moto | `PATCH /api/v1/delivery-stops/:id/complete` | `ADMIN`, `REPARTIDOR` | Entrega en campo con GPS + foto + cobro (soporta cola offline) |
| Moto | `POST /api/v1/delivery-runs/:id/settle` | `ADMIN`, `CAJERO` | Liquidación efectivo ruta + comisión motomandado |
| Mandados | `POST /api/v1/errands` | `ADMIN`, `CAJERO` | Registra mandado no relacionado con paquetes |
| Mandados | `PATCH /api/v1/errands/:id/complete` | `ADMIN`, `CAJERO`, `REPARTIDOR` | Cierra mandado + GPS + asiento tarifa `4101.04` |
| RRHH | `POST /api/v1/hr/attendance` | Todos autenticados | Marca entrada/almuerzo/salida con GPS + Haversine (soporta offline) |
| RRHH | `GET /api/v1/hr/employees/:id/benefits-preview` | `ADMIN`, `CONTADOR` *(o propio)* | Calcula Vacaciones, 13vo, Art. 45, INSS e IR |
| RRHH | `POST /api/v1/hr/employee-ar/:id/settle` | `ADMIN`, `CONTADOR` | Liquida saldo `1103.02` por reposición en caja o acuerdo MITRAB |
| RRHH | `POST /api/v1/hr/leave-requests` | Todos autenticados *(aprobación `ADMIN`)* | Solicita y aprueba vacaciones/permisos |
| RRHH | `POST /api/v1/hr/payroll-runs` *(Fase 2)* | `ADMIN`, `CONTADOR` | Emisión automática de planilla MITRAB + boletas |
| Contabilidad | `POST /api/v1/journal-entries` | `ADMIN`, `CONTADOR` | Asiento manual validado |
| Contabilidad | `POST /api/v1/journal-entries/:id/reverse` | `ADMIN`, `CONTADOR` | Reversión inmutable |
| Reportes | `GET /api/v1/reports/*` | `ADMIN`, `CONTADOR` | `trial-balance`, `income-statement`, `balance-sheet`, `ar-aging`, `ap-aging` |
| Dashboards | `GET /api/v1/dashboard/cashier` | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | KPIs operativos en tiempo real |
| Dashboards | `GET /api/v1/dashboard/executive` | `ADMIN`, `CONTADOR` | Flujo de caja, ganancia neta, `AIR` vs `MAR` |
| WhatsApp | `GET` / `POST /api/v1/webhooks/whatsapp` | Meta Cloud API (`HMAC`) | Verificación webhook + estados `wamid` + `STOP` |

### 7.2 Esquemas de Validación Zod
```typescript
import { z } from 'zod';

export const CreateShipmentSchema = z.object({
  idempotencyKey: z.string().uuid(),
  customerId: z.string().cuid(),
  tariffId: z.string().cuid(),
  warehouseReceipt: z.string().trim().max(40).optional(),
  carrierTracking: z.string().trim().max(80).optional(),
  awbNumber: z.string().trim().max(40).optional(),
  weightLb: z.number().positive().max(5000), // Exacto, sin redondeos
  lengthIn: z.number().positive().optional(),
  widthIn: z.number().positive().optional(),
  heightIn: z.number().positive().optional(),
  isSpecialArticle: z.boolean().default(false),
  specialFeeAmount: z.number().min(0).default(0),
  applyTax: z.boolean().default(false), // Tarifa final por defecto; check opcional IVA 15%
  declaredValueUsd: z.number().min(0).default(0),
  codAmountNio: z.number().min(0).default(0),
  paymentMode: z.enum(['PREPAID', 'FREIGHT_COLLECT', 'CREDIT', 'COD']),
  description: z.string().min(3).max(300),
});

export const TransitionShipmentStatusSchema = z.object({
  toStatus: z.enum([
    'EN_BODEGA_MIAMI', 'EN_TRANSITO', 'EN_ADUANA',
    'EN_BODEGA_JINOTEGA', 'EN_RUTA_ENTREGA', 'ENTREGADO', 'DEVUELTO',
  ]),
  location: z.string().min(2).max(100),
  notes: z.string().max(300).optional(),
  warehouseReceipt: z.string().max(40).optional(),
  awbNumber: z.string().max(40).optional(),
  // Requerido cuando toStatus === 'ENTREGADO'
  deliveryRecord: z.object({
    channel: z.enum(['EN_CAJA_MOSTRADOR', 'MOTOMANDADO', 'ENCOMIENDA_DEPARTAMENTAL']),
    receivedByName: z.string().min(2).max(120),
    receivedByDocument: z.string().max(30).optional(),
    deliveryNotes: z.string().max(300).optional(),
    gpsLat: z.number().min(-90).max(90).optional(),
    gpsLng: z.number().min(-180).max(180).optional(),
    proofPhotoUrl: z.string().max(300).optional(),
  }).optional(),
});

export const CreatePaymentSchema = z.object({
  cashSessionId: z.string().cuid().optional(), // Opcional cuando todos los medios son transferencia/tarjeta
  customerId: z.string().cuid(),
  allocations: z.array(z.object({
    shipmentId: z.string().cuid(),
    amountBaseNio: z.number().positive(),
  })).min(1),
  tenders: z.array(z.object({
    method: z.enum(['CASH_NIO', 'CASH_USD', 'TRANSFER_NIO', 'TRANSFER_USD', 'CARD_POS', 'CHANGE_RETURN']),
    currency: z.enum(['NIO', 'USD']),
    amountOrig: z.number(),
    referenceCode: z.string().max(80).optional(),
  })).min(1),
});

export const AttendancePunchSchema = z.object({
  idempotencyKey: z.string().uuid(),
  type: z.enum(['CHECK_IN', 'LUNCH_OUT', 'LUNCH_IN', 'CHECK_OUT']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().positive().max(150),
  clientRecordedAt: z.string().datetime().optional(),
  isOfflineSync: z.boolean().default(false),
});

export const CreateErrandSchema = z.object({
  courierId: z.string().cuid(),
  type: z.enum(['COMPRA_ENCARGO', 'MENSAJERIA_LOCAL', 'TRAMITE_BANCARIO', 'DILIGENCIA_INTERNA']),
  requesterName: z.string().min(2).max(120),
  requesterPhone: z.string().max(20).optional(),
  pickupAddress: z.string().min(3).max(200),
  dropoffAddress: z.string().min(3).max(200),
  description: z.string().min(3).max(300),
  purchaseAdvanceNio: z.number().min(0).default(0),
  serviceFeeNio: z.number().min(0).default(0),
  isInternalCompany: z.boolean().default(false),
});

export const CreateExpenseSchema = z.object({
  cashSessionId: z.string().cuid().optional(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.string().min(2).max(80),
  expenseAcctCode: z.string().min(4).max(20),
  paymentAcctCode: z.string().min(4).max(20),
  description: z.string().min(3).max(300),
  currency: z.enum(['NIO', 'USD']),
  amountOriginal: z.number().positive(),
  receiptImageUrl: z.string().max(300).optional(),
});
```

---

## 8. Especificaciones DevOps, Docker, Nginx, Caddy y Respaldos

### 8.1 `backend/Dockerfile`
```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY prisma ./prisma
RUN mkdir -p /app/uploads && chown -R node:node /app
USER node
EXPOSE 4000
# Migraciones ejecutadas vía tarea puntual (`docker compose run --rm backend npx prisma migrate deploy`) para evitar picos de RAM en reinicios
CMD ["node", "dist/server.js"]
```

### 8.2 `frontend/Dockerfile` y `frontend/nginx.conf`
```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine AS runner
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
```
```nginx
server {
    listen 80;
    root /usr/share/nginx/html;
    index index.html;

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }
}
```

### 8.3 `Caddyfile` (Dominio Parametrizable vía `{$APP_DOMAIN}`)
```caddyfile
www.{$APP_DOMAIN} {
    redir https://{$APP_DOMAIN}{uri} 301
}

{$APP_DOMAIN} {
    encode zstd gzip

    request_body {
        max_size 15MB
    }

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }

    # Fotos POD y comprobantes se sirven exclusivamente bajo /api/v1/uploads/:file con JWT / URL firmada
    handle /api/* {
        reverse_proxy backend:4000
    }

    handle {
        reverse_proxy frontend:80
    }
}
```

### 8.4 `docker-compose.yml` (Con Límites Estrictos para 4 GB RAM)
```yaml
services:
  postgres:
    image: postgres:16-alpine
    container_name: erp_postgres
    restart: unless-stopped
    mem_limit: 1024m
    mem_reservation: 512m
    cpus: 0.75
    environment:
      POSTGRES_DB: ${POSTGRES_DB}
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    command:
      - "postgres"
      - "-c"
      - "shared_buffers=384MB"
      - "-c"
      - "effective_cache_size=1024MB"
      - "-c"
      - "work_mem=4MB"
      - "-c"
      - "maintenance_work_mem=64MB"
      - "-c"
      - "wal_buffers=16MB"
      - "-c"
      - "max_connections=40"
      - "-c"
      - "random_page_cost=1.1"
    volumes:
      - pg_data:/var/lib/postgresql/data
    networks:
      - internal_net
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 5
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

  backend:
    build: ./backend
    container_name: erp_backend
    restart: unless-stopped
    mem_limit: 640m
    mem_reservation: 256m
    cpus: 0.60
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      NODE_ENV: production
      PORT: 4000
      NODE_OPTIONS: "--max-old-space-size=448"
      DATABASE_URL: "postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?connection_limit=15&pool_timeout=20"
      JWT_SECRET: ${JWT_SECRET}
      CORS_ORIGIN: ${CORS_ORIGIN}
      PUBLIC_TRACKING_BASE_URL: ${PUBLIC_TRACKING_BASE_URL}
      WHATSAPP_ENABLED: ${WHATSAPP_ENABLED}
      META_GRAPH_VERSION: ${META_GRAPH_VERSION}
      META_PHONE_NUMBER_ID: ${META_PHONE_NUMBER_ID}
      META_WABA_ID: ${META_WABA_ID}
      META_ACCESS_TOKEN: ${META_ACCESS_TOKEN}
      META_APP_SECRET: ${META_APP_SECRET}
      META_WEBHOOK_VERIFY_TOKEN: ${META_WEBHOOK_VERIFY_TOKEN}
      CARGOTRACK_BASE_URL: ${CARGOTRACK_BASE_URL}
      CARGOTRACK_API_KEY: ${CARGOTRACK_API_KEY}
      CARGOTRACK_AGENT_ID: ${CARGOTRACK_AGENT_ID}
      CARGOTRACK_ACCOUNT_CONFIRM_URL: ${CARGOTRACK_ACCOUNT_CONFIRM_URL}
    volumes:
      - uploads_data:/app/uploads
    networks:
      - internal_net
      - edge_net
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

  frontend:
    build: ./frontend
    container_name: erp_frontend
    restart: unless-stopped
    mem_limit: 64m
    mem_reservation: 24m
    cpus: 0.20
    networks:
      - edge_net
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

  caddy:
    image: caddy:2.8-alpine
    container_name: erp_caddy
    restart: unless-stopped
    mem_limit: 128m
    mem_reservation: 64m
    cpus: 0.25
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - frontend
      - backend
    networks:
      - edge_net
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

volumes:
  pg_data:
  uploads_data:
  caddy_data:
  caddy_config:

networks:
  internal_net:
    driver: bridge
    internal: true
  edge_net:
    driver: bridge
```

### 8.5 Variables de Entorno Requeridas (`.env.example`)
```dotenv
APP_DOMAIN=nuevo-dominio.com
BRAND_NAME="Paquetes Jinotega"
CORS_ORIGIN=https://nuevo-dominio.com
PUBLIC_TRACKING_BASE_URL=https://nuevo-dominio.com/rastreo

POSTGRES_DB=paqueteria_erp
POSTGRES_USER=erp_app
POSTGRES_PASSWORD=CAMBIAR_PASSWORD_SEGURO

JWT_SECRET=CAMBIAR_JWT_SECRETO_64_CHARS
BASE_CURRENCY=NIO

WHATSAPP_ENABLED=true
META_GRAPH_VERSION=v21.0
META_PHONE_NUMBER_ID=
META_WABA_ID=
META_ACCESS_TOKEN=
META_APP_SECRET=
META_WEBHOOK_VERIFY_TOKEN=

# CargoTrack Miami Agency API (solo en servidor, jamás exponer en frontend)
CARGOTRACK_BASE_URL=https://gc.cargotrack.net/appl2.0/auto/api.asp
CARGOTRACK_API_KEY=
CARGOTRACK_AGENT_ID=
CARGOTRACK_ACCOUNT_CONFIRM_URL=https://nuevo-dominio.com/api/v1/webhooks/cargotrack-account
```

### 8.6 Script de Respaldo Automático Host Ubuntu (`/opt/scripts/backup_erp.sh`)
```bash
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/opt/backups/postgres"
UPLOADS_BACKUP_DIR="/opt/backups/uploads"
DATE_TAG="$(date +%F_%H%M)"
mkdir -p "$BACKUP_DIR" "$UPLOADS_BACKUP_DIR"

source /opt/paquetes-erp/.env

# Dump comprimido PostgreSQL (formato custom -Fc, nivel 6)
docker exec erp_postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6 \
  > "$BACKUP_DIR/erp_${DATE_TAG}.dump"

# Retener últimos 7 días diarios
find "$BACKUP_DIR" -name "erp_*.dump" -mtime +7 -delete

# Respaldo semanal de fotos/comprobantes los domingos
if [ "$(date +%u)" -eq 7 ]; then
  docker run --rm -v paquetes-erp_uploads_data:/data:ro -v "$UPLOADS_BACKUP_DIR":/backup alpine \
    tar -czf "/backup/uploads_${DATE_TAG}.tar.gz" -C /data .
  find "$UPLOADS_BACKUP_DIR" -name "uploads_*.tar.gz" -mtime +28 -delete
fi

# Sincronización off-site (Backblaze B2 / Cloudflare R2 configurado en rclone)
if command -v rclone >/dev/null 2>&1; then
  rclone sync /opt/backups remote_b2:paquetes-jinotega-backups --transfers 2
fi
```
Crontab recomendado: `30 2 * * * /opt/scripts/backup_erp.sh >> /var/log/erp_backup.log 2>&1`

---

## 9. Plan Secuencial Atómico de Implementación — Fase 1 (MVP Operativo) y Fase 2 (Automatización Extendida)

> **Estrategia de entrega aprobada (Paso 3):** **Fase 1** prioriza operatividad diaria completa en mostrador, bodega, motomandados (con contingencia offline), GPS/cálculos MITRAB y contabilidad bimoneda; **Fase 2** incorpora el importador masivo CSV/XLSX de CargoTrack, los submayores formales `CodSettlement` / `Payable` y la emisión automatizada de `PayrollRun`.

| ID | Fase | Módulo / Archivo Objetivo | Alcance Atómico Exacto |
| :--- | :--- | :--- | :--- |
| `T01` | `F1` | Monorepo + Docker base | Inicializar estructura `backend/`, `frontend/`, `docker-compose.yml`, `Caddyfile`, `.env.example` |
| `T02` | `F1` | `backend/prisma/schema.prisma` | Escribir esquema completo de enums y modelos (con `reconciliationStatus`, `isTaxable`, `idempotencyKey` y campos offline) |
| `T03` | `F1` | Migración SQL + Triggers | Generar migración inicial y añadir `CHECK` y `CONSTRAINT TRIGGER` de cuadre e inmutabilidad (`POSTED -> REVERSED`) |
| `T04` | `F1` | `backend/prisma/seed.ts` | Sembrar catálogo NIIF PYMES, sucursal Jinotega, tasa BCN `36.6243`, tarifas `AIR $6.50`/`MAR $2.50` (`isTaxable=false`), `PayrollConfig` MITRAB y usuarios por rol |
| `T05` | `F1` | `backend/src/utils/decimal.ts` | Helper aritmético `Decimal` sin errores de punto flotante (`ROUND_HALF_UP`) |
| `T06` | `F1` | `backend/src/middleware/auth.ts` | Middleware JWT `requireAuth` y `requireRole(...roles)` + `AuditLog` helper |
| `T07` | `F1` | `backend/src/routes/auth.routes.ts` | Login `bcrypt`, perfil actual `/me` y rate limiter |
| `T08` | `F1` | `backend/src/services/accounting.service.ts` | Motor `postJournalEntry` dentro de `prisma.$transaction`, auto-apertura `AccountingPeriod` y residuo `5301.02` |
| `T09` | `F1` | `backend/src/routes/exchangeRate.routes.ts` | CRUD tasas BCN / comercial y resolución Soft-Guard (`rateDate <= CURRENT_DATE` + `rateStaleAlert`) |
| `T10` | `F1` | `backend/src/services/pricing.service.ts` | Cotizador de peso exacto (`minWeight=0`, `roundUp=false`), tarifa final + check opcional `applyTax` 15% + artículos especiales |
| `T11` | `F1` | `backend/src/routes/shipment.routes.ts` | `POST /shipments` (idempotente), `GET /shipments`, `POST /shipments/:id/cancel` |
| `T12` | `F1` | `backend/src/routes/shipmentStatus.routes.ts` | Máquina de estados CargoTrack (`WR`/`AWB` manuales + cola `reconciliationStatus = PENDING_VALIDATION` + entrega obligatoria) |
| `T12B` | `F1` | `backend/src/routes/cargotrackImport.routes.ts` | Carga y validación CSV de entrada a bodega (conciliación WR, alertas de peso y alta en lote) |
| `T13` | `F1` | `backend/src/routes/cashSession.routes.ts` | Apertura y arqueo ciego de caja `NIO`/`USD` cargando faltantes a `1103.02` por empleado |
| `T14` | `F1` | `backend/src/routes/payment.routes.ts` | Cobros mixtos (`PaymentTender`), `cashSessionId` nullable para transferencias, vuelto y diferencial cambiario |
| `T14B` | `F2` | `backend/src/routes/codSettlement.routes.ts` | Submayor formal de liquidación COD (`CodSettlement`) a comercios |
| `T15` | `F1` | `backend/src/routes/expense.routes.ts` | Gastos operativos (`BusinessExpense`) y ruta autenticada `/api/v1/uploads/:filename` (máx `2 MB`) |
| `T15B` | `F2` | `backend/src/routes/payable.routes.ts` | Submayor de cuentas por pagar multi-vencimiento (`Payable`) |
| `T16` | `F1` | `backend/src/routes/courier.routes.ts` | `DeliveryRun`, `DeliveryStop` en campo (GPS + foto + sincronización idempotente offline) y liquidación de ruta |
| `T17` | `F1` | `backend/src/routes/errand.routes.ts` | `GeneralErrand` (compras, mensajería, trámites, interno) separando fondo tercero `2103.02`, reclasificación `1103.02` e ingreso `4101.04` |
| `T18` | `F1` | `backend/src/services/mitrab.service.ts` | Motor matemático puro: Vacaciones `2.5d/mes`, 13vo `8.33%`, Art. 45 tope 5 meses, INSS `7%`/`21.5%`, INATEC `2%`, IR DGI |
| `T19` | `F1` | `backend/src/routes/hr.routes.ts` | Asistencia GPS + Haversine (online/offline), `LeaveRequest`, `benefits-preview` y liquidación manual `1103.02` |
| `T19B` | `F2` | `backend/src/routes/payrollRun.routes.ts` | Emisión automatizada de `PayrollRun` + boletas mensuales |
| `T20` | `backend/src/routes/reports.routes.ts` | Balanza de Comprobación, PyG, Balance General, Libro Diario, Antigüedad `CxC`/`CxP`, Dashboard Cajero y Dashboard Ejecutivo |
| `T21` | `backend/src/services/whatsapp.worker.ts` | Worker PostgreSQL `SKIP LOCKED` hacia Meta Cloud API `v21.0+` con backoff exponencial |
| `T22` | `backend/src/routes/whatsappWebhook.routes.ts` | `GET`/`POST /webhooks/whatsapp` con HMAC `X-Hub-Signature-256`, jerarquía `wamid` y opt-out `STOP` |
| `T23` | `backend/src/routes/publicTracking.routes.ts` | `GET /public/tracking/:code` por guía `PJ`, `WR` o `carrierTracking` sin PII + rate limit |
| `T24` | `frontend/` Base Visual & Auth | Configuración Tailwind v4 (`#00314A`, `#F46C38`, `Bebas Neue`, `Poppins`, `JetBrains Mono`), login y router RBAC |
| `T25` | Frontend Cajero + Bodega | Dashboard Cajero, creación de guías, transición de estados CargoTrack, entrega en mostrador y modal Cobro Mixto |
| `T26` | Frontend Impresión 80mm / Carta | Generador SVG `Code128` + `QR` local y hojas `@media print` 80 mm y Carta sin Puppeteer |
| `T27` | Frontend Motomandados & Mandados | Panel móvil aislado para `REPARTIDOR` (paquetes + mandados + compresor `<canvas>` + GPS) y liquidación en caja |
| `T28` | Frontend RRHH MITRAB & GPS | Marcación automática `navigator.geolocation`, semáforo geocerca, tabla prestaciones y emisión planilla |
| `T29` | Frontend Gastos & Informe Gerencial | Registro gastos, flujo de caja, ganancia neta, `AIR` vs `MAR`, PyG, Balance y Libro Diario |
| `T30` | Frontend Web Pública & Rastreo | Landing comercial clon funcional multi-dominio (`/`, calculadora exacta, casillero Miami, artículos especiales/prohibidos, solicitud de casillero regulada por `autoLockerEnabled`, `/rastreo` 100% marca blanca) |
| `T31` | Pruebas Integración Backend | Scripts de verificación de cuadre contable, RBAC 403, cálculo exacto MITRAB, parser XML CargoTrack y firma Meta HMAC |
| `T32` | Endurecimiento VPS Hostinger | Creación de Swap `2G`, configuración firewall UFW (`22, 80, 443`), instalación Docker |
| `T33` | Despliegue & SSL Dominio Nuevo | `docker compose up -d --build`, DNS A/AAAA apuntando al VPS para `${APP_DOMAIN}` y verificación HTTPS Caddy |
| `T34` | Cron Respaldos & Prueba Restauración | Instalación `backup_erp.sh` + `rclone` y prueba de restauración verificando `SUM(debitBase) = SUM(creditBase)` |

---

## 10. Criterios de Aceptación para Paso a Producción

1. **Integridad Contable:** 100% de operaciones monetarias generan asientos cuadrados (`Debe = Haber` en `NIO`) verificados por trigger SQL; ningún usuario puede modificar ni borrar un asiento posteado.
2. **Aislamiento por Rol:** Pruebas automatizadas verificando que `CAJERO`, `OPERADOR_BODEGA` y `REPARTIDOR` reciben HTTP `403 Forbidden` al consultar rutas financieras, contables o de planilla global.
3. **Reglas Comerciales y Laborales Verificadas:** Cobro exacto sin redondeos/mínimos (`1.45 lb * $6.50 = $9.43`), trazabilidad de entrega obligatoria inclusive en `PREPAID`, separación contable `2103.02`/`4101.04` en mandados, y cálculos Ley 185 / DGI exactos.
4. **Estabilidad en VPS 4 GB RAM:** Stack completo corriendo bajo `docker compose up -d` consumiendo `< 2 GB` en operación normal, SSL activo en `https://${APP_DOMAIN}/`, webhook Meta validando `X-Hub-Signature-256`, puente CargoTrack XML operativo en backoffice y respaldo `pg_dump` restaurado exitosamente.

---

## 11. Integración Interna CargoTrack Miami y Sitio Web Público (100% Marca Blanca)

### 11.1 Integración Interna del API CargoTrack (`gc.cargotrack.net/appl2.0/auto/api.asp`)
**Regla de Confidencialidad Operativa:** CargoTrack es **herramienta exclusivamente interna** de bodega y backoffice. El cliente final **nunca** visualiza el nombre *CargoTrack*, enlaces a `gc.cargotrack.net`, ni IDs internos de agencia en la web pública, `/rastreo`, etiquetas 80 mm/Carta o mensajes WhatsApp.

- **Viabilidad:** Endpoint productivo `https://gc.cargotrack.net/appl2.0/auto/api.asp` validado con respuesta `HTTP/2 200` sobre TLS (`HTTPS`) y XML parseado en backend con `fast-xml-parser`.
- **Seguridad:** `CARGOTRACK_API_KEY` reside **únicamente en `.env` del backend** (jamás en frontend ni en Git).
- **Módulo de Casillero Web (`SystemSetting.autoLockerEnabled` — Propuesto a Validar con Gerencia):**
  - **Estado inicial (`false`):** El formulario público registra la solicitud del cliente para validación y asignación manual por sucursal Jinotega, sin disparar `account_create` automáticamente.
  - **Activación desde Panel `ADMIN` (`true`):** Al habilitarlo en `PATCH /api/v1/admin/settings`, el backend ejecuta `api_action=account_create` contra CargoTrack y recibe `cod_control` y `box_number` por callback (`POST /api/v1/webhooks/cargotrack-account`), mostrando al cliente únicamente su número de casillero bajo marca propia.
  - **Vinculación en cascada de paquetes (`API Shipments` + `API Tracking`):** Al consultar embarques XML (`api_action=shipment`) y eventos (`api_action=track`), el sistema cruza por `box_number`/`cod_control`, tracking de tienda (`TBA...`/`1Z...`) y nombre del consignatario; paquetes sin casillero identificado ingresan a la cola *Soft-Guard* (`PENDING_VALIDATION`) para asociación manual sin bloquear entrega.
- **Mapeo Oficial de Códigos CargoTrack (Uso Interno Backend):**
  | Código `<code>` | Etiqueta Interna Agencia | Descripción Agencia | Estado Homologado ERP (`ShipmentStatus`) |
  | :---: | :--- | :--- | :--- |
  | `1` | `Pre-alerta` | `Prealerta Recibido` | `REGISTRADO` |
  | `4` | `Recibido` | `Recibido` | `EN_BODEGA_MIAMI` |
  | `15` | `En país de destino` | `Llegó al País de Destino` | `EN_ADUANA` *(cola física para pesaje en bodega Jinotega)* |
  | `18` | `Entregado` | `Entregado en Oficina` | `ENTREGADO` *(registra `<pod>` si proviene de bodega Miami)* |
  | Otros intermedios | *(Según catálogo)* | Se guarda `<description>` en `ShipmentEvent` | Mantiene etapa actual sin bloquear flujo local (*Soft-Guard*) |

### 11.2 Sitio Web Comercial Público en Dominio Nuevo (`APP_DOMAIN`)
El frontend público opera desacoplado de `/erp/*` bajo identidad visual unificada (`#00314A`, `#F46C38`, `Bebas Neue`, `Poppins`, `JetBrains Mono`) y parametrizado vía `APP_DOMAIN` / `BRAND_NAME`:
- **`/` (Landing Comercial):** Hero de peso exacto, calculadora `AIR ($6.50/lb)` vs `MAR ($2.50/lb)` con check opcional de IVA 15%, guía de 3 pasos del casillero Miami (`8206 NW 30TH Terrace, Miami, FL 33122`), artículos especiales y prohibidos, y datos de sucursal Jinotega (`3ra Avenida Noreste`, WhatsApp `+505 5862 1714`).
- **`/rastreo` (Rastreo Público Marca Blanca, Cero PII):** Buscador por Guía interna `PJ-...`, Recibo de Bodega Miami (`WR`) o Tracking de tienda con stepper de 6 etapas, sin menciones ni enlaces externos a CargoTrack.
- **`/registro-casillero` (Controlado por `ADMIN`):** Opera en modo **Solicitud a Validar** por defecto (`autoLockerEnabled=false`) o **Asignación Automática** (`autoLockerEnabled=true`) tras validación con gerencia de paquetes.

---

## 12. Resumen Ejecutivo Final EGM & Handoff para el Agente Desarrollador

1. **Decisiones de Diseño Bloqueadas (Paso 3 + Paso 4):**
   - **Confidencialidad Marca Blanca:** CargoTrack permanece 100% invisible para el cliente final; toda interfaz pública usa exclusivamente marca propia (`APP_DOMAIN` / `BRAND_NAME`).
   - **Casillero Automático (`autoLockerEnabled`):** Queda **propuesto a validar con gerencia** (`false` por defecto) y expuesto como módulo activable en vivo desde el **Panel Administrador**.
   - **IVA 15% (`Tariff.isTaxable`):** Las tarifas `$6.50/lb` (`AIR`) y `$2.50/lb` (`MAR`) son **tarifas finales por defecto (`isTaxable = false`)**, con checkbox opcional (`applyTax = false`) en mostrador/admin.
   - **Arquitectura Soft-Guard (cero bloqueos `422` innecesarios):**
     - *Tasa BCN / Comercial:* Usa la última tasa vigente (`rateDate <= CURRENT_DATE`, base BCN `36.6243`) con `rateStaleAlert: true` si no se registró hoy.
     - *Conciliación origen desacoplada:* La ausencia o demora de `WR`/`AWB` marca `reconciliationStatus = PENDING_VALIDATION` en auditoría sin detener pesaje, cobro ni entrega.
     - *Períodos contables y transferencias:* Auto-apertura de `AccountingPeriod` `YYYY-MM` al postear si no existe; `Payment.cashSessionId` nullable para transferencias bancarias sin gaveta abierta.
   - **Arqueos y Cuentas por Cobrar a Empleados (`1103.02`):** Todo faltante de arqueo ciego o anticipo no rendido carga automáticamente al auxiliar `1103.02` del trabajador y se liquida manualmente (`ADMIN`/`CONTADOR`) vía reposición en caja o acuerdo salarial MITRAB.
   - **Contingencia Offline en Campo:** Entregas (`DeliveryStop`) y marcaciones GPS (`AttendanceRecord`) usan cola local IndexedDB (`idempotencyKey`, `clientRecordedAt`, `isOfflineSync`) tolerante a expiración de JWT y foto comprimida en `<canvas>` (`<= 900px`, `< 150 KB`) servida bajo `/api/v1/uploads/:filename` autenticado.
   - **Inmutabilidad Contable:** Trigger PostgreSQL bloquea `DELETE` y cualquier `UPDATE` en `JournalEntry` excepto transición auditada `POSTED -> REVERSED` con `reversedByEntry`.
   - **Reglas Operativas Validadas (Registro, Entrega, Notificación y Comprobantes):** Deduplicación no destructiva de clientes por WhatsApp E.164 (`505XXXXXXXX`); bloqueo de mezcla de clientes distintos en lotes de caja; retiro autorizado a Crédito (`CREDIT` en `CxC 1103.01`) sin pago en efectivo obligatorio; separación estricta entre cobro en calle (`CASH_NIO`/`CASH_USD`/`TRANSFER_NIO`) e intento fallido con retorno a bodega en motomandados; consolidación en **1 solo mensaje WhatsApp por hito/cliente** exclusivamente en los 4 hitos (`EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO`) incluyendo tracking tienda, desglose `USD`/`NIO`, receptor y enlace de comprobante digital; y **Comprobante Digital / Factura Carta PDF** con barra de progreso e historial de pagos mixtos calculados en moneda base `NIO` (2 decimales exactos).
2. **Orden Recomendado de Ejecución para el Agente Desarrollador:**
   - **Fase 1 (`T01`–`T34` + `T12B`, MVP Operativo + Validación CSV Bodega + Web Pública Marca Blanca + Backoffice CargoTrack):** Base Docker/VPS (4 GB RAM, `postgres:1024M`, `backend:640M`), esquema Prisma + triggers SQL, seed NIIF/MITRAB, motor contable `postJournalEntry`, servicios internos CargoTrack XML (`fast-xml-parser`) + toggle `autoLockerEnabled`, validador/importador CSV de entrada a bodega (`T12B`), endpoints operativos RBAC, worker WhatsApp Meta `SKIP LOCKED` consolidado, frontend ERP + impresión `@media print` 80 mm/Comprobante Digital Carta PDF + web pública multi-dominio.
   - **Fase 2 (`T14B`, `T15B`, `T19B`):** Submayores formales `CodSettlement`/`Payable` y contabilización mensual masiva `PayrollRun`.
3. **Configuración del Agente en OpenCode (`obra/superpowers`):**
   - Consultar [`AGENTS.md`](./AGENTS.md) en la raíz del repositorio para la instalación del plugin `superpowers@git+https://github.com/obra/superpowers.git` en `opencode.json` (V1/V2), activación de skills (`brainstorming`, `writing-plans`, `test-driven-development`, `executing-plans`, `verification-before-completion`) y reglas de desarrollo obligatorias.
