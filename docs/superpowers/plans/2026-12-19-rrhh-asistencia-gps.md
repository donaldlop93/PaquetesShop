# RRHH, asistencia GPS y motor MITRAB — Plan de implementación

**Goal:** Gestionar empleados, registrar asistencia GPS con banderas de geocerca/precisión, permisos y calcular prestaciones MITRAB/INSS/IR.

**Architecture:** Utilidades puras (`haversine.ts`, `mitrab.service.ts`), servicio y rutas Prisma `hr.service.ts`/`hr.routes.ts` con RBAC por rol/sucursal, y vista `HrView.tsx` en el frontend.

**Tech Stack:** Express 4 + Prisma 6 + PostgreSQL 16 + Zod; React 19 + Vite 8.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.14, §7.2 AUD-009/AUD-018, §8; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.4 y §7.

## Global Constraints

- Todo intento GPS autenticado se registra; nunca se rechaza ni se inventan coordenadas.
- Geocerca por sucursal `geofenceRadiusM` (120 m por defecto) con Haversine.
- `outOfGeofenceFlag = distanceMeters > radio`; `lowAccuracyFlag = accuracy ausente o > 150`.
- Empleado no edita ni borra marcajes; corrección solo `ADMIN` con motivo y auditoría.
- Empleado no ve asistencia de otros ni datos salariales ajenos; `ADMIN`/`CONTADOR` ven toda la sucursal.
- Fórmulas MITRAB: vacaciones `dias/30*2.5`, aguinaldo `/360` con tope 360 días del período legal, Art. 45 tramos 30/20 días con tope 150 días, INSS laboral 7% y patronal 21.5% con techo cotizable, INATEC 2%, IR progresivo anual /12.
- `PayrollRun` mensual masivo queda Fase 2; este bloque entrega cálculo/preview.

## Tareas

### Task 1: Utilidades puras TDD
- [ ] `backend/src/utils/haversine.ts` con `haversineDistanceMeters`.
- [ ] `backend/src/services/mitrab.service.ts` con vacaciones, aguinaldo, Art. 45, INSS/INATEC e IR.
- [ ] Tests `backend/tests/mitrab.test.ts`.

### Task 2: Empleados, asistencia, permisos y beneficios
- [ ] Tests integración `backend/tests/db/hr-routes.test.ts` primero.
- [ ] Implementar `backend/src/services/hr.service.ts` y `backend/src/routes/hr.routes.ts`, montar `/api/v1/hr` en `app.ts`.
- [ ] Empleados GET/POST/PATCH; asistencia POST/GET/PATCH corrección; permisos GET/POST/decisión; `GET /employees/:id/benefits-preview`.

### Task 3: Frontend RRHH
- [ ] Tipos/métodos en `frontend/src/api.ts` y tests.
- [ ] `frontend/src/views/HrView.tsx` con pestañas Asistencia, Empleados, Permisos y Prestaciones según rol; GPS real con `navigator.geolocation`, sin coordenadas inventadas.
- [ ] Conectar en `App.tsx`/nav.

### Task 4: Verificación y despliegue
- [ ] Tests frontend/backend, typecheck, builds, `check-safe-tracked`, revisión fresca, corregir hallazgos, fusionar a `main`, push y redeploy Coolify.
