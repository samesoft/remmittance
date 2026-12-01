-- A submitted transfer that exceeds a sender limit waits for compliance.
-- This value is added in its own migration so later statements can use it.

ALTER TYPE "app"."remittance_status" ADD VALUE 'PENDING_COMPLIANCE';
