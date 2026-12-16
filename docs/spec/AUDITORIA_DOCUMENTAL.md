> Documento base heredado. Ante conflicto, aplica HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md ?3 y ?7.

# AUDITORÍA INTEGRAL DE DOCUMENTACIÓN MARKDOWN (`AUDITORIA_DOCUMENTAL.md`)
## Proyecto: Paquetes Jinotega — Sistema Integral de Paquetería, Motomandados, RRHH y Contabilidad Bimoneda

> **Modalidad de ejecución:** Diagnóstico estricto de solo lectura sobre la documentación Markdown del repositorio (sin modificar archivos originales ni código fuente).  
> **Fecha de auditoría:** 27 de noviembre de 2026  
> **Archivos `.md` examinados:** 4 archivos totales (3 en raíz + 1 artefacto en `.aistudio/`).

---

## 1. Resumen Ejecutivo

La documentación de **Paquetes Jinotega** presenta una base arquitectónica, funcional y de negocio notablemente avanzada para un ERP de courier USA–Nicaragua (reglas de peso exacto, contabilidad bimoneda NIIF PYMES con triggers SQL de inmutabilidad, control de caja ciego, motomandados con contingencia offline, conciliación desacoplada y marca blanca). Sin embargo, la auditoría multidisciplinaria detectó **brechas críticas de consistencia entre el diseño en prosa, el esquema `prisma/schema.prisma`, los contratos API/Zod y la normativa laboral/fiscal nicaragüense** que impedirían a un agente de IA (OpenCode + `obra/superpowers`) implementar el sistema de producción sin improvisar decisiones de alto riesgo.

En particular, existen **7 hallazgos CRÍTICOS** y **13 hallazgos ALTOS** que comprometen la integridad operativa y financiera si se inicia la construcción del backend tal como está escrito:
1. Ausencia total en `prisma/schema.prisma` de modelos clave ya exigidos por la API y las reglas de negocio (`EmployeeReceivable` para `1103.02` y `DeliveryReceipt` / comprobantes consolidados `REC-LOTE-...` / `REC-RUTA-...` para entregas `PREPAID`, `CREDIT` y `Motomandado`).
2. Campos faltantes en `DeliveryRun` y `DeliveryStop` (`collectionMethod`, `collectedTransferNio`, `settledInCashSession`) que rompen la separación entre efectivo físico en calle y transferencias bancarias al liquidar caja.
3. Webhook sin autenticación ni firma en `POST /api/v1/webhooks/cargotrack-account` y ausencia de esquema/endpoints para `batch-deliver`, `FAILED_ATTEMPT`, `Manifest` CRUD y `/api/v1/public/receipts/:token`.
4. Contradicción directa entre la regla de GPS (`accuracyMeters > 150` permitido con alerta) y el esquema Zod (`max(150)` que rechaza el registro).
5. Errores matemáticos y vacíos normativos en el motor laboral MITRAB/DGI (Art. 45 suma `90 + 40 = 130` días pero fija tope en `150`; cálculo de IR sobre comisiones variables sin método de proyección DGI; omisión de techo cotizable INSS y salario mínimo).
6. Falta de tratamiento contable para traslados/depósitos de Caja a Banco (`1101 -> 1102`), comisiones de `CARD_POS`, notas de crédito/anulaciones pagadas y conciliación de pagos de `Payable` (`CxP`).
7. Desalineación entre `AGENTS.md` y el estado real del repositorio actual (prototipo SPA en `/src` y `.env.example` mínimo vs monorepo `backend/` + `frontend/` esperado en `T01`–`T34`), además de tabla de tareas `T24`–`T34` con columnas Markdown malformadas.

**Dictamen Global:** **`APTO CON OBSERVACIONES`** *(puede iniciarse únicamente la corrección documental y el scaffolding base `T01`, pero los módulos de BD/Prisma, Caja/Pagos, Motomandados, RRHH MITRAB y Webhooks deben esperar la resolución previa de los hallazgos CRÍTICOS y ALTOS listados en este informe).*

---

## 2. Inventario Documental

| # | Ruta del Archivo | Líneas | Función en el Proyecto | Estado de Lectura y Vigencia |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` | 1,724 | Documento maestro técnico: identidad visual, presupuesto VPS 4 GB, RBAC, reglas de negocio, catálogo NIIF, `schema.prisma`, triggers SQL, endpoints REST, Zod, Docker/Caddy, CargoTrack XML y plan `T01`–`T34` / Fase 2. | Leído completo. Fuente principal; presenta desfaces internos entre prosa, Prisma y Zod. |
| 2 | `/AGENTS.md` | 137 | Guía operativa para agentes de IA en **OpenCode + `obra/superpowers`**: instalación de plugin en `opencode.json`, flujo TDD/worktrees, reglas no negociables y orden de fases. | Leído completo. Tiene 1 contradicción interna de fases (l. 59 vs l. 133–136) y no aclara qué hacer con el prototipo `/src`. |
| 3 | `/PROPUESTA_PAQUETES_JINOTEGA.md` | 90 | Resumen ejecutivo y propuesta comercial/funcional inicial para gerencia (`paquetes.shop`). | Leído completo. Desactualizado respecto a 4 hitos WhatsApp, IVA opcional, entrega por lote y `autoLockerEnabled`. |
| 4 | `/.aistudio/artifacts/brain/3575f350-4647-408c-bc9c-75085b3dacd1/implementation_plan.md` | 125 | Artefacto histórico de planificación de la iteración de ajuste de flujos (upsert, mono-cliente, motomandado, 4 hitos WhatsApp). | Leído completo. Artefacto de trabajo previo; sus nombres temporales (`collectedInFieldNio`) difieren de los finales. |

**Nota de verificación del repositorio:** No existen archivos `.md` adicionales en subdirectorios de código ni de configuración. Tampoco existen aún en el repositorio las carpetas `backend/`, `frontend/`, `docker-compose.yml` ni `Caddyfile` descritas en `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`; el workspace actual aloja el prototipo interactivo Vite/React en `/src`, `package.json` y `.env.example` (con solo `GEMINI_API_KEY` y `APP_URL`).

---

## 3. Estado General del Proyecto

| Dimensión | Estado Actual | Diagnóstico |
| :--- | :--- | :--- |
| Documentación funcional de reglas comerciales clave | Sólida en intención, fragmentada en detalle | Peso exacto, IVA opcional, mono-cliente, retiro `CREDIT`, 4 hitos WhatsApp y marca blanca están bien definidos en prosa, pero `PROPUESTA_PAQUETES_JINOTEGA.md` quedó desfasada. |
| Especificación de Datos (`Prisma` + SQL) | Incompleta respecto a la API y UI | Faltan modelos y columnas críticos (`EmployeeReceivable`, comprobantes `REC-LOTE`/`REC-RUTA`, métodos de cobro en ruta, estados de `Manifest`, ubicaciones de bodega). |
| Contratos API & Zod | Parcialmente cubiertos | Faltan esquemas Zod para ~50% de los endpoints listados y falta autenticación en el webhook de CargoTrack. |
| Contabilidad NIIF PYMES y Tesorería | Buena base de partida doble, brechas operativas | Faltan asientos de depósito Caja→Banco, comisiones `CARD_POS`, anulaciones pagadas y pago de `Payable`. |
| Normativa Laboral/Fiscal Nicaragua (MITRAB/DGI) | Requiere validación y corrección | Error aritmético en Art. 45 (`130` vs `150` días), IR de comisiones variables sin regla de proyección, omisión de techo INSS y salario mínimo. |
| Preparación para OpenCode (`obra/superpowers`) | Alta estructura metodológica, riesgo de desvíos | Sin `MATRIZ_TRAZABILIDAD.md` corregida y sin criterios de aceptación verificables por tarea (`T01`–`T34`), el agente IA tendrá que asumir esquemas faltantes. |

---

## 4. Hallazgos por Prioridad

### Prioridad CRÍTICA (8 hallazgos)

#### `AUD-001` — Ausencia del modelo `EmployeeReceivable` en `prisma/schema.prisma`
- **Categoría:** Integridad de Datos / Contabilidad / RRHH
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 (l. 328–1101) vs §4.2 (l. 146), §4.3.3 (l. 160), §7.1 (l. 1217) y §12 (l. 1715)
- **Descripción del problema:** El sistema requiere registrar faltantes de arqueo ciego y anticipos no rendidos de motomandados como cuentas por cobrar por empleado (`1103.02`), liquidables manualmente mediante `POST /api/v1/hr/employee-ar/:id/settle` (por reposición en caja o acuerdo MITRAB). Sin embargo, no existe el modelo `EmployeeReceivable` en `prisma/schema.prisma` (ni campos para relacionarlo con `CashRegisterSession`, `GeneralErrand`, `JournalEntry` o estado `OPEN`/`SETTLED`).
- **Evidencia textual:** Línea 1217: `POST /api/v1/hr/employee-ar/:id/settle | ADMIN, CONTADOR | Liquida saldo 1103.02 por reposición en caja o acuerdo MITRAB`. En §6 solo existe `employeeId String?` en `JournalLine` (l. 1065).
- **Consecuencia potencial:** El endpoint `T19` no tiene tabla para consultar ni actualizar el estado del adeudo; riesgo de doble cobro o pérdida de trazabilidad legal de descuentos salariales MITRAB.
- **Recomendación:** Definir el modelo `EmployeeReceivable` en §6 con `id`, `employeeId`, `branchId`, `sourceType` (`CASH_SHORTAGE | ERRAND_ADVANCE | OTHER`), `cashSessionId?`, `errandId?`, `amountNio`, `status` (`OPEN | SETTLED`), `settledMethod?`, `originJournalEntryId`, `settlementJournalEntryId?` y `createdAt`/`settledAt`.
- **Prioridad:** **CRÍTICA**

