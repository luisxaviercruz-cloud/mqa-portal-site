-- STAGING ONLY. These empty tables supplement (do not replace) MQA+ access and HR.
-- No users are enrolled, no grants seeded, no SharePoint group permissions changed.
-- Existing HR classifications E and LD do not prove paid employment.
-- Only an approved future Admin review workflow may insert or revoke approval rows.
CREATE TABLE IF NOT EXISTS mqa_workplace_paid_approvals (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
 personnel_id TEXT NOT NULL UNIQUE REFERENCES mqa_hr_personnel(id),
 status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 pay_class TEXT NOT NULL CHECK(pay_class IN ('paid')),
 requested_by TEXT NOT NULL REFERENCES users(id),
 approved_by TEXT NOT NULL REFERENCES users(id),
 approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),
 starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),
 ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),
 CHECK(approved_by<>user_id AND approved_by<>requested_by)
);
CREATE TABLE IF NOT EXISTS mqa_workplace_scope_approvals (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 assignment_id TEXT NOT NULL REFERENCES mqa_access_assignments(id),
 tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),
 object_id TEXT NOT NULL CHECK(length(object_id)=36),
 resource_id TEXT NOT NULL CHECK(resource_id IN ('executive','coalition','volunteers','hr','sponsorship','latin-pride','volunteer-support','wellness')),
 status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 minimum_permission TEXT NOT NULL CHECK(minimum_permission='read'),
 requested_by TEXT NOT NULL REFERENCES users(id),
 approved_by TEXT NOT NULL REFERENCES users(id),
 approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),
 starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),
 ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),
 CHECK(approved_by<>user_id AND approved_by<>requested_by),
 UNIQUE(user_id,assignment_id,resource_id,tenant_id,object_id)
);
CREATE INDEX IF NOT EXISTS idx_workplace_scope_user ON mqa_workplace_scope_approvals(user_id,status);
