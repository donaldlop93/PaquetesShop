# Manual para obtener las credenciales de WhatsApp Cloud API (Meta)

Este manual explica cómo obtener los datos que faltan para activar las respuestas y notificaciones de WhatsApp en Paquetes Jinotega. No escribas credenciales reales en este documento, en Git, en capturas ni en el chat.

## 1. Datos que necesita el sistema

| Variable | Dónde se obtiene | Uso |
|---|---|---|
| `WHATSAPP_ENABLED` | Valor fijo `true` | Activa el worker de envío |
| `META_GRAPH_VERSION` | Valor fijo `v21.0` (o versión vigente en el panel de Meta) | Versión de Graph API |
| `META_PHONE_NUMBER_ID` | WhatsApp > API Setup | ID del número remitente |
| `META_WABA_ID` | WhatsApp > API Setup | ID de la cuenta de WhatsApp Business |
| `META_ACCESS_TOKEN` | App de Meta / System User | Token de envío de mensajes |
| `META_APP_SECRET` | App Settings > Basic | Validar firma HMAC del webhook |
| `META_WEBHOOK_VERIFY_TOKEN` | Valor inventado por nosotros | Verificación del webhook |

Todas se cargan en Coolify: **Paquetes Jinotega → aplicación → Environment Variables**. No se guardan en archivos del repositorio.

## 2. Crear o abrir la app de Meta

1. Entra a <https://developers.facebook.com/apps/>.
2. Crea una app tipo **Business** o abre la app existente de Paquetes Jinotega.
3. En el panel de la app, agrega el producto **WhatsApp**.
4. Vincula el **Business Portfolio** de la empresa.

Para pruebas se puede usar el número de prueba que Meta entrega con la app. Para producción se debe usar un número propio de WhatsApp Business, con método de pago y verificación de negocio cuando Meta lo solicite.

## 3. Obtener `META_PHONE_NUMBER_ID` y `META_WABA_ID`

1. En el panel de la app entra a **WhatsApp → API Setup**.
2. Copia el **Phone number ID**. Ese valor va en `META_PHONE_NUMBER_ID`.
3. Copia el **WhatsApp Business Account ID**. Ese valor va en `META_WABA_ID`.
4. Si usarás el número de prueba, agrega tu celular en **To** y confirma el código que Meta envía. Solo podrás enviar a números autorizados en modo prueba.

No confundas el número de teléfono visible con el `Phone number ID`. El sistema usa el ID numérico.

## 4. Obtener `META_ACCESS_TOKEN`

### Opción A: prueba rápida (temporal)

En **WhatsApp → API Setup** puedes copiar el token temporal que Meta muestra. Sirve para pruebas por pocas horas; no sirve para producción.

### Opción B: token permanente (recomendado para producción)

1. Entra a **Business Settings → Users → System Users** del Business Portfolio.
2. Crea un system user, por ejemplo `paquetes-whatsapp-bot`.
3. Asígnale acceso a la app de Meta y a la cuenta de WhatsApp Business.
4. Genera un token para ese system user con los permisos:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
5. Copia el token una sola vez y guárdalo directamente en `META_ACCESS_TOKEN` de Coolify.

No pegues el token en el chat ni lo guardes en el repositorio. Si se filtra, revócalo y genera otro.

## 5. Obtener `META_APP_SECRET`

1. En la app de Meta entra a **App Settings → Basic**.
2. Copia el **App Secret**.
3. Guárdalo en `META_APP_SECRET` de Coolify.

El backend usa este valor para validar la cabecera `X-Hub-Signature-256` del webhook. Si el valor no coincide, el webhook responde `401 INVALID_SIGNATURE`.

## 6. Crear `META_WEBHOOK_VERIFY_TOKEN`

No lo entrega Meta. Créalo como una cadena larga y aleatoria, por ejemplo con un gestor de contraseñas. Debe coincidir exactamente entre:

- La variable `META_WEBHOOK_VERIFY_TOKEN` en Coolify.
- El campo **Verify token** del webhook en Meta.

## 7. Configurar el webhook en Meta

1. En la app de Meta entra a **WhatsApp → Configuration**.
2. En **Webhook**, pulsa **Edit**.
3. Usa esta URL:

   ```text
   https://paquetesshop.rinconmix.store/api/v1/webhooks/whatsapp
   ```

   Si cambia `APP_DOMAIN`, actualiza también esta URL en Meta.

4. En **Verify token** escribe el mismo valor de `META_WEBHOOK_VERIFY_TOKEN`.
5. Pulsa **Verify and save**. El backend debe devolver el challenge correctamente.
6. En **Webhook fields**, suscribe el campo `messages`.
7. Verifica que la app esté suscrita a la cuenta de WhatsApp Business (WABA). Si Meta lo pide, usa **Manage** o la suscripción de la app a la WABA.

