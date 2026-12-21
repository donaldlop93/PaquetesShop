# Manual de operación para pruebas reales con datos controlados

**Sistema:** Paquetes Jinotega ERP  
**Versión:** 1.0  
**Fecha:** 21 de diciembre de 2026  
**Dirigido a:** equipo administrativo, caja, bodega, reparto y contabilidad del negocio  
**Clasificación:** documento operativo interno para acompañamiento del piloto

> Este manual guía una prueba controlada del sistema con datos y movimientos supervisados. No sustituye la validación contable, laboral o fiscal definitiva ni reemplaza los procedimientos legales del negocio.

## 0. Control del documento

| Elemento | Detalle |
|---|---|
| Nombre | Manual de operación para pruebas reales con datos controlados |
| Versión | 1.0 |
| Fecha de emisión | 21/12/2026 |
| Responsable de emisión | Administración del proyecto Paquetes Jinotega |
| Responsable de uso | Administrador del negocio y encargados de área |
| Periodicidad de revisión | Al cierre de cada semana del piloto o ante cambio relevante |
| Canal de soporte | Contacto técnico acordado para el piloto |
| Ambiente | Producción controlada en https://paquetesshop.rinconmix.store |

**Regla de seguridad:** las contraseñas, claves de API, tokens y secretos se entregan por canal privado y nunca se escriben en este manual, en capturas, en documentos compartidos ni en Git.

## 1. Objetivo y alcance de la prueba piloto

### 1.1 Objetivo

Validar la usabilidad, la claridad de los procesos y la consistencia de los registros del ERP antes de pasar a una operación completa. La prueba se realizará con datos controlados: clientes, guías, cobros, gastos y movimientos de prueba o supervisados que permitan observar el flujo completo sin comprometer información fiscal definitiva.

### 1.2 Qué se busca validar

- Facilidad para registrar clientes, guías, cobros, gastos y entregas.
- Comprensión del arqueo de caja y de los distintos medios de pago.
- Claridad de las pantallas, mensajes de error, permisos y recibos.
- Consistencia entre la operación diaria, los reportes y la contabilidad.
- Utilidad de los módulos de RRHH, planilla, CxP y liquidaciones COD.
- Detección temprana de cambios de usabilidad o procesos que el negocio necesite ajustar.

### 1.3 Qué queda fuera de la prueba definitiva

- Presentación fiscal electrónica ante la DGI. El sistema emite comprobantes internos; la integración con proveedor autorizado DGI queda pendiente.
- Sincronización automática con la API real de CargoTrack mientras no se confirmen URL, credenciales y agente autorizado.
- Envío real de plantillas de WhatsApp mientras no estén aprobadas y activadas las variables de Meta.
- Cálculo definitivo de planilla e impuestos sin la validación previa de contador público autorizado y asesor laboral.
- Almacenamiento externo de respaldos fuera del servidor.

## 2. Preparación previa y responsabilidades

### 2.1 Antes de iniciar

1. Confirmar que existe un respaldo reciente de la base de datos y de los archivos subidos.
2. Confirmar que la sucursal principal está configurada con dirección, coordenadas y geocerca de 120 metros.
3. Verificar que cada persona tenga un usuario individual con el rol correcto y acceso únicamente a su sucursal.
4. Confirmar tarifas activas AIR y MAR, tasa de cambio vigente y catálogo de cuentas contables.
5. Definir un cliente o conjunto de clientes de prueba controlados.
6. Definir qué operaciones serán simuladas y cuáles serán reales pero supervisadas.
7. Acordar el canal de soporte y el horario de acompañamiento durante el piloto.

### 2.2 Responsabilidades

| Rol | Responsabilidad principal durante el piloto |
|---|---|
| Administrador del negocio | Aprueba alcance, usuarios, correcciones y el paso a siguiente etapa |
| Encargado de caja | Opera cobros, apertura y cierre de caja, arqueo y gastos menores |
| Encargado de bodega | Registra o importa guías, controla estados y prepara entregas |
| Repartidor | Marca asistencia, ejecuta rutas o mandados y registra entregas |
| Contador | Revisa asientos, reportes, CxP, planilla y cierres contables |
| Soporte técnico | Acompaña incidencias, revisa logs y aplica correcciones controladas |

