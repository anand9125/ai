-- AlterTable
ALTER TABLE "QueryRun" ADD COLUMN     "completionTokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "conversationId" TEXT,
ADD COLUMN     "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "promptTokens" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "QueryRun_conversationId_idx" ON "QueryRun"("conversationId");
