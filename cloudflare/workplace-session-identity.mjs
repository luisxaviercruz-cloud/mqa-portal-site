// STAGING ONLY. Internal D1 adapter, not an HTTP handler or replacement Worker.
// The existing authenticated Microsoft login must verify signature, tenant, audience,
// issuer, expiration, nonce and one-time challenge before calling the write function.
// An existing approved link resolver must be supplied; no email or role-only linking.
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = v => typeof v === 'string' && guid.test(v);
const sameGuid = (a,b) => uuid(a)&&uuid(b)&&a.toLowerCase()===b.toLowerCase();
const validId = v => typeof v === 'string' && v.trim().length>0;
const stamp = v => typeof v==='string'&&/(Z|[+-]\d{2}:\d{2})$/i.test(v)?Date.parse(v):NaN;
const active = s => s?.verified===true&&s.active===true&&validId(s.user_id)&&validId(s.session_id);
const eligibleLink = (link,s,tenant,object) =>
 link?.approved===true && validId(link.approved_link_id) &&
 link.user_id===s.user_id && sameGuid(link.tenant_id,tenant) && sameGuid(link.object_id,object);
const sqlActiveSession = `SELECT s.id AS session_id,s.user_id,s.expires_at
 FROM auth_sessions_v2 s JOIN users u ON u.id=s.user_id
 WHERE s.id=? AND s.user_id=? AND s.revoked_at IS NULL
 AND lower(u.status)='active' AND u.email_verified=1
 AND julianday(s.expires_at)>julianday(?) LIMIT 1`;
function setupReady(db,tenantId,resolveApprovedLink) {
 return !!db && typeof db.prepare==='function' && uuid(tenantId) && typeof resolveApprovedLink==='function';
}
/**
 * Only called after existing verified Microsoft authentication + new Portal session.
 * session is from the server, not request data. assertion is from the existing token
 * verifier's successful result; consumedChallenge is true only after atomic nonce use.
 * It is NOT safe to call this with a decoded JWT, MSAL account object or request JSON.
 * Approved link resolver must enforce current unique approved link + revocation/audit.
 */
export async function bindMicrosoftSession({db,tenantId,resolveApprovedLink,session,assertion,now=Date.now()}) {
 if (!setupReady(db,tenantId,resolveApprovedLink)||!active(session)||!Number.isFinite(now)||
     assertion?.verified!==true||assertion.consumedChallenge!==true||
     !sameGuid(assertion.tenant_id,tenantId)||!uuid(assertion.object_id)) return false;
 const tokenExpiry = stamp(assertion.expires_at);
 if (!Number.isFinite(tokenExpiry)||tokenExpiry<=now) return false;
 const when = new Date(now).toISOString();
 const live = await db.prepare(sqlActiveSession).bind(session.session_id,session.user_id,when).first();
 const portalExpiry=stamp(live?.expires_at);
 if (!live||!Number.isFinite(portalExpiry)||portalExpiry<=now) return false;
 const link=await resolveApprovedLink(session.user_id,tenantId,assertion.object_id);
 if (!eligibleLink(link,session,tenantId,assertion.object_id)) return false;
 const expiry = new Date(Math.min(portalExpiry,tokenExpiry)).toISOString();
 // Never update or rebind an existing session. Fresh Microsoft sign-in creates new session.
 // INSERT SELECT independently confirms live session/account and expiry at insertion time.
 const inserted=await db.prepare(`INSERT INTO mqa_workplace_session_identities
 (session_id,user_id,tenant_id,object_id,approved_link_id,verified_at,expires_at)
 SELECT s.id,s.user_id,?,?,?,?,? FROM auth_sessions_v2 s JOIN users u ON u.id=s.user_id
 WHERE s.id=? AND s.user_id=? AND s.revoked_at IS NULL
 AND lower(u.status)='active' AND u.email_verified=1
 AND julianday(s.expires_at)>=julianday(?)
 AND julianday(s.expires_at)>julianday(?)
 ON CONFLICT(session_id) DO NOTHING`)
 .bind(tenantId.toLowerCase(),assertion.object_id.toLowerCase(),link.approved_link_id,
   when,expiry,session.session_id,session.user_id,expiry,when).run();
 return inserted?.meta?.changes===1;
}
/**
 * Read only: use as policy.getVerifiedMicrosoftIdentity AFTER normal session verification.
 * Reject stale/wrong links, unapproved status, expired/revoked sessions, disabled accounts.
 */
export async function getMicrosoftSessionProof({db,tenantId,resolveApprovedLink,session,now=Date.now()}) {
 if (!setupReady(db,tenantId,resolveApprovedLink)||!active(session)||!Number.isFinite(now)) return null;
 const when=new Date(now).toISOString();
 const proof=await db.prepare(`SELECT p.session_id,p.user_id,p.tenant_id,p.object_id,
 p.approved_link_id,p.verified_at,p.expires_at FROM mqa_workplace_session_identities p
 JOIN auth_sessions_v2 s ON s.id=p.session_id AND s.user_id=p.user_id
 JOIN users u ON u.id=s.user_id
 WHERE p.session_id=? AND p.user_id=? AND s.revoked_at IS NULL
 AND lower(u.status)='active' AND u.email_verified=1
 AND julianday(s.expires_at)>julianday(?) AND julianday(p.expires_at)>julianday(?)
 LIMIT 1`).bind(session.session_id,session.user_id,when,when).first();
 if (!proof||!sameGuid(proof.tenant_id,tenantId)||!uuid(proof.object_id)||
     !(stamp(proof.verified_at)<=now)||!(stamp(proof.expires_at)>now)) return null;
 const link=await resolveApprovedLink(session.user_id,tenantId,proof.object_id);
 if (!eligibleLink(link,session,tenantId,proof.object_id)||
     link.approved_link_id!==proof.approved_link_id) return null;
 return {linked:true,verified:true,user_id:session.user_id,session_id:session.session_id,
   tenant_id:proof.tenant_id,object_id:proof.object_id,expires_at:proof.expires_at};
}