## 3. Acceso al sistema y roles

### 3.1 Direcciones principales

| Destino | Dirección |
|---|---|
| Aplicación administrativa | https://paquetesshop.rinconmix.store/app |
| Portal público | https://paquetesshop.rinconmix.store/ |
| Rastreo público | https://paquetesshop.rinconmix.store/rastreo |
| Solicitud de casillero | https://paquetesshop.rinconmix.store/registro-casillero |
| Recibo público por token | https://paquetesshop.rinconmix.store/recibo/<token> |

### 3.2 Inicio de sesión

1. Abrir la dirección de la aplicación administrativa.
2. Ingresar el correo o usuario asignado.
3. Ingresar la contraseña personal.
4. Presionar el botón de acceso.
5. Seleccionar la sucursal de trabajo cuando corresponda.
6. Al finalizar la jornada, cerrar sesión.

**Seguridad:** no compartir usuarios ni contraseñas. Cada operación queda asociada a la cuenta que la realiza. Si una contraseña se compromete, informar de inmediato al administrador para cambiarla.

### 3.3 Roles disponibles

| Rol | Acceso principal | Restricciones relevantes |
|---|---|---|
| ADMIN | Configuración, operación, contabilidad, reportes, RRHH y planilla | Responsable de usuarios, roles y excepciones auditadas |
| CONTADOR | Contabilidad, reportes, CxP, COD, planilla y consulta operativa | No abre ni cierra cajas físicas ni despacha rutas |
| CAJERO | Panel, clientes, guías, entregas, caja, pagos, gastos y RRHH propio | No administra usuarios ni modifica configuración contable |
| OPERADOR_BODEGA | Panel, clientes, guías y entregas de bodega | No opera caja, pagos ni contabilidad |
| REPARTIDOR | Entregas y su propia asistencia | No accede a caja, contabilidad, pagos ni planilla global |

## 4. Navegación general y rutina diaria

### 4.1 Menú principal

El sistema presenta un menú lateral con accesos a Panel, Clientes, Guías, Entregas, Caja, Pagos, Liquidaciones COD, Contabilidad, Reportes, Gastos, RRHH y Configuración. Los accesos visibles dependen del rol y de la sucursal activa.

### 4.2 Rutina recomendada de apertura

1. Revisar el Panel general para confirmar sucursal, guías recientes y accesos rápidos.
2. Abrir la sesión de caja de la sucursal si el día incluirá cobros en efectivo.
3. Revisar guías pendientes de bodega, ruta o entrega.
4. Confirmar disponibilidad de repartidores y zonas de entrega.
5. Verificar tasa de cambio vigente si se cobrará en dólares.

### 4.3 Rutina recomendada de cierre

1. Completar o devolver las entregas pendientes de la ruta.
2. Liquidar las rutas abiertas.
3. Registrar todos los cobros y gastos del día.
4. Cerrar la sesión de caja mediante arqueo ciego.
5. Conciliar sobrantes o faltantes según el procedimiento.
6. Revisar reportes del día y registrar observaciones del piloto.

## 5. Configuración inicial y administración

### 5.1 Sucursales

En Configuración, pestaña Sucursales, el ADMIN puede crear o editar sucursales con código, nombre, dirección, teléfono, latitud, longitud, radio de geocerca, sucursal principal y estado activo. Solo debe existir una sucursal principal.

### 5.2 Usuarios y permisos

En Configuración, pestaña Usuarios, el ADMIN puede crear usuarios, asignar nombre completo, usuario, correo, rol y sucursales autorizadas. También puede activar o desactivar usuarios y restablecer contraseñas. El sistema conserva trazabilidad mediante bitácora de auditoría.

