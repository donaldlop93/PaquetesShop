-- Revoca sesiones JWT existentes cuando se restablece la contraseña.
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
