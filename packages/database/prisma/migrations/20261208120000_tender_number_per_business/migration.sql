-- A tender number is unique per business, not globally: two businesses can bid on the same RFx.
DROP INDEX "tenders_tenderNumber_key";

CREATE UNIQUE INDEX "tenders_businessId_tenderNumber_key" ON "tenders"("businessId", "tenderNumber");
