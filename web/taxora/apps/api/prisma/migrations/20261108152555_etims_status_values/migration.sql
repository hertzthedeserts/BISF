-- Phase 3, step 1: new eTIMS statuses. Postgres won't let a new enum value
-- be used in the transaction that adds it, so the tables that default to
-- 'PENDING' are created in the next migration.
ALTER TYPE "EtimsStatus" ADD VALUE 'PENDING';
ALTER TYPE "EtimsStatus" ADD VALUE 'SUBMITTED';
ALTER TYPE "EtimsStatus" ADD VALUE 'FAILED';
