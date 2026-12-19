-- AlterTable
ALTER TABLE "EmployeeProfile"
  ADD COLUMN "birthDate" DATE,
  ADD COLUMN "gender" TEXT,
  ADD COLUMN "maritalStatus" TEXT,
  ADD COLUMN "nationality" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "mobilePhone" TEXT,
  ADD COLUMN "homePhone" TEXT,
  ADD COLUMN "jobTitle" TEXT,
  ADD COLUMN "emergencyContactName" TEXT,
  ADD COLUMN "emergencyContactRelationship" TEXT,
  ADD COLUMN "emergencyContactPhone" TEXT,
  ADD COLUMN "dependentsCount" INTEGER;
