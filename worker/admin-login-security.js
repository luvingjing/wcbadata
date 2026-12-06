// D1-backed per-IP administrator login protection for Cloudflare Pages/Workers.
const DAY_SECONDS = 86400;
const EVENT_RETENTION_SECONDS = 30 * DAY_SECONDS;

const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");

export function failureCooldownSeconds(failureCount) {
  if (failureCount <= 1) return 1;
  if (failureCount === 2) return 7;
  if (failureCount === 3) return 20;
  if (failureCount === 4) return 60;
  return 300;
}

export function evaluateLoginRateLimit(requestTimes, nowSeconds) {
  const recent = requestTimes.filter(value => Number.isFinite(value) && value > nowSeconds - 900 && value <= nowSeconds);
  if (recent.length >= 5) return "banned";
  if (recent.filter(value => value > nowSeconds - 60).length >= 3) return "minute_limited";
  return "allowed";
}

export function getCloudflareClientIp(request) {
  const value = request.headers.get("CF-Connecting-IP");
  if (!value) return null;
  const ip = value.trim();
  return ip && ip.length <= 64 ? ip : null;
}

export async function hashClientIp(ip, env) {
  const secret = String(
    env.ADMIN_LOGIN_IP_HASH_SECRET ||
    env.ADMIN_BOOTSTRAP_KEY ||
    env.MONITOR_TOKEN ||
    env.WCBA_TRASH_PURGE_TOKEN ||
    "wcbadata-admin-login-ip-hash-v1"
  );
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip)));
}

export async function recordLoginRequest(db, ipHash, nowSeconds) {
  await db.prepare("INSERT OR IGNORE INTO admin_login_ip_state(ip_hash) VALUES(?)").bind(ipHash).run();

  const count15m = [
    "CASE WHEN request_1_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_2_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_3_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_4_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_5_at > ? THEN 1 ELSE 0 END"
  ].join(" + ");
  const count1m = [
    "CASE WHEN request_1_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_2_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_3_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_4_at > ? THEN 1 ELSE 0 END",
    "CASE WHEN request_5_at > ? THEN 1 ELSE 0 END"
  ].join(" + ");

  // One conditional UPDATE is the atomic decision point. Concurrent requests
  // serialize on the D1 row; a request arriving after the sixth is rejected
  // without extending or refreshing an existing two-hour ban.
  const sql = `
    UPDATE admin_login_ip_state
    SET decision = CASE
          WHEN (${count15m}) >= 5 THEN 'banned'
          WHEN (${count1m}) >= 3 THEN 'minute_limited'
          ELSE 'allowed'
        END,
        banned_until = CASE
          WHEN (${count15m}) >= 5 THEN ?
          ELSE banned_until
        END,
        request_5_at = request_4_at,
        request_4_at = request_3_at,
        request_3_at = request_2_at,
        request_2_at = request_1_at,
        request_1_at = ?,
        updated_at = ?
    WHERE ip_hash = ? AND banned_until <= ?
    RETURNING decision, banned_until, request_4_at, request_5_at
  `;
  const values = [
    ...Array(5).fill(nowSeconds - 900),
    ...Array(5).fill(nowSeconds - 60),
    ...Array(5).fill(nowSeconds - 900),
    nowSeconds + 7200,
    nowSeconds,
    nowSeconds,
    ipHash,
    nowSeconds
  ];
  const result = await db.prepare(sql).bind(...values).all();
  const row = result.results?.[0];
  if (row) {
    if (row.decision === "minute_limited") {
      const oldestRecent = [row.request_4_at, row.request_5_at].filter(value => Number.isFinite(Number(value)) && Number(value) > 0).map(Number).sort((a, b) => a - b)[0] || nowSeconds;
      const retryAfter = Math.max(1, oldestRecent + 60 - nowSeconds);
      return { decision: row.decision, retryAfter };
    }
    if (row.decision === "banned") return { decision: row.decision, retryAfter: 7200 };
    return { decision: "allowed", retryAfter: 0 };
  }

  const existing = await db.prepare(
    "SELECT banned_until FROM admin_login_ip_state WHERE ip_hash = ?"
  ).bind(ipHash).first();
  const retryAfter = Math.max(1, Number(existing?.banned_until || nowSeconds + 7200) - nowSeconds);
  return { decision: "banned", retryAfter };
}

export async function getLoginCooldown(db, ipHash, nowSeconds) {
  const row = await db.prepare(
    "SELECT cooldown_until FROM admin_login_ip_state WHERE ip_hash = ?"
  ).bind(ipHash).first();
  const retryAfter = Math.max(0, Number(row?.cooldown_until || 0) - nowSeconds);
  return retryAfter;
}

export async function recordLoginFailure(db, ipHash, nowSeconds) {
  const result = await db.prepare(`
    UPDATE admin_login_ip_state
    SET failed_attempts = failed_attempts + 1,
        cooldown_until = ? + CASE
          WHEN failed_attempts + 1 = 1 THEN 1
          WHEN failed_attempts + 1 = 2 THEN 7
          WHEN failed_attempts + 1 = 3 THEN 20
          WHEN failed_attempts + 1 = 4 THEN 60
          ELSE 300
        END,
        updated_at = ?
    WHERE ip_hash = ?
    RETURNING failed_attempts, cooldown_until
  `).bind(nowSeconds, nowSeconds, ipHash).all();
  return result.results?.[0] || { failed_attempts: 1, cooldown_until: nowSeconds + 1 };
}

export async function clearLoginFailures(db, ipHash, nowSeconds) {
  await db.prepare(
    "UPDATE admin_login_ip_state SET failed_attempts = 0, cooldown_until = 0, updated_at = ? WHERE ip_hash = ?"
  ).bind(nowSeconds, ipHash).run();
}

export async function recordLoginEvent(db, { ipHash, eventType, username, nowSeconds, detail = null }) {
  const usernameHash = username
    ? hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(username.trim().toLowerCase())))
    : null;
  await db.prepare(`
    INSERT INTO admin_login_events(ip_hash, event_type, username_hash, created_at, detail_json)
    VALUES(?, ?, ?, ?, ?)
  `).bind(ipHash, eventType, usernameHash, nowSeconds, detail ? JSON.stringify(detail) : null).run();

  // Keep the audit trail for 30 days and discard inactive per-IP state.
  await db.prepare("DELETE FROM admin_login_events WHERE created_at < ?")
    .bind(nowSeconds - EVENT_RETENTION_SECONDS).run();
  await db.prepare(
    "DELETE FROM admin_login_ip_state WHERE updated_at < ? AND banned_until <= ?"
  ).bind(nowSeconds - EVENT_RETENTION_SECONDS, nowSeconds).run();
}
