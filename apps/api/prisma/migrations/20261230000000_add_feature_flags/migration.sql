-- CreateEnum
CREATE TYPE "FeatureMode" AS ENUM ('OFF', 'SELECTED', 'ALL');

-- CreateTable
CREATE TABLE "feature_flags" (
    "key" TEXT NOT NULL,
    "mode" "FeatureMode" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "feature_grants" (
    "featureKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_grants_pkey" PRIMARY KEY ("featureKey","userId")
);

-- CreateTable
CREATE TABLE "feature_audits" (
    "id" TEXT NOT NULL,
    "featureKey" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_audits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "feature_grants_userId_idx" ON "feature_grants"("userId");

-- CreateIndex
CREATE INDEX "feature_audits_featureKey_createdAt_idx" ON "feature_audits"("featureKey", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