#### `AUD-002` — Ausencia de modelo de Comprobante / Factura Consolidada (`Receipt` / `DeliveryBatch`) en Prisma y de endpoint público `/recibo/:token`
- **Categoría:** Integridad de Datos / Facturación / Entregas por Lote
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.1.8 (l. 131–133), §4.6.1 (l. 224), §4.6.2 (l. 233), §6 (l. 672–695, 751–767) y §7.1 (l. 1187–1225)
- **Descripción del problema:** La especificación ordena emitir una única factura/comprobante consolidado (`REC-LOTE-...` / `REC-RUTA-...`) para entregas múltiples en Caja o Motomandado y enviar un enlace firmado `https://${APP_DOMAIN}/recibo/:token` por WhatsApp. No obstante: (a) en Prisma solo `Payment.receiptNumber` existe, por lo que las entregas `PREPAID`, `CREDIT` (retiro sin efectivo) o `Motomandado` antes de liquidación no tienen tabla ni columna donde persistir su `receiptRef` ni `token`; (b) no existe endpoint público `GET /api/v1/public/receipts/:token` en §7.1 ni ruta en `T30`.
- **Evidencia textual:** Línea 132: `...se emite un solo registro de entrega (POST /api/v1/shipments/batch-deliver), una única factura / comprobante consolidado (REC-LOTE-...)`. Línea 224: `...y enlace firmado https://${APP_DOMAIN}/recibo/:token`.
- **Consecuencia potencial:** Todos los enlaces `/recibo/:token` enviados por WhatsApp devolverán error 404; las reimpresiones consolidadas de entregas `CREDIT` o `PREPAID` perderán la agrupación del lote en base de datos.
- **Recomendación:** Agregar un modelo `DeliveryReceipt` (`id`, `receiptNumber` único `REC-...`, `publicToken` único firmado, `channel`, `customerId`, `receivedByName`, `receivedByDoc`, `deliveredById`, `deliveredAt`, relación `shipments[]`) y el endpoint `GET /api/v1/public/receipts/:token` con rate limit y sin PII sensible.
- **Prioridad:** **CRÍTICA**

#### `AUD-003` — `DeliveryRun` y `DeliveryStop` en Prisma carecen de `collectionMethod`, `collectedTransferNio` y control de liquidación real
- **Categoría:** Integridad Financiera / Logística Motomandados
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.3.1 (l. 153) vs §6 (l. 840–881)
- **Descripción del problema:** La regla operativa §4.3.1 exige que el motomandado registre el método de cobro en calle (`CASH_NIO`, `CASH_USD`, `TRANSFER_NIO`, `PREPAID_OR_CREDIT`) y que los cobros queden pendientes de liquidación (`settledInCashSession = false`) para separar transferencias bancarias (`1102.01`) del efectivo físico que entra a gaveta (`1101.01`/`1101.02`). Sin embargo, el esquema Prisma `DeliveryStop` solo declara `collectedNio` y `collectedUsd`, y `DeliveryRun` solo `collectedCashNio` y `collectedCashUsd`, omitiendo `collectionMethod`, `collectedTransferNio` y `settledInCashSession`.
- **Evidencia textual:** Línea 153: `indicando método real de cobro (CASH_NIO, CASH_USD, TRANSFER_NIO o PREPAID_OR_CREDIT)... settledInCashSession = false... para no descuadrar la gaveta ni confundir transferencias bancarias con efectivo físico.` Línea 869–870: `collectedNio Decimal`, `collectedUsd Decimal`.
- **Consecuencia potencial:** El backend de `T16` no podrá distinguir si `collectedNio` fue efectivo o transferencia bancaria, provocando falsos sobrantes/faltantes en el arqueo ciego del cajero o duplicación contable en caja y bancos.
- **Recomendación:** Añadir enum `FieldCollectionMethod` y agregar a `DeliveryStop` las columnas `collectionMethod`, `collectedTransferNio`, `transferReference`, `settledInCashSession` y `deliveryReceiptId`; y a `DeliveryRun` la columna `collectedTransferNio`.
- **Prioridad:** **CRÍTICA**

#### `AUD-004` — Webhook `POST /api/v1/webhooks/cargotrack-account` sin autenticación ni verificación de firma
- **Categoría:** Seguridad / Integridad de Datos
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §7.1 (l. 1202) y §8.5 (l. 1583)
- **Descripción del problema:** El endpoint público que recibe `status`, `tid`, `cod_control` y `box_number` desde CargoTrack para asignar casilleros en `Customer` no define secreto compartido, token Bearer, firma HMAC ni validación de origen (mientras que el webhook de Meta WhatsApp sí exige `X-Hub-Signature-256`).
- **Evidencia textual:** Línea 1202: `Web Pública | POST /api/v1/webhooks/cargotrack-account | Callback CargoTrack | Recibe status, tid, cod_control, box_number y actualiza Customer internamente`.
- **Consecuencia potencial:** Un atacante externo puede inyectar solicitudes POST falsas para sobrescribir o secuestrar `cargotrackBoxNumber` y `cargotrackControlCode` de clientes reales.
- **Recomendación:** Exigir token secreto en header o query firmado (`CARGOTRACK_WEBHOOK_SECRET` en `.env`), validación de IP de origen si aplica, correlación estricta con un `tid` pendiente generado por el backend (`LockerProvisionRequest`) y registro en `AuditLog`.
- **Prioridad:** **CRÍTICA**