### 5.3 Solicitudes de casillero

En Configuración, pestaña Solicitudes de casillero, el ADMIN revisa las solicitudes recibidas desde la web pública. Puede aprobarlas, rechazarlas o dejar observaciones. Los datos personales no se muestran en el rastreo público.

### 5.4 Reglas del sistema

La pestaña Reglas del sistema permite revisar o actualizar las banderas de importación automática de CargoTrack y solicitudes automáticas de casillero, según las capacidades habilitadas para el ambiente. No cambiar estas reglas sin autorización técnica.

## 6. Clientes y casilleros

### 6.1 Registrar un cliente

1. Ir a Clientes.
2. Presionar Nuevo cliente.
3. Completar datos personales, contacto, documento fiscal o RUC cuando aplique.
4. Configurar si el cliente permite notificaciones de WhatsApp con opt-in explícito.
5. Configurar línea de crédito solo si el negocio lo autoriza: habilitar crédito, monto máximo en córdobas y condiciones.
6. Guardar y verificar que el cliente aparezca en la búsqueda.

### 6.2 Buscar y editar

Usar el buscador por nombre, teléfono, código, RUC o correo. Antes de editar un cliente, confirmar que se seleccionó el registro correcto. Los cambios de contacto o crédito deben quedar justificados en la bitácora operativa del piloto.

### 6.3 Casilleros desde la web

El cliente puede enviar una solicitud desde /registro-casillero. El administrador la revisa en Configuración y, al aprobarla, registra o asigna el número de casillero según el proceso del negocio.

## 7. Tarifas, cotización, descuentos e IVA

### 7.1 Criterio de cobro

El flete se calcula por peso real en libras. No se utiliza peso volumétrico. Las tarifas activas de referencia son AIR y MAR. El precio se expresa en la moneda configurada de la tarifa y se convierte a córdobas usando la tasa vigente cuando corresponde.

### 7.2 IVA

El IVA se aplica únicamente cuando la tarifa tiene el indicador de impuesto activo. No existen banderas alternativas de exención. El monto de IVA original es solo un importe calculado y la base contable se registra en córdobas.

### 7.3 Descuentos

Los descuentos solo pueden ser administrados por ADMIN. Se definen por porcentaje y pueden aplicar al cliente o a la tarifa, con precedencia del descuento de cliente cuando ambas reglas existan. Los descuentos no se acumulan. El porcentaje y el monto se guardan en la guía como referencia histórica.

### 7.4 Cotización

En Guías, usar la opción de cotización con tarifa, peso, cliente y condición de artículo especial. Verificar subtotal, descuento, IVA y total antes de registrar la guía.

## 8. Registro de guías, bodega y rastreo

### 8.1 Nueva guía

1. Ir a Guías.
2. Presionar Nueva guía.
3. Seleccionar cliente, tarifa, modalidad, peso y descripción.
4. Informar si es artículo especial y el modo de pago: prepago, cobro de flete, crédito o COD.
5. Si el modo es COD, ingresar el valor de la mercadería COD en córdobas.
6. Revisar el total de flete y guardar.
7. Anotar el código de rastreo generado.

### 8.2 Importación CSV de bodega

Presionar Importar CSV para cargar el manifiesto de bodega. Primero ejecutar la validación en seco y revisar los errores o advertencias. Confirmar la importación solo cuando el resumen sea correcto. La importación repetida del mismo manifiesto debe ser idempotente.

### 8.3 Estados de la guía

El flujo operativo esperado es: REGISTRADO, EN_BODEGA_MIAMI, EN_TRANSITO, EN_PAIS_DESTINO, EN_BODEGA_JINOTEGA, EN_RUTA_ENTREGA y ENTREGADO. También existe ANULADO para cancelaciones autorizadas. No saltar estados sin autorización y registrar los incidentes cuando ocurran.

### 8.4 Bodega y comprobantes

