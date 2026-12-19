# Configuración de sucursales y usuarios — Plan de implementación

**Goal:** Administrar sucursales y usuarios desde la interfaz `Configuración` usando las APIs existentes.

**Architecture:** Cliente API tipado en `frontend/src/api.ts`; vista `SettingsView.tsx` con pestañas Sucursales y Usuarios, modales de alta/edición y restablecimiento de contraseña; `App.tsx` refresca la sesión de sucursales tras cambios.

**Tech Stack:** React 19 + Vite 8 + TypeScript 5 + Vitest; Express 4 + Prisma 6 (endpoints ya existentes).

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §2.3, §3.13, §3.21–§3.23; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` gestión de usuarios/sucursales.

## Global Constraints

- Solo `ADMIN` administra sucursales y usuarios.
- Una sola sucursal principal activa; backend bloquea desactivar/quitar principal con `MAIN_BRANCH_REQUIRED`.
- No existe `tenantId`: la empresa es única y las sucursales son operativas.
- Contraseña mínima de usuario: 12 caracteres; nunca mostrar ni guardar contraseñas.
- Roles válidos: `ADMIN`, `CAJERO`, `OPERADOR_BODEGA`, `CONTADOR`, `REPARTIDOR`.
- Toda pantalla maneja 401 con cierre de sesión y errores del backend en español.

## Tareas

### Task 1: Cliente API de configuración
- [ ] Agregar pruebas en `frontend/src/api.test.ts` para `listBranches` con detalle, `createBranch`, `updateBranch`, `listUsers`, `createUser`, `updateUser`, `resetUserPassword`.
- [ ] Implementar tipos `BranchDetail`, `ManagedUser`, `CreateBranchInput`, `UpdateBranchInput`, `CreateUserInput`, `UpdateUserInput` y métodos en `frontend/src/api.ts`.

### Task 2: Vista Configuración
- [ ] Crear `frontend/src/views/SettingsView.tsx` con pestañas:
  - Sucursales: listado, estado, principal, geocerca, coordenadas; modal crear/editar con validación; no permitir desactivar ni quitar principal.
  - Usuarios: búsqueda/filtro, listado con rol, sucursales asignadas, estado y último acceso; modal crear/editar; restablecer contraseña con confirmación.
- [ ] Agregar estilos en `frontend/src/styles.css`.
- [ ] Conectar en `frontend/src/App.tsx`: `SettingsView`, quitar badge `Pronto`, refrescar sesión (`api.me`) tras cambios de sucursal y ajustar sucursal activa si deja de estar disponible.

### Task 3: Verificación y despliegue
- [ ] Ejecutar tests frontend y backend, typecheck, builds y `node scripts/check-safe-tracked.mjs`.
- [ ] Revisión fresca, corregir Critical/Important, fusionar a `main`, empujar y redesplegar Coolify.