#### `AUD-005` — Contradicción bloqueante en tolerancia de redondeo cambiario (`±0.01 NIO` vs `<= C$ 0.05`) y falta de idempotencia en `CreatePaymentSchema`
- **Categoría:** Integridad Financiera / Contratos Zod
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` y `AGENTS.md`
- **Sección o línea:** `REQUERIMIENTOS` §4.5 (l. 207) vs §4.6.1 (l. 225) y §7.2 (l. 1272–1285); `AGENTS.md` §3.2 (l. 97)
- **Descripción del problema:** (1) La sección §4.5 indica tolerancia automática de ajuste cambiario hacia `5301.02` de `±0.01 NIO`, mientras §4.6.1 y `AGENTS.md` establecen `<= C$ 0.05`. En lotes multi-paquete con conversión USD→NIO, la suma de líneas puede variar entre `0.02` y `0.04 NIO`; si el backend aplica `0.01 NIO`, rechazará pagos válidos. (2) En §3.3.3 (l. 83) `idempotencyKey` es obligatorio en `POST /api/v1/payments`, pero `CreatePaymentSchema` (§7.2 l. 1272–1285) lo omite por completo.
- **Evidencia textual:** Línea 207: `Residuos de conversión cambiaria de ±0.01 NIO se balancean automáticamente contra 5301.02`. Línea 225: `tolerancia de ajuste cambiario <= C$ 0.05 hacia cuenta 5301.02`.
- **Consecuencia potencial:** Rechazo de transacciones mixtas multi-guía en caja por diferencia de `C$ 0.02–0.05` y riesgo de cobros duplicados ante reintentos de red en caja.
- **Recomendación:** Unificar el umbral máximo de ajuste automático en `<= C$ 0.05` (rechazando diferencias mayores) y agregar `idempotencyKey: z.string().uuid()` a `CreatePaymentSchema`, además de `.refine()` para exigir `cashSessionId` cuando exista efectivo físico.
- **Prioridad:** **CRÍTICA**

#### `AUD-006` — Error matemático en fórmula de Indemnización Art. 45 (MITRAB) y vacío de cálculo IR sobre comisiones variables
- **Categoría:** Normativa Nicaragua (Ley 185 / Ley 822) / Nómina
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.4.2 (l. 181–201), §5.1 punto 7 (l. 316) y §6 `PayrollItem` (l. 1005–1022)
- **Descripción del problema:**
  1. En Art. 45 (l. 182–185), el documento escribe: `Primeros 3 años: 90 días máx. por tramo 1. Años 4 y 5: 40 días máx. por tramo 2. Tope Legal Absoluto: Máximo 5 meses (150 días)`. Pero `90 + 40 = 130 días` (no 150); el tramo de `20 días/año` continúa en el año 6 (`90 + 60 = 150 días`).
  2. La matriz contable §5.1 (l. 316) provisiona `Art. 45` plano al `8.33%` mensual, lo cual sobre-provisiona a partir del año 4 (`20/360 = 5.56%`) y después del año 6 (`0%` sobre tope de 5 meses).
  3. El cálculo de IR (l. 192) proyecta `(salarioMensual - inssLaboralMensual) * 12`, ignorando `commissionsNio` (`PayrollItem` l. 1012), horas extras, techo máximo cotizable INSS y diferencias entre despido injustificado vs renuncia/despido Art. 48.
- **Evidencia textual:** Líneas 182–185: `Primeros 3 años... (90 días máx. por tramo 1). Años 4 y 5: 20 días de salario por cada año adicional (40 días máx. por tramo 2)... Tope Legal Absoluto: Máximo 5 meses (150 días)`.
- **Consecuencia potencial:** Pasivos laborales mal provisionados en Balance General, liquidaciones laborales erróneas ante el MITRAB y retenciones de IR/INSS incorrectas ante la DGI/INSS.
- **Recomendación:** Corregir el tramo 2 de Art. 45 a *"A partir del año 4 hasta alcanzar tope de 150 días (año 6): 20 días por año adicional"*, documentar la base legal de proyección IR para ingresos ocasionales/comisiones (Art. 25 Reglamento LCT), incorporar parámetro de techo INSS y validar todas las tasas con un Contador Público Autorizado en Nicaragua antes de implementar `T18`.
- **Prioridad:** **CRÍTICA**

#### `AUD-007` — Falta de validación contable y cierre de tesorería para Depósitos Caja→Banco, Comisiones POS (`CARD_POS`) y Anulaciones con reembolso
- **Categoría:** Contabilidad / Control Interno de Caja
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.1.5 (l. 119), §4.2 (l. 144), §5 (l. 243–278) y §5.1 (l. 280–322)
- **Descripción del problema:** El catálogo de cuentas y las matrices contables omiten 3 operaciones reales obligatorias de caja:
  1. **Depósito/Traslado de efectivo de Gaveta (`1101.01`/`1101.02`) a Banco (`1102.01`/`1102.02`):** Sin esta operación, el efectivo depositado al banco sigue sumando eternamente en el saldo esperado de caja.
  2. **Pagos con tarjeta (`CARD_POS`):** No existe cuenta puente por liquidar de adquirente ni gasto de comisión POS ni retención bancaria; acreditar bruto a `1102.01` descuadra la conciliación bancaria.
  3. **Anulación (`ANULADO`) o devolución (`DEVUELTO`) de guías ya pagadas:** Solo dice *"contra-asiento si aplica"* sin definir si se devuelve efectivo de gaveta o queda saldo a favor del cliente.
- **Evidencia textual:** Línea 119: `DEVUELTO | ANULADO (requiere motivo + contra-asiento si aplica)`. Línea 402: `CARD_POS` en `TenderMethod`.
- **Consecuencia potencial:** Descuadres permanentes entre gaveta física, conciliación bancaria y auxiliares contables.
- **Recomendación:** Añadir operaciones y matrices contables para `Traslado Caja -> Banco`, `Liquidación POS con comisión bancaria` (cuenta `1103.03 POS por Liquidar` + gasto `5201.07 Comisiones Bancarias/POS`), y procedimiento explícito de reembolso o nota de crédito por anulación.
- **Prioridad:** **CRÍTICA**

#### `AUD-008` — Trigger SQL de inmutabilidad en `JournalEntry` permite mutar `description` / `createdById` y no bloquea inserciones en períodos cerrados (`CLOSED`)
- **Categoría:** Seguridad Contable / Base de Datos PostgreSQL
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6.1 (l. 1143–1164)
- **Descripción del problema:** La función trigger `fn_prevent_journal_entry_mutation()` valida que `entryNumber`, `entryDate`, `periodCode`, `sourceModule` y `sourceId` no cambien en la transición `POSTED -> REVERSED`, pero omite verificar `description`, `createdById` y `createdAt`, y tampoco valida que `reversedByEntry` apunte a un asiento válido. Además, ningún trigger impide insertar líneas en un `AccountingPeriod` cuyo estado en DB ya sea `CLOSED`.
- **Evidencia textual:** Líneas 1151–1158: lista explícita de 5 campos inmutables sin `description`, `createdById` ni `createdAt`.
- **Consecuencia potencial:** Vulneración de trazabilidad en auditoría contable si se reescribe la glosa (`description`) al revertir o si un bug de aplicación escribe en un período contable cerrado.
- **Recomendación:** Incluir `description`, `createdById` y `createdAt` en la comprobación de inmutabilidad del trigger, agregar FK o `CHECK` referencial para `reversedByEntry` y añadir trigger `BEFORE INSERT` en `JournalEntry` que valide que el `periodCode` no esté `CLOSED`.
- **Prioridad:** **CRÍTICA**

---

### Prioridad ALTA (13 hallazgos)

#### `AUD-009` — Contradicción directa en precisión GPS (`accuracyMeters > 150`) entre regla funcional y esquema Zod
- **Categoría:** Contratos API / RRHH Asistencia GPS
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.4.1 (l. 168) vs §7.2 `AttendancePunchSchema` (l. 1292)
- **Descripción del problema:** §4.4.1 indica que si `accuracyMeters > 150` se registra igualmente el marcaje con alerta de revisión *"sin perder el intento"*, pero `AttendancePunchSchema` impone `.max(150)`, provocando un rechazo HTTP 400.
- **Evidencia textual:** Línea 168: `Si accuracyMeters > 150, se marca alerta de revisión en bitácora sin perder el intento.` Línea 1292: `accuracyMeters: z.number().positive().max(150)`.
- **Consecuencia potencial:** Empleados en bodega techada o repartidores en zonas con baja señal GPS quedarán bloqueados sin poder marcar entrada/salida ni sincronizar su cola offline.
- **Recomendación:** Eliminar `.max(150)` (reemplazar por límite razonable p. ej. `.max(5000)`) y añadir campo `lowAccuracyFlag: Boolean` en `AttendanceRecord` cuando `accuracyMeters > 150`.
- **Prioridad:** **ALTA**

#### `AUD-010` — `Manifest` sin máquina de estados, sin endpoints ni flujo de recepción parcial / faltantes / sobrantes
- **Categoría:** Logística Internacional / Manifiestos
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Manifest` (l. 617–630) y §7.1 (l. 1187–1225)
- **Descripción del problema:** El modelo `Manifest` solo tiene `awbNumber`, `modality`, `totalPieces`, `totalWeight`, `shippedAt` y `arrivedAt`. Carece de estado (`OPEN`, `IN_TRANSIT`, `PARTIALLY_RECEIVED`, `CLOSED`, `REOPENED`), endpoints CRUD, manejo de paquetes faltantes o sobrantes en descarga en Jinotega, comparación de peso total manifiesto vs suma de guías y reglas de cierre/reapertura autorizada.
- **Evidencia textual:** Líneas 617–630: definición completa de `Manifest` sin `status` ni modelos de discrepancia.
- **Consecuencia potencial:** Imposibilidad de auditar cargas aéreas o marítimas incompletas provenientes de Miami o detectar extravíos durante el tránsito internacional.
- **Recomendación:** Añadir enum `ManifestStatus`, endpoints de creación/cierre/recepción de manifiesto en §7.1 y tabla o estado de discrepancia (`MISSING_IN_ARRIVAL` / `SURPLUS_IN_ARRIVAL`).
- **Prioridad:** **ALTA**