Las guías se agrupan mediante comprobantes de bodega cuando corresponde. Un comprobante de bodega puede contener varias guías. El código WR puede mostrarse en el rastreo público; no se muestran nombres internos de CargoTrack ni códigos internos.

### 8.5 Rastreo público

En /rastreo el cliente consulta por código de guía, código WR o tracking de tienda. El resultado es público y no debe incluir datos personales sensibles. Los comprobantes con token pueden consultarse en /recibo/<token>.

## 9. Cobros en mostrador, crédito y cuentas por cobrar

### 9.1 Registrar un pago

1. Ir a Pagos.
2. Buscar y seleccionar al cliente.
3. Seleccionar la guía o guías con saldo pendiente.
4. Ingresar las formas de pago: efectivo NIO, efectivo USD, transferencia NIO o USD, tarjeta cuando aplique.
5. Si hay cambio, registrar el vuelto correspondiente.
6. Si el cliente paga parcialmente, activar el uso de crédito solo si está habilitado.
7. Revisar los totales y confirmar el cobro.
8. Entregar o imprimir el comprobante interno de pago.

### 9.2 Reglas de crédito

- El cliente debe tener crédito habilitado y cupo suficiente.
- Si existe saldo vencido mayor a 30 días, el sistema bloquea nuevo crédito salvo excepción autorizada por ADMIN.
- La excepción requiere motivo auditable.
- Todo pago parcial genera o actualiza el saldo en el estado de cuenta del cliente.

### 9.3 Cuentas por cobrar

En Pagos, pestaña Cuentas por cobrar, se consultan saldos por cliente, antigüedad y vencimiento. En Reportes se revisa la antigüedad de CxC. No condonar saldos sin autorización y registro contable.

## 10. Caja y arqueo ciego

### 10.1 Abrir caja

1. Ir a Caja.
2. Presionar para abrir una nueva sesión de caja de la sucursal.
3. Registrar el fondo inicial en córdobas y dólares si corresponde.
4. Confirmar la apertura.

Solo puede existir una sesión abierta por cajero en la sucursal. Los cobros en efectivo requieren una sesión abierta.

### 10.2 Operaciones que afectan la caja

- Cobros en efectivo NIO y USD.
- Vueltos entregados.
- Gastos pagados desde caja.
- Pagos de CxP en efectivo.
- Liquidación de rutas con efectivo.
- Liquidaciones COD pagadas en efectivo.
- Reposiciones o liquidaciones de cuentas por cobrar de empleados.

### 10.3 Cierre y arqueo ciego

1. Contar físicamente el efectivo en córdobas y dólares.
2. Ingresar los montos contados sin consultar el esperado del sistema.
3. Confirmar el cierre.
4. El sistema muestra la diferencia al cerrar.

### 10.4 Faltantes y sobrantes

Un faltante se registra como cuenta por cobrar al empleado responsable en la cuenta contable correspondiente y se liquida por reposición en caja o acuerdo autorizado. Un sobrante queda como pasivo pendiente; no se reconoce automáticamente como ingreso ni se compensa con faltantes. El ADMIN o CONTADOR resuelve el sobrante con motivo auditado.

## 11. Entregas, motomandados y operación offline

### 11.1 Zonas de entrega

El administrador o cajero configura zonas con nombre, tarifa de entrega y estado activo. La tarifa de zona es independiente del flete del paquete.

### 11.2 Crear una ruta

1. Ir a Entregas.
2. Presionar Nueva ruta o mandado.
3. Seleccionar repartidor, zona o paradas.
4. Confirmar el inicio de la ruta.
5. El repartidor consulta "Mis rutas" en su sesión.

### 11.3 Completar una parada

1. Abrir la parada asignada.
2. Registrar la entrega o el intento fallido.
3. Capturar coordenadas GPS, nombre de quien recibe y foto de prueba.
4. Seleccionar el método de cobro permitido.
5. Confirmar la entrega.

Cada entrega genera un comprobante REC-RUTA con su token público. Se incluyen dos intentos de entrega; el tercer intento requiere gestión adicional.

