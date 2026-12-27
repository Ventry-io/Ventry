-- New events accept a ticket once by default (#189). Existing events keep their setting.
ALTER TABLE "Event" ALTER COLUMN "scanOnce" SET DEFAULT true;
