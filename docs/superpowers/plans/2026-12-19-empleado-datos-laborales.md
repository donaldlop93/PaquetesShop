# Datos ampliados de empleado (MINTRAB) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Ampliar la ficha de empleado con datos personales, contacto, contacto de emergencia y puesto para expediente laboral.

**Architecture:** Columnas nullable en `EmployeeProfile`, contratos Zod/servicio/serializador en RRHH y secciones nuevas en el modal de empleado.

**Tech Stack:** Prisma 6 + PostgreSQL 16, Express/Zod, React/Vite, Vitest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.14 y requisitos de expediente laboral.

## Global Constraints

- Migración nullable; no rompe empleados existentes.
- `nationalId` sigue único; `inssNumber` sigue único nullable.
- Fechas `YYYY-MM-DD`; teléfonos opcionales normalizados a 8 dígitos Nicaragua o E.164 `505XXXXXXXX`.
- Auditoría `EMPLOYEE_UPDATED` conserva before/after.

## Tasks

- [ ] **Task 1: Esquema y migración**
  - Agregar a `EmployeeProfile`: `birthDate`, `gender`, `maritalStatus`, `nationality`, `address`, `mobilePhone`, `homePhone`, `jobTitle`, `emergencyContactName`, `emergencyContactRelationship`, `emergencyContactPhone`, `dependentsCount`.
  - Crear migración `20261219060000_employee_profile_details`.
  - Verificar `prisma generate` y `migrate deploy` local.

- [ ] **Task 2: Backend RRHH**
  - Extender `CreateEmployeeInput`, `UpdateEmployeeInput`, schemas Zod, `serializeEmployee`, `createEmployee` y `updateEmployee`.
  - Validar `birthDate` válida y anterior a hoy; `dependentsCount` entero 0..30; celular/teléfono/contacto; si hay un dato de contacto de emergencia exigir nombre y teléfono.
  - Auditar before/after incluyendo nuevos campos.
  - Extender `backend/tests/db/hr-routes.test.ts` con creación/edición, validaciones y conflicto de cédula.

- [ ] **Task 3: Frontend**
  - Extender `CreateEmployeeInput`/`UpdateEmployeeInput`/`Employee` en `frontend/src/api.ts`.
  - `HrView.tsx`: secciones Datos personales, Contacto y Contacto de emergencia en alta/edición; resumen en tabla; errores de validación.
  - Agregar pruebas de contrato API si aplica.

- [ ] **Task 4: Verificación y despliegue**
  - Suite backend con `TEST_DATABASE_URL`, typecheck/build backend, tests/build frontend, `node scripts/check-safe-tracked.mjs`.
  - Revisión fresca, corregir hallazgos, merge a `main`, push `origin/main`, redeploy Coolify y `prisma migrate deploy` en laboratorio, verificar público.
