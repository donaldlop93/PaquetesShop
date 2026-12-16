# AGENTS.md — Guía Maestra de Desarrollo para OpenCode + `obra/superpowers`

> **Proyecto:** Paquetes Jinotega — Sistema Integral de Paquetería, Motomandados, RRHH (MITRAB/GPS), Contabilidad Bimoneda y Web Pública Marca Blanca.
> **Documento de especificación:** [`docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`](./docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md) y [`docs/spec/README.md`](./docs/spec/README.md)
> **Metodología obligatoria:** [`obra/superpowers`](https://github.com/obra/superpowers)

---

## 1. Instalación y Activación de `obra/superpowers` en OpenCode

OpenCode usa plugins nativos y lee automáticamente `AGENTS.md` en la raíz del repositorio. No uses symlinks manuales.

### Opción A — Instalación automática asistida dentro de OpenCode

Abre la sesión en la raíz del proyecto y ejecuta:

```text
Fetch and follow instructions from https://raw.githubusercontent.com/obra/superpowers/refs/heads/main/.opencode/INSTALL.md
```

### Opción B — Configuración directa en `opencode.json`

Agrega el plugin en el archivo global (`~/.config/opencode/opencode.json`) o del proyecto (`./opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "superpowers@git+https://github.com/obra/superpowers.git"
  ]
}
```

Para OpenCode V1 (legacy), usa la clave `plugin` en lugar de `plugins`.

### Verificación de las skills

1. Reinicia OpenCode para que descargue el plugin y registre hooks y skills.
2. En el chat, ejecuta: `Tell me about your superpowers`.
3. Confirma que estén disponibles: `using-git-worktrees`, `brainstorming`, `writing-plans`, `executing-plans`, `subagent-driven-development`, `test-driven-development`, `systematic-debugging`, `requesting-code-review`, `receiving-code-review`, `verification-before-completion` y `finishing-a-development-branch`.

---

## 2. Flujo Obligatorio de Ejecución con `obra/superpowers`

Todo agente que trabaje este repositorio debe respetar el pipeline sin saltarse etapas:

1. **`using-git-worktrees`:** trabajar cada bloque o fase en una rama/worktree limpio antes de fusionar a `main`. Nunca commitear directo a `main`.
2. **`brainstorming`:** antes de programar un módulo, leer la sección correspondiente de `docs/spec/`. No re-preguntar decisiones ya cerradas en el handoff; solo clarificar detalles técnicos no especificados o dependencias externas reales.
3. **`writing-plans`:** descomponer el trabajo en tareas atómicas con rutas exactas, contratos y comando de verificación por paso.
4. **`test-driven-development`:** toda lógica financiera, fiscal, logística o de concurrencia nace con una prueba que falla primero. Escribir la prueba, verla fallar, implementar lo mínimo y verificar la suite completa.
5. **`executing-plans` / `subagent-driven-development`:** ejecutar el plan tarea por tarea respetando los contratos API, el esquema Prisma y los límites de memoria del VPS.
6. **`systematic-debugging`:** ante cualquier error de compilación, migración, trigger SQL, Docker o API, diagnosticar la causa raíz con evidencia antes de modificar código.
7. **`verification-before-completion` + `requesting-code-review` + `finishing-a-development-branch`:** no cerrar una tarea sin `tsc --noEmit`, build de producción, suite de tests en verde y revisión contra los criterios de aceptación.

---

## 3. Reglas de Negocio y Referencias

La especificación operativa está en `docs/spec/`, con esta precedencia:

1. `HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` (decisiones validadas; gana ante conflicto).
2. `REQUERIMIENTOS_TECNICOS_COMPLETOS.md` (detalle técnico no contradictorio).
3. `AUDITORIA_DOCUMENTAL.md` (`AUD-001`–`AUD-034`, diagnóstico y correcciones).

Reglas críticas que no se pueden reinterpretar:

- **Stack:** backend Node 22 + TypeScript 5.x + Express 4 + Prisma 6 + PostgreSQL 16 + Zod. Frontend React 19 + Vite 8 + TypeScript 5.x. Cero Puppeteer/Chromium.
- **VPS 4 GB:** `postgres` 1024M, `backend` 640M (`NODE_OPTIONS=--max-old-space-size=448`), `frontend` 64M, `caddy` 128M; swap 2 GB.
- **Tarifas e IVA:** peso real exacto en libras (`minWeight=0`, `roundUpWeight=false`, sin peso volumétrico). `$6.50/lb AIR` y `$2.50/lb MAR`. Único flag de IVA: `Tariff.isTaxable` (default `false`). Prohibido `taxExempt` o `applyTax`. `taxOriginal` es solo monto calculado.
- **Descuentos:** `DiscountRule` solo por `ADMIN`, porcentaje por cliente o tarifa, precedencia cliente sobre tarifa, sin acumular, sobre flete antes de IVA, con snapshot en guía/comprobante.
- **Estados:** `ShipmentStatus` usa `EN_PAIS_DESTINO` (no `EN_ADUANA`) e incluye `ANULADO`. Códigos CargoTrack: `1→REGISTRADO`, `4→EN_BODEGA_MIAMI`, `14→EN_TRANSITO`, `15→EN_PAIS_DESTINO`, `18→ENTREGADO`.
- **Bodega y rastreo:** `WarehouseReceipt` 1:N `Shipment` (`warehouseReceiptId`, nunca único en `Shipment`). Rastreo público por `PJ-...`, `WR-...` o tracking de tienda, sin PII; `WR` puede mostrarse, el nombre CargoTrack y códigos internos no.
- **Sucursales:** una empresa, varias sucursales, sin `tenantId`. `Branch`/`branchId` en operación y `UserBranch` para acceso. Una sola sucursal principal (`isMain=true`).
- **Contabilidad:** moneda funcional `NIO`, `Decimal(14,2)`, `ROUND_HALF_UP`, asientos cuadrados al centavo; inmutabilidad y bloqueo de período cerrado por trigger SQL; tolerancia de ajuste cambiario `<= C$ 0.05` a `5301.02`.
- **Caja, pagos y crédito:** arqueo ciego real; sobrantes como pasivo `CashOverage` pendiente, sin ingreso automático ni neteo; faltantes a `1103.02`. Pago parcial y crédito solo con `creditEnabled` y dentro de `creditLimitNio`; saldo vencido a 30 días bloquea nuevo crédito salvo excepción auditada de `ADMIN`.
- **Moto mandados y offline:** offline solo `CASH_NIO`, `CASH_USD`, `PREPAID_OR_CREDIT`; `TRANSFER_NIO` y tarjeta bloqueados sin conexión. Cola IndexedDB con `idempotencyKey`, comprobante provisional y cierre de ruta bloqueado hasta conciliar. Dos intentos de entrega incluidos; tarifa de zona separada del flete según §3.19–§3.20 del handoff.
- **RRHH/GPS:** geocerca 120 m; todo intento se registra con `distanceMeters`, `accuracyMeters`, `outOfGeofenceFlag`, `lowAccuracyFlag`, sin rechazar por precisión ni inventar coordenadas.
- **WhatsApp:** solo 4 hitos (`EN_BODEGA_MIAMI`, `EN_BODEGA_JINOTEGA`, `EN_RUTA_ENTREGA`, `ENTREGADO`), opt-in explícito, consolidación 90 s, worker `SKIP LOCKED` y webhook HMAC. PDF `pdfkit` en Carta desde snapshot inmutable.
- **Seguridad:** secretos solo en `.env`; nunca en frontend, Git, docs, logs, tests o capturas. Validación Zod, RBAC por sucursal y rate limit en rutas públicas. API key de CargoTrack se rota al iniciar programación y antes de producción.

Los detalles completos y las decisiones Q1–Q35 están en `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3–§9.