#### `AUD-011` — Ausencia de gestión física de bodegas (ubicaciones/racks, inventario físico y paquetes dañados/extraviados)
- **Categoría:** Logística y Bodegas
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` y `PROPUESTA_PAQUETES_JINOTEGA.md`
- **Sección o línea:** §4.1 (l. 89–134) y §6 (l. 366–376, 632–695)
- **Descripción del problema:** No existen campos ni modelos para ubicación física en bodega (rack/estante/bin en Miami o Jinotega), historial de movimientos internos de ubicación, conteos cíclicos/inventario físico ni manejo de incidencias por paquete dañado (`DAMAGED`) o extraviado (`LOST`), aunque existe `declaredValueUsd` en `Shipment`.
- **Evidencia textual:** Búsqueda completa en §4.1 y §6: no figuran términos `rack`, `estante`, `ubicación física`, `inventario físico`, `dañado` ni `extraviado`.
- **Consecuencia potencial:** En picos de volumen (temporada alta), la búsqueda en bodega Jinotega dependerá de memoria manual y no habrá control ni flujo formal ante reclamos por daño o pérdida.
- **Recomendación:** Incorporar campo `warehouseLocationCode` e historial de ubicación en bodega, más enum/tabla `ShipmentIncident` (`DAMAGED | LOST | CLAIM`) vinculada a `declaredValueUsd` y resolución administrativa.
- **Prioridad:** **ALTA**

#### `AUD-012` — Ausencia de flujo en bodega Miami para paquetes sin propietario identificado ("huérfanos") y fotos obligatorias en recepción USA
- **Categoría:** Recepción USA
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.1.4 (l. 101–107), §4.1.5 (l. 109–118) y §6 `Shipment` (l. 632–695)
- **Descripción del problema:** En §6 `Shipment.customerId` es obligatorio (`NOT NULL`, l. 644), lo que impide registrar un paquete que llega a Miami sin casillero ni dueño identificado para exhibirlo/reclamarlo luego. Tampoco existen campos de fotografía de recepción en USA (`intakePhotoUrl`) ni estado físico del empaque al llegar a Miami.
- **Evidencia textual:** Línea 644–645: `customerId String`, `customer Customer @relation(...)` (obligatorio).
- **Consecuencia potencial:** Si llega una caja sin etiqueta de cliente a Miami o sin tracking previo, la base de datos impide guardarla a menos que se asigne a un cliente ficticio "Por Identificar" no documentado.
- **Recomendación:** Documentar política explícita (cliente técnico `CLI-SIN-IDENTIFICAR` o `customerId` nullable en `EN_BODEGA_MIAMI` con bloqueo antes de entregar) y añadir `intakePhotoUrl` / `intakeCondition` en `Shipment`.
- **Prioridad:** **ALTA**

#### `AUD-013` — Contradicción sobre cuándo se dispara WhatsApp y uso de `pdfkit` no incluido en stack ni tareas
- **Categoría:** Contradicción Documental / Notificaciones / Stack
- **Archivo afectado:** `PROPUESTA_PAQUETES_JINOTEGA.md`, `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` y `AGENTS.md`
- **Sección o línea:** `PROPUESTA` §3.6 (l. 69) vs `REQUERIMIENTOS` §4.6.1 (l. 219) y §2.1 (l. 38) vs §4.6.1 (l. 224)
- **Descripción del problema:** (1) `PROPUESTA` afirma que WhatsApp se envía *"cuando el paquete se registra"*, contradiciendo la regla confirmada de 4 hitos (`EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO`) donde `REGISTRADO` no envía WhatsApp. (2) `REQUERIMIENTOS` l. 224 y `AGENTS.md` l. 91 mencionan `pdfkit` para adjuntar PDF en Meta API, pero `pdfkit` no aparece en §2.1 Stack Obligatorio ni en `T21`/`T26`.
- **Evidencia textual:** `PROPUESTA` l. 69: `cuando el paquete se registra, llega a Jinotega, sale a ruta o se entrega`. `REQUERIMIENTOS` l. 219: `las etapas intermedias (REGISTRADO, EN_TRANSITO, EN_ADUANA) actualizan únicamente el rastreador web público`.
- **Consecuencia potencial:** Riesgo de gastar presupuesto en mensajes WhatsApp al crear pre-alertas `REGISTRADO`, o de dejar `pdfkit` sin instalar/configurar en el contenedor backend (límite 640 MB RAM).
- **Recomendación:** Actualizar `PROPUESTA_PAQUETES_JINOTEGA.md` §3.6 para reflejar exactamente los 4 hitos y decidir si el adjunto PDF por `pdfkit` es alcance de Fase 1 (agregándolo a §2.1 y `T21`) o Fase 2 (usando por ahora solo enlace `/recibo/:token`).
- **Prioridad:** **ALTA**

#### `AUD-014` — Esquemas Zod faltantes en §7.2 para operaciones críticas y divergencia de `ANULADO`
- **Categoría:** Contratos API / Validación de Entrada
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §7.1 (l. 1187–1225) y §7.2 (l. 1227–1321)
- **Descripción del problema:** De los ~28 endpoints definidos en §7.1, solo 6 tienen esquema Zod en §7.2. Faltan contratos DTO explícitos para: `POST /shipments/batch-deliver`, `PATCH /admin/settings`, `POST /public/lockers`, `POST /cash-sessions/open`, `POST /cash-sessions/:id/close`, `PATCH /delivery-stops/:id/complete`, `POST /delivery-stops/:id/fail` (endpoint faltante), `POST /delivery-runs/:id/settle`, `POST /shipments/:id/cancel` y `POST /hr/employee-ar/:id/settle`. Además, `TransitionShipmentStatusSchema` (l. 1252–1255) omite `ANULADO`, mientras el enum Prisma sí lo tiene (l. 375).
- **Evidencia textual:** Línea 1252–1255: enum Zod solo lista hasta `'DEVUELTO'`.
- **Consecuencia potencial:** El agente IA deberá inventar payloads, nombres de campos y reglas de validación para más del 75% de la API, generando desajustes entre backend y frontend.
- **Recomendación:** Definir los esquemas Zod faltantes en §7.2 antes de iniciar `T11`–`T23` y añadir endpoint explícito para intento fallido de motomandado (`POST /api/v1/delivery-stops/:id/fail`).
- **Prioridad:** **ALTA**

#### `AUD-015` — Problema técnico de autenticación en `<img src="/api/v1/uploads/:filename">` con JWT Bearer
- **Categoría:** Seguridad / Arquitectura Web / Archivos POD
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §7.1 (l. 1207), §8.3 (l. 1407) y `AGENTS.md` §3.2 (l. 104)
- **Descripción del problema:** La spec exige servir fotos POD y recibos únicamente bajo `/api/v1/uploads/:filename` autenticado con JWT, pero las etiquetas `<img src="...">` en navegador no envían headers `Authorization: Bearer`. §8.3 menciona *"con JWT / URL firmada"*, pero no define ningún algoritmo de firma HMAC temporal ni cookie `HttpOnly` ni descarga vía `fetch` + `ObjectURL`.
- **Evidencia textual:** Línea 1207: `GET /api/v1/uploads/:filename | Autenticado (JWT)`. Línea 1407: `con JWT / URL firmada`.
- **Consecuencia potencial:** En producción, todas las vistas de comprobantes y fotos POD mostrarán imágenes rotas (`401 Unauthorized`) o el desarrollador terminará exponiendo `/uploads` públicamente violando privacidad (PII en fotos de cédulas/entregas).
- **Recomendación:** Especificar mecanismo exacto: endpoint generador de URL firmada con HMAC + expiración corta (ej. `?exp=...&sig=...` validado en `/api/v1/uploads/:filename`) o descarga vía `fetch` con Bearer token en frontend.
- **Prioridad:** **ALTA**

#### `AUD-016` — `warehouseReceipt` con restricción `@unique` en `Shipment` bloquea envíos multi-bulto de un mismo recibo
- **Categoría:** Modelo de Datos / Logística
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Shipment` (l. 637)
- **Descripción del problema:** `warehouseReceipt String? @unique` impide que dos cajas o bultos asociados al mismo número de recibo de bodega Miami (`WR`) existan como guías separadas en `Shipment` (aunque la regla de negocio y el CSV permiten varias piezas/guías vinculadas a un mismo `WR` o manifiesto).
- **Evidencia textual:** Línea 637: `warehouseReceipt String? @unique // CargoTrack WR-XXXXXX`.
- **Consecuencia potencial:** Error `P2002 Unique constraint failed` en PostgreSQL al importar CSV o sincronizar XML cuando un `WR` consolida múltiples paquetes o bultos.
- **Recomendación:** Cambiar `@unique` por `@@index([warehouseReceipt])` (manteniendo `@unique` en `trackingCode` e `idempotencyKey`, o `@@unique([warehouseReceipt, carrierTracking])` si aplica).
- **Prioridad:** **ALTA**

#### `AUD-017` — Ejemplos contables §5.1 asumen IVA 15% obligatorio contradiciendo `Tariff.isTaxable = false`
- **Categoría:** Contradicción Contable / Fiscal
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.1.4 (l. 107) y §12.1 (l. 1710) vs §5.1 matrices 1, 2 y 4 (l. 282–300)
- **Descripción del problema:** §4.1.4 define que las tarifas base (`$6.50`/`$2.50`) son finales (`isTaxable = false`) con IVA opcional (`applyTax = false`), mientras que las matrices 1, 2 y 4 de §5.1 incluyen `2102.01 IVA Débito Fiscal por Pagar` como si fuera parte estándar de cada asiento de flete.
- **Evidencia textual:** Línea 282–285: `Guía PREPAID cobrada en efectivo USD (con IVA 15%): ... Haber 2102.01 IVA Débito Fiscal`.
- **Consecuencia potencial:** Riesgo de que el agente IA implemente `2102.01` de forma fija o compute IVA sobre tarifas finales exentas, generando pasivos fiscales irreales ante la DGI.
- **Recomendación:** Anotar explícitamente en las matrices 1, 2 y 4 de §5.1 que la línea `2102.01 IVA Débito Fiscal` aplica **únicamente cuando `taxOriginal > 0` (`applyTax = true`)**.
- **Prioridad:** **ALTA**

#### `AUD-018` — Falta validación legal/fiscal de topes y tasas Nicaragua (INSS techo cotizable, Salario Mínimo, Subsidios/Ausencias y Viáticos)
- **Categoría:** Normativa Nicaragua (MITRAB / INSS / DGI)
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` y `PROPUESTA_PAQUETES_JINOTEGA.md`
- **Sección o línea:** `REQUERIMIENTOS` §4.4.2 (l. 171–201) y §6 `PayrollItem` (l. 1005–1022)
- **Descripción del problema:** La especificación fija porcentajes (`INSS Laboral 7%`, `INSS Patronal 21.5%/22.5%`, `INATEC 2%`) pero: (1) omite el **techo salarial máximo cotizable del INSS** en Nicaragua; (2) no valida **salario mínimo vigente**; (3) no define cómo afectan las ausencias injustificadas, licencias `UNPAID` y subsidios `SICK`/`MATERNITY` al cálculo de vacaciones, 13vo mes e INSS; (4) no deduce de `PayrollItem.netPayNio` los acuerdos de descuento por faltantes (`1103.02`) aunque §4.2 y `AGENTS.md` permiten liquidar faltantes vía acuerdo salarial MITRAB.
- **Evidencia textual:** Líneas 188–190 y 1011–1016 (`PayrollItem` solo tiene `grossIncomeNio`, `inssEmployeeNio`, `irTaxNio`, `netPayNio`, sin columna de deducciones por préstamos/acuerdos `1103.02`).
- **Consecuencia potencial:** Cálculos de nómina y retenciones incompatibles con inspecciones del MITRAB/INSS y sin soporte para descontar acuerdos salariales en boleta.
- **Recomendación:** Agregar columna `otherDeductionsNio` / detalle de deducciones `1103.02` en `PayrollItem`, añadir `inssSalaryCapNio` y `minWageNio` en `PayrollConfig`, y someter todas las tablas y políticas de ausencias/subsidios a validación formal de Contador/Abogado laboral en Nicaragua.
- **Prioridad:** **ALTA**

#### `AUD-019` — Desalineación entre `AGENTS.md` y la estructura real del repositorio actual (`/src` vs `backend/` + `frontend/`)
- **Categoría:** Desarrollo con Agentes IA / Arquitectura
- **Archivo afectado:** `AGENTS.md`, `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** `AGENTS.md` §3.1, §4 (l. 85–136); `REQUERIMIENTOS` §8.5 (l. 1557–1584) vs `.env.example` y `package.json` del repo
- **Descripción del problema:** El repositorio actual es un proyecto Vite SPA en raíz (`/src`, `package.json` con `typescript ^7.0.2`, `vite ^8.3.0`, `.env.example` con solo `GEMINI_API_KEY` y `APP_URL`). Sin embargo, `AGENTS.md` y §9 asumen una estructura monorepo `backend/` y `frontend/` con `docker-compose.yml` desde `T01`, sin indicar si el agente IA en OpenCode debe refactorizar `/src` hacia `/frontend/src` o crear `/backend` en paralelo, ni explicar por qué `.env.example` no coincide aún con §8.5.
- **Evidencia textual:** `REQUERIMIENTOS` l. 1627: `T01 | F1 | Monorepo + Docker base | Inicializar estructura backend/, frontend/, docker-compose.yml, Caddyfile, .env.example`.
- **Consecuencia potencial:** Al ejecutar `T01` en OpenCode, el agente puede sobrescribir el prototipo validado en `/src` o generar conflictos de configuración TypeScript/Vite/Docker.
- **Recomendación:** Agregar en `AGENTS.md` una instrucción explícita de migración para `T01`: mover el prototipo `/src` hacia `/frontend/src` preservando sus utilidades/componentes validados, crear `/backend` independiente y actualizar `.env.example` con las variables de §8.5 (manteniendo compatibilidad).
- **Prioridad:** **ALTA**