### 11.4 Operación offline

Sin conexión solo se permiten cobros en efectivo NIO, efectivo USD o entregas prepagadas/a crédito. Transferencia y tarjeta se bloquean sin conexión. Las operaciones quedan en cola local con identificador de idempotencia y comprobante provisional. El cierre de la ruta se bloquea hasta conciliar los pendientes.

### 11.5 Liquidar una ruta

Al regresar, el cajero o administrador liquida la ruta con sesión de caja abierta. El sistema registra efectivo, transferencias, comisión del repartidor y diferencia de efectivo esperado. Verificar los totales antes de confirmar.

## 12. Liquidaciones COD

### 12.1 Reglas COD

Una guía COD cobra el flete más el valor de mercadería de terceros. El cobro en mostrador exige pago completo del flete y del COD; no se permite crédito ni pago parcial. El valor COD se mantiene como pasivo hasta su liquidación al comercio.

### 12.2 Cobro

En mostrador se registra el pago completo. En ruta, el repartidor registra el cobro completo del flete, el COD y la tarifa de entrega. El estado de la guía debe llegar a ENTREGADO y el COD debe estar completamente recaudado antes de liquidar.

### 12.3 Liquidar COD

1. Ir a Liquidaciones COD.
2. En la pestaña Pendientes, seleccionar la guía lista.
3. Presionar Liquidar.
4. Ingresar la comisión de recaudo cuando aplique.
5. Seleccionar cuenta de pago: banco NIO o caja NIO.
6. Confirmar el comprobante y el asiento.

Si el pago es en efectivo, se requiere caja abierta y se descuenta del efectivo esperado. Un CAJERO solo puede pagar por caja; un CONTADOR no puede pagar por caja. No liquidar dos veces la misma guía.

## 13. Gastos, proveedores y cuentas por pagar

### 13.1 Registrar un gasto

1. Ir a Gastos.
2. Presionar Registrar gasto.
3. Seleccionar sucursal, fecha, categoría y cuenta de gasto.
4. Ingresar descripción, moneda, monto y tasa cuando sea USD.
5. Seleccionar cuenta de pago o Cuenta por pagar.
6. Adjuntar comprobante en formato válido si existe.
7. Guardar y revisar el asiento generado.

### 13.2 Proveedores

En Gastos, pestaña Proveedores, crear y editar proveedores con código, nombre, RUC o EIN, moneda, teléfono y datos de contacto. El código debe ser único.

### 13.3 Cuentas por pagar

Al registrar un gasto con pago Cuenta por pagar se deben indicar proveedor, número de factura y cuotas con fecha y monto. La suma de cuotas debe coincidir con el total. No duplicar factura por proveedor.

### 13.4 Pagar CxP

1. Ir a la pestaña Cuentas por pagar.
2. Presionar Registrar pago CxP.
3. Seleccionar cuenta de pago.
4. Ingresar monto y fecha.
5. Confirmar.

El pago parcial se aplica por vencimiento más antiguo. Si es en efectivo exige sesión de caja abierta. La diferencia cambiaria se registra en la cuenta de ganancia o pérdida correspondiente.

## 14. Contabilidad y reportes

### 14.1 Contabilidad

En Contabilidad se consultan tasas de cambio, asientos y catálogo de cuentas. El CONTADOR o ADMIN puede registrar la tasa BCN y crear asientos manuales cuando corresponda.

Todos los eventos financieros generan asientos cuadrados dentro de una transacción. Los asientos publicados son inmutables; una corrección se realiza con reversión. Un período cerrado no permite nuevos asientos.

### 14.2 Reversiones

Para corregir un asiento publicado, emitir una reversión con fecha y motivo. No intentar editar ni eliminar asientos. Registrar la justificación en la bitácora del piloto.

### 14.3 Reportes gerenciales

En Reportes revisar: resumen ejecutivo, estado de resultados, balance general, balanza de comprobación, antigüedad de CxC y CxP, y demás reportes habilitados. Tomar como referencia de validación durante el piloto y reportar diferencias inesperadas.

