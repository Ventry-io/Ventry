-- AlterTable
ALTER TABLE "user" ADD COLUMN     "notifyEmail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notifyInApp" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notifyTelegram" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "notificationsMuted" BOOLEAN NOT NULL DEFAULT false;