#### `AUD-020` — Tabla de Tareas `T24`–`T34` con columnas Markdown rotas en §9 de `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Categoría:** Integridad Documental / QA
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §9 tabla de tareas (l. 1654–1664)
- **Descripción del problema:** Las filas `T01`–`T23` tienen 4 columnas (`ID | Fase | Módulo / Archivo Objetivo | Alcance Atómico Exacto`), pero a partir de `T24` hasta `T34` se omitió la columna `Fase` (`F1`), dejando 3 columnas desplazadas.
- **Evidencia textual:** Línea 1654: `| T24 | frontend/ Base Visual & Auth | Configuración Tailwind v4... |` (solo 3 columnas).
- **Consecuencia potencial:** Lectura ambigua para agentes IA que parsean tablas de planificación (`writing-plans`) y pérdida de trazabilidad de ruta exacta de archivos frontend y de infraestructura.
- **Recomendación:** Restaurar la columna `F1` y especificar rutas exactas de archivos en `T24`–`T34`.
- **Prioridad:** **ALTA**

#### `AUD-021` — Falta de `healthcheck` en `backend`, `frontend` y `caddy` y ausencia de plan de rollback de migraciones en `docker-compose.yml`
- **Categoría:** DevOps / Observabilidad / Resiliencia VPS
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §8.1 (l. 1350) y §8.4 (l. 1463–1542)
- **Descripción del problema:** En `docker-compose.yml` únicamente `postgres` tiene `healthcheck`; `backend`, `frontend` y `caddy` carecen de `healthcheck`, de endpoint `/api/v1/health` documentado, de estrategia de logs estructurados / rotación de errores y de procedimiento de rollback ante migraciones fallidas (especialmente triggers SQL). Además, para `T12B` CSV/XLSX no se especifica límite máximo de filas ni uso de streaming para respetar el límite de `448 MB` heap (`NODE_OPTIONS`) del backend.
- **Evidencia textual:** Líneas 1463–1542: ausencia de `healthcheck` en `backend`, `frontend` y `caddy`.
- **Consecuencia potencial:** Caddy puede enrutar tráfico a un backend caído o congelado sin reinicio automático; un archivo CSV/XLSX muy grande podría provocar `OOMKilled` (`exit 137`) en el contenedor de 640 MB.
- **Recomendación:** Añadir `GET /api/v1/health` (verificando DB), `healthcheck` en todos los servicios de `docker-compose.yml`, límite estricto de archivo/filas (`max 2,000 filas` por CSV en streaming) y runbook de rollback de migraciones Prisma/SQL.
- **Prioridad:** **ALTA**

---

### Prioridad MEDIA (8 hallazgos)

#### `AUD-022` — Contradicción interna en `AGENTS.md` sobre el alcance de Fase 1 vs Fase 2 (`T12B`)
- **Categoría:** Integridad Documental
- **Archivo afectado:** `AGENTS.md` y `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** `AGENTS.md` §2.1 (l. 59) vs §4 (l. 133–136); `REQUERIMIENTOS` §9 intro (l. 1623) vs tabla (l. 1639)
- **Descripción del problema:** Tras mover `T12B` a Fase 1, `AGENTS.md` línea 59 todavía conserva `(Fase 1: T01–T34, Fase 2: T12B–T19B)` y `REQUERIMIENTOS` línea 1623 aún dice *"Fase 2 incorpora el importador masivo CSV/XLSX"*.
- **Evidencia textual:** `AGENTS.md` l. 59: `(Fase 1: T01–T34, Fase 2: T12B–T19B)`.
- **Consecuencia potencial:** Confusión del agente OpenCode sobre en qué rama/fase debe implementar `T12B`.
- **Recomendación:** Actualizar ambas líneas para dejar consistente que `T12B` (CSV bodega) pertenece a Fase 1 y Fase 2 comprende `T14B`, `T15B` y `T19B`.
- **Prioridad:** **MEDIA**

#### `AUD-023` — Inconsistencia de dominio parametrizable (`APP_DOMAIN`) frente a URLs fijas `paquetes.shop`
- **Categoría:** Marca Blanca / Configuración Multi-Dominio
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, `PROPUESTA_PAQUETES_JINOTEGA.md`
- **Sección o línea:** `REQUERIMIENTOS` §1 (l. 11), §4.4.1 (l. 167) vs §8.3, §8.5 (l. 1559)
- **Descripción del problema:** La especificación declara dominio parametrizable `APP_DOMAIN` (`nuevo-dominio.com`), pero fija `paquetes.shop` en §1, §4.4.1 y en toda la propuesta comercial.
- **Evidencia textual:** Línea 11: `https://paquetes.shop/`; línea 1559: `APP_DOMAIN=nuevo-dominio.com`.
- **Consecuencia potencial:** Posible hardcodeo de `paquetes.shop` en URLs de rastreo, recibos PDF o CORS del frontend si no se inyecta `VITE_APP_DOMAIN`.
- **Recomendación:** Estandarizar `VITE_APP_DOMAIN` / `APP_DOMAIN` en `.env.example` y utilizar `paquetes.shop` únicamente como ejemplo por defecto.
- **Prioridad:** **MEDIA**

#### `AUD-024` — Ausencia de criterios de aceptación individuales y plan de pruebas por módulo (concurrencia, recuperación, límites)
- **Categoría:** QA y Testing
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, `AGENTS.md`
- **Sección o línea:** `REQUERIMIENTOS` §10 (l. 1668–1674) y §9 `T31` (l. 1661)
- **Descripción del problema:** §10 incluye 4 criterios globales de alto nivel, pero carece de criterios de aceptación verificables por tarea/módulo, matriz de pruebas de concurrencia (ej. dos cajeros cobrando el mismo paquete simultáneamente o dos workers tomando la misma fila outbox), pruebas de expiración de JWT con cola offline y pruebas de error (`400`/`403`/`409`/`422`).
- **Evidencia textual:** Líneas 1668–1674: solo 4 puntos generales de aceptación.
- **Consecuencia potencial:** El agente IA en modo TDD (`test-driven-development`) escribirá pruebas superficiales sin cubrir bloqueos optimistas ni concurrencia en caja/bodega.
- **Recomendación:** Expandir §10 con criterios de aceptación verificables por módulo y casos obligatorios de prueba de concurrencia (`SELECT FOR UPDATE` / `version` optimista) y recuperación ante fallos.
- **Prioridad:** **MEDIA**

#### `AUD-025` — Conversión de unidades de peso (`WeightUnit: LB | KG`) declarada en `Tariff` pero ausente en `Shipment` y cotizador
- **Categoría:** Tarifas y Facturación
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Tariff` (l. 603) vs `Shipment` (l. 650) y §4.1.2 (l. 94–97)
- **Descripción del problema:** `Tariff` permite `weightUnit: LB | KG`, pero `Shipment` solo guarda `weightLb` y las fórmulas de `T10` no contemplan factor de conversión `1 kg = 2.20462 lb` cuando una tarifa se defina en `KG`.
- **Evidencia textual:** Línea 603: `weightUnit WeightUnit @default(LB)`; línea 650: `weightLb Decimal @db.Decimal(10, 4)`.
- **Consecuencia potencial:** Cobros erróneos por factor ~2.2x si un administrador crea una tarifa nacional o especial en `KG`.
- **Recomendación:** Definir explícitamente la conversión `KG -> LB` o restringir tarifas a `LB` hasta Fase 2.
- **Prioridad:** **MEDIA**

#### `AUD-026` — Ausencia de control de concurrencia optimista en `Shipment` y `CashRegisterSession`
- **Categoría:** Concurrencia / Integridad Transaccional
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Shipment` (l. 632–695) y `CashRegisterSession` (l. 729–749)
- **Descripción del problema:** No existe campo `version Int @default(1)` ni bloqueo pesimista documentado para evitar que un cajero cobre en mostrador al mismo segundo que un repartidor marca entregado en calle, o que dos cajeros cierren simultáneamente la misma sesión de caja.
- **Evidencia textual:** Líneas 632–695 y 729–749: ausencia de columna de versión o bloqueo transaccional explícito.
- **Consecuencia potencial:** Doble entrega, doble cobro o saldo de gaveta negativo/corrupto en operación simultánea.
- **Recomendación:** Añadir `version` optimista o `SELECT ... FOR UPDATE` sobre `Shipment` y `CashRegisterSession` en `POST /payments`, `batch-deliver`, `cash-sessions/:id/close` y `delivery-stops/:id/complete`.
- **Prioridad:** **MEDIA**

#### `AUD-027` — Ausencia de asignación de faltante a `EmployeeReceivable` cuando un motomandado liquida menos efectivo del cobrado en calle
- **Categoría:** Control Interno / Motomandados
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.3.4 (l. 161–162) y §4.2 (l. 146)
- **Descripción del problema:** La liquidación de ruta (`handleSettleRun` / `POST /delivery-runs/:id/settle`) asume que el repartidor entrega el 100% del efectivo reportado en ruta, sin definir qué ocurre si entrega menos efectivo físico (faltante de ruta -> cargo a `1103.02 EmployeeReceivable` del repartidor).
- **Evidencia textual:** Líneas 161–162: no contempla diferencia negativa en liquidación de ruta.
- **Consecuencia potencial:** El cajero no podría cerrar la ruta sin absorber el faltante en su propia gaveta (`1103.02` del cajero en lugar del repartidor).
- **Recomendación:** Permitir declarar `receivedCashNio`/`receivedCashUsd` reales en `POST /delivery-runs/:id/settle`; cualquier diferencia negativa genera automáticamente `EmployeeReceivable` al `courierId`.
- **Prioridad:** **MEDIA**

