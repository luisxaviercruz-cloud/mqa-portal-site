-- STAGING ONLY — confirm deployed auth_sessions_v2 and users schema first.
-- No employee access, Microsoft consent, group membership or existing row changes.
-- Records only proof metadata associated with the EXISTING Portal session.
-- No raw bearer tokens, Microsoft ID tokens, passwords, or refresh tokens.
CREATE TABLE IF NOT EXISTS mqa_workplace_session_identities (
 session_id TEXT PRIMARY KEY REFERENCES auth_sessions_v2(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),
 object_id TEXT NOT NULL CHECK(length(object_id)=36),
 approved_link_id TEXT NOT NULL,
 verified_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 CHECK(julianday(verified_at) IS NOT NULL),
 CHECK(julianday(expires_at) IS NOT NULL),
 CHECK(julianday(expires_at)>julianday(verified_at))
);
CREATE INDEX IF NOT EXISTS idx_workplace_session_identity_user
 ON mqa_workplace_session_identities(user_id);
