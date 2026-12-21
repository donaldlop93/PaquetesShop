# CargoTrack portal fallback (contingencia de solo lectura)

> **Clasificación:** interno. No contiene credenciales ni cookies reales.
> **Regla:** el API XML oficial de CargoTrack sigue siendo la fuente primaria. Este módulo es un fallback manual, aislado y de **solo lectura**, apagado por defecto.

## 1. Objetivo

El portal interno de CargoTrack (`gc.cargotrack.net`) es una aplicación ASP clásica que renderiza HTML en el servidor. No expone JSON ni XHR para estas consultas. El módulo `backend/src/integrations/cargotrack-portal/` permite consultar bodega y detalle con `fetch` nativo cuando el API XML no esté disponible o no haya credenciales API válidas.

No reemplaza al API XML, no sincroniza automáticamente guías, no escribe datos y no está conectado a rutas públicas ni al flujo principal de sincronización.

## 2. Alcance permitido

- `POST /appl2.0/agent/whs.asp` con los campos `warehouse_id`, `tracking_number`, `shipper`, `reference`, `consignee`, `total_pieces`, `onhand`; paginación con `offset=15,30,45...`.
- `GET /appl2.0/agent/whs_detail.asp?id=...`.
- Cuenta autorizada de la empresa, navegación manual normal.
- Prohibido: escrituras, modificar envíos, automatizar masivamente, evadir CAPTCHA o controles de acceso, usar cuentas ajenas, guardar HTML real con PII en Git.

## 3. Variables de entorno

Agregar solo en `.env` del servidor o en variables de Coolify. Nunca en Git, frontend, docs, capturas o chat.

```dotenv
CARGOTRACK_PORTAL_FALLBACK_ENABLED=false
CARGOTRACK_PORTAL_BASE_URL=https://gc.cargotrack.net
CARGOTRACK_PORTAL_COOKIE=
```

- `CARGOTRACK_PORTAL_FALLBACK_ENABLED`: `false` por defecto. Con `false` no se ejecuta ninguna petición de red.
- `CARGOTRACK_PORTAL_BASE_URL`: debe ser `https://gc.cargotrack.net`.
- `CARGOTRACK_PORTAL_COOKIE`: cabecera `Cookie` de una sesión válida del portal, obtenida manualmente por personal autorizado. Vacía por defecto. Si está vacía, el cliente responde `CARGOTRACK_PORTAL_NOT_CONFIGURED` sin tocar la red.

## 4. Exportar HAR y obtener la cookie manualmente

1. Abrir sesión en el portal con la cuenta autorizada, en un navegador de trabajo.
2. Abrir herramientas de desarrollador, pestaña **Network**.
3. Realizar una búsqueda de bodega o abrir un detalle manualmente.
4. Exportar las peticiones como `.har`. El archivo `.har` contiene cookies y datos reales: **no versionarlo**.
5. Copiar solo el valor de la cabecera `Cookie` de la petición `whs.asp` o `whs_detail.asp` y pegarlo en `CARGOTRACK_PORTAL_COOKIE` del `.env` local o de Coolify, nunca en un archivo versionado.
6. Borrar el `.har` y cualquier dump HTML local al terminar. `.gitignore` bloquea `*.har`, `cookies.json`, `*.cookie`, `storage-state.json`, `har/`, `dumps/` y `*.dump.html`.

### Analizar un HAR de forma saneada

```bash
node scripts/analyze-cargotrack-har.mjs ruta/local/portal.har
```

El script:

- filtra recursos estáticos (JS, CSS, imágenes, fuentes);
- lista peticiones HTML/GET/POST relevantes;
- redacta `Authorization`, `Cookie`, `Set-Cookie` y `X-CSRF-Token`, y parámetros sensibles de query;
- imprime plantillas TypeScript y Python saneadas con placeholders;
- no debe guardarse la salida con datos reales en el repositorio.

## 5. Prueba local segura

Con el flag todavía apagado, ejecutar las pruebas unitarias con fixtures HTML sintéticos (sin PII real):