## 15. Recursos humanos, asistencia GPS y permisos

### 15.1 Ficha de empleado

El ADMIN crea y actualiza empleados con usuario, sucursal, datos personales, fecha de ingreso, salario base, datos de contacto de emergencia y condición de repartidor.

### 15.2 Asistencia GPS

Cada empleado marca entrada, salida a almuerzo, regreso y salida desde su cuenta. El intento siempre se registra con latitud, longitud, precisión, distancia a la sucursal y banderas de fuera de geocerca o precisión baja. La precisión no rechaza el intento ni se inventan coordenadas.

La geocerca recomendada es de 120 metros. Para repartidores autorizados puede permitirse marcaje fuera de geocerca según configuración.

### 15.3 Permisos y vacaciones

En RRHH, pestaña Permisos, el empleado solicita vacaciones, enfermedad, permiso sin goce o maternidad. El ADMIN aprueba o rechaza. La aprobación de vacaciones descuenta días disponibles cuando corresponde.

## 16. Planilla mensual y boletas

> Importante: los valores de INSS, INATEC, IR y provisiones son configurables y deben ser validados por contador público autorizado antes de usarlos para pagos o presentaciones oficiales. Durante el piloto se usan datos controlados y configuración vigente de prueba.

### 16.1 Vista previa de prestaciones

En RRHH, pestaña Prestaciones, se consultan saldo de vacaciones, aguinaldo, indemnización, INSS e IR estimados para un empleado.

### 16.2 Emitir planilla

1. Ir a RRHH, pestaña Planilla.
2. Presionar Emitir planilla.
3. Indicar período mensual en formato AAAA-MM.
4. Opcionalmente agregar comisiones y otras deducciones por empleado.
5. Confirmar.

El sistema calcula sueldos, INSS, INATEC, IR y provisiones con la configuración vigente, genera el asiento contable y liquida las cuentas por cobrar de empleados que el sistema pueda deducir completas.

### 16.3 Consultar y descargar boletas

En el detalle de la planilla se muestra bruto, neto por pagar, INSS, INATEC, IR y provisiones por empleado. Presionar Descargar boleta para obtener el PDF interno. La boleta no es factura electrónica DGI.

### 16.4 Restricciones

- No emitir dos planillas para la misma sucursal y período.
- Un período contable cerrado bloquea la emisión.
- La deducción de CxC de empleado no se hace de forma parcial.
- No usar resultados de planilla para trámites oficiales sin validación CPA/legal.

## 17. Web pública y comprobantes

La web pública permite consultar el sitio, solicitar casillero y rastrear paquetes. El rastreo no muestra datos personales ni nombres internos de CargoTrack. Los recibos y comprobantes con token pueden abrirse desde /recibo/<token> y descargarse en PDF cuando el comprobante corresponde a una entrega o pago válido.

No compartir enlaces con token. Si un enlace se expone por error, informar a soporte para evaluar su renovación.

## 18. Respaldos y recuperación

### 18.1 Respaldo automático

El servidor ejecuta respaldo diario a las 02:30 en /var/backups/paquetes, con retención de 14 días. Cada respaldo incluye:

- Archivo comprimido de base de datos en formato restaurable pg_restore.
- Archivo tar.gz de uploads.
- Archivo de checksum SHA-256 por cada archivo.

### 18.2 Verificación

El procedimiento verifica checksums y que el volcado pueda listarse con pg_restore. Se realizó una restauración de prueba en base temporal con resultado satisfactorio: 13 migraciones, 1 sucursal, 35 cuentas y 2 usuarios.

### 18.3 Pendiente de continuidad

Copiar los respaldos a almacenamiento externo seguro y con permisos restringidos. Mientras no exista copia externa confirmada, no considerar completa la estrategia de recuperación ante pérdida del servidor.

### 18.4 Ante un incidente

