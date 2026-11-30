import { createHmac, randomUUID } from "node:crypto"
import { JWT_SECRET } from "./config.ts"
import { db } from "./db.ts"

const MAX_ATTEMPTS = 10
const WINDOW_MS = 15 * 60 * 1000
const CLEANUP_INTERVAL_MS = 60 * 1000
let nextCleanupAt = 0

type LoginAttempt =
  | { allowed: true; key: string; windowId: string }
  | { allowed: false; retryAfter: number }

export async function reserveLoginAttempt(ip: string): Promise<LoginAttempt> {
  const key = createHmac("sha256", JWT_SECRET).update(`admin-login:${ip}`).digest("hex")
  const now = Date.now()
  const shouldClean = now >= nextCleanupAt
  if (shouldClean) nextCleanupAt = now + CLEANUP_INTERVAL_MS
  return db.transaction(async (tx): Promise<LoginAttempt> => {
    if (shouldClean) {
      await tx.run("DELETE FROM admin_login_limits WHERE expires_at <= ?", now)
    }

    const reservation = await tx.get(
      `INSERT INTO admin_login_limits (ip_key, attempt_count, window_id, expires_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT (ip_key) DO UPDATE SET
         attempt_count = CASE WHEN admin_login_limits.expires_at <= ? THEN 1 ELSE admin_login_limits.attempt_count + 1 END,
         window_id = CASE WHEN admin_login_limits.expires_at <= ? THEN excluded.window_id ELSE admin_login_limits.window_id END,
         expires_at = CASE WHEN admin_login_limits.expires_at <= ? OR admin_login_limits.attempt_count = ?
           THEN excluded.expires_at ELSE admin_login_limits.expires_at END
       WHERE admin_login_limits.expires_at <= ? OR admin_login_limits.attempt_count < ?
       RETURNING window_id`,
      key, randomUUID(), now + WINDOW_MS, now, now, now, MAX_ATTEMPTS - 1, now, MAX_ATTEMPTS,
    )
    if (reservation) return { allowed: true, key, windowId: reservation.window_id }

    const current = await tx.get("SELECT expires_at FROM admin_login_limits WHERE ip_key = ?", key)
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((Number(current.expires_at) - Date.now()) / 1000)),
    }
  })
}

export async function clearLoginAttempts(attempt: Extract<LoginAttempt, { allowed: true }>) {
  await db.run(
    "DELETE FROM admin_login_limits WHERE ip_key = ? AND window_id = ?",
    attempt.key, attempt.windowId,
  )
}