```bash
npm.cmd --workspace backend test -- --run tests/cargotrack-portal.test.ts tests/cargotrack-portal-config.test.ts
```

Prueba manual controlada (solo en local, con cookie temporal en `.env` no versionado):

1. Mantener `CARGOTRACK_PORTAL_FALLBACK_ENABLED=false` y verificar que no hay red.
2. Activar `CARGOTRACK_PORTAL_FALLBACK_ENABLED=true` solo en local y con cookie vigente.
3. Invocar el módulo desde un script local no versionado o consola de desarrollo para `searchWarehouse({ trackingNumber: '...' })` y `getWarehouseDetail(id)`.
4. Verificar que la respuesta normalizada contiene los campos esperados y que los logs no muestran la cookie ni el HTML completo.
5. Al terminar, apagar el flag y borrar la cookie del entorno local.

## 6. Comportamiento y errores

- Timeout: 15 segundos.
- Concurrencia: 1; pausa mínima entre peticiones: 1.5 segundos.
- Reintentos: máximo 3 intentos con backoff exponencial solo para HTTP 429, 502, 503 y 504.
- `401`/`403`: `CARGOTRACK_PORTAL_SESSION_EXPIRED` (sin reintento).
- `429` persistente: `CARGOTRACK_PORTAL_RATE_LIMITED`.
- HTML sin estructura esperada: `CARGOTRACK_PORTAL_PARSE_ERROR`.
- Flag apagado: `CARGOTRACK_PORTAL_DISABLED` sin red.
- Cookie ausente: `CARGOTRACK_PORTAL_NOT_CONFIGURED` sin red.
- Redirects no se siguen automáticamente; se reportan como error HTTP.
- Los logs solo incluyen operación, intento, estado HTTP y duración; nunca cookie, tokens, body ni HTML completo.

## 7. Limitaciones

- El HTML del portal puede cambiar sin aviso; el parser falla explícitamente con `CARGOTRACK_PORTAL_PARSE_ERROR` en lugar de inventar valores.
- La cookie de sesión expira y debe renovarse manualmente. No hay login automático ni almacenamiento de credenciales.
- No es API oficial; no hay contrato de estabilidad ni garantía de disponibilidad.
- Solo lectura y uso manual/controlado; no está conectado a la sincronización principal.
- El fallback no sustituye la confirmación de URL/API key/agent_id del API XML oficial.

## 8. Plan de contingencia

1. Mantener el API XML oficial como primario y monitorear los errores de sincronización.
2. Si el API XML falla o faltan credenciales, confirmar que el incidente requiere consulta manual y que existe cuenta autorizada.
3. Renovar la cookie manualmente y habilitar el flag solo en el entorno controlado requerido.
4. Consultar bodega/detalle con el módulo aislado; no ejecutar sincronización masiva ni escrituras.
5. Registrar el incidente y la duración del uso de contingencia.
6. Al restablecerse el API XML, deshabilitar el flag y retirar la cookie temporal.

## 9. Rollback

- Apagar el fallback: `CARGOTRACK_PORTAL_FALLBACK_ENABLED=false`.
- Limpiar `CARGOTRACK_PORTAL_COOKIE` del entorno.
- Reiniciar el backend si se cambió el entorno en ejecución.
- Como el módulo no está conectado a rutas ni sync, el rollback no requiere migraciones ni cambios de datos.
- Si se agregó alguna variable en Coolify, eliminarla o dejarla vacía con el flag en `false`.

## 10. Rotación de cookie y credenciales

- Rotar la cookie ante cualquier sospecha de exposición, cambio de contraseña, cierre de sesión del navegador o vencimiento.
- Cerrar la sesión del navegador usada para extraer la cookie después de actualizar el entorno.
- Nunca almacenar cookies en Git, docs, capturas, tickets, chat ni logs.
- Revisar `node scripts/check-safe-tracked.mjs` antes de cada commit.
- Si una cookie real se filtró, invalidarla de inmediato en el portal y generar una nueva sesión; no intentar “limpiarla” del historial de Git.
