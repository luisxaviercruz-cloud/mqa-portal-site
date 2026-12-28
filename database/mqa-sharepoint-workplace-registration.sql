-- STAGED ONLY. Back up and review the deployed D1 schema before applying.
-- Registration is disabled initially. This migration does NOT grant permissions,
-- create a SharePoint site, create a user, or alter approved assignments.
CREATE TABLE IF NOT EXISTS mqa_workplace_resources (
 resource_id TEXT PRIMARY KEY,
 display_name TEXT NOT NULL,
 url TEXT NOT NULL UNIQUE,
 access_policy TEXT NOT NULL,
 permission TEXT NOT NULL CHECK(permission IN ('read')),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO mqa_workplace_resources
 (resource_id, display_name, url, access_policy, permission, enabled)
VALUES ('sharepoint_home', 'MQA+ Digital Workplace — Home',
 'https://mcultural.sharepoint.com/', 'approved_paid_employee', 'read', 0);