1. Informar de inmediato al responsable técnico.
2. No limpiar, reinstalar ni borrar datos sin instrucción.
3. Conservar el último respaldo y registrar hora, usuario y operación afectada.
4. Esperar confirmación antes de restaurar sobre producción.

## 19. Seguridad y manejo de datos

- Usar contraseñas robustas y no compartirlas.
- No usar usuarios genéricos cuando el sistema permite uno por persona.
- Verificar el rol asignado antes de operar caja, contabilidad o planilla.
- No publicar capturas con clientes, teléfonos, documentos, tokens o contraseñas.
- Bloquear la sesión al retirarse del equipo.
- Reportar de inmediato accesos indebidos, pérdida de dispositivo o exposición de datos.
- Para datos controlados del piloto, usar identificadores claros de prueba y evitar datos reales innecesarios.

## 20. Operación de la prueba piloto

### 20.1 Duración sugerida

Dos semanas de operación controlada, con revisión diaria breve y reunión semanal de ajustes.

### 20.2 Semana 1: familiarización y flujos base

| Día | Actividad sugerida |
|---|---|
| Día 1 | Acceso, roles, configuración de sucursal, clientes y tarifas |
| Día 2 | Registro de guías, importación CSV de prueba y rastreo público |
| Día 3 | Cobros en mostrador, cobros mixtos, crédito y cuentas por cobrar |
| Día 4 | Apertura de caja, gastos, cierre y arqueo ciego |
| Día 5 | Entregas, motomandados, intentos fallidos y comprobantes |
| Día 6 | Rutas, liquidación, cuentas por cobrar de empleados y revisión semanal |
| Día 7 | Correcciones de usabilidad y repetición de flujos observados |

### 20.3 Semana 2: procesos integrales

| Día | Actividad sugerida |
|---|---|
| Día 8 | COD: cobro en mostrador y ruta |
| Día 9 | Liquidaciones COD por banco y caja |
| Día 10 | Proveedores, CxP, facturas y pagos parciales |
| Día 11 | Contabilidad, asientos manuales, reversiones y reportes |
| Día 12 | RRHH, asistencia GPS, permisos y prestaciones |
| Día 13 | Planilla con datos controlados y descarga de boletas |
| Día 14 | Cierre integral, respaldo, revisión de métricas y acuerdos de cambio |

### 20.4 Métricas de observación

- Tiempo promedio para registrar una guía y un cobro.
- Cantidad de errores de digitación o reintentos por operación.
- Claridad percibida de cada pantalla y mensaje.
- Diferencia entre efectivo esperado y contado.
- Correcciones manuales o procesos alternativos necesarios.
- Incidentes reportados y tiempo de respuesta.
- Solicitudes de cambio de usabilidad y prioridad.

### 20.5 Criterios para pausar el piloto

- Pérdida de datos o inconsistencia contable no explicada.
- Incapacidad de cerrar caja o conciliar efectivo.
- Duplicidad de pagos, guías o planillas.
- Exposición de datos sensibles o credenciales.
- Fallo de respaldo o imposibilidad de recuperar información.

### 20.6 Registro de hallazgos

Cada hallazgo debe incluir: fecha, hora, usuario, módulo, pasos realizados, resultado esperado, resultado obtenido, evidencia sin datos sensibles y prioridad. Usar el formato del Anexo C.

## 21. Limitaciones conocidas y pendientes externos

1. CargoTrack: falta validar URL real, clave API y agent_id, y rotar la clave. Mientras tanto usar registros manuales o CSV controlado.
2. WhatsApp Meta: variables y plantillas pendientes de aprobación y activación. No prometer notificaciones automáticas en el piloto.
3. DGI: factura electrónica pendiente de proveedor autorizado; los comprobantes actuales son internos.
4. Planilla e impuestos: configuración y criterios pendientes de validación CPA/legal. Usar valores controlados y no presentar declaraciones oficiales desde el piloto.
5. Respaldos: copia fuera del servidor pendiente de confirmar.
6. Monitoreo y operación: revisar logs y métricas durante el uso real.

