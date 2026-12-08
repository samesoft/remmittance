-- Compliance is a platform role, like platform finance. It is not a membership
-- on one main agent. The new enum value is committed before later statements use it.

ALTER TYPE "app"."platform_role" ADD VALUE IF NOT EXISTS 'PLATFORM_COMPLIANCE';
