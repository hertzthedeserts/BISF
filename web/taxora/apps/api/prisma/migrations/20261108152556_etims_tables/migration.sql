-- Phase 3, step 2: eTIMS device and submission tables.
-- CreateEnum
CREATE TYPE "EtimsMode" AS ENUM ('SIMULATOR', 'OSCU');

-- CreateEnum
CREATE TYPE "EtimsDeviceStatus" AS ENUM ('NOT_INITIALIZED', 'ACTIVE');


-- CreateTable
CREATE TABLE "etims_devices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "mode" "EtimsMode" NOT NULL DEFAULT 'SIMULATOR',
    "kraPin" TEXT NOT NULL,
    "branchId" TEXT NOT NULL DEFAULT '00',
    "deviceSerial" TEXT NOT NULL,
    "status" "EtimsDeviceStatus" NOT NULL DEFAULT 'NOT_INITIALIZED',
    "sdcId" TEXT,
    "mrcNo" TEXT,
    "cmcKeyEncrypted" TEXT,
    "lastInvoiceNo" INTEGER NOT NULL DEFAULT 0,
    "initializedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "etims_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "etims_submissions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "mode" "EtimsMode" NOT NULL,
    "sdcId" TEXT NOT NULL,
    "traderInvoiceNo" INTEGER NOT NULL,
    "status" "EtimsStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "requestPayload" JSONB,
    "responsePayload" JSONB,
    "receiptNo" INTEGER,
    "totalReceiptNo" INTEGER,
    "internalData" TEXT,
    "receiptSignature" TEXT,
    "cuInvoiceNo" TEXT,
    "sdcDateTime" TEXT,
    "qrData" TEXT,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "etims_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "etims_devices_tenantId_key" ON "etims_devices"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "etims_submissions_invoiceId_key" ON "etims_submissions"("invoiceId");

-- CreateIndex
CREATE INDEX "etims_submissions_status_nextAttemptAt_idx" ON "etims_submissions"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "etims_submissions_tenantId_status_idx" ON "etims_submissions"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "etims_submissions_sdcId_traderInvoiceNo_key" ON "etims_submissions"("sdcId", "traderInvoiceNo");

-- AddForeignKey
ALTER TABLE "etims_devices" ADD CONSTRAINT "etims_devices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etims_submissions" ADD CONSTRAINT "etims_submissions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etims_submissions" ADD CONSTRAINT "etims_submissions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etims_submissions" ADD CONSTRAINT "etims_submissions_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "etims_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