#### `AUD-028` — `declaredValueUsd` registrado en `Shipment` sin regla de seguro, tope de responsabilidad o validación aduanera
- **Categoría:** Logística / Tarifas
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Shipment` (l. 656) y §7.2 `CreateShipmentSchema` (l. 1245)
- **Descripción del problema:** Existe `declaredValueUsd` pero no tiene cálculo de seguro opcional, umbral de declaración aduanera ni regla de indemnización en caso de extravío.
- **Evidencia textual:** Línea 656: `declaredValueUsd Decimal @default(0) @db.Decimal(12, 2)`.
- **Consecuencia potencial:** Campo informativo sin impacto operativo ni respaldo contractual claro ante clientes.
- **Recomendación:** Documentar si `declaredValueUsd` es solo informativo en Fase 1 o si aplica tarifa de seguro / tope de reclamo.
- **Prioridad:** **MEDIA**

#### `AUD-029` — Privacidad y retención en `AuditLog`, GPS de empleados y fotografías POD
- **Categoría:** Seguridad y Protección de Datos
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §4.3, §4.4, §6 `AuditLog` (l. 549–562)
- **Descripción del problema:** No se define política de retención/purga de fotos POD (`/app/uploads`, límite 50 GB NVMe en VPS), ni política de acceso/consentimiento de coordenadas GPS personales de empleados, ni enmascaramiento parcial de datos en respuestas de rastreo público cuando se consulte por tracking de tienda.
- **Evidencia textual:** §8.6 (l. 1606–1610) respalda `/app/uploads` semanalmente pero nunca depura archivos antiguos.
- **Consecuencia potencial:** Llenado progresivo del disco de 50 GB del VPS y exposición innecesaria de datos si se filtran en logs.
- **Recomendación:** Documentar política de retención de fotos POD/gastos (ej. archivado off-site tras 12 meses), regla explícita de campos permitidos en `/public/tracking/:code` (whitelist estricta sin nombre/teléfono/dirección) y consentimiento GPS laboral.
- **Prioridad:** **MEDIA**

---

### Prioridad BAJA (3 hallazgos)

#### `AUD-030` — Artefacto `implementation_plan.md` desactualizado respecto a las últimas adiciones (`Factura única por lote`, `T12B CSV`)
- **Categoría:** Higiene Documental
- **Archivo afectado:** `.aistudio/artifacts/brain/.../implementation_plan.md`
- **Sección o línea:** Completo (l. 1–125)
- **Descripción del problema:** Refleja nombres de propiedades provisionales (`collectedInFieldNio`, `collectedMethod`) y no incluye el flujo de factura única consolidada ni la validación CSV de bodega.
- **Evidencia textual:** Línea 112: `collectedFieldNio` / `collectedMethod`.
- **Consecuencia potencial:** Baja si el agente respeta `AGENTS.md` y lee `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`, pero puede confundir si inspecciona `.aistudio/`.
- **Recomendación:** Marcarlo como histórico o excluir `.aistudio/` en instrucciones de lectura de OpenCode.
- **Prioridad:** **BAJA**

#### `AUD-031` — Falta lista cerrada de `category` y mapeo de cuentas contables para `BusinessExpense` en Zod
- **Categoría:** Contabilidad / Validación
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §7.2 `CreateExpenseSchema` (l. 1310–1320)
- **Descripción del problema:** `expenseAcctCode` y `paymentAcctCode` llegan como strings libres desde el cliente (`min(4).max(20)`) sin restringirse al subconjunto permitido para cada rol (`CAJERO` no debería poder debitar cuentas patrimoniales ni de capital).
- **Evidencia textual:** Líneas 1314–1315: `expenseAcctCode: z.string().min(4).max(20)`.
- **Consecuencia potencial:** Un error o manipulación en request podría imputar un gasto operativo contra una cuenta de ingresos o patrimonio.
- **Recomendación:** Validar en backend una whitelist de cuentas permitidas para gastos (`5201.*`, `5101.*`, `1104.01`) y cuentas origen de pago (`1101.*`, `1102.*`, `2101.01`), restringiendo `CAJERO` únicamente a gavetas de su sesión.
- **Prioridad:** **BAJA**

#### `AUD-032` — `LeaveRequest` y `NotificationOutbox` sin claves foráneas explícitas en campos de relación opcionales
- **Categoría:** Integridad Referencial PostgreSQL
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- **Sección o línea:** §6 `Shipment`, `NotificationOutbox`, `PayrollRun` (l. 674, 998, 1086)
- **Descripción del problema:** Varios IDs referenciales (`deliveredByUserId`, `journalEntryId`, `shipmentId` en `NotificationOutbox`, `customerId` en `NotificationOutbox`, `createdById`) son `String` sueltos sin `@relation`, impidiendo integridad referencial a nivel PostgreSQL.
- **Evidencia textual:** Línea 1079, 1086: `customerId String?`, `shipmentId String?` sin `@relation`.
- **Consecuencia potencial:** Registros huérfanos en auditoría o dificultad en consultas Prisma `include`.
- **Recomendación:** Evaluar añadir `@relation` con `onDelete: Restrict` en referencias clave (`journalEntryId`, `customerId`, `shipmentId`).
- **Prioridad:** **BAJA**

---

### Observaciones INFORMATIVAS (2 hallazgos)

#### `AUD-033` — Compatibilidad de versiones del prototipo (`TypeScript 7` / `Vite 8`) frente al backend objetivo
- **Categoría:** Stack Tecnológico
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` (l. 37–41) vs `package.json` del repositorio
- **Descripción:** El prototipo en raíz utiliza `react 19.0.1`, `vite 8.3.0`, `@tailwindcss/vite 4.3.3` y `typescript 7.0.2`. Para el backend Node 22 + Prisma ORM en `backend/`, conviene fijar explícitamente en el futuro `backend/package.json` versiones LTS estables compatibles con Prisma (`typescript ^5.7`, `prisma ^6.x`, `express ^4.21`, `zod ^3.24`) para evitar incompatibilidades de `prisma generate` o `tsx` con TypeScript 7.
- **Prioridad:** **INFORMATIVA**

