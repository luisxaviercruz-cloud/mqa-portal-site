-- STAGING ONLY. Apply AFTER registration, paid approvals, and request journal.
-- Empty ledger for exact Home Site membership operations. No real users, grants,
-- credentials, group IDs, tenant ID or activation flag are seeded.
CREATE TABLE IF NOT EXISTS mqa_workplace_home_provisioning (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),
 object_id TEXT NOT NULL CHECK(length(object_id)=36),
 approval_request_id TEXT NOT NULL UNIQUE REFERENCES mqa_workplace_approval_requests(id),
 approval_decision_id TEXT NOT NULL,
 site_group_id INTEGER NOT NULL CHECK(site_group_id>0),
 site_principal_id INTEGER NOT NULL CHECK(site_principal_id>0),
 status TEXT NOT NULL CHECK(status IN ('pending_add','provisioned','pending_remove','manual_review','revoked')),
 requested_at TEXT NOT NULL CHECK(julianday(requested_at) IS NOT NULL),
 updated_at TEXT NOT NULL CHECK(julianday(updated_at) IS NOT NULL),
 add_receipt_id TEXT CHECK(add_receipt_id IS NULL OR length(add_receipt_id)=36),
 add_confirmed_at TEXT CHECK(add_confirmed_at IS NULL OR julianday(add_confirmed_at) IS NOT NULL),
 revoke_request_id TEXT UNIQUE REFERENCES mqa_workplace_approval_requests(id),
 remove_receipt_id TEXT CHECK(remove_receipt_id IS NULL OR length(remove_receipt_id)=36),
 remove_confirmed_at TEXT CHECK(remove_confirmed_at IS NULL OR julianday(remove_confirmed_at) IS NOT NULL),
 CHECK(status NOT IN ('provisioned','pending_remove','revoked') OR (add_receipt_id IS NOT NULL AND add_confirmed_at IS NOT NULL)),
 CHECK(status NOT IN ('pending_remove','revoked') OR revoke_request_id IS NOT NULL),
 CHECK(status<>'revoked' OR remove_confirmed_at IS NOT NULL)
);
-- A pending or uncertain operation still locks the person AND exact Microsoft object.
-- Never overwrite it or automatically retry an unconfirmed remote call.
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_user
 ON mqa_workplace_home_provisioning(user_id) WHERE status<>'revoked';
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_principal
 ON mqa_workplace_home_provisioning(tenant_id,object_id,site_group_id) WHERE status<>'revoked';
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_site_user
 ON mqa_workplace_home_provisioning(site_group_id,site_principal_id) WHERE status<>'revoked';
