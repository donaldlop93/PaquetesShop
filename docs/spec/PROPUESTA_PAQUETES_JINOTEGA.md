> Documento base heredado. Ante conflicto, aplica HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md ?3 y ?7.

# Propuesta Técnica y Levantamiento de Requerimientos
## Sistema Integral de Paquetería, Motomandados, Control de Personal y Contabilidad — **Paquetes Jinotega (`paquetes.shop`)**

---

## 1. Resumen Ejecutivo del Proyecto

El presente documento describe el diseño funcional, operativo y financiero para el desarrollo e implementación del **Sistema Web ERP de Paquetes Jinotega**, integrado con la identidad visual y dominio oficial **`https://paquetes.shop/`**.

El objetivo central es unificar en una sola plataforma web segura y accesible desde computadora o teléfono:
1. El control operativo completo de **paquetería y casillero USA – Nicaragua** (Miami $\to$ Jinotega) con cobro por **peso exacto sin redondeos ni mínimos**.
2. La gestión de **entregas en caja y rutas de motomandados** (tanto entrega de paquetes como mandados generales).
3. El control de **personal, asistencia con geolocalización GPS y cálculos laborales conforme al Código del Trabajo de Nicaragua (MITRAB)**.
4. La **contabilidad automatizada en partida doble bimoneda (Córdobas NIO / Dólares USD)** con informes ejecutivos en tiempo real para la gerencia.
5. Las notificaciones automatizadas vía **Meta WhatsApp Cloud API** y la **impresión de etiquetas térmicas 80 mm y recibos tamaño Carta**.

---

## 2. Alcance Funcional por Módulo y Control de Acceso por Rol

El acceso a paneles, botones y reportes está estrictamente segmentado según el **rol de cada usuario**, garantizando seguridad y privacidad financiera:

| Rol del Usuario | Panel Principal Asignado | Alcance y Permisos |
| :--- | :--- | :--- |
| **Administrador / Gerente** | Informe Gerencial y Financiero | Acceso total: flujo de caja, ganancia neta, estados financieros, supervisión de caja, personal/MITRAB, motomandados, gastos y auditoría. |
| **Contador** | Estados Financieros y Libro Diario | Consulta de balanzas, estado de resultados, libro diario, gastos, cuentas por cobrar/pagar y cálculo de planilla MITRAB. |
| **Cajero** | Panel Operativo de Cajero | Paquetes en bodega, entregas en mostrador, cobros mixtos (NIO/USD), gaveta de caja, gastos menores, liquidación de motomandados e impresión 80 mm. *(No visualiza utilidades globales ni salarios de terceros).* |
| **Operador de Bodega** | Bodega e Inventario | Recepción, registro de guías con peso exacto, impresión de etiquetas 80 mm y asignación de paquetes a motomandados. *(Sin acceso a caja ni finanzas).* |
| **Motomandado / Repartidor** | Vista Móvil de Ruta y Mandados | Visualiza únicamente sus paquetes asignados, sus mandados generales, marcación GPS de asistencia, registro de entregas en calle y efectivo recaudado. |

---

## 3. Detalle de Módulos y Requerimientos

### 3.1 Paquetería, Casillero Miami y Tarifas Exactas
- **Modalidades soportadas:**
  - **Servicio Aéreo (`AIR`):** `$6.50 / lb` (2 a 5 días hábiles).
  - **Servicio Marítimo (`MAR`):** `$2.50 / lb` (15 a 20 días hábiles).
  - **Paquetería Nacional / Local:** Tarifario parametrizable en NIO/USD.
- **Regla de pesaje exacto:** Cálculo sobre el peso decimal real (`minWeight = 0`, sin redondeos hacia arriba ni mínimos), respetando la promesa comercial de `paquetes.shop`.
- **Artículos Especiales:** Registro de recargo adicional configurable para electrónicos, consolas, computadoras, joyas, repuestos/autopartes mayores a `$100` o carga de gran tamaño.
- **Trazabilidad obligatoria de entrega:** Al entregarse un paquete, tanto en **Caja / Mostrador** como vía **Motomandado** o **Encomienda**, el sistema registra obligatoriamente el canal de entrega, quién entregó, nombre/cédula de quien recibió y coordenadas GPS cuando aplica.

### 3.2 Panel Operativo del Cajero y Control de Caja Bimoneda
- **Dashboard en tiempo real:** Paquetes listos en Bodega Jinotega (`AIR`/`MAR` con alertas de paquetes rezagados `> 7 días`), paquetes en tránsito desde Miami, paquetes en ruta con motomandados, entregados del día y saldo en tiempo real de gavetas **NIO** y **USD**.
- **Cobros mixtos y vuelto:** Permite recibir pagos combinados (ej. parte en dólares USD y parte en córdobas NIO o transferencia) calculando el vuelto exacto al tipo de cambio oficial del día.
- **Arqueo ciego de cierre:** Al cerrar turno, el cajero declara el conteo físico de efectivo NIO/USD y el sistema contabiliza automáticamente cualquier sobrante o faltante.