## 8. Crear las plantillas de mensajes

Las notificaciones usan plantillas aprobadas por Meta, idioma `es`, categoría `UTILITY`. En **WhatsApp Manager → Message templates**, crea estas plantillas con los nombres exactos:

| Nombre | Uso | Variables del cuerpo |
|---|---|---|
| `paquete_miami_wr_v1` | Paquete recibido en Miami | `{{1}}` cliente, `{{2}}` lista de guías, `{{3}}` peso total, `{{4}}` enlace de rastreo |
| `paquete_listo_retiro_v1` | Paquete listo en Jinotega | `{{1}}` cliente, `{{2}}` lista de guías, `{{3}}` dirección de sucursal, `{{4}}` saldo |
| `paquete_en_ruta_v1` | Paquete en ruta | `{{1}}` cliente, `{{2}}` lista de guías, `{{3}}` repartidor, `{{4}}` monto a pagar |
| `paquete_entregado_v1` | Paquete entregado | `{{1}}` cliente, `{{2}}` lista de guías, `{{3}}` receptor, `{{4}}` resumen de pago |

Cada plantilla debe tener exactamente las variables `{{1}}` a `{{4}}` en el cuerpo. Espera la aprobación de Meta antes de activar producción.

## 9. Cargar variables en Coolify

En **Environment Variables** de la app, completa:

```env
WHATSAPP_ENABLED=true
META_GRAPH_VERSION=v21.0
META_PHONE_NUMBER_ID=
META_WABA_ID=
META_ACCESS_TOKEN=
META_APP_SECRET=
META_WEBHOOK_VERIFY_TOKEN=
```

Guarda los cambios y haz **Redeploy**.

## 10. Probar la configuración

### 10.1 Verificar el webhook

Con el backend desplegado, visita en el navegador o con `curl`:

```text
https://paquetesshop.rinconmix.store/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=TU_VERIFY_TOKEN&hub.challenge=12345
```

Debe responder `12345` en texto plano. Si responde `503 WHATSAPP_NOT_CONFIGURED`, falta `META_WEBHOOK_VERIFY_TOKEN` en el backend. Si responde `403 WHATSAPP_VERIFY_FAILED`, el token no coincide.

### 10.2 Probar un envío controlado

1. Crea o usa un cliente con `whatsappOptIn=true` y un teléfono autorizado en el número de prueba.
2. Genera una notificación de prueba en la base de datos o provoca un cambio de estado permitido (`EN_BODEGA_JINOTEGA`).
3. Revisa en Coolify los logs del backend y en la base de datos la tabla `NotificationOutbox`.
4. La fila debe pasar de `PENDING` a `SENT` y obtener un `wamid`.
5. Meta debe reportar el webhook como `delivered` o `read` cuando corresponda.

### 10.3 Probar opt-out

Envía desde el WhatsApp del cliente la palabra `BAJA` al número de negocio. El webhook debe marcar la cola pendiente como `OPTED_OUT` y actualizar `whatsappOptIn=false`, `whatsappOptOutAt` con fecha. Un mensaje distinto de baja reactiva el opt-in con `optInSource=WHATSAPP_INBOUND`.

## 11. Errores frecuentes

| Error | Causa probable | Solución |
|---|---|---|
| `503 WHATSAPP_NOT_CONFIGURED` | Falta `META_WEBHOOK_VERIFY_TOKEN` o no hay config | Cargar variables y redeploy |
| `403 WHATSAPP_VERIFY_FAILED` | Verify token distinto | Igualar el valor en Meta y Coolify |
| `401 INVALID_SIGNATURE` | `META_APP_SECRET` incorrecto | Copiar de nuevo App Secret |
| Error 190 de Meta | Token vencido o revocado | Generar nuevo token permanente |
| Error 132000 / 132001 | Nombre o idioma de plantilla incorrecto | Verificar plantilla aprobada y idioma `es` |
| Error 131030 | Número destinatario no autorizado en modo prueba | Agregar el número en API Setup o pasar a producción |
| No llega nada | `WHATSAPP_ENABLED=false`, falta opt-in o worker sin conexión | Revisar variable, `whatsappOptIn` y logs |

## 12. Lista de verificación final

- [ ] `META_PHONE_NUMBER_ID` cargado.
- [ ] `META_WABA_ID` cargado.
- [ ] `META_ACCESS_TOKEN` permanente cargado y no expuesto.
- [ ] `META_APP_SECRET` cargado.
- [ ] `META_WEBHOOK_VERIFY_TOKEN` cargado y coincide con Meta.
- [ ] Webhook verificado y campo `messages` suscrito.
- [ ] Cuatro plantillas aprobadas en español.
- [ ] Método de pago configurado para producción.
- [ ] `WHATSAPP_ENABLED=true` y redeploy realizado.
- [ ] Prueba de envío, entrega y opt-out completada.
