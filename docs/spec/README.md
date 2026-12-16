# Documentación canónica del proyecto

La fuente de verdad para programar vive en esta carpeta, en este orden de precedencia:

1. **`HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`** — decisiones de negocio y arquitectura validadas con el propietario. Si hay conflicto, gana este documento.
2. **`REQUERIMIENTOS_TECNICOS_COMPLETOS.md`** — detalle técnico, catálogo contable, esquema Prisma, contratos API y DevOps. Se aplica en todo lo que no contradiga el handoff.
3. **`AUDITORIA_DOCUMENTAL.md`** — diagnóstico histórico y hallazgos `AUD-001`–`AUD-034`. Se usa como insumo de corrección; no introduce reglas de negocio nuevas.
4. **`MATRIZ_TRAZABILIDAD.md`** y **`PROPUESTA_PAQUETES_JINOTEGA.md`** — documentos heredados de apoyo. La propuesta comercial está desactualizada en hitos WhatsApp y lotes (`AUD-013`).

Los documentos heredados llevan al inicio la línea `> Documento base heredado. Ante conflicto, aplica HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md §3 y §7.`

La carpeta local `prototipo/` (no versionada) es la implementación de referencia de AI Studio. Se usa para reutilizar UI/UX y como vector de pruebas; su lógica vieja no prevalece sobre esta documentación.
