# Backups y recuperación de PostgreSQL

Esta guía cubre el respaldo de la base de datos y de los archivos subidos (comprobantes de gastos). Los respaldos contienen datos sensibles: no deben subirse a Git ni compartirse por canales abiertos.

## 1. Backup manual con el script

Requisitos: `pg_dump`, `pg_restore`, `sha256sum` y `tar` disponibles en el servidor.

```bash
chmod +x scripts/backup-db.sh
DATABASE_URL='postgresql://usuario:clave@127.0.0.1:5432/paqueteria_erp' \
BACKUP_DIR='/var/backups/paquetes' \
BACKUP_RETENTION_DAYS=14 \
./scripts/backup-db.sh
```

El script genera:

- `paquetes_YYYYMMDDTHHMMSSZ.dump`: backup PostgreSQL formato custom.
- `paquetes_...dump.sha256`: checksum para verificar integridad.
- `uploads_...tar.gz` y su `.sha256` si se define `UPLOAD_DIR`.
- Elimina automáticamente respaldos con más de `BACKUP_RETENTION_DAYS` días.

## 2. Backup en el laboratorio Coolify

En el servidor de laboratorio, PostgreSQL corre como contenedor del stack. Obtener el nombre del contenedor y ejecutar `pg_dump` dentro del contenedor:

```bash
docker ps --format '{{.Names}}' | grep postgres
docker exec -i <NOMBRE_CONTENEDOR_POSTGRES> \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges \
  > /var/backups/paquetes_$(date -u +%Y%m%dT%H%M%SZ).dump
```

Si se requiere respaldar uploads:

```bash
docker run --rm -v <VOLUMEN_UPLOADS>:/data:ro -v /var/backups/paquetes:/backup alpine \
  tar -czf /backup/uploads_$(date -u +%Y%m%dT%H%M%SZ).tar.gz -C /data .
```

Verificar permisos (`chmod 600`) y copiar los respaldos a un almacenamiento externo seguro. No guardar respaldos dentro del repositorio.

## 3. Programar backup diario

Ejemplo de cron en el servidor (02:30 UTC):

```cron
30 2 * * * cd /ruta/de/paquetes && DATABASE_URL='...' BACKUP_DIR='/var/backups/paquetes' ./scripts/backup-db.sh >> /var/log/paquetes-backup.log 2>&1
```

En Coolify, usar **Scheduled Tasks** del recurso o un cron del host que ejecute el comando anterior. Revisar el log y el código de salida.

## 4. Verificar integridad

```bash
sha256sum -c /var/backups/paquetes/paquetes_20261219T023000Z.dump.sha256
pg_restore --list /var/backups/paquetes/paquetes_20261219T023000Z.dump | head
```

Si el checksum falla o `pg_restore --list` da error, el backup no es confiable: repetirlo y revisar el espacio en disco.

## 5. Restaurar un backup

Probar siempre primero en una base temporal, nunca sobre producción sin ventana de mantenimiento y respaldo previo.

```bash
createdb -h 127.0.0.1 -U postgres paqueteria_erp_restore
pg_restore --no-owner --no-privileges --dbname='postgresql://postgres:clave@127.0.0.1:5432/paqueteria_erp_restore' \
  /var/backups/paquetes/paquetes_20261219T023000Z.dump
```

Para producción, detener temporalmente backend, restaurar en base nueva, apuntar `DATABASE_URL`, ejecutar `prisma migrate deploy`, arrancar backend y verificar `/api/v1/health`, login y un reporte. Si algo falla, conservar el backup y restaurar el estado anterior.

## 6. Frecuencia recomendada

- Base de datos: diario, retención mínima 14 días; semanal retención 8 semanas si el almacenamiento lo permite.
- Uploads: diario o después de cada carga masiva.
- Probar una restauración completa al menos una vez al mes.
- Rotar credenciales de base de datos y almacenamiento fuera de horario de backup.

## 7. Checklist

- [ ] Script `scripts/backup-db.sh` ejecutado correctamente.
- [ ] Checksum verificado.
- [ ] Backup copiado fuera del servidor.
- [ ] Cron o tarea programada activa.
- [ ] Restauración de prueba completada.
- [ ] Logs revisados sin errores.
