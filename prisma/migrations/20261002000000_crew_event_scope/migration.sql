-- DropForeignKey
ALTER TABLE "AdminOrganizationMembership" DROP CONSTRAINT "AdminOrganizationMembership_departmentId_fkey";

-- DropIndex
DROP INDEX "CrewDepartment_organizationId_name_key";

-- AlterTable
ALTER TABLE "AdminInvitation" ADD COLUMN     "eventId" INTEGER;

-- AlterTable
ALTER TABLE "AdminOrganizationMembership" DROP COLUMN "departmentId",
DROP COLUMN "role";

-- AlterTable
ALTER TABLE "CrewDepartment" ADD COLUMN     "eventId" INTEGER;

-- CreateTable
CREATE TABLE "CrewAssignment" (
    "id" TEXT NOT NULL,
    "eventId" INTEGER NOT NULL,
    "membershipId" TEXT NOT NULL,
    "departmentId" TEXT,
    "role" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrewAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrewAssignment_departmentId_idx" ON "CrewAssignment"("departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "CrewAssignment_eventId_membershipId_key" ON "CrewAssignment"("eventId", "membershipId");

-- CreateIndex
CREATE INDEX "AdminInvitation_eventId_idx" ON "AdminInvitation"("eventId");

-- CreateIndex
CREATE INDEX "CrewDepartment_organizationId_idx" ON "CrewDepartment"("organizationId");

-- CreateIndex
CREATE INDEX "CrewDepartment_eventId_idx" ON "CrewDepartment"("eventId");

-- CreateIndex (partial: Prisma schema can't express partial @@unique)
CREATE UNIQUE INDEX "CrewDepartment_orgwide_name_key" ON "CrewDepartment" ("organizationId", "name") WHERE "eventId" IS NULL;
CREATE UNIQUE INDEX "CrewDepartment_event_name_key" ON "CrewDepartment" ("organizationId", "eventId", "name") WHERE "eventId" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "AdminInvitation" ADD CONSTRAINT "AdminInvitation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewDepartment" ADD CONSTRAINT "CrewDepartment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewAssignment" ADD CONSTRAINT "CrewAssignment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewAssignment" ADD CONSTRAINT "CrewAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "AdminOrganizationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewAssignment" ADD CONSTRAINT "CrewAssignment_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "CrewDepartment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

