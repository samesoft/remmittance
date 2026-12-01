-- New staff roles. Existing MAIN_ADMIN, BRANCH_ADMIN, and DOCUMENT_REVIEWER values stay.
-- This file only adds enum labels so the next migration can use them after commit.

ALTER TYPE "app"."membership_role" ADD VALUE IF NOT EXISTS 'MAIN_AGENT_ADMIN';
ALTER TYPE "app"."membership_role" ADD VALUE IF NOT EXISTS 'SUB_AGENT_ADMIN';
ALTER TYPE "app"."platform_role" ADD VALUE IF NOT EXISTS 'PLATFORM_ADMIN';