### 3.3 Motomandados (Entregas de Paquetes y Mandados Generales)
- **Control de entregas de paquetes:** Despacho de hojas de ruta para uno o varios motomandados simultáneamente. El repartidor registra entregas con captura automática de **GPS**, nombre de quien recibe y foto comprimida opcional.
- **Mandados generales (no paquetería):** Gestión de compras por encargo (farmacia/supermercado), mensajería de sobres, trámites bancarios y diligencias internas de la empresa.
  - Diferencia contablemente el efectivo confiado para compras (`fondo de tercero`) de la tarifa real cobrada por el servicio de mandado (`ingreso`).
- **Liquidación de ruta:** Al regresar a sucursal, el cajero cuadra el efectivo recaudado por paquetes (`Flete` / `COD`) y mandados, descontando la comisión/viático del repartidor.

### 3.4 Control de Personal, Asistencia GPS y Cálculos MITRAB (Nicaragua)
- **Asistencia con geolocalización:** Cada colaborador ingresa con usuario y contraseña desde su navegador/teléfono y marca entrada, almuerzo y salida capturando **coordenadas GPS automáticamente**, validando distancia contra la geocerca de la sucursal en Jinotega.
- **Cálculos automáticos según Ley 185 (Código del Trabajo) y DGI:**
  - **Vacaciones (Art. 76):** Acumulación de `2.5 días` por mes trabajado (`15 días` cada 6 meses), descontando días gozados.
  - **Décimo Tercer Mes / Aguinaldo (Art. 93):** Provisión y cálculo proporcional mensual (`8.3333%`), exento de INSS e IR.
  - **Indemnización por Antigüedad (Art. 45):** Escala legal (`1 mes` por año los primeros 3 años, `20 días` por año en años 4 y 5, con tope máximo de 5 meses).
  - **Deducciones y Aportes:** INSS Laboral (`7%`), INSS Patronal (`21.5%`), INATEC (`2%`) e IR progresivo de Rentas del Trabajo (DGI).

### 3.5 Gastos del Negocio y Contabilidad de Partida Doble (NIO / USD)
- **Registro de gastos:** Combustible de motos, alquiler del local, energía/internet, material de empaque/cintas térmicas y mantenimiento, pagados desde Caja NIO, Caja USD o Banco.
- **Motor contable inmutable:** Cada venta, cobro, gasto, liquidación de motomandado o planilla genera automáticamente su asiento cuadrado (**Debe = Haber** en moneda base NIO) con registro de diferencial cambiario realizado.
- **Informe Gerencial:** Flujo de caja real (entradas vs. salidas), rentabilidad comparativa `AIR` vs. `MAR`, Estado de Resultados, Balance General, Balanza de Comprobación y Libro Diario.

### 3.6 Notificaciones Meta WhatsApp, Impresión y Rastreo Público
- **Meta WhatsApp Cloud API:** Envío automático de plantillas aprobadas (`UTILITY`) cuando el paquete se registra, llega a Jinotega, sale a ruta o se entrega, con confirmación de estado (`Enviado`, `Entregado`, `Leído`).
- **Impresión sin software adicional:** Generación nativa optimizada para **impresora térmica 80 mm** (código de barras Code128 + QR de rastreo) y **recibos/estados de cuenta tamaño Carta**.
- **Rastreo público (`https://paquetes.shop/rastreo`):** Portal abierto para clientes finales donde consultan el avance de su guía sin exponer datos privados.

---

## 4. Arquitectura Técnica, Seguridad y Despliegue en VPS

- **Frontend:** React + TypeScript + Tailwind CSS (optimizado para escritorio y teléfonos).
- **Backend:** Node.js + TypeScript + Prisma ORM.
- **Base de Datos:** PostgreSQL 16 con integridad transaccional y respaldos automáticos diarios (`pg_dump`) fuera del contenedor.
- **Infraestructura:** Contenedores aislados con Docker Compose detrás de Proxy Inverso **Caddy con certificado SSL/HTTPS automático** para `paquetes.shop`, dimensionado para operar con fluidez en servidor VPS Ubuntu (4 GB RAM / 50 GB NVMe).

---

## 5. Entregables del Proyecto

1. Código fuente completo (Frontend, Backend, Esquema de Base de Datos y Scripts de Migración).
2. Infraestructura lista para producción (`Dockerfiles`, `docker-compose.yml`, configuración SSL para `paquetes.shop` y script de respaldos automáticos).
3. Integración configurada con **Meta WhatsApp Cloud API** y plantillas operativas.
4. Manual de usuario por rol (Administrador, Cajero, Bodega, Motomandado, Contador) y capacitación de puesta en marcha.