#### `AUD-034` — Presupuesto de RAM en VPS KVM 1 (4 GB) es viable pero ajustado en picos de compilación
- **Categoría:** Infraestructura VPS
- **Archivo afectado:** `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §2.2 (l. 44–56)
- **Descripción:** En ejecución normal, `1,856 MB` asignados en contenedores deja ~`2.2 GB` libres. Sin embargo, ejecutar `docker compose build` (especialmente compilación Vite + TypeScript) directamente en el VPS de 1 vCPU / 4 GB puede saturar RAM; la recomendación de Swap `2 GB` en host es indispensable y debe ejecutarse obligatoriamente en `T32` antes del primer build.
- **Prioridad:** **INFORMATIVA**

---

## 5. Contradicciones Entre Documentos

| Tema | Documento / Sección A | Documento / Sección B | Impacto |
| :--- | :--- | :--- | :--- |
| **Disparo WhatsApp al registrar guía** | `PROPUESTA_PAQUETES_JINOTEGA.md` §3.6 l. 69: *"cuando el paquete se registra, llega a Jinotega, sale a ruta o se entrega"* | `REQUERIMIENTOS` §4.6.1 l. 219 y `AGENTS.md` §3.3 l. 113: *"Únicamente 4 hitos: `EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO` (`REGISTRADO` no envía)"* | **Alto:** Riesgo de activar envío de WhatsApp en `REGISTRADO`. |
| **Tolerancia redondeo cambiario `5301.02`** | `REQUERIMIENTOS` §4.5 l. 207: *"±0.01 NIO"* | `REQUERIMIENTOS` §4.6.1 l. 225 y `AGENTS.md` l. 97: *"<= C$ 0.05"* | **Crítico:** Rechazo de cobros mixtos multi-paquete por diferencias de 2–5 centavos. |
| **IVA 15% en matrices contables** | `REQUERIMIENTOS` §4.1.4 l. 107: *"tarifas finales por defecto (`isTaxable = false`)"* | `REQUERIMIENTOS` §5.1 l. 282–300: matrices `PREPAID`, `CREDIT` y `COD` siempre debitan/acreditan `2102.01 IVA 15%` | **Alto:** Contabilización errónea de IVA en tarifas finales exentas. |
| **Precisión GPS `accuracyMeters`** | `REQUERIMIENTOS` §4.4.1 l. 168: *"Si `accuracyMeters > 150`, alerta sin perder el intento"* | `REQUERIMIENTOS` §7.2 l. 1292: `accuracyMeters: z.number().positive().max(150)` | **Alto:** Bloqueo total de marcajes de asistencia en interiores. |
| **Estado `ANULADO` en guías** | `REQUERIMIENTOS` §6 l. 375 y §4.1.5 l. 119: existe `ANULADO` | `REQUERIMIENTOS` §7.2 l. 1252–1255: `TransitionShipmentStatusSchema` omite `ANULADO` | **Alto:** Imposible anular vía API de transición estándar. |
| **Fase de `T12B` (CSV bodega)** | `AGENTS.md` l. 59 y `REQUERIMIENTOS` §9 l. 1623: *"Fase 2"* | `AGENTS.md` l. 133 y `REQUERIMIENTOS` §7.1 l. 1196, §9 l. 1639: *"Fase 1"* | **Medio:** Ambigüedad de planificación para el agente IA. |
| **Generación PDF en backend (`pdfkit`)** | `REQUERIMIENTOS` §4.6.1 l. 224 y `AGENTS.md` l. 91: mencionan `pdfkit` opcional | `REQUERIMIENTOS` §2.1 l. 38 y §9: omiten `pdfkit` del stack y de `T21` | **Medio:** Dependencia sin planificar ni dimensionar en RAM. |
| **Casillero automático web** | `PROPUESTA` §3.1: lo presenta como alcance incluido directo | `REQUERIMIENTOS` §11.1 l. 1684: *"propuesto a validar con gerencia (`autoLockerEnabled = false`)"* | **Medio:** Expectativa comercial vs comportamiento por defecto. |

---

## 6. Requerimientos Incompletos

1. **Gestión de Manifiestos (`Manifest`):** Falta ciclo de vida completo (creación, consolidación, cierre, salida USA, llegada parcial, faltantes/sobrantes, reapertura autorizada).
2. **Ubicaciones físicas e inventarios de bodega:** Inexistentes en Miami y Jinotega (racks, posiciones, movimientos internos, conteo físico).
3. **Incidencias de paquetes:** Daños, extravíos, reclamos contra `declaredValueUsd` y paquetes "huérfanos" en Miami sin cliente identificable.
4. **Endpoints y DTOs Zod faltantes:** `batch-deliver`, `admin/settings`, `public/lockers`, `public/receipts/:token`, `delivery-stops/:id/fail`, `delivery-stops/:id/complete`, `delivery-runs/:id/settle`, `cash-sessions/open|close`, `shipments/:id/cancel`, `hr/employee-ar/:id/settle`, `Manifest` CRUD.
5. **Política de archivos y retención:** Ciclo de vida en `/app/uploads` y firma temporal de URLs autenticadas para visualización en navegador.
6. **Operaciones de tesorería real:** Depósito Caja→Banco, liquidación POS con comisión bancaria y reembolsos por anulación.

---

## 7. Riesgos Funcionales

- **F1:** Bloqueo operativo al intentar registrar 2 piezas de un mismo recibo `WR` por `@unique` en `Shipment.warehouseReceipt`.
- **F2:** Imposibilidad de entregar lotes consolidados en ruta (`Motomandado`) en 1 sola llamada transaccional con `REC-RUTA-...` y factura única si el endpoint solo acepta `:id/complete` unitario.
- **F3:** Enlace roto `/recibo/:token` enviado a clientes finales vía WhatsApp por falta de tabla de recibos y ruta API pública.
- **F4:** Pérdida o mezcla de información al registrar paquetes sin dueño claro en bodega Miami (`customerId` obligatorio).

---

## 8. Riesgos Técnicos

- **T1:** Error `401` en navegador al cargar fotos POD y comprobantes desde `<img src="/api/v1/uploads/...">` sin protocolo de URL firmada.
- **T2:** Riesgo de `OOMKilled` en contenedor `backend` (640 MB / 448 MB heap) al procesar archivos CSV/XLSX grandes sin límite de filas ni streaming.
- **T3:** Condiciones de carrera en caja y entregas simultáneas por falta de control de concurrencia optimista (`version`) o `SELECT FOR UPDATE`.
- **T4:** Despliegue Docker sin `healthcheck` de aplicación (`/api/v1/health`) y sin procedimiento documentado de rollback de migraciones SQL con triggers.
- **T5:** Desfase entre prototipo actual (`/src`) y monorepo planificado (`backend/` + `frontend/`), con riesgo de que OpenCode duplique o destruya código existente.

---

## 9. Riesgos Financieros y Contables

- **FC1:** Descuadre entre efectivo físico de gaveta y bancos si `DeliveryStop` no almacena `collectionMethod` (`TRANSFER_NIO` vs `CASH_NIO`/`CASH_USD`) ni `settledInCashSession`.
- **FC2:** Crecimiento ficticio e infinito del saldo teórico de caja (`1101.01`/`1101.02`) por ausencia de asiento/flujo de depósito bancario (`Caja -> Banco`).
- **FC3:** Descuadre bancario en pagos con tarjeta `CARD_POS` al no modelar cuenta puente ni comisiones bancarias.
- **FC4:** Imposibilidad de auditar y cobrar `1103.02 Cuentas por Cobrar Empleados` en BD real por ausencia de la tabla `EmployeeReceivable`.
- **FC5:** Errores legales/fiscales en nómina Nicaragua por incoherencia en Art. 45 (`130` vs `150` días), ausencia de techo INSS, ausencias/subsidios y cálculo de IR sobre comisiones de motomandados.

---

## 10. Riesgos de Seguridad

- **S1 (`CRÍTICO`):** Webhook `POST /api/v1/webhooks/cargotrack-account` expuesto sin firma HMAC ni secreto compartido, permitiendo secuestrar o alterar `box_number` y `cod_control` de clientes.
- **S2 (`ALTO`):** Trigger de inmutabilidad en `JournalEntry` permite alterar `description` y `createdById` durante una reversión y no valida cierre de `AccountingPeriod`.
- **S3 (`MEDIO`):** `CreateExpenseSchema` acepta códigos de cuenta contable arbitrarios sin whitelist por rol.
- **S4 (`MEDIO`):** Faltan pruebas automatizadas y whitelist explícita de campos sin PII para `/public/tracking/:code` y `/public/receipts/:token`.

---

## 11. Matrices de Estados y Transiciones

### 11.1 Paquetes (`ShipmentStatus`)

| Estado | Inicial | Transiciones Permitidas | Condición Obligatoria | Roles Autorizados | Efecto Logístico / Financiero | Notificación WhatsApp |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| `REGISTRADO` | Sí | `EN_BODEGA_MIAMI`, `ANULADO` | `idempotencyKey`, cliente y tarifa válidos | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Asiento origen si es `PREPAID`/`CREDIT` | **No** (solo rastreo web) |
| `EN_BODEGA_MIAMI` | Sí *(vía CSV/CargoTrack)* | `EN_TRANSITO`, `EN_BODEGA_JINOTEGA` *(contingencia)*, `ANULADO` | Ideal `WR` (o `PENDING_VALIDATION`) | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Actualiza inventario Miami | **Sí** (`paquete_miami_wr_v1` consolidado) |
| `EN_TRANSITO` | No | `EN_ADUANA`, `EN_BODEGA_JINOTEGA` | `awbNumber` / `manifestId` preferente | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | En vuelo / naviera | **No** |
| `EN_ADUANA` | No | `EN_BODEGA_JINOTEGA` | Arribo a Nicaragua | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Cola de ingreso físico | **No** |
| `EN_BODEGA_JINOTEGA` | Sí *(ingreso directo)* | `EN_RUTA_ENTREGA`, `ENTREGADO`, `DEVUELTO`, `ANULADO` | Pesaje exacto decimal | `ADMIN`, `CAJERO`, `OPERADOR_BODEGA` | Listo para retiro / fecha ingreso bodega | **Sí** (`paquete_listo_retiro_v1` consolidado) |
| `EN_RUTA_ENTREGA` | No | `ENTREGADO`, `EN_BODEGA_JINOTEGA` *(fallo)* | Asignado a `DeliveryRun` activo | Despacho: `ADMIN`/`CAJERO`/`BODEGA`; Cierre: `ADMIN`/`REPARTIDOR` *(y `CAJERO` si retira en sucursal)* | Recaudo pendiente de liquidar si es moto | **Sí** (`paquete_en_ruta_v1` consolidado) |
| `ENTREGADO` | No | *(Terminal)* | Registro entrega + receptor; cobro o crédito validado | `ADMIN`, `CAJERO`, `REPARTIDOR` | Acredita `CxC`/`COD` y genera comprobante | **Sí** (`paquete_entregado_v1` + recibo) |
| `DEVUELTO` | No | *(Terminal)* | Motivo documentado + contra-asiento si aplica | `ADMIN`, `CAJERO` | Sale de inventario operativo | **No** *(pendiente definir)* |
| `ANULADO` | No | *(Terminal)* | Motivo + contra-asiento *(brecha Zod en §7.2)* | `ADMIN`, `CAJERO` | Reversión contable *(pendiente flujo reembolso)* | **No** |

*Hallazgo en matriz:* Si un paquete está `EN_RUTA_ENTREGA` y el cliente llega a sucursal a retirarlo en Caja (como permite el prototipo en `CashierDashboard`), falta regla para actualizar/cerrar el `DeliveryStop` abierto de la ruta activa para que el motomandado no intente entregarlo o liquidarlo dos veces!

### 11.2 Manifiestos (`Manifest`) — *Estado documentado actual: INCOMPLETO*

| Estado | Situación en Documentación |
| :--- | :--- |
| `PENDIENTE DE DEFINICIÓN` | El modelo `Manifest` (l. 617–630) no tiene campo `status` ni máquina de estados (`OPEN -> IN_TRANSIT -> PARTIALLY_RECEIVED -> CLOSED -> REOPENED`). Solo registra fechas `shippedAt` y `arrivedAt`. |

### 11.3 Entregas en Ruta (`DeliveryRun` y `DeliveryStop`)

- **`DeliveryRun`:** `IN_PROGRESS` *(inicial)* $\to$ `SETTLED` *(al liquidar ruta por `ADMIN`/`CAJERO`; efecto: ingresa efectivo neto a `1101.*`, transferencias a `1102.01`, comisión a `5201.06`)*.
  - *Brecha:* Falta validar que no existan `DeliveryStop` en estado `PENDING` al liquidar `DeliveryRun` (o prohibir cierre hasta marcar `DELIVERED` o `FAILED_ATTEMPT` en todas las paradas).
- **`DeliveryStop`:** `PENDING` *(inicial)* $\to$ `DELIVERED` *(GPS + receptor + foto + método cobro)* o `FAILED_ATTEMPT` *(motivo + GPS $\to$ retorna `Shipment` a `EN_BODEGA_JINOTEGA`)*.
  - *Prohibido:* Pasar de `DELIVERED` a `FAILED_ATTEMPT` o reabrir una parada de una ruta `SETTLED`.

### 11.4 Pagos y Facturas / Comprobantes

- **Pagos (`Payment`):** En documentación el pago es atómico e inmutable (`POSTED` al crearse; anulación solo por reverso contable, no definido como estado en tabla `Payment`).
- **Estado financiero de Factura/Comprobante (`BatchFinancialSummary`):** `PENDIENTE` $\to$ `ABONADA` *(pago parcial NIO/USD)* $\to$ `CANCELADO` *(saldo NIO $\le 0.05$)*; o `CRÉDITO CxC` $\to$ `ABONADA` $\to$ `CANCELADO`. *(Solo en frontend del prototipo; pendiente modelo `DeliveryReceipt` en Prisma).*

### 11.5 Incidencias de Paquetes (`Damaged / Lost / Claims`)

- **`PENDIENTE DE DEFINICIÓN`:** No existe entidad ni estados para paquetes dañados o extraviados.

### 11.6 Mandados Generales (`GeneralErrand`)

- `ASIGNADO` *(inicial)* $\to$ `EN_PROCESO` $\to$ `COMPLETADO` *(GPS + ingreso tarifa `4101.04`)* o `ANULADO` *(Nota: en prototipo `src/types/erp.ts` no existe `ANULADO`, sí en Prisma l. 481)*.
- *Brecha:* Si un mandado tuvo `purchaseAdvanceNio > 0` y se anula, no existe flujo documentado de devolución del fondo a caja o reclasificación a `1103.02`.

### 11.7 Liquidaciones (`CashRegisterSession`, `DeliveryRun`, `CodSettlement`)

- **`CashRegisterSession`:** `OPEN` *(inicial, exige saldo apertura `NIO`/`USD`)* $\to$ `CLOSED` *(arqueo ciego; faltante genera `1103.02` al cajero, sobrante `4202.01`)*. Prohibido reabrir sesión cerrada.
- **`CodSettlement`:** Fase 2 (`T14B`); sin máquina de estados definida más allá de creación atómica.

### 11.8 Asientos Contables (`JournalEntry`)

- `POSTED` *(inicial único; `SUM(debitBase) = SUM(creditBase)` validado por trigger diferido)* $\to$ `REVERSED` *(exclusivamente vía contra-asiento por `ADMIN`/`CONTADOR` con `reversedByEntry` no nulo)*. Prohibido `DELETE` y cualquier otro `UPDATE`.

---

## 12. Evaluación de Cobertura de Pruebas

- **Cobertura actual documentada:** Insuficiente para desarrollo TDD autónomo con garantías de producción.
- **Lo que sí está cubierto en intención:** `AGENTS.md` §2.4 exige TDD para fletes exactos, `postJournalEntry`, MITRAB, deduplicación WhatsApp, bloqueo mono-cliente, arqueo ciego y HMAC Meta.
- **Vacíos críticos de QA (`§7`):**
  1. No hay pruebas especificadas de **concurrencia** (doble cobro simultáneo, cierre de caja concurrente, doble worker `SKIP LOCKED`).
  2. No hay pruebas especificadas de **errores/límites** (`400`, `403`, `409`, `422`, archivos CSV malformados o > 2 MB, expiración JWT durante cola offline).
  3. No hay pruebas de **recuperación/rollback** de migraciones SQL ni de restauración verificada de `uploads` + `pg_dump` más allá de un enunciado general en `T34`.
  4. `T24`–`T30` (frontend) no tienen criterios de aceptación ni pruebas E2E/componentes definidas.

---

## 13. Decisiones Pendientes de Gerencia

Las siguientes decisiones **requieren confirmación explícita de gerencia o asesor contable/legal** antes de congelar la especificación:

1. **Validación legal y fiscal Nicaragua (MITRAB / INSS / DGI):** Confirmar con Contador Público Autorizado el techo máximo cotizable INSS vigente, tabla exacta de retención IR sobre comisiones variables de motomandados, tratamiento de viáticos e indemnización Art. 45 (tramo años 4–6 hasta 150 días y renuncia vs despido con causa).
2. **Activación del Casillero Web Automático (`autoLockerEnabled`):** Confirmar si permanece `false` (validación manual) o pasa a `true` en el lanzamiento de producción.
3. **Política para paquetes sin propietario en Miami ("huérfanos") y seguros (`declaredValueUsd`):** Definir tarifa/cobertura de seguro y plazo de custodia/abandono.
4. **Uso de `pdfkit` en backend para adjuntar PDF en WhatsApp:** Decidir si va en Fase 1 (aumentando dependencias y pruebas de RAM en el VPS) o se mantiene en Fase 1 únicamente el enlace digital `/recibo/:token` con impresión `@media print`.
5. **Comisiones POS (`CARD_POS`) y cuentas bancarias:** Definir bancos receptores, cuenta puente adquirente y porcentaje de comisión bancaria.
6. **Política comercial de devoluciones/anulaciones pagadas:** Reembolso en efectivo vs nota de crédito/saldo a favor para futuros fletes.

---

## 14. Recomendaciones y Plan de Corrección Priorizado

1. **Bloque 1 — Corrección Inmediata de Integridad de Datos y Seguridad (Antes de `T02`):**
   - Agregar `EmployeeReceivable`, `DeliveryReceipt` (con `publicToken`), `ManifestStatus`, ubicación física en bodega, `ShipmentIncident`, campos de cobro en ruta (`collectionMethod`, `collectedTransferNio`, `settledInCashSession`) y quitar `@unique` de `Shipment.warehouseReceipt`.
   - Blindar trigger `fn_prevent_journal_entry_mutation` + validación SQL de `AccountingPeriod = CLOSED`.
   - Añadir autenticación/firma al webhook `POST /api/v1/webhooks/cargotrack-account` y definir URL firmada para `/api/v1/uploads/:filename`.
2. **Bloque 2 — Corrección Financiera, Normativa y API (`T08`–`T23`):**
   - Corregir fórmula Art. 45 (`130` vs `150` días), IR comisiones y techo INSS tras visto bueno contable.
   - Unificar tolerancia de redondeo cambiario a `<= C$ 0.05` y aclarar opcionalidad de IVA en §5.1.
   - Incorporar operaciones de **Depósito Caja→Banco**, **Liquidación `CARD_POS`** y **Anulación con reembolso**.
   - Completar todos los esquemas Zod faltantes en §7.2 (incluyendo `idempotencyKey` en `Payment`, `batch-deliver`, `delivery-stops/:id/fail` y corrigiendo `accuracyMeters` en `AttendancePunchSchema`).
3. **Bloque 3 — Alineación Documental y OpenCode (`AGENTS.md` & `REQUERIMIENTOS`):**
   - Actualizar `PROPUESTA_PAQUETES_JINOTEGA.md` (4 hitos WhatsApp, IVA opcional, lotes).
   - Reparar tabla `T24`–`T34` en §9, alinear `T12B` en Fase 1 en todo documento, definir transición del prototipo `/src` hacia `/frontend/src` en `AGENTS.md`, agregar `healthcheck` a `docker-compose.yml` y redactar `MATRIZ_TRAZABILIDAD.md` completa con criterios de aceptación verificables por módulo.

---

## 15. Evaluación Final (0 a 100)

| Dimensión | Puntuación | Justificación Objetiva |
| :--- | :---: | :--- |
| **Integridad documental** | **64 / 100** | Alta riqueza en reglas, pero contradicciones confirmadas entre `PROPUESTA` y `REQUERIMIENTOS`, discrepancias internas (`0.01` vs `0.05`, `T12B` F1/F2), tabla `T24–T34` malformada y prototipo `/src` no conciliado con `AGENTS.md`. |
| **Cobertura funcional** | **70 / 100** | Cubre muy bien mostrador, motomandados, mandados, caja ciega y WhatsApp consolidado, pero omite ubicaciones físicas/inventarios de bodega, incidencias (daño/extravío), ciclo completo de manifiestos y tesorería Caja→Banco. |
| **Consistencia de reglas de negocio** | **68 / 100** | Decisiones comerciales claras (peso exacto, mono-cliente, retiro crédito, 4 hitos), pero contradicciones en `accuracyMeters`, IVA en ejemplos contables y manejo de paquetes `EN_RUTA_ENTREGA` cobrados en caja. |
| **Arquitectura técnica** | **66 / 100** | Stack viable para VPS 4 GB con Caddy/Docker/PostgreSQL `SKIP LOCKED`, pero `schema.prisma` y §7.2 Zod están desfasados respecto a los requisitos funcionales y faltan `healthchecks` y patrón de imágenes privadas. |
| **Seguridad** | **62 / 100** | Buen diseño RBAC y HMAC en Meta WhatsApp, pero crítico fallo de autenticación ausente en webhook CargoTrack, mutabilidad parcial en glosa de `JournalEntry` y falta de URL firmada definida para `/uploads`. |
| **Integridad financiera** | **60 / 100** | Motor de partida doble con triggers es excelente base, pero faltan `EmployeeReceivable`, `collectionMethod` en ruta, depósito Caja→Banco, cuenta puente POS y reconciliación de anulaciones pagadas. |
| **Trazabilidad logística** | **65 / 100** | Buena trazabilidad de entrega (`DeliveryChannel` + GPS), pero sin estado de `Manifest`, sin ubicación física de bodega, sin soporte multi-pieza por `WR` (`@unique`) y sin recibo consolidado persistido en Prisma. |
| **Cobertura de pruebas** | **50 / 100** | Existe disciplina TDD enunciada en `AGENTS.md`, pero §10 carece de matriz de pruebas por módulo, pruebas de concurrencia en caja/stock, pruebas de fallos HTTP y pruebas de recuperación. |
| **Preparación para desarrollo con agentes IA** | **67 / 100** | `AGENTS.md` con `obra/superpowers` es muy claro metodológicamente, pero los huecos en Prisma, Zod, `T24–T34` y transición del prototipo `/src` forzarán al agente a improvisar si no se corrigen antes. |

### Veredicto Final: **`APTO CON OBSERVACIONES`**
Puede autorizarse la etapa de **corrección documental dirigida** y la preparación base de infraestructura (`T01`), **pero NO debe iniciarse la generación definitiva del esquema Prisma, API financiera, motomandados ni motor MITRAB hasta corregir los 8 hallazgos CRÍTICOS y los hallazgos ALTOS aplicables**.
