-- STAGING ONLY. Apply after the paid/scope approval tables. No seeded users or grants.
CREATE TABLE IF NOT EXISTS mqa_workplace_approval_requests (
 id TEXT PRIMARY KEY,
 subject_user_id TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('paid_confirm','scope_confirm','paid_revoke','scope_revoke')),
 personnel_id TEXT REFERENCES mqa_hr_personnel(id),
 assignment_id TEXT REFERENCES mqa_access_assignments(id),
 resource_id TEXT,
 tenant_id TEXT,
 object_id TEXT,
 target_approval_id TEXT,
 paid_approval_id TEXT,
 position_code TEXT,
 department_id TEXT,
 role_proof_id TEXT,
 identity_proof_id TEXT,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 12 AND 500),
 requested_by TEXT NOT NULL REFERENCES users(id),
 requested_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewed_by TEXT REFERENCES users(id),
 reviewed_at TEXT,
 decision_id TEXT UNIQUE,
 CHECK(requested_by<>subject_user_id),
 CHECK(reviewed_by IS NULL OR (reviewed_by<>requested_by AND reviewed_by<>subject_user_id)),
 CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_id IS NULL)
    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND decision_id IS NOT NULL)),
 CHECK((kind='paid_confirm' AND personnel_id IS NOT NULL AND assignment_id IS NOT NULL AND role_proof_id IS NOT NULL AND resource_id IS NULL)
    OR (kind='scope_confirm' AND assignment_id IS NOT NULL AND resource_id IS NOT NULL AND tenant_id IS NOT NULL AND object_id IS NOT NULL AND paid_approval_id IS NOT NULL AND role_proof_id IS NOT NULL AND identity_proof_id IS NOT NULL)
    OR (kind='paid_revoke' AND target_approval_id IS NOT NULL)
    OR (kind='scope_revoke' AND target_approval_id IS NOT NULL AND resource_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_pending_request
 ON mqa_workplace_approval_requests(subject_user_id,kind,ifnull(assignment_id,''),ifnull(resource_id,''),ifnull(target_approval_id,''))
 WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_workplace_request_status ON mqa_workplace_approval_requests(status,requested_at);