## 22. Resolución de problemas frecuentes

| Situación | Causa probable | Acción recomendada |
|---|---|---|
| No puedo iniciar sesión | Usuario/clave incorrecta o usuario inactivo | Verificar credenciales y pedir ayuda al ADMIN |
| No veo una sucursal | Usuario sin acceso a esa sucursal | Revisar Configuración de usuarios |
| Error al cobrar en efectivo | No hay sesión de caja abierta | Abrir caja en la sucursal correcta |
| Crédito bloqueado | Cliente sin crédito, cupo excedido o deuda vencida | Revisar CxC y solicitar excepción ADMIN si corresponde |
| No cuadra el efectivo | Cobros, gastos o liquidaciones no registrados | Revisar movimientos de caja antes de cerrar |
| No se puede cerrar ruta | Hay paradas pendientes o conflicto de sincronización | Completar paradas o conciliar con soporte |
| Error de período cerrado | Contabilidad cerró el mes | Revisar con CONTADOR; no reabrir sin autorización |
| No se emite planilla | Falta configuración activa, no hay empleados o ya existe planilla | Revisar configuración y período; evitar duplicados |
| No descarga boleta | Error de sesión o ítem no encontrado | Volver a iniciar sesión y reintentar |
| No hay notificaciones WhatsApp | Integración pendiente de activación | No informar al cliente final que ya están activas |

## 23. Anexos

### Anexo A. Lista de verificación previa

- [ ] Respaldo reciente confirmado.
- [ ] Sucursal y geocerca verificadas.
- [ ] Usuarios y roles creados.
- [ ] Tarifas AIR/MAR y tasa vigentes.
- [ ] Catálogo de cuentas revisado.
- [ ] Clientes de prueba definidos.
- [ ] Canal de soporte acordado.
- [ ] Responsables por área confirmados.
- [ ] Limitaciones conocidas comunicadas al equipo.

### Anexo B. Lista diaria de cierre

- [ ] Guías del día registradas o importadas.
- [ ] Cobros y pagos registrados.
- [ ] Gastos del día cargados con comprobante.
- [ ] Rutas liquidadas.
- [ ] Sesión de caja cerrada con arqueo ciego.
- [ ] Sobrantes o faltantes documentados.
- [ ] Incidentes del día registrados.
- [ ] Reporte breve enviado al responsable.

### Anexo C. Formato de reporte de incidente o mejora

| Campo | Contenido |
|---|---|
| Fecha y hora | |
| Usuario y rol | |
| Módulo | |
| Pasos realizados | |
| Resultado esperado | |
| Resultado obtenido | |
| Evidencia | Descripción o captura sin datos sensibles |
| Prioridad | Alta / Media / Baja |
| Responsable de seguimiento | |

### Anexo D. Glosario

| Término | Significado |
|---|---|
| Guía | Registro de envío con peso, tarifa, cliente y seguimiento |
| WR | Comprobante de bodega que agrupa guías |
| Arqueo ciego | Conteo físico declarado sin ver el saldo esperado |
| CxP | Cuenta por pagar a proveedores |
| CxC | Cuenta por cobrar a clientes o empleados |
| COD | Cobro contra entrega de flete y mercadería de terceros |
| Ruta | Recorrido de reparto con una o varias paradas |
| Planilla | Proceso mensual de cálculo y contabilización de nómina |
| Período contable | Mes contable que puede estar abierto o cerrado |
| Asiento | Registro contable de doble partida |

### Anexo E. Constancia de recepción y aceptación del manual

| Rol | Nombre | Firma | Fecha |
|---|---|---|---|
| Administrador del negocio | | | |
| Encargado de caja | | | |
| Encargado de bodega | | | |
| Contador | | | |
| Responsable técnico | | | |

El equipo declara haber recibido y revisado este manual, comprender el alcance de la prueba controlada y conocer las limitaciones y pendientes indicados antes de iniciar la operación.
