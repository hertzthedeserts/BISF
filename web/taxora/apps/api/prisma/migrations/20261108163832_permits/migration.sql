-- CreateEnum
CREATE TYPE "PermitKind" AS ENUM ('SINGLE_BUSINESS_PERMIT', 'FIRE_SAFETY', 'PUBLIC_HEALTH', 'FOOD_HYGIENE', 'SIGNAGE_ADVERTISING', 'LIQUOR_LICENCE', 'OTHER');

-- CreateTable
CREATE TABLE "business_locations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "county" TEXT NOT NULL,
    "town" TEXT,
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "kind" "PermitKind" NOT NULL,
    "name" TEXT NOT NULL,
    "issuingAuthority" TEXT NOT NULL,
    "permitNumber" TEXT,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "feePaid" DECIMAL(18,2),
    "feePaidOn" TIMESTAMP(3),
    "paymentReference" TEXT,
    "renewalLeadDays" INTEGER NOT NULL DEFAULT 30,
    "notes" TEXT,
    "replacesPermitId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permit_documents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permit_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_locations_tenantId_idx" ON "business_locations"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "business_locations_tenantId_name_key" ON "business_locations"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "permits_replacesPermitId_key" ON "permits"("replacesPermitId");

-- CreateIndex
CREATE INDEX "permits_tenantId_validUntil_idx" ON "permits"("tenantId", "validUntil");

-- CreateIndex
CREATE INDEX "permits_tenantId_locationId_idx" ON "permits"("tenantId", "locationId");

-- CreateIndex
CREATE INDEX "permit_documents_tenantId_idx" ON "permit_documents"("tenantId");

-- CreateIndex
CREATE INDEX "permit_documents_permitId_idx" ON "permit_documents"("permitId");

-- AddForeignKey
ALTER TABLE "business_locations" ADD CONSTRAINT "business_locations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "business_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permits" ADD CONSTRAINT "permits_replacesPermitId_fkey" FOREIGN KEY ("replacesPermitId") REFERENCES "permits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_documents" ADD CONSTRAINT "permit_documents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_documents" ADD CONSTRAINT "permit_documents_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "permits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
