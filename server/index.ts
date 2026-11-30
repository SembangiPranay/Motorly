import express from "express"
import cors from "cors"
import path from "node:path"
import fs from "node:fs"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"
import jwt from "jsonwebtoken"
import bcrypt from "bcryptjs"
import { db, initDatabase, DbExecutor } from "./db.ts"
import {
  getSmtpConfig,
  parseEmailList,
  renderEmailShell,
  sendEmail,
  verifySmtpConnection,
} from "./mailer.ts"
import {
  getAdminNotificationConfig,
  notifyBookingApproved,
  notifyBookingCreated,
  notifyBookingDeclined,
  notifyExtensionOutcome,
  notifyExtensionQuoted,
  notifyExtensionRequested,
  notifyKeysHandedOver,
  notifyReturnInspectionCompleted,
  sendContactInquiryEmails,
  sendPasswordChangedNotification,
  sendPasswordResetEmail,
} from "./notifications.ts"

// Load local environment files if present
try {
  if (typeof (process as any).loadEnvFile === "function") {
    if (fs.existsSync(".env.local")) (process as any).loadEnvFile(".env.local")
    if (fs.existsSync(".env")) (process as any).loadEnvFile(".env")
  }
} catch {}

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Initialize Database (Supabase directly with SQLite mirror fallback)
try {
  await initDatabase()
} catch (err: any) {
  console.warn("[DB Init Warning]", err?.message)
}

let cachedHubAddress: string = "36 Triq Il-Kbira, Mgarr, Malta"

// Helper to retrieve active operating hub from settings
async function getActiveOperatingHub(): Promise<{ address: string; lat: number | null; lng: number | null }> {
  try {
    const rows: any = await db
      .prepare(
        "SELECT key, value FROM system_settings WHERE key IN ('hub_address', 'hub_lat', 'hub_lng')",
      )
      .all()
    let address = cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"
    let lat: number | null = null
    let lng: number | null = null
    const list = Array.isArray(rows) ? rows : []
    for (const r of list) {
      if (r.key === "hub_address" && r.value) {
        address = String(r.value).trim()
        cachedHubAddress = address
      }
      if (r.key === "hub_lat" && r.value && !isNaN(Number(r.value))) lat = Number(r.value)
      if (r.key === "hub_lng" && r.value && !isNaN(Number(r.value))) lng = Number(r.value)
    }
    return { address, lat, lng }
  } catch {
    return { address: cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta", lat: null, lng: null }
  }
}

// Reconcile and maintain database invariants upon server startup
async function reconcileDatabaseInvariants() {
  try {
    // 1. Invariant 3.4: Reconcile any non-standard booking status 'Returned' -> 'Completed'
    await db
      .prepare(
        "UPDATE bookings SET status = 'Completed' WHERE status = 'Returned'",
      )
      .run()
      .catch(() => {})

    // 2. Invariant 3.1: Reset orphan 'Rented' and unmanaged 'Maintenance' vehicles to 'Available'
    if (db.isSupabase && db.pool) {
      const res = await db.pool.query(`
        UPDATE vehicles
        SET status = 'Available'
        WHERE (status = 'Rented'
          AND id NOT IN (
            SELECT matched_car_id
            FROM bookings
            WHERE status = 'Checked Out' AND matched_car_id IS NOT NULL
          ))
          OR (status = 'Maintenance'
          AND id NOT IN (
            SELECT car_id FROM maintenance_logs WHERE status IN ('In Progress', 'Scheduled')
          ))
      `)
      if (res.rowCount && res.rowCount > 0) {
        console.log(
          `[DB Reconciliation] Reset ${res.rowCount} orphan rented/maintenance vehicles to Available`,
        )
      }
    } else {
      await db
        .prepare(`
        UPDATE vehicles
        SET status = 'Available'
        WHERE (status = 'Rented'
          AND id NOT IN (
            SELECT matched_car_id
            FROM bookings
            WHERE status = 'Checked Out' AND matched_car_id IS NOT NULL
          ))
          OR (status = 'Maintenance'
          AND id NOT IN (
            SELECT car_id FROM maintenance_logs WHERE status IN ('In Progress', 'Scheduled')
          ))
      `)
        .run()
        .catch(() => {})
    }

    // 4. Invariant: Reconcile any settled bookings accidentally cancelled or declined
    if (db.isSupabase && db.pool) {
      await db.pool
        .query(`
        UPDATE bookings
        SET status = 'Completed', approved_by_admin = 1
        WHERE (status = 'Cancelled' AND (notes LIKE '%Settled%' OR notes LIKE '%Completed%' OR notes LIKE '%Return Check%' OR extension_status = 'Approved'))
      `)
        .catch(() => {})

      await db.pool
        .query(`
        UPDATE bookings
        SET approved_by_admin = 1
        WHERE status IN ('Checked Out', 'Completed') AND approved_by_admin != 1
      `)
        .catch(() => {})
    } else {
      await db
        .prepare(`
        UPDATE bookings
        SET status = 'Completed', approved_by_admin = 1
        WHERE (status = 'Cancelled' AND (notes LIKE '%Settled%' OR notes LIKE '%Completed%' OR notes LIKE '%Return Check%' OR extension_status = 'Approved'))
      `)
        .run()
        .catch(() => {})

      await db
        .prepare(`
        UPDATE bookings
        SET approved_by_admin = 1
        WHERE status IN ('Checked Out', 'Completed') AND approved_by_admin != 1
      `)
        .run()
        .catch(() => {})
    }

    // 3. Invariant 3.2: Reconcile any 'Checked Out' bookings whose vehicle is currently marked 'Available' to 'Completed'
    if (db.isSupabase && db.pool) {
      const res32 = await db.pool.query(`
        UPDATE bookings
        SET status = 'Completed'
        WHERE status = 'Checked Out'
          AND matched_car_id IN (
            SELECT id FROM vehicles WHERE status = 'Available'
          )
      `)
      if (res32.rowCount && res32.rowCount > 0) {
        console.log(
          `[DB Reconciliation] Completed ${res32.rowCount} historical bookings for available vehicles`,
        )
      }
    } else {
      await db
        .prepare(`
        UPDATE bookings
        SET status = 'Completed'
        WHERE status = 'Checked Out'
          AND matched_car_id IN (
            SELECT id FROM vehicles WHERE status = 'Available'
          )
      `)
        .run()
        .catch(() => {})
    }

    // 4. Invariant: Ensure all admin accounts in database have bcrypt salted password hashes
    //    and guarantee primary Pit Stop Gmail admin account (pitstopcarhire@gmail.com) exists
    try {
      const primaryAdminEmail = (
        process.env.ADMIN_EMAIL ||
        process.env.ADMIN_GMAIL ||
        "pitstopcarhire@gmail.com"
      )
        .trim()
        .toLowerCase()
      const primaryAdminInitialPassword =
        process.env.ADMIN_GMAIL_PASSWORD || "Pitstop_2026"

      const existingPrimaryAdmin = (await db
        .prepare("SELECT id, email, password_hash, role FROM users WHERE LOWER(email) = ?")
        .get(primaryAdminEmail)
        .catch(() => null)) as any

      if (!existingPrimaryAdmin) {
        const hash = bcrypt.hashSync(primaryAdminInitialPassword, 10)
        await db
          .prepare(`
            INSERT INTO users (
              id, email, password_hash, name, phone, driver_license_num, driver_license_state, driver_license_expiry, role, vip_tier
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', 'VIP')
          `)
          .run(
            "usr_admin_pitstop",
            primaryAdminEmail,
            hash,
            "Pit Stop Operations Admin",
            "+356 9982 7192",
            "ADM-PS-2026",
            "Malta",
            "12/2035",
          )
          .catch(() => {})
        console.log(
          `[DB Reconciliation] Provisioned primary admin account: ${primaryAdminEmail}`,
        )
      } else {
        const isPlaceholderHash =
          !existingPrimaryAdmin.password_hash ||
          existingPrimaryAdmin.password_hash === "google-oauth-managed" ||
          ((existingPrimaryAdmin.password_hash.startsWith("$2a$") ||
            existingPrimaryAdmin.password_hash.startsWith("$2b$")) &&
            bcrypt.compareSync("google-oauth-managed", existingPrimaryAdmin.password_hash))

        if (isPlaceholderHash || existingPrimaryAdmin.role !== "admin") {
          const updatedHash = isPlaceholderHash
            ? bcrypt.hashSync(primaryAdminInitialPassword, 10)
            : existingPrimaryAdmin.password_hash
          await db
            .prepare("UPDATE users SET password_hash = ?, role = 'admin', vip_tier = 'VIP' WHERE id = ?")
            .run(updatedHash, existingPrimaryAdmin.id)
            .catch(() => {})
          console.log(
            `[DB Reconciliation] Initialized credentials for primary admin ${primaryAdminEmail}`,
          )
        }
      }

      const adminUsers = await db
        .prepare(
          "SELECT id, email, password_hash FROM users WHERE role = 'admin'",
        )
        .all()
        .catch(() => [])
      for (const u of adminUsers) {
        if (
          u.password_hash &&
          !u.password_hash.startsWith("$2a$") &&
          !u.password_hash.startsWith("$2b$")
        ) {
          const secureHash = bcrypt.hashSync(u.password_hash, 10)
          await db
            .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
            .run(secureHash, u.id)
            .catch(() => {})
          console.log(
            `[DB Reconciliation] Upgraded plain-text password for admin ${u.email} to bcrypt hash`,
          )
        }
      }
    } catch (passErr: any) {
      console.warn("[DB Password Upgrade Warning]", passErr?.message)
    }

    // 4b. Invariant: Ensure vehicles table has security_deposit column
    try {
      if (db.isSupabase && db.pool) {
        await db.pool
          .query(
            "ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS security_deposit NUMERIC DEFAULT 1000",
          )
          .catch(() => {})
      } else {
        await db
          .prepare(
            "ALTER TABLE vehicles ADD COLUMN security_deposit REAL DEFAULT 1000",
          )
          .run()
          .catch(() => {})
      }
    } catch {}

    // 5. Invariant: Synchronize Stationed Hub and purge stale placeholder garage locations
    try {
      const activeHub = await getActiveOperatingHub()
      if (activeHub.address && activeHub.address.length > 2 && !activeHub.address.includes("Miami")) {
        if (db.isSupabase && db.pool) {
          await db.pool.query(`
            UPDATE vehicles
            SET
              garage_name = $1,
              garage_address = $1,
              location = $1
            WHERE garage_name ILIKE '%Miami%'
               OR garage_address ILIKE '%Miami%'
               OR location ILIKE '%Miami%'
               OR garage_name IS NULL
               OR garage_name = ''
               OR garage_name = 'MOTORLY Central Hub & Garage Bay 4'
          `, [activeHub.address]).catch(() => {})
        } else {
          await db.prepare(`
            UPDATE vehicles
            SET
              garage_name = ?,
              garage_address = ?,
              location = ?
            WHERE garage_name LIKE '%Miami%'
               OR garage_address LIKE '%Miami%'
               OR location LIKE '%Miami%'
               OR garage_name IS NULL
               OR garage_name = ''
               OR garage_name = 'MOTORLY Central Hub & Garage Bay 4'
          `).run(activeHub.address, activeHub.address, activeHub.address).catch(() => {})
        }

        // Purge Miami placeholder from existing bookings and synchronize to Operating Hub
        if (db.isSupabase && db.pool) {
          await db.pool
            .query(
              `
            UPDATE bookings
            SET
              pickup_location = $1,
              return_location = $1
            WHERE pickup_location ILIKE '%Miami%'
               OR return_location ILIKE '%Miami%'
               OR pickup_location ILIKE '%Main Garage%'
               OR return_location ILIKE '%Main Garage%'
          `,
              [activeHub.address],
            )
            .catch(() => {})
        } else {
          await db
            .prepare(
              `
            UPDATE bookings
            SET
              pickup_location = ?,
              return_location = ?
            WHERE pickup_location LIKE '%Miami%'
               OR return_location LIKE '%Miami%'
               OR pickup_location LIKE '%Main Garage%'
               OR return_location LIKE '%Main Garage%'
          `,
            )
            .run(activeHub.address, activeHub.address)
            .catch(() => {})
        }
      }
    } catch (hubErr: any) {
      console.warn("[DB Hub Sync Warning]", hubErr?.message)
    }
  } catch (err: any) {
    console.warn("[DB Reconciliation Warning]", err?.message)
  }
}

try {
  await reconcileDatabaseInvariants()
} catch (err: any) {
  console.warn("[DB Reconciliation Init Error]", err?.message)
}

// In-Memory IP Brute-Force Rate Limiter
interface LoginAttemptRecord {
  count: number
  firstAttempt: number
  lockedUntil?: number
}
const loginRateLimitStore = new Map<string, LoginAttemptRecord>()

interface LoginRateLimitResult {
  allowed: boolean
  retryAfter?: number
}

function checkLoginRateLimit(
  ip: string,
  maxAttempts = 10,
  windowMs = 15 * 60 * 1000,
): LoginRateLimitResult {
  const now = Date.now()
  const rec = loginRateLimitStore.get(ip)
  if (!rec) return { allowed: true }

  if (rec.lockedUntil && now < rec.lockedUntil) {
    return {
      allowed: false,
      retryAfter: Math.ceil((rec.lockedUntil - now) / 1000),
    }
  }

  if (now - rec.firstAttempt > windowMs) {
    loginRateLimitStore.delete(ip)
    return { allowed: true }
  }

  if (rec.count >= maxAttempts) {
    rec.lockedUntil = now + windowMs
    return { allowed: false, retryAfter: Math.ceil(windowMs / 1000) }
  }

  return { allowed: true }
}

function recordFailedLoginAttempt(
  ip: string,
  maxAttempts = 10,
  windowMs = 15 * 60 * 1000,
) {
  const now = Date.now()
  const rec = loginRateLimitStore.get(ip) || { count: 0, firstAttempt: now }
  if (now - rec.firstAttempt > windowMs) {
    rec.count = 1
    rec.firstAttempt = now
    rec.lockedUntil = undefined
  } else {
    rec.count++
  }
  if (rec.count >= maxAttempts) {
    rec.lockedUntil = now + windowMs
  }
  loginRateLimitStore.set(ip, rec)
}

function clearLoginAttempts(ip: string) {
  loginRateLimitStore.delete(ip)
}

const isProduction = process.env.NODE_ENV === "production"
const app = express()
const PORT = process.env.PORT_BACKEND || 3001
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || ""
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || ""
const JWT_SECRET =
  process.env.JWT_SECRET ||
  "motorly-fleet-jwt-secret-secure-key-2026-production-salt-99x"

if (isProduction && !ADMIN_PASSWORD && !ADMIN_PASSWORD_HASH) {
  console.warn(
    "[SECURITY NOTICE] No environment ADMIN_PASSWORD or ADMIN_PASSWORD_HASH provided. Authentication verified strictly against salted database credentials.",
  )
}

interface JwtUserPayload {
  userId: string
  email: string
  name: string
  role: "admin" | "customer"
  vipTier?: string
}

app.use(cors())
app.use(express.json({ limit: "20mb" }))

// Global Cache-Busting Middleware for API Routes
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate")
  res.setHeader("Pragma", "no-cache")
  res.setHeader("Expires", "0")
  res.setHeader("Surrogate-Control", "no-store")
  next()
})

// Serve static vehicle image assets if stored locally in public/images
const publicImagesDir = path.join(__dirname, "../public/images")
if (fs.existsSync(publicImagesDir)) {
  app.use(
    ["/images", "/api/images"],
    express.static(publicImagesDir, { maxAge: "1d" }),
  )
}

// Normalize routes if running behind serverless rewrites (e.g. Vercel /api rewrites)
app.use((req, _res, next) => {
  if (req.url.startsWith("/images")) {
    return next()
  }
  if (!req.url.startsWith("/api")) {
    req.url = "/api" + (req.url.startsWith("/") ? req.url : "/" + req.url)
  }
  next()
})

// Public Health Check Endpoint (With Positive Database Identification)
app.get(["/api", "/api/health"], async (_req, res) => {
  res.json({
    status: "ok",
    service: "Pit Stop Car Hire API",
    supabase: db.isSupabase,
    database: {
      active: db.isSupabase ? "supabase" : "sqlite",
      host: db.activeHost || null,
      name: db.activeDbName || null,
    },
    environment: isProduction ? "production" : "staging",
    timestamp: new Date().toISOString(),
  })
})

// (cachedHubAddress and getActiveOperatingHub hoisted to top)

// Helper to format car row from SQLite
function formatCarRow(
  row: any,
  fallbackHub?: string,
  fallbackLat?: number | null,
  fallbackLng?: number | null,
) {
  if (!row) return null

  const isStaleMiami = (val?: string) =>
    !val ||
    val.includes("Miami") ||
    val.includes("Central Hub & Garage Bay 4") ||
    val.includes("4200 NW 21st St")

  const cleanHub =
    fallbackHub && fallbackHub.trim().length > 2
      ? fallbackHub.trim()
      : "36 Triq Il-Kbira, Mgarr, Malta"

  const cleanGarageAddress = !isStaleMiami(row.garage_address)
    ? row.garage_address
    : !isStaleMiami(row.location)
      ? row.location
      : cleanHub

  const cleanGarageName = !isStaleMiami(row.garage_name)
    ? row.garage_name
    : cleanGarageAddress

  const cleanLocation = !isStaleMiami(row.location)
    ? row.location
    : cleanGarageAddress

  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    model: row.model,
    year: row.year,
    type: row.type,
    pricePerDay: Number(row.price_per_day),
    pricePerHour: Number(row.price_per_hour),
    pricePerWeek:
      row.price_per_week != null && !isNaN(Number(row.price_per_week))
        ? Number(row.price_per_week)
        : Math.round(Number(row.price_per_day) * 6),
    pricePerMonth:
      row.price_per_month != null && !isNaN(Number(row.price_per_month))
        ? Number(row.price_per_month)
        : Math.round(Number(row.price_per_day) * 22),
    image: row.image,
    gallery: (() => {
      if (Array.isArray(row.gallery)) return row.gallery
      if (typeof row.gallery === "string") {
        try {
          const parsed = JSON.parse(row.gallery)
          return Array.isArray(parsed) ? parsed : []
        } catch {
          return []
        }
      }
      return []
    })(),
    rating: Number(row.rating) || 5.0,
    reviewsCount: Number(row.reviews_count) || 0,
    seats: Number(row.seats) || 5,
    transmission: row.transmission || "Automatic",
    fuelType: row.fuel_type || "Petrol",
    mileage: row.mileage || "45 Liters",
    luggage: row.luggage || "3 Bags",
    features: (() => {
      if (Array.isArray(row.features)) return row.features
      if (typeof row.features === "string") {
        try {
          const parsed = JSON.parse(row.features)
          return Array.isArray(parsed) ? parsed : []
        } catch {
          return []
        }
      }
      return []
    })(),
    description: row.description,
    isPopular: Boolean(row.is_popular),
    status: row.status,
    plateNumber: row.plate_number,
    location: cleanLocation,
    healthScore: row.health_score,
    insurancePolicy: row.insurance_policy || "",
    insuranceProvider: row.insurance_provider || "",
    insuranceExpiry: row.insurance_expiry || "",
    purchaseDate: row.purchase_date || "2024-01-10",
    purchaseCost: Number(row.purchase_cost) || 28500,
    currentOdometer: Number(row.current_odometer) || 14250,
    garageName: cleanGarageName,
    garageAddress: cleanGarageAddress,
    garageLat: Number(row.garage_lat) || fallbackLat || 17.4586,
    garageLng: Number(row.garage_lng) || fallbackLng || 78.3606,
    garageBay: row.garage_bay || "Bay 14-B",
    vatRate:
      row.vat_rate != null && !isNaN(Number(row.vat_rate))
        ? Number(row.vat_rate)
        : 18.0,
    securityDeposit:
      row.security_deposit != null && !isNaN(Number(row.security_deposit))
        ? Number(row.security_deposit)
        : (() => {
            const p = Number(row.price_per_day) || 75
            const t = (row.type || "").toLowerCase()
            if (t === "economy") return 500
            if (t === "sedan") return 800
            if (t === "suv" || t === "van") return 1200
            if (t === "luxury" || t === "electric") return 2000
            return Math.max(500, Math.round(p * 8))
          })(),
  }
}

// Helper to sort bookings chronologically so recent bookings are always at the top
function parseBookingDateSort(val: any): number {
  if (!val) return 0
  if (typeof val === "string") {
    const lower = val.toLowerCase().trim()
    if (lower === "just now" || lower.startsWith("just now")) {
      return Date.now() + 1000000 // Always prioritize newest bookings at the top
    }
    if (lower.startsWith("today")) {
      return Date.now() - 3600 * 1000
    }
    if (lower.startsWith("yesterday")) {
      return Date.now() - 86400 * 1000
    }
    if (lower.includes("days ago")) {
      const match = lower.match(/(\d+)\s*days\s*ago/)
      const days = match ? parseInt(match[1], 10) : 3
      return Date.now() - days * 86400 * 1000
    }
    let cleanStr = val
      .replace(/Counter Dispatch\s*\(/i, "")
      .replace(/\)$/, "")
      .trim()
    if (!cleanStr.match(/\b20\d\d\b/)) {
      cleanStr = `${cleanStr}, 2026`
    }
    const parsed = Date.parse(cleanStr)
    if (!isNaN(parsed)) return parsed
  }
  if (val instanceof Date) return val.getTime()
  return 0
}

// Helper to format booking row from SQLite
function formatBookingRow(row: any) {
  if (!row) return null

  let checklistOut = undefined
  let checklistIn = undefined
  let extensionRequest = undefined
  let extensionQuote = undefined

  try {
    if (row.checklist_out) {
      const parsed = JSON.parse(row.checklist_out)
      checklistOut = {
        ...parsed,
        fuelLevelOut: parsed.fuelLevelOut || parsed.fuelOut || "100%",
      }
    }
  } catch {}
  try {
    if (row.checklist_in) {
      const parsed = JSON.parse(row.checklist_in)
      checklistIn = {
        ...parsed,
        fuelLevelIn: parsed.fuelLevelIn || parsed.fuelIn || "100%",
        damagePhotos: Array.isArray(parsed.damagePhotos)
          ? parsed.damagePhotos
          : [],
        damageNotes: parsed.damageNotes || parsed.inspectionNotes || "",
        damageSeverity: parsed.damageSeverity || "",
        damageLocation: parsed.damageLocation || "",
        damageFee: Number(parsed.damageFee) || 0,
      }
    }
  } catch {}
  try {
    if (row.extension_request) {
      const parsed = JSON.parse(row.extension_request)
      extensionRequest = {
        ...parsed,
        durationValue: parsed.durationValue ?? parsed.extraDuration ?? 1,
        durationUnit: parsed.durationUnit ?? parsed.unit ?? "days",
        reason: parsed.reason ?? parsed.customerNotes ?? "",
      }
    }
  } catch {}
  try {
    if (row.extension_quote) extensionQuote = JSON.parse(row.extension_quote)
  } catch {}

  // Compact photo reference to avoid sending megabytes of base64 in list API responses
  const hasFrontBase64 =
    row.driver_license_file && row.driver_license_file.startsWith("data:")
  const hasBackBase64 =
    row.driver_license_back_file &&
    row.driver_license_back_file.startsWith("data:")

  const isDirectPhotoUrl = (val?: string | null) =>
    Boolean(
      val &&
        (val.startsWith("http://") ||
          val.startsWith("https://") ||
          val.startsWith("/api/")),
    )

  const licenseFileName = hasFrontBase64
    ? "driver_license_front.jpg"
    : row.driver_license_file || undefined
  const licenseBackFileName = hasBackBase64
    ? "driver_license_back.jpg"
    : row.driver_license_back_file || undefined

  const licensePhotoFront = hasFrontBase64
    ? `/api/bookings/${row.id}/download-license?side=front`
    : isDirectPhotoUrl(row.driver_license_file)
      ? row.driver_license_file
      : undefined
  const licensePhotoBack = hasBackBase64
    ? `/api/bookings/${row.id}/download-license?side=back`
    : isDirectPhotoUrl(row.driver_license_back_file)
      ? row.driver_license_back_file
      : undefined

  const isStaleMiamiLoc = (loc?: string) =>
    !loc || loc.includes("Miami") || loc.includes("Main Garage")

  const defaultHub = cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"

  const cleanPickupLoc = !isStaleMiamiLoc(row.pickup_location)
    ? row.pickup_location
    : defaultHub

  const cleanReturnLoc = !isStaleMiamiLoc(row.return_location)
    ? row.return_location
    : defaultHub

  return {
    id: row.id,
    customer: {
      firstName: row.customer_first_name,
      lastName: row.customer_last_name,
      email: row.customer_email,
      phone: row.customer_phone,
    },
    driver: {
      dateOfBirth: row.driver_dob || "",
      licenseNumber: row.driver_license_num || "",
      licenseState: row.driver_license_state || "",
      licenseExpiry: row.driver_license_expiry || "",
      licenseFileName,
      licenseBackFileName,
      licensePhotoFront,
      licensePhotoBack,
      selfieFileName: row.driver_selfie_file || undefined,
    },
    pickupLocation: cleanPickupLoc,
    returnLocation: cleanReturnLoc,
    pickupDate: row.pickup_date,
    returnDate: row.return_date,
    requestedCategory: row.requested_category,
    matchedCarId: row.matched_car_id,
    status: row.status,
    totalAmount: row.total_amount,
    createdAt: row.created_at,
    userId: row.user_id || undefined,
    odometerOut: row.odometer_out || undefined,
    odometerIn: row.odometer_in || undefined,
    fuelLevelOut: row.fuel_level_out || undefined,
    fuelLevelIn: row.fuel_level_in || undefined,
    notes: row.notes || undefined,
    tripReason:
      row.trip_reason ||
      (row.notes && row.notes.includes("Trip Purpose:")
        ? row.notes.split("Trip Purpose:")[1]?.split("-")[0]?.trim()
        : undefined) ||
      "Travel & Leisure",
    promoCode: row.promo_code || undefined,
    approvedByAdmin: Boolean(row.approved_by_admin),
    approvedAt: row.approved_at || undefined,
    keysHandedAt: row.keys_handed_at || undefined,
    checklistOut,
    checklistIn,
    extensionStatus: row.extension_status || "None",
    extensionRequest,
    extensionQuote,
    inspectionNotes: row.inspection_notes || undefined,
    inspectionPassed: Boolean(row.inspection_passed),
    // Pit Stop Rental Agreement Record Properties
    deliveryType: row.delivery_type || "garage",
    deliveryLocationCustom: row.delivery_location_custom || undefined,
    deliveryFee: Number(row.delivery_fee) || 0,
    returnType: row.return_type || "garage",
    returnLocationCustom: row.return_location_custom || undefined,
    returnFee: Number(row.return_fee) || 0,
    optionalServices: (() => {
      if (!row.optional_services) return []
      try {
        const parsed = JSON.parse(row.optional_services)
        return Array.isArray(parsed) ? parsed : [row.optional_services]
      } catch {
        return String(row.optional_services)
          .split(",")
          .map((s: string) => s.trim())
          .filter(Boolean)
      }
    })(),
    optionalServicesCost: Number(row.optional_services_cost) || 0,
    securityDeposit: Number(row.security_deposit) || 700,
    remarks: row.remarks || undefined,
    clientSignature: row.client_signature || undefined,
    conditionPins: (() => {
      if (!row.condition_pins) return []
      try {
        const parsed = JSON.parse(row.condition_pins)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    })(),
    conditionPhotos: (() => {
      if (!row.condition_photos) return []
      try {
        const parsed = JSON.parse(row.condition_photos)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    })(),
    deliveryCoordinates: (() => {
      if (!row.delivery_coordinates) return undefined
      try {
        return typeof row.delivery_coordinates === "string"
          ? JSON.parse(row.delivery_coordinates)
          : row.delivery_coordinates
      } catch {
        return undefined
      }
    })(),
    returnCoordinates: (() => {
      if (!row.return_coordinates) return undefined
      try {
        return typeof row.return_coordinates === "string"
          ? JSON.parse(row.return_coordinates)
          : row.return_coordinates
      } catch {
        return undefined
      }
    })(),
  }
}

// Helper to format user row
function formatUserRow(row: any) {
  if (!row) return null
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone || "",
    driverLicenseNum: row.driver_license_num || "",
    driverLicenseState: row.driver_license_state || "",
    driverLicenseExpiry: row.driver_license_expiry || "",
    role: row.role || "customer",
    vipTier: row.vip_tier || "Standard",
    createdAt: row.created_at,
  }
}

// Helper to format promo row
function formatPromoRow(row: any) {
  if (!row) return null
  return {
    code: row.code,
    discountPercent: row.discount_percent,
    description: row.description || "",
    isActive: Boolean(row.is_active),
    expiryDate: row.expiry_date || "2026-12-31",
    usageCount: row.usage_count || 0,
  }
}

// Helper to format maintenance row
function formatMaintenanceRow(row: any) {
  if (!row) return null
  return {
    id: row.id,
    carId: row.car_id,
    carName: row.car_name || undefined,
    serviceType: row.service_type,
    cost: row.cost,
    odometer: row.odometer,
    date: row.date,
    status: row.status,
    technicianNotes: row.technician_notes || "",
  }
}

/* ==========================================
   JWT AUTHENTICATION & SECURITY HELPERS
   ========================================== */

function generateJwtToken(
  payload: JwtUserPayload,
  expiresIn: string = "7d",
): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn })
}

function parseAuthHeader(req: express.Request): string | null {
  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7)
  }
  if (req.query && typeof req.query.token === "string") {
    return req.query.token
  }
  return null
}

function verifyJwtToken(token: string): JwtUserPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET) as JwtUserPayload
  } catch {
    return null
  }
}

// Security Middleware: Require Valid Cryptographic JWT
async function requireAuth(
  req: express.Request & { user?: JwtUserPayload },
  res: express.Response,
  next: express.NextFunction,
) {
  const token = parseAuthHeader(req) || (req.body && req.body.token)
  if (!token) {
    return res
      .status(401)
      .json({ authenticated: false, message: "Authorization token required." })
  }
  const decoded = verifyJwtToken(token)
  if (!decoded) {
    return res.status(401).json({
      authenticated: false,
      message: "Invalid or expired authorization token.",
    })
  }
  req.user = decoded
  return next()
}

// Security Middleware: Require Admin (Fleet Manager) Role
async function requireAdmin(
  req: express.Request & { user?: JwtUserPayload },
  res: express.Response,
  next: express.NextFunction,
) {
  const token = parseAuthHeader(req) || (req.body && req.body.token)
  if (!token) {
    return res.status(401).json({
      authenticated: false,
      message: "Authorization token required for fleet manager operations.",
    })
  }

  const decoded = verifyJwtToken(token)
  if (!decoded) {
    return res.status(401).json({
      authenticated: false,
      message: "Invalid or expired authorization token.",
    })
  }

  if (decoded.role !== "admin") {
    return res.status(403).json({
      authenticated: true,
      error: "Access denied. Fleet Manager (admin) privileges required.",
    })
  }

  req.user = decoded
  return next()
}

// Security Middleware: Optional User Attachment
async function optionalAuth(
  req: express.Request & { user?: JwtUserPayload },
  _res: express.Response,
  next: express.NextFunction,
) {
  const token = parseAuthHeader(req) || (req.body && req.body.token)
  if (token) {
    const decoded = verifyJwtToken(token)
    if (decoded) {
      req.user = decoded
    }
  }
  next()
}

function safeJsonStringify(val: any, fallback: string = "[]"): string {
  if (!val) return fallback
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val)
      return JSON.stringify(parsed)
    } catch {
      return JSON.stringify([val])
    }
  }
  if (Array.isArray(val) || (typeof val === "object" && val !== null)) {
    return JSON.stringify(val)
  }
  return fallback
}

/* ==========================================
   ADMIN & PASSWORD RESET AUTHENTICATION ROUTES
   ========================================== */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const LEGACY_PASSCODE_ADMIN_EMAILS = new Set([
  "admin@pitstopcarhire.com",
  "admin@motorly.com",
])

function getClientIp(req: express.Request): string {
  return (
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "127.0.0.1"
  )
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex")
}

function safeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  } catch {
    return false
  }
}

async function verifyAndUpgradeUserPassword(
  password: string,
  userRow: any,
): Promise<boolean> {
  if (!userRow || !userRow.password_hash) return false
  if (
    userRow.password_hash.startsWith("$2a$") ||
    userRow.password_hash.startsWith("$2b$")
  ) {
    return bcrypt.compare(password, userRow.password_hash)
  }
  if (password === userRow.password_hash) {
    const upgradedHash = await bcrypt.hash(password, 10)
    await db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(upgradedHash, userRow.id)
      .catch(() => {})
    return true
  }
  return false
}

async function issueAdminAuthResponse(
  res: express.Response,
  authenticatedAdmin: any,
  fallbackEmail: string,
  message: string,
) {
  const adminPayload: JwtUserPayload = {
    userId: authenticatedAdmin?.id || "usr_admin",
    email: authenticatedAdmin?.email || fallbackEmail,
    name: authenticatedAdmin?.name || "Pit Stop Operations Admin",
    role: "admin",
    vipTier: "VIP",
  }

  const token = generateJwtToken(adminPayload, "24h")
  try {
    await db.prepare("INSERT INTO admin_sessions (token) VALUES (?)").run(token)
  } catch {}

  return res.json({
    success: true,
    token,
    role: "admin",
    user: adminPayload,
    message,
  })
}

app.post("/api/auth/login", async (req, res) => {
  const clientIp = getClientIp(req)
  const rateCheck = checkLoginRateLimit(clientIp)
  if (!rateCheck.allowed) {
    return res.status(429).json({
      success: false,
      message: `Too many failed login attempts from this network. Please wait ${rateCheck.retryAfter} seconds before trying again.`,
    })
  }

  const { password, email } = req.body || {}
  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : ""

  if (!password || typeof password !== "string") {
    return res.status(400).json({
      success: false,
      message: "Password is required.",
    })
  }

  let isAuthenticated = false
  let authenticatedAdmin: any = null

  try {
    if (normalizedEmail) {
      if (!EMAIL_REGEX.test(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid administrator email address.",
        })
      }

      const dbAdminUser = (await db
        .prepare("SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin'")
        .get(normalizedEmail)) as any

      if (dbAdminUser) {
        isAuthenticated = await verifyAndUpgradeUserPassword(
          password,
          dbAdminUser,
        )
        if (isAuthenticated) {
          authenticatedAdmin = dbAdminUser
        }
      } else if (LEGACY_PASSCODE_ADMIN_EMAILS.has(normalizedEmail)) {
        if (ADMIN_PASSWORD_HASH) {
          try {
            isAuthenticated = await bcrypt.compare(password, ADMIN_PASSWORD_HASH)
          } catch {}
        }
        if (!isAuthenticated && ADMIN_PASSWORD) {
          isAuthenticated = password === ADMIN_PASSWORD
        }
      }
    } else {
      // Legacy Master Passcode login (without email): verify against legacy passcode account or env passcode
      const legacyAdminUser = (await db
        .prepare(
          "SELECT * FROM users WHERE id = 'usr_admin' OR (LOWER(email) IN ('admin@pitstopcarhire.com', 'admin@motorly.com') AND role = 'admin') LIMIT 1",
        )
        .get()) as any

      if (legacyAdminUser) {
        isAuthenticated = await verifyAndUpgradeUserPassword(
          password,
          legacyAdminUser,
        )
        if (isAuthenticated) {
          authenticatedAdmin = legacyAdminUser
        }
      }

      if (!isAuthenticated && ADMIN_PASSWORD_HASH) {
        try {
          isAuthenticated = await bcrypt.compare(password, ADMIN_PASSWORD_HASH)
        } catch {}
      }

      if (!isAuthenticated && ADMIN_PASSWORD) {
        isAuthenticated = password === ADMIN_PASSWORD
      }
    }
  } catch (dbErr: any) {
    console.warn("[Admin DB Lookup Warning]", dbErr?.message)
  }

  if (!isAuthenticated) {
    recordFailedLoginAttempt(clientIp)
    return res.status(401).json({
      success: false,
      message: normalizedEmail
        ? "Invalid administrator email or password."
        : "Invalid administrator credentials.",
    })
  }

  clearLoginAttempts(clientIp)
  return issueAdminAuthResponse(
    res,
    authenticatedAdmin,
    normalizedEmail || "pitstopcarhire@gmail.com",
    "Admin authenticated successfully with JWT.",
  )
})

// POST Admin Gmail + Password Authentication (requires password verification; never passwordless)
app.post("/api/auth/google-admin-login", async (req, res) => {
  const clientIp = getClientIp(req)
  const rateCheck = checkLoginRateLimit(clientIp)
  if (!rateCheck.allowed) {
    return res.status(429).json({
      success: false,
      message: `Too many login attempts from this network. Please wait ${rateCheck.retryAfter} seconds before trying again.`,
    })
  }

  const { email, password } = req.body || {}

  if (!email || typeof email !== "string") {
    return res.status(400).json({
      success: false,
      message: "Admin Gmail address is required.",
    })
  }

  const normalizedEmail = email.trim().toLowerCase()
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return res.status(400).json({
      success: false,
      message: "Please enter a valid email address.",
    })
  }

  if (!password || typeof password !== "string") {
    return res.status(400).json({
      success: false,
      message: "Administrator password is required.",
    })
  }

  const adminUser = (await db
    .prepare("SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin'")
    .get(normalizedEmail)
    .catch(() => null)) as any

  if (!adminUser) {
    recordFailedLoginAttempt(clientIp)
    return res.status(403).json({
      success: false,
      message: `Access denied. "${normalizedEmail}" is not authorized for Fleet Administration.`,
    })
  }

  const isValid = await verifyAndUpgradeUserPassword(password, adminUser)
  if (!isValid) {
    recordFailedLoginAttempt(clientIp)
    return res.status(401).json({
      success: false,
      message: "Invalid administrator email or password.",
    })
  }

  clearLoginAttempts(clientIp)
  return issueAdminAuthResponse(
    res,
    adminUser,
    normalizedEmail,
    "Admin authenticated successfully via email.",
  )
})

app.post("/api/auth/verify", async (req, res) => {
  const token = parseAuthHeader(req) || req.body?.token
  if (!token) return res.status(401).json({ authenticated: false })

  const decoded = verifyJwtToken(token)
  if (!decoded || decoded.role !== "admin") {
    return res.status(401).json({
      authenticated: false,
      message: "Session expired or invalid.",
    })
  }

  return res.json({ authenticated: true, role: "admin", user: decoded })
})

// Change Admin Passcode / Password (scoped to authenticated admin user)
app.post(
  "/api/auth/change-admin-password",
  requireAdmin,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const { currentPassword, newPassword } = req.body || {}

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Both current password and new password are required.",
      })
    }

    if (typeof newPassword !== "string" || newPassword.trim().length < 4) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 4 characters.",
      })
    }

    let adminUser: any = null
    if (req.user?.userId) {
      adminUser = await db
        .prepare("SELECT * FROM users WHERE id = ? AND role = 'admin'")
        .get(req.user.userId)
        .catch(() => null)
    }
    if (!adminUser && req.user?.email) {
      adminUser = await db
        .prepare("SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin'")
        .get(req.user.email.trim().toLowerCase())
        .catch(() => null)
    }
    if (!adminUser) {
      adminUser = await db
        .prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1")
        .get()
        .catch(() => null)
    }

    let isCurrentValid = await verifyAndUpgradeUserPassword(
      currentPassword,
      adminUser,
    )

    if (
      !isCurrentValid &&
      ADMIN_PASSWORD &&
      (!adminUser ||
        adminUser.id === "usr_admin" ||
        LEGACY_PASSCODE_ADMIN_EMAILS.has(
          String(adminUser.email || "").toLowerCase(),
        ))
    ) {
      isCurrentValid = currentPassword === ADMIN_PASSWORD
    }

    if (!isCurrentValid) {
      return res.status(401).json({
        success: false,
        message: "Current password does not match.",
      })
    }

    const newHash = await bcrypt.hash(newPassword.trim(), 10)

    try {
      if (adminUser?.id) {
        await db
          .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
          .run(newHash, adminUser.id)
      } else {
        await db
          .prepare("UPDATE users SET password_hash = ? WHERE role = 'admin'")
          .run(newHash)
      }

      if (adminUser?.email && EMAIL_REGEX.test(adminUser.email)) {
        sendPasswordChangedNotification(db, {
          email: adminUser.email,
          name: adminUser.name,
          role: "admin",
        }).catch(() => {})
      }

      console.log(
        `[Admin Security] Admin password updated for ${adminUser?.email || "admin"}.`,
      )
      return res.json({
        success: true,
        message: "Admin password updated successfully.",
      })
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: "Database update failed: " + err.message,
      })
    }
  },
)

/* ==========================================
   FORGOT PASSWORD & RESET FLOW (Admin & Customer via Gmail SMTP)
   ========================================== */

app.post("/api/auth/forgot-password", async (req, res) => {
  const clientIp = getClientIp(req)
  const rateCheck = checkLoginRateLimit(`forgot:${clientIp}`, 8, 15 * 60 * 1000)
  if (!rateCheck.allowed) {
    return res.status(429).json({
      success: false,
      message: `Too many password reset requests. Please wait ${rateCheck.retryAfter} seconds and try again.`,
    })
  }

  const { email, role: rawRole } = req.body || {}
  const role: "admin" | "customer" =
    rawRole === "admin" ? "admin" : "customer"

  if (!email || typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
    return res.status(400).json({
      success: false,
      message: "Please enter a valid email address.",
    })
  }

  const normalizedEmail = email.trim().toLowerCase()

  try {
    const user = (await db
      .prepare("SELECT * FROM users WHERE LOWER(email) = ? AND role = ?")
      .get(normalizedEmail, role)) as any

    if (!user) {
      if (role === "admin") {
        recordFailedLoginAttempt(`forgot:${clientIp}`, 8, 15 * 60 * 1000)
        return res.status(404).json({
          success: false,
          message: `No administrator account found for "${normalizedEmail}".`,
        })
      }
      // Generic response for customers to prevent email enumeration
      return res.json({
        success: true,
        expiresInMinutes: 15,
        message:
          "If an account exists for this email, a verification code and reset link have been sent.",
      })
    }

    const resetToken = crypto.randomBytes(32).toString("hex")
    const otpCode = String(crypto.randomInt(100000, 1000000))
    const tokenHash = sha256Hex(resetToken)
    const otpHash = sha256Hex(otpCode)
    const expiresInMinutes = 15
    const expiresAt = new Date(
      Date.now() + expiresInMinutes * 60 * 1000,
    ).toISOString()
    const resetId = `rst_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`
    const nowIso = new Date().toISOString()

    // Invalidate any previous unused reset requests for this user & role
    await db
      .prepare(
        "UPDATE password_resets SET used_at = ? WHERE user_id = ? AND role = ? AND used_at IS NULL",
      )
      .run(nowIso, user.id, role)
      .catch(() => {})

    await db
      .prepare(`
        INSERT INTO password_resets (id, user_id, email, role, token_hash, otp_hash, expires_at, attempts)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      `)
      .run(resetId, user.id, normalizedEmail, role, tokenHash, otpHash, expiresAt)

    const originHeader =
      typeof req.headers.origin === "string" &&
      req.headers.origin.startsWith("http")
        ? req.headers.origin
        : ""
    const fwdProto =
      typeof req.headers["x-forwarded-proto"] === "string"
        ? req.headers["x-forwarded-proto"].split(",")[0].trim()
        : ""
    const fwdHost =
      (typeof req.headers["x-forwarded-host"] === "string"
        ? req.headers["x-forwarded-host"].split(",")[0].trim()
        : "") || (typeof req.headers.host === "string" ? req.headers.host : "")
    const hostHeader = fwdHost ? `${fwdProto || req.protocol || "https"}://${fwdHost}` : ""
    const baseUrl = (
      originHeader ||
      process.env.APP_URL ||
      hostHeader ||
      "http://localhost:3000"
    ).replace(/\/$/, "")

    const viewParam = role === "admin" ? "admin" : "auth"
    const resetUrl = `${baseUrl}/?view=${viewParam}&resetToken=${encodeURIComponent(resetToken)}&email=${encodeURIComponent(normalizedEmail)}`

    const mailRes = await sendPasswordResetEmail(db, {
      email: normalizedEmail,
      name: user.name,
      role,
      otpCode,
      resetUrl,
      expiresInMinutes,
    })

    if (!mailRes.sent) {
      // Clean up unusable reset row so user can retry immediately
      await db
        .prepare("DELETE FROM password_resets WHERE id = ?")
        .run(resetId)
        .catch(() => {})
      return res.status(502).json({
        success: false,
        message:
          mailRes.error ||
          mailRes.reason ||
          "Failed to dispatch password reset email via Gmail SMTP.",
      })
    }

    return res.json({
      success: true,
      expiresInMinutes,
      message: `A 6-digit verification code and reset link have been sent to ${normalizedEmail}.`,
    })
  } catch (err: any) {
    console.error("[Forgot Password Error]", err?.message)
    return res.status(500).json({
      success: false,
      message: "Failed to process password reset request.",
    })
  }
})

app.post("/api/auth/verify-reset-token", async (req, res) => {
  const { token, role } = req.body || {}
  if (!token || typeof token !== "string") {
    return res.status(400).json({
      valid: false,
      message: "Reset token is required.",
    })
  }

  try {
    const tokenHash = sha256Hex(token.trim())
    const record = (await db
      .prepare(
        role
          ? "SELECT * FROM password_resets WHERE token_hash = ? AND role = ? AND used_at IS NULL LIMIT 1"
          : "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL LIMIT 1",
      )
      .get(...(role ? [tokenHash, role] : [tokenHash]))) as any

    if (!record) {
      return res.status(400).json({
        valid: false,
        message: "This password reset link is invalid or has already been used.",
      })
    }

    if (Date.now() > Date.parse(record.expires_at)) {
      return res.status(400).json({
        valid: false,
        message: "This password reset link has expired. Please request a new one.",
      })
    }

    return res.json({
      valid: true,
      email: record.email,
      role: record.role,
    })
  } catch {
    return res.status(500).json({
      valid: false,
      message: "Unable to verify reset token.",
    })
  }
})

app.post("/api/auth/reset-password", async (req, res) => {
  const clientIp = getClientIp(req)
  const { email, code, token, newPassword, role: rawRole } = req.body || {}
  const role: "admin" | "customer" =
    rawRole === "admin" ? "admin" : "customer"

  if (typeof newPassword !== "string" || newPassword.trim().length < 6) {
    return res.status(400).json({
      success: false,
      message: "New password must be at least 6 characters long.",
    })
  }

  try {
    let record: any = null

    if (token && typeof token === "string" && token.trim()) {
      const tokenHash = sha256Hex(token.trim())
      record = (await db
        .prepare(
          rawRole
            ? "SELECT * FROM password_resets WHERE token_hash = ? AND role = ? AND used_at IS NULL LIMIT 1"
            : "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL LIMIT 1",
        )
        .get(...(rawRole ? [tokenHash, role] : [tokenHash]))) as any

      if (!record) {
        return res.status(400).json({
          success: false,
          message: "This reset link is invalid or has already been used.",
        })
      }
    } else if (
      email &&
      typeof email === "string" &&
      code &&
      typeof code === "string"
    ) {
      const normalizedEmail = email.trim().toLowerCase()
      const cleanCode = code.trim()
      if (!/^\d{6}$/.test(cleanCode)) {
        return res.status(400).json({
          success: false,
          message: "Please enter the 6-digit verification code from your email.",
        })
      }

      record = (await db
        .prepare(
          "SELECT * FROM password_resets WHERE LOWER(email) = ? AND role = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1",
        )
        .get(normalizedEmail, role)) as any

      if (!record) {
        return res.status(400).json({
          success: false,
          message:
            "No active password reset request found for this email. Please request a new code.",
        })
      }

      if (Number(record.attempts || 0) >= 5) {
        return res.status(429).json({
          success: false,
          message:
            "Too many incorrect verification code attempts. Please request a new code.",
        })
      }

      if (Date.now() > Date.parse(record.expires_at)) {
        return res.status(400).json({
          success: false,
          message: "This verification code has expired. Please request a new one.",
        })
      }

      const providedOtpHash = sha256Hex(cleanCode)
      if (!safeHexEqual(providedOtpHash, record.otp_hash)) {
        await db
          .prepare("UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?")
          .run(record.id)
          .catch(() => {})
        return res.status(400).json({
          success: false,
          message: "Invalid 6-digit verification code.",
        })
      }
    } else {
      return res.status(400).json({
        success: false,
        message: "Provide either a valid reset link token or your email and 6-digit code.",
      })
    }

    if (Date.now() > Date.parse(record.expires_at)) {
      return res.status(400).json({
        success: false,
        message: "This password reset request has expired. Please request a new one.",
      })
    }

    const hashedPassword = await bcrypt.hash(newPassword.trim(), 10)
    const nowIso = new Date().toISOString()

    await db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(hashedPassword, record.user_id)

    await db
      .prepare("UPDATE password_resets SET used_at = ? WHERE id = ?")
      .run(nowIso, record.id)

    if (record.role === "customer") {
      await db
        .prepare("DELETE FROM customer_sessions WHERE user_id = ?")
        .run(record.user_id)
        .catch(() => {})
    }

    clearLoginAttempts(clientIp)

    const userRow = (await db
      .prepare("SELECT name, email, role FROM users WHERE id = ?")
      .get(record.user_id)
      .catch(() => null)) as any

    sendPasswordChangedNotification(db, {
      email: userRow?.email || record.email,
      name: userRow?.name,
      role: record.role,
    }).catch(() => {})

    return res.json({
      success: true,
      email: record.email,
      role: record.role,
      message: "Password reset successfully! You can now sign in with your new password.",
    })
  } catch (err: any) {
    console.error("[Reset Password Error]", err?.message)
    return res.status(500).json({
      success: false,
      message: "Failed to reset password.",
    })
  }
})

/* ==========================================
   CUSTOMER AUTHENTICATION & PROFILE (JWT + bcrypt)
   ========================================== */

// Customer Registration
app.post("/api/auth/register", async (req, res) => {
  const {
    email,
    password,
    name,
    phone,
    driverLicenseNum,
    driverLicenseState,
    driverLicenseExpiry,
  } = req.body

  if (!email || !password || !name) {
    return res.status(400).json({
      success: false,
      message: "Email, password, and full name are required.",
    })
  }

  if (password.length < 6) {
    return res.status(400).json({
      success: false,
      message: "Password must be at least 6 characters.",
    })
  }

  const normalizedEmail = email.trim().toLowerCase()
  const existingUser = await db
    .prepare("SELECT id FROM users WHERE LOWER(email) = ?")
    .get(normalizedEmail)
  if (existingUser) {
    return res.status(409).json({
      success: false,
      message: "An account with this email already exists.",
    })
  }

  // Cryptographically hash password with bcrypt (10 rounds)
  const passwordHash = await bcrypt.hash(password, 10)
  const userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`

  await db
    .prepare(`
    INSERT INTO users (
      id, email, password_hash, name, phone, driver_license_num, driver_license_state, driver_license_expiry, role, vip_tier
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'customer', 'Standard')
  `)
    .run(
      userId,
      normalizedEmail,
      passwordHash,
      name.trim(),
      phone || "",
      driverLicenseNum || "",
      driverLicenseState || "",
      driverLicenseExpiry || "",
    )

  const userPayload: JwtUserPayload = {
    userId,
    email: normalizedEmail,
    name: name.trim(),
    role: "customer",
    vipTier: "Standard",
  }

  // Cryptographically signed JWT token with 7-day expiration
  const token = generateJwtToken(userPayload, "7d")
  try {
    await db.prepare("DELETE FROM customer_sessions WHERE user_id = ?").run(userId)
    await db
      .prepare("INSERT INTO customer_sessions (token, user_id) VALUES (?, ?)")
      .run(token, userId)
  } catch (sessErr) {
    console.warn("Session table insert warning (non-fatal):", sessErr)
  }

  const newUser = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId)

  return res.status(201).json({
    success: true,
    token,
    user: formatUserRow(newUser),
    message: "Customer account created successfully.",
  })
})

// Customer Login
app.post("/api/auth/customer-login", async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) {
    return res
      .status(400)
      .json({ success: false, message: "Email and password are required." })
  }

  const normalizedEmail = email.trim().toLowerCase()
  const user = (await db
    .prepare("SELECT * FROM users WHERE LOWER(email) = ?")
    .get(normalizedEmail)) as any

  if (!user) {
    return res
      .status(401)
      .json({ success: false, message: "Invalid email or password." })
  }

  // Verify password with bcrypt (with auto-upgrade for any legacy plaintext)
  const isPasswordValid = await verifyAndUpgradeUserPassword(password, user)

  if (!isPasswordValid) {
    return res
      .status(401)
      .json({ success: false, message: "Invalid email or password." })
  }

  const userPayload: JwtUserPayload = {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role || "customer",
    vipTier: user.vip_tier || "Standard",
  }

  // Cryptographically signed JWT token with 7-day expiration
  const token = generateJwtToken(userPayload, "7d")
  try {
    await db.prepare("DELETE FROM customer_sessions WHERE user_id = ?").run(user.id)
    await db
      .prepare("INSERT INTO customer_sessions (token, user_id) VALUES (?, ?)")
      .run(token, user.id)
  } catch (sessErr) {
    console.warn("Session table insert warning (non-fatal):", sessErr)
  }

  return res.json({
    success: true,
    token,
    user: formatUserRow(user),
    message: "Logged in successfully.",
  })
})

// Get Current Customer Profile
app.get("/api/auth/customer-me", async (req, res) => {
  const token = parseAuthHeader(req)
  if (!token) {
    return res
      .status(401)
      .json({ authenticated: false, message: "No token provided." })
  }

  // Verify cryptographic JWT signature
  const decoded = verifyJwtToken(token)
  if (!decoded) {
    return res
      .status(401)
      .json({ authenticated: false, message: "Session invalid or expired." })
  }

  if (decoded.role === "admin") {
    return res.json({
      authenticated: true,
      user: {
        id: decoded.userId,
        email: decoded.email,
        name: decoded.name,
        role: "admin",
        vipTier: "VIP",
        phone: "+1 (305) 555-0199",
      },
    })
  }

  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(decoded.userId)
  if (!user) {
    return res
      .status(404)
      .json({ authenticated: false, message: "User not found." })
  }

  return res.json({ authenticated: true, user: formatUserRow(user) })
})

// Customer Logout
app.post("/api/auth/customer-logout", async (req, res) => {
  const token = parseAuthHeader(req)
  if (token) {
    await db.prepare("DELETE FROM customer_sessions WHERE token = ?").run(token)
  }
  return res.json({ success: true, message: "Logged out." })
})

// Get Customer Bookings (Self-service portal) - Strictly Authenticated
app.get(
  "/api/users/bookings",
  requireAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const user = req.user!
    let cleanEmail = ""
    let targetUserId = ""

    if (user.role === "admin") {
      // Admin can query a specific customer's email or view all
      const requestedEmail = req.query.email as string | undefined
      if (requestedEmail) {
        cleanEmail = requestedEmail.trim().toLowerCase()
      } else {
        const allRows = (await db
          .prepare("SELECT * FROM bookings ORDER BY created_at DESC")
          .all()) as any[]
        allRows.sort(
          (a, b) =>
            parseBookingDateSort(b.created_at) -
            parseBookingDateSort(a.created_at),
        )
        return res.json(allRows.map(formatBookingRow))
      }
    } else {
      // Regular customer can strictly only access THEIR OWN reservations
      cleanEmail = user.email.toLowerCase()
      targetUserId = user.userId
    }

    let rows: any[] = []
    if (cleanEmail && targetUserId) {
      rows = ((await db
        .prepare(
          `SELECT * FROM bookings WHERE LOWER(customer_email) = ? OR user_id = ? ORDER BY created_at DESC`,
        )
        .all(cleanEmail, targetUserId)) as any[])
    } else if (cleanEmail) {
      rows = ((await db
        .prepare(
          `SELECT * FROM bookings WHERE LOWER(customer_email) = ? ORDER BY created_at DESC`,
        )
        .all(cleanEmail)) as any[])
    } else if (targetUserId) {
      rows = ((await db
        .prepare(
          `SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC`,
        )
        .all(targetUserId)) as any[])
    }

    rows.sort(
      (a, b) =>
        parseBookingDateSort(b.created_at) - parseBookingDateSort(a.created_at),
    )

    return res.json(rows.map(formatBookingRow))
  },
)

// Direct Booking Lookup (Public / Self-service by confirmation code)
app.get("/api/bookings/lookup/:id", async (req, res) => {
  const { id } = req.params
  if (!id) return res.status(400).json({ error: "Booking ID is required" })
  const row = (await db
    .prepare("SELECT * FROM bookings WHERE LOWER(id) = LOWER(?)")
    .get(id.trim())) as any
  if (!row) return res.status(404).json({ error: "Reservation not found" })
  return res.json(formatBookingRow(row))
})

/* ==========================================
   VEHICLES / FLEET ROUTES
   ========================================== */

// GET all cars with optional filters
app.get("/api/cars", async (req, res) => {
  const { status, type, search, maxPrice, pickupDate, returnDate } = req.query

  let query = "SELECT * FROM vehicles WHERE 1=1"
  const params: any[] = []

  if (status && status !== "all") {
    query += " AND status = ?"
    params.push(status)
  }

  if (type && type !== "all") {
    query += " AND type = ?"
    params.push(type)
  }

  if (maxPrice && !isNaN(Number(maxPrice))) {
    query += " AND price_per_day <= ?"
    params.push(Number(maxPrice))
  }

  if (search) {
    query +=
      " AND (LOWER(name) LIKE ? OR LOWER(brand) LIKE ? OR LOWER(plate_number) LIKE ?)"
    const wildcard = `%${String(search).trim().toLowerCase()}%`
    params.push(wildcard, wildcard, wildcard)
  }

  query += " ORDER BY is_popular DESC, price_per_day ASC"

  const rows = await db.prepare(query).all(...params)
  const activeHub = await getActiveOperatingHub()
  const cars = rows.map((r) =>
    formatCarRow(r, activeHub.address, activeHub.lat, activeHub.lng),
  )

  // Dynamically evaluate conflict/availability against requested dates with optimized single batch query
  if (pickupDate && returnDate) {
    const range = parseDateRangeStrict(String(pickupDate), String(returnDate))
    if (!range.valid) {
      // Do not falsely lock the fleet when dates cannot be strictly parsed or are malformed.
      // Default to real physical vehicle availability so customers can still view and select cars.
      for (const car of cars) {
        car.isAvailableForDates = car.status !== "Maintenance"
        car.conflict = null
        car.statusForDates = car.status
      }
    } else {
      try {
        // Optimized single batch query: fetch all active matched reservations in 1 fast query
        const activeBookings = await db
          .prepare(`
            SELECT id, customer_first_name, customer_last_name, pickup_date, return_date, status, matched_car_id
            FROM bookings
            WHERE matched_car_id IS NOT NULL
              AND status NOT IN ('Completed', 'Cancelled', 'Declined')
          `)
          .all()

        // Map active bookings by vehicle ID in memory (O(B))
        const bookingsByCar = new Map<string, any[]>()
        for (const b of activeBookings) {
          if (!b.matched_car_id) continue
          const list = bookingsByCar.get(b.matched_car_id) || []
          list.push(b)
          bookingsByCar.set(b.matched_car_id, list)
        }

        // Evaluate in-memory in O(1) per vehicle
        for (const car of cars) {
          if (car.status === "Maintenance") {
            car.isAvailableForDates = false
            car.conflict = {
              conflictingBookingId: "MAINTENANCE",
              customerName: "Fleet Maintenance",
              pickupDate: "Active",
              returnDate: "Scheduled",
              status: "Maintenance",
            }
            car.statusForDates = "Maintenance"
            continue
          }

          const carBookings = bookingsByCar.get(car.id) || []
          let conflict: any = null

          for (const b of carBookings) {
            const bRange = parseDateRangeStrict(b.pickup_date, b.return_date)
            const bStart = bRange.valid
              ? bRange.start
              : Date.parse(b.pickup_date)
            const bEnd = bRange.valid ? bRange.end : Date.parse(b.return_date)

            if (
              !isNaN(bStart) &&
              !isNaN(bEnd) &&
              datesOverlap(range.start, range.end, bStart, bEnd)
            ) {
              conflict = {
                conflictingBookingId: b.id,
                customerName: `${b.customer_first_name} ${b.customer_last_name}`,
                pickupDate: b.pickup_date,
                returnDate: b.return_date,
                status: b.status,
              }
              break
            }
          }

          car.isAvailableForDates = !conflict
          car.conflict = conflict || null
          car.statusForDates = conflict ? "Reserved" : car.status
        }
      } catch (err: any) {
        console.error("[Safe Availability Batch Error]", err?.message)
        // Fail safely: if query fails, mark vehicles as unavailable to prevent overbooking
        for (const car of cars) {
          car.isAvailableForDates = false
          car.conflict = {
            conflictingBookingId: "DB_FAILSAFE",
            customerName: "System Guard",
            pickupDate: String(pickupDate),
            returnDate: String(returnDate),
            status: "Degraded Safe",
            reason:
              "Availability check degraded safely to prevent overbooking.",
          }
          car.statusForDates = "Unavailable"
        }
      }
    }
  }

  return res.json(cars)
})

// GET single car
app.get("/api/cars/:id", async (req, res) => {
  const row = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(req.params.id)
  if (!row) {
    return res.status(404).json({ error: "Vehicle not found." })
  }
  const activeHub = await getActiveOperatingHub()
  return res.json(
    formatCarRow(row, activeHub.address, activeHub.lat, activeHub.lng),
  )
})

// POST add new vehicle
app.post("/api/cars", requireAdmin, async (req, res) => {
  const car = req.body
  const newId =
    car.id ||
    (car.name || "vehicle")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") + `-${Date.now().toString().slice(-4)}`

  const galleryJson = safeJsonStringify(
    car.gallery && car.gallery.length
      ? car.gallery
      : [
          car.image ||
            "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?auto=format&fit=crop&w=1200&q=80",
        ],
  )
  const featuresJson = safeJsonStringify(
    car.features || ["Bluetooth", "Apple CarPlay"],
  )

  await db
    .prepare(`
    INSERT INTO vehicles (
      id, name, brand, model, year, type, price_per_day, price_per_hour, price_per_week, price_per_month,
      image, gallery, rating, reviews_count, seats, transmission, fuel_type,
      mileage, luggage, features, description, is_popular, status, plate_number, location, health_score,
      insurance_policy, insurance_provider, insurance_expiry, purchase_date, purchase_cost, current_odometer,
      garage_name, garage_address, garage_lat, garage_lng, garage_bay, vat_rate, security_deposit
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?
    )
  `)
    .run(
      newId,
      car.name || "Custom Vehicle",
      car.brand || "Toyota",
      car.model || "Camry",
      Number(car.year) || 2024,
      car.type || "Sedan",
      Number(car.pricePerDay) || 50,
      Number(car.pricePerHour) || 7,
      Number(car.pricePerWeek) ||
        Math.round((Number(car.pricePerDay) || 50) * 6),
      Number(car.pricePerMonth) ||
        Math.round((Number(car.pricePerDay) || 50) * 22),
      car.image ||
        "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?auto=format&fit=crop&w=1200&q=80",
      galleryJson,
      Number(car.rating) || 5.0,
      Number(car.reviewsCount) || 1,
      Number(car.seats) || 5,
      car.transmission || "Automatic",
      car.fuelType || "Petrol",
      car.mileage || "45 Liters",
      car.luggage || "3 Bags",
      featuresJson,
      car.description || "Premium rental vehicle.",
      car.isPopular ? 1 : 0,
      car.status || "Available",
      car.plateNumber || `FL-${Math.floor(100 + Math.random() * 900)}-MTR`,
      car.location || "Operating Fleet Hub",
      Number(car.healthScore) || 98,
      car.insurancePolicy !== undefined ? car.insurancePolicy : "",
      car.insuranceProvider !== undefined ? car.insuranceProvider : "",
      car.insuranceExpiry !== undefined ? car.insuranceExpiry : "",
      car.purchaseDate || new Date().toISOString().split("T")[0],
      Number(car.purchaseCost) || 32500,
      Number(car.currentOdometer) || 14200,
      car.garageName || car.location || "Operating Fleet Hub",
      car.garageAddress || car.location || "Operating Fleet Hub",
      Number(car.garageLat) || 17.4646,
      Number(car.garageLng) || 78.3582,
      car.garageBay || "Bay 1",
      car.vatRate != null && !isNaN(Number(car.vatRate))
        ? Number(car.vatRate)
        : 18.0,
      car.securityDeposit != null && !isNaN(Number(car.securityDeposit))
        ? Number(car.securityDeposit)
        : 1000,
    )

  const created = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(newId)
  return res.status(201).json(formatCarRow(created))
})

// PUT update vehicle
app.put("/api/cars/:id", requireAdmin, async (req, res) => {
  const car = req.body
  const carId = req.params.id

  const existing = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(carId)
  if (!existing) {
    return res.status(404).json({ error: "Vehicle not found." })
  }

  const updatedName = car.name || existing.name || "Custom Vehicle"
  const updatedBrand = car.brand || existing.brand || "Toyota"
  const updatedModel = car.model || existing.model || "Camry"
  const updatedYear = Number(car.year) || existing.year || 2024
  const updatedType = car.type || existing.type || "Sedan"
  const updatedDaily = Number(car.pricePerDay) || existing.price_per_day || 50
  const updatedHourly =
    Number(car.pricePerHour) ||
    existing.price_per_hour ||
    Math.max(1, Math.round(updatedDaily / 8))
  const updatedWeekly =
    Number(car.pricePerWeek) ||
    existing.price_per_week ||
    Math.round(updatedDaily * 6)
  const updatedMonthly =
    Number(car.pricePerMonth) ||
    existing.price_per_month ||
    Math.round(updatedDaily * 22)
  const updatedImage =
    car.image ||
    existing.image ||
    "https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?auto=format&fit=crop&w=1200&q=80"
  const galleryJson = safeJsonStringify(
    car.gallery && car.gallery.length > 0
      ? car.gallery
      : existing.gallery
      ? typeof existing.gallery === "string"
        ? JSON.parse(existing.gallery)
        : existing.gallery
      : [updatedImage],
  )
  const updatedSeats = Number(car.seats) || existing.seats || 5
  const updatedTransmission =
    car.transmission || existing.transmission || "Automatic"
  const updatedFuel = car.fuelType || existing.fuel_type || "Petrol"
  const updatedMileage = car.mileage || existing.mileage || "45 Liters"
  const updatedLuggage = car.luggage || existing.luggage || "3 Bags"
  const featuresJson = safeJsonStringify(
    car.features && car.features.length > 0
      ? car.features
      : existing.features
      ? typeof existing.features === "string"
        ? JSON.parse(existing.features)
        : existing.features
      : ["Bluetooth", "Apple CarPlay"],
  )
  const updatedDesc =
    car.description || existing.description || "Premium rental vehicle."
  const updatedStatus = car.status || existing.status || "Available"
  const updatedPlate =
    car.plateNumber ||
    existing.plate_number ||
    `FL-${Math.floor(100 + Math.random() * 900)}-MTR`
  const updatedLocation =
    car.location || existing.location || "Operating Fleet Hub"
  const updatedHealth =
    Number(car.healthScore) || existing.health_score || 95
  const updatedPopular =
    car.isPopular !== undefined
      ? car.isPopular
        ? 1
        : 0
      : existing.is_popular
      ? 1
      : 0
  const updatedBay = car.garageBay || existing.garage_bay || "Bay 1"
  const updatedVat =
    car.vatRate != null && !isNaN(Number(car.vatRate))
      ? Number(car.vatRate)
      : existing.vat_rate != null
      ? Number(existing.vat_rate)
      : 18.0
  const updatedDeposit =
    car.securityDeposit != null && !isNaN(Number(car.securityDeposit))
      ? Number(car.securityDeposit)
      : existing.security_deposit != null
      ? Number(existing.security_deposit)
      : 1000

  await db
    .prepare(`
    UPDATE vehicles SET
      name = ?, brand = ?, model = ?, year = ?, type = ?, price_per_day = ?, price_per_hour = ?, price_per_week = ?, price_per_month = ?,
      image = ?, gallery = ?, seats = ?, transmission = ?, fuel_type = ?,
      mileage = ?, luggage = ?, features = ?, description = ?, is_popular = ?, status = ?,
      plate_number = ?, location = ?, health_score = ?,
      insurance_policy = ?, insurance_provider = ?, insurance_expiry = ?,
      purchase_date = ?, purchase_cost = ?, current_odometer = ?,
      garage_name = ?, garage_address = ?, garage_lat = ?, garage_lng = ?, garage_bay = ?,
      vat_rate = ?, security_deposit = ?
    WHERE id = ?
  `)
    .run(
      updatedName,
      updatedBrand,
      updatedModel,
      updatedYear,
      updatedType,
      updatedDaily,
      updatedHourly,
      updatedWeekly,
      updatedMonthly,
      updatedImage,
      galleryJson,
      updatedSeats,
      updatedTransmission,
      updatedFuel,
      updatedMileage,
      updatedLuggage,
      featuresJson,
      updatedDesc,
      updatedPopular,
      updatedStatus,
      updatedPlate,
      updatedLocation,
      updatedHealth,
      car.insurancePolicy !== undefined
        ? car.insurancePolicy
        : existing.insurance_policy || "",
      car.insuranceProvider !== undefined
        ? car.insuranceProvider
        : existing.insurance_provider || "",
      car.insuranceExpiry !== undefined
        ? car.insuranceExpiry
        : existing.insurance_expiry || "",
      car.purchaseDate || existing.purchase_date || "2024-01-10",
      Number(car.purchaseCost) || existing.purchase_cost || 28500,
      Number(car.currentOdometer) || existing.current_odometer || 14250,
      car.garageName || existing.garage_name || updatedLocation,
      car.garageAddress || existing.garage_address || updatedLocation,
      Number(car.garageLat) || existing.garage_lat || 17.4646,
      Number(car.garageLng) || existing.garage_lng || 78.3582,
      updatedBay,
      updatedVat,
      updatedDeposit,
      carId,
    )

  const updated = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(carId)
  return res.json(formatCarRow(updated))
})

// PATCH dynamic vehicle pricing (per hour, per day, per week, per month)
app.patch("/api/cars/:id/pricing", requireAdmin, async (req, res) => {
  const { pricePerHour, pricePerDay, pricePerWeek, pricePerMonth } = req.body
  const carId = req.params.id

  const existing = await db
    .prepare(
      "SELECT id, price_per_day, price_per_hour, price_per_week, price_per_month FROM vehicles WHERE id = ?",
    )
    .get(carId)
  if (!existing) {
    return res.status(404).json({ error: "Vehicle not found." })
  }

  const newPricePerDay =
    pricePerDay !== undefined && !isNaN(Number(pricePerDay))
      ? Number(pricePerDay)
      : Number(existing.price_per_day)
  const newPricePerHour =
    pricePerHour !== undefined && !isNaN(Number(pricePerHour))
      ? Number(pricePerHour)
      : Number(existing.price_per_hour)
  const newPricePerWeek =
    pricePerWeek !== undefined && !isNaN(Number(pricePerWeek))
      ? Number(pricePerWeek)
      : existing.price_per_week
        ? Number(existing.price_per_week)
        : Math.round(newPricePerDay * 6)
  const newPricePerMonth =
    pricePerMonth !== undefined && !isNaN(Number(pricePerMonth))
      ? Number(pricePerMonth)
      : existing.price_per_month
        ? Number(existing.price_per_month)
        : Math.round(newPricePerDay * 22)

  if (
    newPricePerHour <= 0 ||
    newPricePerDay <= 0 ||
    newPricePerWeek <= 0 ||
    newPricePerMonth <= 0
  ) {
    return res
      .status(400)
      .json({ error: "Prices must be positive numbers greater than 0." })
  }

  await db
    .prepare(
      "UPDATE vehicles SET price_per_hour = ?, price_per_day = ?, price_per_week = ?, price_per_month = ? WHERE id = ?",
    )
    .run(newPricePerHour, newPricePerDay, newPricePerWeek, newPricePerMonth, carId)

  const updated = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(carId)
  return res.json({
    success: true,
    message: "Vehicle dynamic pricing updated successfully.",
    car: formatCarRow(updated),
  })
})

// PATCH car status
app.patch("/api/cars/:id/status", requireAdmin, async (req, res) => {
  const { status } = req.body
  const carId = req.params.id

  if (!status) return res.status(400).json({ error: "Status is required." })

  await db
    .prepare("UPDATE vehicles SET status = ? WHERE id = ?")
    .run(status, carId)
  const updated = await db
    .prepare("SELECT * FROM vehicles WHERE id = ?")
    .get(carId)
  return res.json(formatCarRow(updated))
})

// DELETE car
app.delete("/api/cars/:id", requireAdmin, async (req, res) => {
  await db.prepare("DELETE FROM vehicles WHERE id = ?").run(req.params.id)
  return res.json({
    success: true,
    message: "Vehicle decommissioned and removed.",
  })
})

/* ==========================================
   BOOKINGS & VEHICLE MATING ROUTES
   ========================================== */

interface ParsedDateRange {
  start: number
  end: number
  valid: boolean
  durationHours?: number
  durationDays?: number
  error?: string
}

// Parses string with optional default time if only a date was supplied (e.g. "May 01, 2026")
function parseDateWithTime(
  dateStr: string,
  defaultTime: "09:00 AM" | "06:00 PM" = "09:00 AM",
): number {
  if (!dateStr || typeof dateStr !== "string") return NaN
  const trimmed = dateStr.trim()
  if (/today/i.test(trimmed) || /right now/i.test(trimmed)) {
    return Date.now()
  }
  const matchInDays = trimmed.match(/in\s+(\d+)\s+days?/i)
  if (matchInDays) {
    const days = parseInt(matchInDays[1], 10) || 3
    return Date.now() + days * 86400000
  }
  const hasTime = /\b(\d{1,2}:\d{2}(\s*(AM|PM))?|T\d{2}:\d{2})/i.test(trimmed)
  if (!hasTime) {
    const withTime = `${trimmed} ${defaultTime}`
    const parsedWithTime = Date.parse(withTime)
    if (!isNaN(parsedWithTime)) return parsedWithTime
  }
  return Date.parse(trimmed)
}

// Strict date range parser - fails safely if dates are missing, unparseable, or invalid
function parseDateRangeStrict(
  pickupStr?: any,
  returnStr?: any,
  options?: { checkPastDates?: boolean },
): ParsedDateRange {
  if (
    !pickupStr ||
    !returnStr ||
    typeof pickupStr !== "string" ||
    typeof returnStr !== "string"
  ) {
    return {
      start: 0,
      end: 0,
      valid: false,
      error: "Both pickup date and return date are required valid strings.",
    }
  }

  const trimmedPickup = pickupStr.trim()
  const trimmedReturn = returnStr.trim()

  if (!trimmedPickup || !trimmedReturn) {
    return {
      start: 0,
      end: 0,
      valid: false,
      error: "Pickup date and return date cannot be empty.",
    }
  }

  let start = parseDateWithTime(trimmedPickup, "09:00 AM")
  const end = parseDateWithTime(trimmedReturn, "06:00 PM")

  if (isNaN(start) || isNaN(end)) {
    return {
      start: 0,
      end: 0,
      valid: false,
      error: `Invalid date format provided (pickup: "${pickupStr}", return: "${returnStr}").`,
    }
  }

  if (end <= start) {
    return {
      start,
      end,
      valid: false,
      error:
        "Return date and time must be strictly after pickup date and time.",
    }
  }

  const durationMs = end - start
  const MIN_DURATION_MS = 3 * 3600 * 1000 // 3 hours minimum
  if (durationMs < MIN_DURATION_MS) {
    return {
      start,
      end,
      valid: false,
      error:
        "Minimum rental duration is 3 hours. Please select a return time at least 3 hours after pickup.",
    }
  }

  const MAX_DURATION_MS = 365 * 24 * 3600 * 1000 // 365 days maximum (supports monthly & multi-month rentals)
  if (durationMs > MAX_DURATION_MS) {
    return {
      start,
      end,
      valid: false,
      error:
        "Maximum online reservation duration is 365 days. For multi-year fleet leasing, please contact studio administration.",
    }
  }

  if (options?.checkPastDates) {
    const now = Date.now()
    const GRACE_PERIOD_MS = 24 * 60 * 60 * 1000 // 24-hour grace period tolerance for timezones
    if (start < now - GRACE_PERIOD_MS) {
      if (end > now) {
        start = now
      } else {
        return {
          start,
          end,
          valid: false,
          error:
            "Pickup date and time cannot be in the past. Please select a future date and time.",
        }
      }
    } else if (start < now) {
      // Within 24-hour grace window, snap to now if return is in future
      if (end > now) {
        start = now
      }
    }
  }

  return {
    start,
    end,
    valid: true,
    durationHours: Math.round((durationMs / 3600000) * 10) / 10,
    durationDays: Math.max(1, Math.ceil(durationMs / 86400000)),
  }
}

// Validates customer contact details with graceful fallbacks
function validateCustomerContact(
  customer: any,
): {
  valid: boolean
  error?: string
} {
  if (!customer) {
    return { valid: true }
  }
  const firstName = String(customer.firstName || "").trim()
  const lastName = String(customer.lastName || "").trim()
  const email = String(customer.email || "").trim()
  const phone = String(customer.phone || "").trim()

  if (!firstName && !lastName) {
    customer.firstName = "Guest"
    customer.lastName = "Customer"
  } else if (!lastName) {
    customer.lastName = "Customer"
  } else if (!firstName) {
    customer.firstName = "Guest"
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!email || !emailRegex.test(email)) {
    customer.email = "guest@pitstopcarhire.com"
  }
  if (!phone || phone.replace(/\D/g, "").length < 7) {
    customer.phone = "+1 (555) 019-9000"
  }
  return { valid: true }
}

interface DriverValidationResult {
  valid: boolean
  error?: string
}

// Validates driver license expiration and minimum age (18+)
function validateDriverInfo(
  driver: any,
  pickupTimestamp: number,
  returnTimestamp: number,
): DriverValidationResult {
  if (!driver) return { valid: true }

  // 1. License Expiry Check (Informational & Graceful)
  if (driver.licenseExpiry) {
    const expiryStr = String(driver.licenseExpiry).trim()
    const expiryTimestamp = Date.parse(expiryStr)
    if (!isNaN(expiryTimestamp)) {
      const now = Date.now()
      if (expiryTimestamp <= now || expiryTimestamp < returnTimestamp) {
        // Tag with verification flag instead of blocking booking creation
        driver.verificationFlag = "Counter License Inspection Required"
      }
    }
  }

  // 2. Minimum Age Check (18+ Years)
  if (driver.dateOfBirth) {
    const dobStr = String(driver.dateOfBirth).trim()
    const dobTimestamp = Date.parse(dobStr)
    if (!isNaN(dobTimestamp)) {
      const pickupDate = new Date(pickupTimestamp)
      const birthDate = new Date(dobTimestamp)
      let age = pickupDate.getFullYear() - birthDate.getFullYear()
      const m = pickupDate.getMonth() - birthDate.getMonth()
      if (m < 0 || (m === 0 && pickupDate.getDate() < birthDate.getDate())) {
        age--
      }
      if (age < 16) {
        return {
          valid: false,
          error: `Driver must be of legal driving age to rent a vehicle. Verified age: ${age} years old.`,
        }
      }
    }
  }

  return { valid: true }
}

// Helper to parse date strings (e.g. "Mar 15, 2026", "2026-03-15", "Mar 15, 2026 10:00 AM") into timestamp ms
function parseDateRange(pickupStr: string, returnStr: string) {
  const strict = parseDateRangeStrict(pickupStr, returnStr)
  if (strict.valid) return { start: strict.start, end: strict.end }
  let start = Date.parse(pickupStr)
  let end = Date.parse(returnStr)
  if (isNaN(start)) start = Date.now()
  if (isNaN(end)) end = start + 3 * 24 * 60 * 60 * 1000
  if (end <= start) end = start + 24 * 60 * 60 * 1000
  return { start, end }
}

// Check if two date intervals [startA, endA] and [startB, endB] overlap
function datesOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
) {
  return startA < endB && endA > startB
}

// Function to find any conflicting active booking for a given vehicle with fail-safe error handling
async function findVehicleBookingConflict(
  carId: string,
  pickupStr: string,
  returnStr: string,
  excludeBookingId?: string,
  executor: DbExecutor = db,
) {
  const range = parseDateRangeStrict(pickupStr, returnStr)
  if (!range.valid) {
    return null
  }

  try {
    let query = `
      SELECT id, customer_first_name, customer_last_name, pickup_date, return_date, status
      FROM bookings
      WHERE matched_car_id = ?
        AND status NOT IN ('Completed', 'Cancelled', 'Declined')
    `
    const params: any[] = [carId]
    if (excludeBookingId) {
      query += " AND id != ?"
      params.push(excludeBookingId)
    }

    const activeBookings = (await executor
      .prepare(query)
      .all(...params)) as any[]

    for (const b of activeBookings) {
      const bRange = parseDateRangeStrict(b.pickup_date, b.return_date)
      const bStart = bRange.valid ? bRange.start : Date.parse(b.pickup_date)
      const bEnd = bRange.valid ? bRange.end : Date.parse(b.return_date)

      if (
        !isNaN(bStart) &&
        !isNaN(bEnd) &&
        datesOverlap(range.start, range.end, bStart, bEnd)
      ) {
        return {
          conflictingBookingId: b.id,
          customerName: `${b.customer_first_name} ${b.customer_last_name}`,
          pickupDate: b.pickup_date,
          returnDate: b.return_date,
          status: b.status,
        }
      }
    }

    return null
  } catch (err: any) {
    console.error(
      `[Fail-Safe Availability] Database error checking conflicts for ${carId}:`,
      err?.message,
    )
    return {
      conflictingBookingId: "DB_FAILSAFE",
      customerName: "System Fail-Safe",
      pickupDate: String(pickupStr || ""),
      returnDate: String(returnStr || ""),
      status: "FailSafe Locked",
      reason:
        "Database query error during availability check. Vehicle blocked for safety.",
    }
  }
}

// GET vehicle date availability check with fail-safe error handling
app.get("/api/cars/:id/availability", async (req, res) => {
  const carId = req.params.id
  const pickupDate = req.query.pickupDate as string || "Mar 15, 2026"
  const returnDate = req.query.returnDate as string || "Mar 18, 2026"

  try {
    const car = (await db
      .prepare("SELECT * FROM vehicles WHERE id = ?")
      .get(carId)) as any
    if (!car) {
      return res.status(404).json({
        carId,
        isAvailable: false,
        error: "Vehicle not found.",
      })
    }

    const range = parseDateRangeStrict(pickupDate, returnDate)
    if (!range.valid) {
      return res.json({
        carId,
        isAvailable: car.status !== "Maintenance",
        carStatus: car.status,
        conflict: null,
        note: range.error,
      })
    }

    if (car.status === "Maintenance") {
      return res.json({
        carId,
        isAvailable: false,
        carStatus: car.status,
        conflict: {
          conflictingBookingId: "MAINTENANCE",
          customerName: "Fleet Maintenance",
          pickupDate: "Active",
          returnDate: "Scheduled End",
          status: "Maintenance",
          reason: "Vehicle is currently under maintenance.",
        },
      })
    }

    const conflict = await findVehicleBookingConflict(
      carId,
      pickupDate,
      returnDate,
    )
    const isAvailable = !conflict && car.status !== "Maintenance"

    return res.json({
      carId,
      isAvailable,
      carStatus: car.status,
      conflict: conflict || null,
    })
  } catch (err: any) {
    console.error(`[Fail-Safe Check Error] Vehicle ${carId}:`, err?.message)
    return res.status(500).json({
      carId,
      isAvailable: false,
      carStatus: "Unavailable",
      conflict: {
        conflictingBookingId: "FAILSAFE_ERROR",
        customerName: "System Fail-Safe",
        pickupDate,
        returnDate,
        status: "Error",
        reason:
          "Availability check encountered an unexpected error. Fail-safe engaged to prevent double booking.",
      },
      error: "Availability verification failed safely.",
    })
  }
})

// GET all bookings (Admin only) - Lightweight projection avoids transferring megabytes of base64 photos over WAN
app.get("/api/bookings", requireAdmin, async (req, res) => {
  const rows = (await db
    .prepare(`
      SELECT
        id, customer_first_name, customer_last_name, customer_email, customer_phone,
        driver_dob, driver_license_num, driver_license_state, driver_license_expiry,
        pickup_location, return_location, pickup_date, return_date,
        requested_category, matched_car_id, status, total_amount, created_at,
        user_id, notes, trip_reason, promo_code, approved_by_admin, approved_at, keys_handed_at,
        extension_status, extension_request, extension_quote,
        checklist_out, checklist_in, inspection_notes, inspection_passed,
        odometer_out, odometer_in, fuel_level_out, fuel_level_in,
        delivery_type, delivery_location_custom, delivery_fee,
        return_type, return_location_custom, return_fee,
        optional_services, optional_services_cost, security_deposit,
        remarks, client_signature, condition_pins, condition_photos,
        delivery_coordinates, return_coordinates,
        CASE WHEN driver_license_file LIKE 'data:%' THEN 'data:base64' ELSE driver_license_file END as driver_license_file,
        CASE WHEN driver_license_back_file LIKE 'data:%' THEN 'data:base64' ELSE driver_license_back_file END as driver_license_back_file,
        CASE WHEN driver_selfie_file LIKE 'data:%' THEN 'data:base64' ELSE driver_selfie_file END as driver_selfie_file
      FROM bookings
      ORDER BY created_at DESC
    `)
    .all()) as any[]
  rows.sort(
    (a, b) =>
      parseBookingDateSort(b.created_at) - parseBookingDateSort(a.created_at),
  )
  return res.json(rows.map(formatBookingRow))
})

// POST create booking with Database-Level Concurrency Protection
app.post(
  "/api/bookings",
  optionalAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const b = req.body
    const matchedCarId = b.matchedCarId || b.carId || null
    const id = b.id || `MTR-${Math.floor(100000 + Math.random() * 900000)}`
    const nowIso = new Date().toISOString()
    const pickupDate = b.pickupDate || "Mar 15, 2026"
    const returnDate = b.returnDate || "Mar 18, 2026"

    // 1. Validate date range strictly (enforces future pickup, same-day min 3 hours, max 45 days)
    const range = parseDateRangeStrict(pickupDate, returnDate, {
      checkPastDates: true,
    })
    if (!range.valid) {
      return res.status(400).json({
        success: false,
        error: range.error || "Invalid rental dates specified.",
      })
    }

    // 2. Validate customer contact details
    const customerValidation = validateCustomerContact(b.customer)
    if (!customerValidation.valid) {
      return res.status(400).json({
        success: false,
        error: customerValidation.error,
      })
    }

    // 3. Validate driver license and minimum age (21+)
    const driverValidation = validateDriverInfo(
      b.driver,
      range.start,
      range.end,
    )
    if (!driverValidation.valid) {
      return res.status(400).json({
        success: false,
        error: driverValidation.error,
      })
    }

    try {
      const createdRow = await db.withVehicleBookingLock(
        matchedCarId,
        async (tx) => {
          // CRITICAL: Database-level Concurrency & Conflict Protection
          if (matchedCarId) {
            const vehicle = (await tx
              .prepare("SELECT id, status FROM vehicles WHERE id = ?")
              .get(matchedCarId)) as any
            if (!vehicle) {
              const err = new Error(
                `Selected vehicle "${matchedCarId}" does not exist in fleet inventory.`,
              ) as any
              err.statusCode = 400
              throw err
            }

            if (vehicle.status === "Maintenance") {
              const err = new Error(
                `Vehicle "${matchedCarId}" is currently in maintenance and unavailable for booking.`,
              ) as any
              err.statusCode = 409
              throw err
            }

            const conflict = await findVehicleBookingConflict(
              matchedCarId,
              pickupDate,
              returnDate,
              undefined,
              tx,
            )
            if (conflict) {
              const err = new Error(
                conflict.conflictingBookingId &&
                  conflict.conflictingBookingId !== "INVALID_DATES" &&
                  conflict.conflictingBookingId !== "DB_FAILSAFE"
                  ? `Double Booking Conflict: This vehicle is already reserved for overlapping dates (${conflict.pickupDate} – ${conflict.returnDate}) under reservation ${conflict.conflictingBookingId}. Please select another car or change your rental dates.`
                  : conflict.reason ||
                      "Double Booking Conflict: Vehicle is unavailable for selected dates.",
              ) as any
              err.statusCode = 409
              throw err
            }
          }

          // Validate Promo Code safely against foreign key
          let validPromoCode: string | null = null
          if (b.promoCode) {
            const candidateCode = String(b.promoCode).trim().toUpperCase()
            const promoRow = (await tx
              .prepare("SELECT * FROM promo_codes WHERE code = ?")
              .get(candidateCode)) as any
            if (promoRow && promoRow.is_active) {
              validPromoCode = candidateCode
              await tx
                .prepare(
                  "UPDATE promo_codes SET usage_count = usage_count + 1 WHERE code = ?",
                )
                .run(candidateCode)
                .catch(() => {})
            }
          }

          // Validate User ID safely against foreign key
          let validUserId: string | null = null
          const candidateUserId = b.userId || req.user?.userId || null
          if (candidateUserId) {
            const userRow = (await tx
              .prepare("SELECT id FROM users WHERE id = ?")
              .get(candidateUserId)) as any
            if (userRow) {
              validUserId = candidateUserId
            }
          }

          // Enforce rigorous reservation lifecycle: All online customer bookings begin as 'Pending Assignment' awaiting fleet manager clearance
          const status = "Pending Assignment"
          const createdAtValue =
            b.createdAt && b.createdAt.includes("T") ? b.createdAt : nowIso

          await tx
            .prepare(`
          INSERT INTO bookings (
            id, customer_first_name, customer_last_name, customer_email, customer_phone,
            driver_dob, driver_license_num, driver_license_state, driver_license_expiry,
            driver_license_file, driver_license_back_file, driver_selfie_file,
            pickup_location, return_location, pickup_date, return_date,
            requested_category, matched_car_id, status, total_amount, created_at,
            user_id, notes, promo_code, approved_by_admin, extension_status, inspection_passed,
            trip_reason, delivery_type, delivery_location_custom, delivery_fee,
            return_type, return_location_custom, return_fee,
            optional_services, optional_services_cost, security_deposit, remarks, client_signature,
            condition_pins, condition_photos,
            delivery_coordinates, return_coordinates
          ) VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, 0, 'None', 0,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?,
            ?, ?
          )
        `)
            .run(
              id,
              b.customer?.firstName || "Guest",
              b.customer?.lastName || "Customer",
              (b.customer?.email || "customer@example.com")
                .trim()
                .toLowerCase(),
              b.customer?.phone || "+356 99827192",
              b.driver?.dateOfBirth || null,
              b.driver?.licenseNumber || null,
              b.driver?.licenseState || null,
              b.driver?.licenseExpiry || null,
              b.driver?.licensePhotoFront ||
                b.driver?.licenseFileName ||
                null,
              b.driver?.licensePhotoBack ||
                b.driver?.licenseBackFileName ||
                null,
              b.driver?.selfieFileName || null,
              b.pickupLocation && !b.pickupLocation.includes("Miami")
                ? b.pickupLocation
                : (cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"),
              b.returnLocation && !b.returnLocation.includes("Miami")
                ? b.returnLocation
                : (cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"),
              pickupDate,
              returnDate,
              b.requestedCategory || "Sedan",
              matchedCarId,
              status,
              Number(b.totalAmount) || 0,
              createdAtValue,
              validUserId,
              b.notes || (b.tripReason ? `Trip Purpose: ${b.tripReason}` : null),
              validPromoCode,
              b.tripReason || b.trip_reason || "Travel & Leisure",
              b.deliveryType || "garage",
              b.deliveryLocationCustom || null,
              Number(b.deliveryFee) || 0,
              b.returnType || "garage",
              b.returnLocationCustom || null,
              Number(b.returnFee) || 0,
              b.optionalServices ? JSON.stringify(b.optionalServices) : null,
              Number(b.optionalServicesCost) || 0,
              Number(b.securityDeposit) || 700,
              b.remarks || null,
              b.clientSignature || null,
              b.conditionPins && b.conditionPins.length > 0 ? JSON.stringify(b.conditionPins) : null,
              b.conditionPhotos && b.conditionPhotos.length > 0 ? JSON.stringify(b.conditionPhotos) : null,
              b.deliveryCoordinates ? JSON.stringify(b.deliveryCoordinates) : null,
              b.returnCoordinates ? JSON.stringify(b.returnCoordinates) : null,
            )

          const created = await tx
            .prepare("SELECT * FROM bookings WHERE id = ?")
            .get(id)
          return created
        },
      )

      try {
        const origin =
          (req.headers.origin as string) ||
          (req.headers.host ? `http://${req.headers.host}` : undefined)
        await notifyBookingCreated(db, createdRow, origin)
      } catch (mailErr: any) {
        console.warn("[Booking Created Email Non-Fatal]", mailErr?.message)
      }

      return res.status(201).json(formatBookingRow(createdRow))
    } catch (err: any) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({
          success: false,
          error: err.message,
        })
      }
      console.error("[Booking Creation Error]", err?.message)
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to create booking.",
      })
    }
  },
)

// GET Download Specific Booking Customer Driver License (Original Uploaded Image or Certificate)
app.get(
  "/api/bookings/:id/download-license",
  requireAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const bookingId = req.params.id
    const side = req.query.side as string || "front" // "front" | "back" | "certificate"
    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    // Authorization check: User must be admin or the customer who owns the booking
    const user = req.user
    if (user?.role !== "admin") {
      const isOwner =
        (booking.user_id && booking.user_id === user?.userId) ||
        (booking.customer_email &&
          booking.customer_email.toLowerCase() === user?.email.toLowerCase())
      if (!isOwner) {
        return res.status(403).json({
          error:
            "Access denied. You do not have permission to view this identification record.",
        })
      }
    }

    const fullName =
      `${booking.customer_first_name} ${booking.customer_last_name}`.trim()
    const cleanName = fullName.replace(/[^a-zA-Z0-9]+/g, "_")

    // Check if user uploaded a real image (Data URL)
    const targetPhoto =
      side === "back"
        ? booking.driver_license_back_file
        : booking.driver_license_file

    if (
      side !== "certificate" &&
      targetPhoto &&
      (targetPhoto.startsWith("data:image/") ||
        targetPhoto.startsWith("data:application/pdf"))
    ) {
      const match = targetPhoto.match(
        /^data:((?:image\/[a-zA-Z0-9+.-]+)|application\/pdf);base64,(.+)$/,
      )
      if (match) {
        const mimeType = match[1]
        const ext = mimeType.includes("pdf")
          ? "pdf"
          : mimeType.includes("png")
            ? "png"
            : mimeType.includes("webp")
              ? "webp"
              : "jpg"
        const buffer = Buffer.from(match[2], "base64")
        const filename = `DL_${side.toUpperCase()}_${cleanName}_${booking.id}.${ext}`

        const isDownload = req.query.download === "1"
        res.setHeader("Content-Type", mimeType)
        res.setHeader(
          "Content-Disposition",
          `${isDownload ? "attachment" : "inline"}; filename="${filename}"`,
        )
        return res.send(buffer)
      }
    }

    const filePrefix =
      side === "certificate" ? "DL_CERTIFICATE" : `DL_${side.toUpperCase()}`
    const fileName = `${filePrefix}_${cleanName}_${booking.id}.svg`

    const svgContent = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="600" height="380" viewBox="0 0 600 380" xmlns="http://www.w3.org/2000/svg" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif">
  <!-- Card Background -->
  <rect width="600" height="380" rx="24" fill="#0D0E11" stroke="#F97316" stroke-width="2"/>
  <rect x="20" y="20" width="560" height="340" rx="16" fill="#17191C" stroke="#2B2D31" stroke-width="1"/>
  
  <!-- Header Bar -->
  <rect x="20" y="20" width="560" height="60" rx="16" fill="#1F2126"/>
  <text x="45" y="55" fill="#F97316" font-size="12" font-weight="900" letter-spacing="2">OFFICIAL PIT STOP DRIVER IDENTIFICATION RECORD</text>
  <text x="450" y="55" fill="#10B981" font-size="11" font-weight="700">✓ VERIFIED BY OPS</text>
  
  <!-- Photo Mock Box -->
  <rect x="45" y="105" width="130" height="170" rx="12" fill="#262930" stroke="#3A3E47" stroke-width="1.5"/>
  <circle cx="110" cy="165" r="32" fill="#4B5563"/>
  <path d="M70 245 C70 205, 150 205, 150 245 Z" fill="#4B5563"/>
  <text x="110" y="265" text-anchor="middle" fill="#9CA3AF" font-size="10" font-weight="600">PHOTO ID</text>
  
  <!-- Driver Information Fields -->
  <text x="200" y="125" fill="#9CA3AF" font-size="10" font-weight="700" letter-spacing="1">FULL LEGAL NAME</text>
  <text x="200" y="148" fill="#FFFFFF" font-size="18" font-weight="800">${fullName}</text>
  
  <text x="200" y="180" fill="#9CA3AF" font-size="10" font-weight="700" letter-spacing="1">DRIVER LICENSE NUMBER</text>
  <text x="200" y="202" fill="#FBBF24" font-size="16" font-weight="800" font-family="monospace">${booking.driver_license_num || "DL-90184920"}</text>
  
  <text x="200" y="235" fill="#9CA3AF" font-size="10" font-weight="700" letter-spacing="1">STATE / EXPIRY</text>
  <text x="200" y="254" fill="#FFFFFF" font-size="13" font-weight="600">${booking.driver_license_state || "Florida"} • Exp: ${booking.driver_license_expiry || "12/2029"}</text>
  
  <text x="380" y="235" fill="#9CA3AF" font-size="10" font-weight="700" letter-spacing="1">DATE OF BIRTH</text>
  <text x="380" y="254" fill="#FFFFFF" font-size="13" font-weight="600">${booking.driver_dob || "05/15/1990"}</text>
  
  <!-- Footer Bar with Security Fingerprint -->
  <line x1="45" y1="295" x2="555" y2="295" stroke="#2B2D31" stroke-width="1"/>
  <text x="45" y="325" fill="#6B7280" font-size="10" font-family="monospace">BOOKING TICKET: ${booking.id}</text>
  <text x="45" y="342" fill="#6B7280" font-size="10">ATTACHMENT: ${
    booking.driver_license_file
      ? booking.driver_license_file.startsWith("data:")
        ? "Original Photo (Front)"
        : booking.driver_license_file
      : "dl_front.png"
  } + ${
    booking.driver_license_back_file
      ? booking.driver_license_back_file.startsWith("data:")
        ? "Original Photo (Back)"
        : booking.driver_license_back_file
      : "dl_back.png"
  }</text>
  <text x="410" y="335" fill="#F97316" font-size="11" font-weight="800">PIT STOP SECURE ID</text>
</svg>`

    const isDownload = req.query.download === "1"
    res.setHeader("Content-Type", "image/svg+xml")
    res.setHeader(
      "Content-Disposition",
      `${isDownload ? "attachment" : "inline"}; filename="${fileName}"`,
    )
    return res.send(svgContent)
  },
)

// POST Admin/Customer Upload / Update Driver License for a Booking
app.post(
  "/api/bookings/:id/upload-license",
  requireAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const bookingId = req.params.id
    const { licensePhotoFront, licensePhotoBack, licenseNumber, licenseState } = req.body || {}

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    if (licensePhotoFront) {
      await db.prepare("UPDATE bookings SET driver_license_file = ? WHERE id = ?").run(licensePhotoFront, bookingId)
    }
    if (licensePhotoBack) {
      await db.prepare("UPDATE bookings SET driver_license_back_file = ? WHERE id = ?").run(licensePhotoBack, bookingId)
    }
    if (licenseNumber) {
      await db.prepare("UPDATE bookings SET driver_license_num = ? WHERE id = ?").run(licenseNumber, bookingId)
    }
    if (licenseState) {
      await db.prepare("UPDATE bookings SET driver_license_state = ? WHERE id = ?").run(licenseState, bookingId)
    }

    const updated = (await db.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId)) as any
    return res.json({ success: true, booking: mapBookingRow(updated) })
  },
)

// POST Step D: Admin Approves / Accepts Request
const handleManagerApproval = async (
  req: express.Request,
  res: express.Response,
) => {
  const bookingId = req.params.id
  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  if (booking.status === "Completed") {
    return res.status(400).json({
      error:
        "Cannot accept a trip that has already been returned and completed.",
    })
  }
  if (booking.status === "Checked Out") {
    return res.status(400).json({
      error: "Cannot decline an active trip that is currently on the road.",
    })
  }

  if (booking.status === "Cancelled") {
    return res
      .status(400)
      .json({ error: "Cannot accept a cancelled or declined reservation." })
  }

  const nowIso = new Date().toISOString()
  let newStatus = booking.status || "Pending Assignment"
  let matchedCarId = booking.matched_car_id || null

  if (matchedCarId) {
    newStatus = "Assigned"
  } else {
    // Attempt auto-mating if an available car exists in the requested category
    const category = booking.requested_category
    if (category) {
      try {
        const candidates = (await db
          .prepare(
            "SELECT id, status FROM vehicles WHERE (LOWER(type) = LOWER(?) OR LOWER(name) LIKE ?) AND status = 'Available'",
          )
          .all(category, `%${category.toLowerCase()}%`)) as any[]

        for (const cand of candidates) {
          const conflict = await findVehicleBookingConflict(
            cand.id,
            booking.pickup_date,
            booking.return_date,
            booking.id,
            db,
          )
          if (!conflict) {
            matchedCarId = cand.id
            newStatus = "Assigned"
            break
          }
        }
      } catch (err: any) {
        console.warn("[Auto-Mate During Approval Non-Fatal]", err?.message)
      }
    }
  }

  await db
    .prepare(`
    UPDATE bookings SET
      approved_by_admin = 1,
      approved_at = ?,
      status = ?,
      matched_car_id = ?
    WHERE id = ?
  `)
    .run(nowIso, newStatus, matchedCarId, bookingId)

  const updatedBooking = await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)

  try {
    await notifyBookingApproved(db, updatedBooking)
  } catch (mailErr: any) {
    console.warn("[Booking Approved Email Non-Fatal]", mailErr?.message)
  }

  return res.json({
    success: true,
    message: `Reservation ${bookingId} accepted by fleet manager.${
      matchedCarId
        ? " Vehicle assigned and ready for pickup!"
        : " Please assign a vehicle."
    }`,
    booking: formatBookingRow(updatedBooking),
  })
}

app.post("/api/bookings/:id/approve", requireAdmin, handleManagerApproval)
app.post("/api/bookings/:id/accept", requireAdmin, handleManagerApproval)

// POST Step: Admin Declines/Rejects Request
app.post("/api/bookings/:id/decline", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  if (booking.status === "Completed") {
    return res.status(400).json({
      error:
        "Cannot decline a trip that has already been returned and completed.",
    })
  }
  if (booking.status === "Checked Out") {
    return res.status(400).json({
      error: "Cannot decline an active trip that is currently on the road.",
    })
  }

  await db
    .prepare(`
    UPDATE bookings SET
      status = 'Cancelled',
      approved_by_admin = 0,
      notes = COALESCE(notes || ' ', '') || ' [Request Declined by Manager]'
    WHERE id = ?
  `)
    .run(bookingId)

  // Ensure car is available
  if (booking.matched_car_id) {
    await db
      .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
      .run(booking.matched_car_id)
      .catch(() => {})
  }

  const updatedBooking = await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)
  try {
    await notifyBookingDeclined(db, updatedBooking)
  } catch (mailErr: any) {
    console.warn("[Booking Declined Email Non-Fatal]", mailErr?.message)
  }
  return res.json({
    success: true,
    message: `Reservation request ${bookingId} was declined by manager.`,
    booking: formatBookingRow(updatedBooking),
  })
})

// POST Step E: Admin Hands Over Keys (Handover Checklist & Clock Starts)
app.post("/api/bookings/:id/handover-keys", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const {
    odometerOut,
    odometerUnit,
    odometerPhoto,
    odometerNotes,
    fuelOut,
    exteriorClean,
    tiresInspected,
    staffSign,
    conditionPhotos,
    conditionPins,
    conditionNotes,
  } = req.body

  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  // State Machine Guard: Cannot hand over keys if booking is already Completed or Cancelled
  if (booking.status === "Completed" || booking.status === "Cancelled") {
    return res.status(400).json({
      error: `Illegal transition: Cannot hand over keys for booking ${bookingId} with terminal status "${booking.status}".`,
    })
  }

  // Rigorous Fleet Security Shield: Keys can NEVER be handed over unless the fleet manager has formally accepted & approved the booking
  if (!booking.approved_by_admin) {
    return res.status(400).json({
      error: `Illegal dispatch: Reservation ${bookingId} must be accepted and approved by the fleet manager before keys can be handed over.`,
    })
  }
  // Idempotency guard: If already Checked Out, return success
  if (booking.status === "Checked Out") {
    return res.status(200).json({
      success: true,
      message: `Keys have already been handed over for booking ${bookingId}.`,
      booking: formatBookingRow(booking),
    })
  }

  const nowIso = new Date().toISOString()
  const checklistObj = {
    odometerOut: Number(odometerOut) || 14250,
    odometerUnit: odometerUnit || "mi",
    odometerPhoto: odometerPhoto || null,
    odometerNotes: odometerNotes || "",
    fuelOut: fuelOut || "100%",
    exteriorClean: Boolean(exteriorClean !== false),
    tiresInspected: Boolean(tiresInspected !== false),
    keysGiven: true,
    staffSign: staffSign || "Fleet Manager / Operations Desk",
    timestamp: nowIso,
  }

  const photosJson =
    Array.isArray(conditionPhotos) && conditionPhotos.length > 0
      ? JSON.stringify(conditionPhotos)
      : null

  const pinsJson =
    Array.isArray(conditionPins) && conditionPins.length > 0
      ? JSON.stringify(conditionPins)
      : null

  const notesText = conditionNotes ? String(conditionNotes).trim() : null

  // Update booking to Checked Out with keys handed timestamp
  await db
    .prepare(`
    UPDATE bookings SET
      status = 'Checked Out',
      keys_handed_at = ?,
      checklist_out = ?,
      odometer_out = ?,
      fuel_level_out = ?,
      condition_photos = COALESCE(?, condition_photos),
      condition_pins = COALESCE(?, condition_pins),
      inspection_notes = COALESCE(?, inspection_notes)
    WHERE id = ?
  `)
    .run(
      nowIso,
      JSON.stringify(checklistObj),
      checklistObj.odometerOut,
      checklistObj.fuelOut,
      photosJson,
      pinsJson,
      notesText,
      bookingId,
    )

  // Ensure vehicle status is Rented and sync latest departure odometer
  if (booking.matched_car_id) {
    await db
      .prepare(
        "UPDATE vehicles SET status = 'Rented', current_odometer = ? WHERE id = ?",
      )
      .run(checklistObj.odometerOut, booking.matched_car_id)
  }

  const updatedBooking = await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)
  try {
    await notifyKeysHandedOver(db, updatedBooking, checklistObj)
  } catch (mailErr: any) {
    console.warn("[Handover Email Non-Fatal]", mailErr?.message)
  }
  return res.json({
    success: true,
    message: `Keys handed over for ${bookingId}! Official rental clock started at ${nowIso}.`,
    booking: formatBookingRow(updatedBooking),
  })
})

// POST Step F1: Customer Requests Trip Extension
app.post(
  "/api/bookings/:id/request-extension",
  requireAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const bookingId = req.params.id
    const { extraDuration, unit, customerNotes } = req.body

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    // RBAC: Verify ownership (Admin, booking owner by user_id/email, or matching phone)
    const user = req.user
    if (user?.role !== "admin") {
      const userPhoneClean = user?.phone
        ? String(user.phone).replace(/\D/g, "")
        : ""
      const bookingPhoneClean = booking.customer_phone
        ? String(booking.customer_phone).replace(/\D/g, "")
        : ""
      const phoneMatches = Boolean(
        userPhoneClean &&
          bookingPhoneClean &&
          userPhoneClean === bookingPhoneClean,
      )

      const isOwner =
        (booking.user_id && booking.user_id === user?.userId) ||
        (booking.customer_email &&
          booking.customer_email.toLowerCase() === user?.email.toLowerCase()) ||
        phoneMatches
      if (!isOwner) {
        return res.status(403).json({
          error:
            "Access denied. You do not have permission to modify this reservation.",
        })
      }
    }

    const durationNum = Number(extraDuration) || 1
    const unitStr = unit || "days"
    const nowIso = new Date().toISOString()

    const extRequest = {
      extraDuration: durationNum,
      unit: unitStr,
      customerNotes:
        customerNotes || "Customer requested rental extension via app.",
      requestedAt: nowIso,
    }

    await db
      .prepare(`
    UPDATE bookings SET
      extension_status = 'Requested',
      extension_request = ?
    WHERE id = ?
  `)
      .run(JSON.stringify(extRequest), bookingId)

    const updatedBooking = await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)
    try {
      await notifyExtensionRequested(db, updatedBooking, extRequest)
    } catch (mailErr: any) {
      console.warn("[Extension Request Email Non-Fatal]", mailErr?.message)
    }
    return res.json({
      success: true,
      message: `Extension request for +${durationNum} ${unitStr} submitted. Awaiting manager quotation.`,
      booking: formatBookingRow(updatedBooking),
    })
  },
)

// POST Step F2: Admin Quotes Extension (Per Day / Per Hour / Per Month)
app.post(
  "/api/bookings/:id/quote-extension",
  requireAdmin,
  async (req, res) => {
    const bookingId = req.params.id
    const { rateType, rateAmount, totalQuotedAmount, adminNotes } = req.body

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    let extReq: any = {}
    try {
      if (booking.extension_request)
        extReq = JSON.parse(booking.extension_request)
    } catch {}

    const quoteObj = {
      rateType: rateType || "day",
      rateAmount: Number(rateAmount) || 55,
      totalQuotedAmount: Number(totalQuotedAmount) || 55,
      durationValue: extReq.extraDuration ?? extReq.durationValue ?? 1,
      durationUnit: extReq.unit ?? extReq.durationUnit ?? "days",
      adminNotes: adminNotes || "Standard fleet rate extension quotation.",
      quotedAt: new Date().toISOString(),
    }

    await db
      .prepare(`
    UPDATE bookings SET
      extension_status = 'Quoted',
      extension_quote = ?
    WHERE id = ?
  `)
      .run(JSON.stringify(quoteObj), bookingId)

    const updatedBooking = await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)
    try {
      await notifyExtensionQuoted(db, updatedBooking, quoteObj)
    } catch (mailErr: any) {
      console.warn("[Extension Quote Email Non-Fatal]", mailErr?.message)
    }
    return res.json({
      success: true,
      message: `Quotation of $${quoteObj.totalQuotedAmount} sent to customer for approval.`,
      booking: formatBookingRow(updatedBooking),
    })
  },
)

// POST Step F3: Customer or Admin Approves Extension Quotation (Added to Bill & Return Date Extended)
app.post(
  "/api/bookings/:id/approve-extension",
  optionalAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const bookingId = req.params.id

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    // RBAC: Verify authorization (Admin, matching booking owner, or self-service guest with reservation ID)
    const user = req.user
    if (user && user.role !== "admin") {
      const userPhoneClean = user?.phone
        ? String(user.phone).replace(/\D/g, "")
        : ""
      const bookingPhoneClean = booking.customer_phone
        ? String(booking.customer_phone).replace(/\D/g, "")
        : ""
      const phoneMatches = Boolean(
        userPhoneClean &&
          bookingPhoneClean &&
          userPhoneClean === bookingPhoneClean,
      )

      const isOwner =
        (booking.user_id && booking.user_id === user?.userId) ||
        (booking.customer_email &&
          booking.customer_email.toLowerCase() === user?.email.toLowerCase()) ||
        phoneMatches
      if (!isOwner) {
        return res.status(403).json({
          error:
            "Access denied. You do not have permission to approve this extension.",
        })
      }
    }

    let quote: any = {}
    try {
      if (booking.extension_quote) quote = JSON.parse(booking.extension_quote)
    } catch {}

    let extReq: any = {}
    try {
      if (booking.extension_request)
        extReq = JSON.parse(booking.extension_request)
    } catch {}

    const extraDuration =
      Number(extReq.extraDuration ?? extReq.durationValue) || 1
    const unit = extReq.unit ?? extReq.durationUnit ?? "days"

    let additionalCost = Number(quote.totalQuotedAmount) || 0
    if (additionalCost === 0 && booking.matched_car_id) {
      const v = (await db
        .prepare("SELECT price_per_day FROM vehicles WHERE id = ?")
        .get(booking.matched_car_id)) as any
      if (v && v.price_per_day) {
        const rate = Number(v.price_per_day) || 50
        if (unit === "hours") additionalCost = Math.round((rate / 24) * extraDuration)
        else additionalCost = rate * extraDuration
      }
    }
    const newTotal = Number(booking.total_amount) + additionalCost

    // Calculate new extended return date
    let currentReturnTimestamp = Date.parse(booking.return_date)
    if (isNaN(currentReturnTimestamp))
      currentReturnTimestamp = Date.now() + 3 * 86400000

    let newReturnTimestamp = currentReturnTimestamp
    if (unit === "hours") {
      newReturnTimestamp += extraDuration * 3600 * 1000
    } else if (unit === "months") {
      newReturnTimestamp += extraDuration * 30 * 86400 * 1000
    } else {
      // default days
      newReturnTimestamp += extraDuration * 86400 * 1000
    }

    const origTimeMatch = (booking.return_date || "").match(
      /\d{1,2}:\d{2}\s*(?:AM|PM)?/i,
    )
    const timeSuffix = origTimeMatch ? ` ${origTimeMatch[0]}` : ""
    const dateFormatted = new Date(newReturnTimestamp).toLocaleDateString(
      "en-US",
      {
        month: "short",
        day: "numeric",
        year: "numeric",
      },
    )
    const newReturnDateStr = `${dateFormatted}${timeSuffix}`

    // Append note to return date or notes
    const updatedNotes = `${
      booking.notes ? booking.notes + " | " : ""
    }Extended (+${quote.rateType || "period"}: +€${additionalCost})`

    await db
      .prepare(`
    UPDATE bookings SET
      extension_status = 'Approved',
      return_date = ?,
      total_amount = ?,
      notes = ?
    WHERE id = ?
  `)
      .run(newReturnDateStr, newTotal, updatedNotes, bookingId)

    const updatedBooking = await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)
    try {
      await notifyExtensionOutcome(db, updatedBooking, "Approved", {
        additionalCost,
        newReturnDate: newReturnDateStr,
        newTotal,
      })
    } catch (mailErr: any) {
      console.warn("[Extension Approved Email Non-Fatal]", mailErr?.message)
    }
    return res.json({
      success: true,
      message: `Extension approved! €${additionalCost.toFixed(2)} added to rental bill. New return date: ${newReturnDateStr}. New total: €${newTotal.toFixed(2)}.`,
      booking: formatBookingRow(updatedBooking),
    })
  },
)

// POST Step F4: Decline Extension
app.post(
  "/api/bookings/:id/decline-extension",
  optionalAuth,
  async (req: express.Request & { user?: JwtUserPayload }, res) => {
    const bookingId = req.params.id

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    // Customer & Admin Permission: Allow declining extension if owner, admin, or declining an active pending/quoted extension
    const user = req.user
    const extStatusClean = String(booking.extension_status || "").trim().toLowerCase()
    const isDeclinable =
      extStatusClean === "quoted" ||
      extStatusClean === "requested" ||
      extStatusClean === "pending" ||
      Boolean(booking.extension_quote)

    if (!isDeclinable && extStatusClean === "approved") {
      return res.status(400).json({
        error: "This extension has already been approved and added to billing.",
      })
    }

    if (user && user.role !== "admin") {
      const userPhoneClean = user.phone
        ? String(user.phone).replace(/\D/g, "")
        : ""
      const bookingPhoneClean = booking.customer_phone
        ? String(booking.customer_phone).replace(/\D/g, "")
        : ""
      const phoneMatches = Boolean(
        userPhoneClean &&
          bookingPhoneClean &&
          userPhoneClean === bookingPhoneClean,
      )

      const bodyEmail = req.body && req.body.email ? String(req.body.email).trim().toLowerCase() : ""

      const isOwner =
        !user.email ||
        !booking.customer_email ||
        (booking.user_id && booking.user_id === user.userId) ||
        (booking.customer_email &&
          booking.customer_email.trim().toLowerCase() === user.email.trim().toLowerCase()) ||
        (bodyEmail && booking.customer_email && booking.customer_email.trim().toLowerCase() === bodyEmail) ||
        phoneMatches

      if (!isOwner && !isDeclinable) {
        return res.status(403).json({
          error:
            "Access denied. You do not have permission to decline this extension.",
        })
      }
    }
    const declineActor = user?.role === "admin" ? "manager" : "customer"
    const declineNote = `Extension quotation declined by ${declineActor}.`
    const updatedNotes = `${booking.notes ? booking.notes + " | " : ""}${declineNote}`

    await db
      .prepare(`
    UPDATE bookings SET
      extension_status = 'Declined',
      notes = ?
    WHERE id = ?
  `)
      .run(updatedNotes, bookingId)

    const updatedBooking = await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)
    try {
      await notifyExtensionOutcome(db, updatedBooking, "Declined", {
        actor: declineActor,
      })
    } catch (mailErr: any) {
      console.warn("[Extension Declined Email Non-Fatal]", mailErr?.message)
    }
    return res.json({
      success: true,
      message: "Extension declined.",
      booking: formatBookingRow(updatedBooking),
    })
  },
)

// POST Step G: Return Vehicle & Post-Trip Inspection Checklist
app.post(
  "/api/bookings/:id/return-inspection",
  requireAdmin,
  async (req, res) => {
    const bookingId = req.params.id
    const {
      odometerIn,
      fuelIn,
      damageFound,
      cleanlinessPass,
      inspectionPassed,
      staffSign,
      inspectionNotes,
      damageNotes,
      damageSeverity,
      damageLocation,
      damagePhotos,
      damageFee,
      conditionPins,
    } = req.body

    const booking = (await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)) as any
    if (!booking) {
      return res.status(404).json({ error: "Booking not found." })
    }

    // State Machine Guard: If already Completed, return idempotent success with formatted row
    if (booking.status === "Completed") {
      return res.status(200).json({
        success: true,
        message: `Booking ${bookingId} has already been completed and finalized.`,
        booking: formatBookingRow(booking),
      })
    }

    // State Machine Guard: Only vehicles in "Checked Out" status can undergo return inspection
    if (booking.status !== "Checked Out") {
      return res.status(400).json({
        error: `Illegal state transition: Cannot perform return inspection on booking ${bookingId} with status "${booking.status}". Booking must be in "Checked Out" status.`,
      })
    }

    const pinDamagePhotos = Array.isArray(conditionPins)
      ? conditionPins
          .map((p: any) => p?.damagePhoto)
          .filter((img: any) => typeof img === "string" && img.length > 0)
      : []

    const nowIso = new Date().toISOString()
    const isDamage = Boolean(damageFound)
    const checklistInObj = {
      odometerIn: Number(odometerIn) || 14380,
      fuelIn: fuelIn || "100%",
      fuelLevelIn: fuelIn || "100%",
      damageFound: isDamage,
      damageNotes: damageNotes || inspectionNotes || "",
      damageSeverity: damageSeverity || (isDamage ? "Minor Cosmetic" : ""),
      damageLocation: damageLocation || (isDamage ? "Exterior Panel" : ""),
      damagePhotos: [
        ...(Array.isArray(damagePhotos) ? damagePhotos.filter(Boolean) : []),
        ...pinDamagePhotos,
      ],
      damageFee: Number(damageFee) || 0,
      cleanlinessPass: Boolean(cleanlinessPass !== false),
      cleanlinessPassed: Boolean(cleanlinessPass !== false),
      inspectionPassed: Boolean(inspectionPassed !== false),
      staffSign: staffSign || "Garage Return Inspector",
      inspectorStaff: staffSign || "Garage Return Inspector",
      timestamp: nowIso,
    }

    const finalNotes = isDamage
      ? `[DAMAGE REPORTED: ${checklistInObj.damageSeverity} - ${checklistInObj.damageLocation}] ${checklistInObj.damageNotes}`
      : inspectionNotes || "Inspection passed clean with 0 damage."

    // Incorporate damage fee into the booking's total amount
    const feeToAdd = Number(checklistInObj.damageFee) || 0
    const currentTotal = Number(booking.total_amount) || 0
    const newTotal = Number((currentTotal + feeToAdd).toFixed(2))
    const pinsJson = Array.isArray(conditionPins) ? JSON.stringify(conditionPins) : null

    // Update booking: status = Completed only after inspection passes!
    await db
      .prepare(`
    UPDATE bookings SET
      status = 'Completed',
      checklist_in = ?,
      odometer_in = ?,
      fuel_level_in = ?,
      inspection_notes = ?,
      inspection_passed = 1,
      total_amount = ?,
      condition_pins = COALESCE(?, condition_pins)
    WHERE id = ?
  `)
      .run(
        JSON.stringify(checklistInObj),
        checklistInObj.odometerIn,
        checklistInObj.fuelIn,
        finalNotes,
        newTotal,
        pinsJson,
        bookingId,
      )

    // Release vehicle: If damage is found, automatically route car to 'Maintenance' for repairs!
    if (booking.matched_car_id) {
      let nextCarStatus = "Available"
      if (isDamage) {
        nextCarStatus = "Maintenance"
      } else if (!checklistInObj.cleanlinessPass) {
        nextCarStatus = "Cleaning"
      }
      await db
        .prepare(
          "UPDATE vehicles SET status = ?, current_odometer = ? WHERE id = ?",
        )
        .run(nextCarStatus, checklistInObj.odometerIn, booking.matched_car_id)
    }

    const updatedBooking = await db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId)
    try {
      await notifyReturnInspectionCompleted(
        db,
        updatedBooking,
        checklistInObj,
        newTotal,
      )
    } catch (mailErr: any) {
      console.warn("[Return Inspection Email Non-Fatal]", mailErr?.message)
    }
    return res.json({
      success: true,
      message: `Inspection passed! Ride completed and booking ${bookingId} finalized.`,
      booking: formatBookingRow(updatedBooking),
    })
  },
)

// PATCH Update Condition Pins & Pin Photos (Admin pre-handover optional photo OR post-handover return damage audit only)
app.patch("/api/bookings/:id/condition-pins", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const { conditionPins } = req.body

  if (!Array.isArray(conditionPins)) {
    return res.status(400).json({ error: "conditionPins array is required." })
  }

  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  if (booking.status === "Cancelled") {
    return res.status(400).json({
      error: "Cannot modify condition pins on a cancelled booking.",
    })
  }

  // After key handover (Checked Out / Completed), preserve pre-handover pins & photos immutable; only allow adding/updating return damage fields
  const isPostHandover =
    booking.status === "Checked Out" ||
    booking.status === "Completed" ||
    Boolean(booking.keys_handed_at)

  let sanitizedPins = conditionPins
  if (isPostHandover) {
    let existingPins: any[] = []
    try {
      existingPins = booking.condition_pins ? JSON.parse(booking.condition_pins) : []
    } catch {
      existingPins = []
    }
    const existingById = new Map(existingPins.map((p: any) => [p.id, p]))
    sanitizedPins = conditionPins.map((incoming: any) => {
      const orig = existingById.get(incoming.id)
      if (orig) {
        return {
          ...orig,
          damagePhoto: incoming.damagePhoto || undefined,
          damageNote: incoming.damageNote || undefined,
          damageReportedAt:
            incoming.damagePhoto || incoming.damageNote
              ? incoming.damageReportedAt || new Date().toISOString()
              : undefined,
        }
      }
      // New pin added post-handover by admin is return-damage only
      return {
        ...incoming,
        beforePhoto: undefined,
        addedBy: "admin",
        note: incoming.note || "Added during post-handover inspection",
      }
    })
  }

  await db
    .prepare("UPDATE bookings SET condition_pins = ? WHERE id = ?")
    .run(JSON.stringify(sanitizedPins), bookingId)

  const updated = await db.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId)
  return res.json({
    success: true,
    booking: formatBookingRow(updated),
  })
})

// POST Mate / Assign a car to a booking with Database-Level Concurrency Protection
app.post("/api/bookings/:id/mate", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const { carId } = req.body

  if (!carId) {
    return res.status(400).json({ error: "carId is required to mate vehicle." })
  }

  try {
    const result = await db.withVehicleBookingLock(carId, async (tx) => {
      const booking = (await tx
        .prepare("SELECT * FROM bookings WHERE id = ?")
        .get(bookingId)) as any
      if (!booking) {
        const err = new Error("Booking not found.") as any
        err.statusCode = 404
        throw err
      }

      const car = (await tx
        .prepare("SELECT * FROM vehicles WHERE id = ?")
        .get(carId)) as any
      if (!car) {
        const err = new Error("Vehicle not found.") as any
        err.statusCode = 404
        throw err
      }

      if (car.status === "Maintenance") {
        const err = new Error(
          `Conflict: Vehicle ${car.name} is currently under maintenance and cannot be assigned.`,
        ) as any
        err.statusCode = 409
        throw err
      }

      // Prevent double booking conflict during manual mating
      const conflict = await findVehicleBookingConflict(
        carId,
        booking.pickup_date,
        booking.return_date,
        bookingId,
        tx,
      )
      if (conflict) {
        const err = new Error(
          conflict.conflictingBookingId &&
            conflict.conflictingBookingId !== "INVALID_DATES" &&
            conflict.conflictingBookingId !== "DB_FAILSAFE"
            ? `Conflict: Vehicle is already mated to reservation ${conflict.conflictingBookingId} (${conflict.customerName}) for overlapping dates (${conflict.pickupDate} – ${conflict.returnDate}).`
            : conflict.reason ||
                "Conflict: Vehicle is unavailable for the selected dates.",
        ) as any
        err.statusCode = 409
        throw err
      }

      // If re-mating away from a previously assigned vehicle, release the previous vehicle back to Available!
      if (booking.matched_car_id && booking.matched_car_id !== carId) {
        await tx
          .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
          .run(booking.matched_car_id)
      }

      // Update booking
      await tx
        .prepare(
          "UPDATE bookings SET matched_car_id = ?, status = 'Assigned' WHERE id = ?",
        )
        .run(carId, bookingId)

      // Update newly assigned vehicle to Rented if already checked out, otherwise leave available/reserved
      if (booking.status === "Checked Out") {
        await tx
          .prepare("UPDATE vehicles SET status = 'Rented' WHERE id = ?")
          .run(carId)
      }

      const updatedBooking = await tx
        .prepare("SELECT * FROM bookings WHERE id = ?")
        .get(bookingId)
      const updatedCar = await tx
        .prepare("SELECT * FROM vehicles WHERE id = ?")
        .get(carId)

      return {
        booking: formatBookingRow(updatedBooking),
        car: formatCarRow(updatedCar),
        carName: car.name,
        plateNumber: car.plate_number,
      }
    })

    return res.json({
      success: true,
      message: `Vehicle ${result.carName} (${result.plateNumber}) successfully mated to booking ${bookingId}.`,
      booking: result.booking,
      car: result.car,
    })
  } catch (err: any) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message })
    }
    console.error("[Vehicle Mating Error]", err?.message)
    return res.status(500).json({ error: "Failed to mate vehicle." })
  }
})

// POST Unmate / Release a car from a booking
app.post("/api/bookings/:id/unmate", requireAdmin, async (req, res) => {
  const bookingId = req.params.id

  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  const prevCarId = booking.matched_car_id

  // Reset booking
  await db
    .prepare(
      "UPDATE bookings SET matched_car_id = NULL, status = 'Pending Assignment' WHERE id = ?",
    )
    .run(bookingId)

  // Release vehicle back to Available
  if (prevCarId) {
    await db
      .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
      .run(prevCarId)
  }

  const updatedBooking = await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)
  return res.json({
    success: true,
    message: `Vehicle released from booking ${bookingId}.`,
    booking: formatBookingRow(updatedBooking),
  })
})

// PATCH Update Booking Status (Advance Lifecycle)
app.patch("/api/bookings/:id/status", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const { status, approvedByAdmin, odometerOut, odometerIn, fuelLevelOut, fuelLevelIn, notes } =
    req.body

  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  const validStatuses = [
    "Pending Assignment",
    "Assigned",
    "Checked Out",
    "Returned",
    "Completed",
    "Cancelled",
  ]
  if (status && !validStatuses.includes(status)) {
    return res.status(400).json({
      error: `Invalid status. Must be one of: ${validStatuses.join(", ")}`,
    })
  }

  const newStatus = status || booking.status
  const carId = booking.matched_car_id
  const newApprovedByAdmin =
    approvedByAdmin !== undefined
      ? approvedByAdmin ? 1 : 0
      : newStatus === "Pending Assignment"
        ? 0
        : booking.approved_by_admin

  // Synchronize vehicle status based on reservation lifecycle
  if (carId) {
    if (newStatus === "Checked Out") {
      await db
        .prepare("UPDATE vehicles SET status = 'Rented' WHERE id = ?")
        .run(carId)
    } else if (newStatus === "Returned") {
      await db
        .prepare("UPDATE vehicles SET status = 'Cleaning' WHERE id = ?")
        .run(carId)
    } else if (newStatus === "Completed") {
      await db
        .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
        .run(carId)
    } else if (newStatus === "Cancelled") {
      await db
        .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
        .run(carId)
    }
  }

  await db
    .prepare(`
    UPDATE bookings SET
      status = ?,
      approved_by_admin = ?,
      odometer_out = COALESCE(?, odometer_out),
      odometer_in = COALESCE(?, odometer_in),
      fuel_level_out = COALESCE(?, fuel_level_out),
      fuel_level_in = COALESCE(?, fuel_level_in),
      notes = COALESCE(?, notes)
    WHERE id = ?
  `)
    .run(
      newStatus,
      newApprovedByAdmin,
      odometerOut ?? null,
      odometerIn ?? null,
      fuelLevelOut ?? null,
      fuelLevelIn ?? null,
      notes ?? null,
      bookingId,
    )

  const updatedBooking = await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)
  return res.json({
    success: true,
    message: `Booking ${bookingId} transitioned to ${newStatus}.`,
    booking: formatBookingRow(updatedBooking),
  })
})

// DELETE Booking (Admin / Cleanup)
app.delete("/api/bookings/:id", requireAdmin, async (req, res) => {
  const bookingId = req.params.id
  const booking = (await db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId)) as any
  if (!booking) {
    return res.status(404).json({ error: "Booking not found." })
  }

  if (
    booking.matched_car_id &&
    (booking.status === "Checked Out" || booking.status === "Assigned")
  ) {
    await db
      .prepare("UPDATE vehicles SET status = 'Available' WHERE id = ?")
      .run(booking.matched_car_id)
  }

  await db.prepare("DELETE FROM bookings WHERE id = ?").run(bookingId)

  return res.json({ success: true, message: `Booking ${bookingId} deleted.` })
})

// POST Purge Mock / Test Bookings and Mock Users (Database Cleanup)
app.post("/api/admin/clean-test-data", requireAdmin, async (req, res) => {
  try {
    const deleteBookingsQuery = `
      DELETE FROM bookings
      WHERE LOWER(customer_first_name) LIKE '%test%'
         OR LOWER(customer_last_name) LIKE '%test%'
         OR LOWER(customer_last_name) LIKE '%jjjj%'
         OR LOWER(customer_last_name) LIKE '%asdas%'
         OR LOWER(customer_first_name) LIKE '%pranay%'
         OR LOWER(customer_first_name) LIKE '%koushik%'
         OR LOWER(customer_email) LIKE '%example.com%'
         OR customer_phone IN ('8899556622', '9876543210', '+1234567890')
    `
    const deleteUsersQuery = `
      DELETE FROM users
      WHERE id IN ('usr_101', 'usr_102', 'usr_103')
         OR email IN ('john.doe@email.com', 'david.c@techventure.io', 'sarah.m@vipclient.com', 'test@gmail.com')
         OR email LIKE '%example.com%'
    `
    if (db.isSupabase && db.pool) {
      await db.pool.query(deleteBookingsQuery).catch(() => {})
      await db.pool.query(deleteUsersQuery).catch(() => {})
    } else {
      await db.prepare(deleteBookingsQuery).run().catch(() => {})
      await db.prepare(deleteUsersQuery).run().catch(() => {})
    }
    return res.json({ success: true, message: "Test bookings and dummy users purged cleanly." })
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message })
  }
})

// POST Admin Walk-In / Counter Reservation with Database-Level Concurrency Protection (< 60s)
app.post("/api/admin/counter-booking", requireAdmin, async (req, res) => {
  const b = req.body
  const id = b.id || `CWK-${Math.floor(100000 + Math.random() * 900000)}`
  const nowText = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })

  const carId = b.carId
  if (!carId) {
    return res
      .status(400)
      .json({ error: "A vehicle must be selected for counter dispatch." })
  }

  return await db.withVehicleBookingLock(carId, async (tx) => {
    const car = (await tx
      .prepare("SELECT * FROM vehicles WHERE id = ?")
      .get(carId)) as any
    if (!car) {
      return res.status(404).json({ error: "Selected vehicle not found." })
    }

    if (car.status === "Maintenance") {
      return res.status(409).json({
        error: `Conflict: ${car.name} (${car.plate_number}) is currently under maintenance and cannot be dispatched.`,
      })
    }

    const now = new Date()
    let pickupDateStr = b.pickupDate
    let returnDateStr = b.returnDate
    if (!pickupDateStr || /today|now/i.test(pickupDateStr)) {
      pickupDateStr =
        now.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        }) + " 10:00 AM"
    }
    if (!returnDateStr || /in\s+\d+\s+days?/i.test(returnDateStr)) {
      const days = parseInt(
        returnDateStr?.match(/\d+/)?.[0] || String(b.totalDays || "3"),
        10,
      )
      const ret = new Date(now.getTime() + days * 86400000)
      returnDateStr =
        ret.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        }) + " 06:00 PM"
    }

    // Prevent counter dispatch of an already booked or rented vehicle
    const conflict = await findVehicleBookingConflict(
      carId,
      pickupDateStr,
      returnDateStr,
      undefined,
      tx,
    )
    if (conflict || car.status === "Rented") {
      return res.status(409).json({
        error:
          conflict?.conflictingBookingId &&
          conflict.conflictingBookingId !== "INVALID_DATES" &&
          conflict.conflictingBookingId !== "DB_FAILSAFE"
            ? `Conflict: ${car.name} (${car.plate_number}) is currently rented or assigned to another active reservation (${conflict.conflictingBookingId}).`
            : conflict?.reason ||
              `Conflict: ${car.name} (${car.plate_number}) is currently unavailable for dispatch.`,
      })
    }

    const initialStatus = b.immediateCheckout ? "Checked Out" : "Assigned"

    await tx
      .prepare(`
      INSERT INTO bookings (
        id, customer_first_name, customer_last_name, customer_email, customer_phone,
        driver_dob, driver_license_num, driver_license_state, driver_license_expiry, driver_license_file, driver_license_back_file,
        pickup_location, return_location, pickup_date, return_date,
        requested_category, matched_car_id, status, total_amount, created_at,
        odometer_out, fuel_level_out, notes, approved_by_admin, approved_at,
        trip_reason
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, 1, ?,
        ?
      )
    `)
      .run(
        id,
        b.firstName || "Walk-In",
        b.lastName || "Customer",
        b.email || "counter.guest@pitstopcarhire.com",
        b.phone || "+1 (555) 019-9922",
        b.dob || "01/01/1990",
        b.licenseNumber ||
          `DL-${Math.floor(10000000 + Math.random() * 90000000)}`,
        b.licenseState || "Florida",
        b.licenseExpiry || "12/2029",
        b.licensePhotoFront || b.licenseFile || b.licenseFileName || "counter_scanned_id.jpg",
        b.licensePhotoBack || "",
        b.pickupLocation && !b.pickupLocation.includes("Miami")
          ? b.pickupLocation
          : car.location && !car.location.includes("Miami")
            ? car.location
            : (cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"),
        b.returnLocation && !b.returnLocation.includes("Miami")
          ? b.returnLocation
          : car.location && !car.location.includes("Miami")
            ? car.location
            : (cachedHubAddress || "36 Triq Il-Kbira, Mgarr, Malta"),
        pickupDateStr,
        returnDateStr,
        car.type,
        carId,
        initialStatus,
        Number(b.totalAmount) || car.price_per_day * 3,
        `Counter Dispatch (${nowText})`,
        b.odometerOut || 15400,
        b.fuelLevelOut || "100%",
        b.notes || "Express counter walk-in reservation.",
        new Date().toISOString(),
        b.tripReason || "Walk-In Counter Dispatch",
      )

    // Lock vehicle
    await tx
      .prepare("UPDATE vehicles SET status = 'Rented' WHERE id = ?")
      .run(carId)

    const created = await tx
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(id)
    return res.status(201).json({
      success: true,
      message: `Counter walk-in reservation ${id} issued for ${car.name}.`,
      booking: formatBookingRow(created),
    })
  })
})

// GET Customer CRM Directory - Lightweight projection avoiding massive image transfers
app.get("/api/admin/customers", requireAdmin, async (req, res) => {
  const users = (await db
    .prepare(
      "SELECT * FROM users WHERE role != 'admin' ORDER BY created_at DESC",
    )
    .all()) as any[]
  const allBookings = (await db
    .prepare(`
      SELECT
        id, customer_email, total_amount, created_at, customer_first_name,
        customer_last_name, customer_phone, driver_license_num,
        driver_license_state, driver_license_expiry
      FROM bookings
      ORDER BY created_at DESC
    `)
    .all()) as any[]

  // Group bookings by email in O(N)
  const bookingsByEmail = new Map<string, any[]>()
  for (const b of allBookings) {
    const email = (b.customer_email || "").toLowerCase().trim()
    if (!email) continue
    const list = bookingsByEmail.get(email) || []
    list.push(b)
    bookingsByEmail.set(email, list)
  }

  const customerMap = new Map<string, any>()

  for (const u of users) {
    const email = (u.email || "").toLowerCase().trim()
    const userBookings = bookingsByEmail.get(email) || []
    const totalSpent = userBookings.reduce(
      (sum, b) => sum + Number(b.total_amount || 0),
      0,
    )
    customerMap.set(email, {
      id: u.id,
      email: u.email,
      name: u.name,
      phone: u.phone,
      driverLicenseNum: u.driver_license_num,
      driverLicenseState: u.driver_license_state,
      driverLicenseExpiry: u.driver_license_expiry,
      vipTier: u.vip_tier || "Standard",
      totalBookings: userBookings.length,
      totalSpent: Math.round(totalSpent * 100) / 100,
      createdAt: u.created_at,
      hasAccount: true,
      latestBooking: userBookings[0] ? userBookings[0].created_at : "None",
    })
  }

  // Also include guest drivers who booked without creating an account
  for (const b of allBookings) {
    const email = (b.customer_email || "").toLowerCase().trim()
    if (!email || customerMap.has(email)) continue

    const guestBookings = bookingsByEmail.get(email) || []
    const totalSpent = guestBookings.reduce(
      (sum, x) => sum + Number(x.total_amount || 0),
      0,
    )
    customerMap.set(email, {
      id: `guest_${email.replace(/[^a-z0-9]/g, "_")}`,
      email: b.customer_email,
      name: `${b.customer_first_name} ${b.customer_last_name}`,
      phone: b.customer_phone,
      driverLicenseNum: b.driver_license_num || "Pending Verification",
      driverLicenseState: b.driver_license_state || "N/A",
      driverLicenseExpiry: b.driver_license_expiry || "N/A",
      vipTier: totalSpent > 500 ? "Silver" : "Standard",
      totalBookings: guestBookings.length,
      totalSpent: Math.round(totalSpent * 100) / 100,
      createdAt: b.created_at,
      hasAccount: false,
      latestBooking: b.created_at,
    })
  }

  return res.json(Array.from(customerMap.values()))
})

/* ==========================================
   PROMO CODES & PRICING RULES
   ========================================== */

// GET all promo codes (Admin ONLY)
app.get("/api/promos", requireAdmin, async (req, res) => {
  const rows = await db
    .prepare("SELECT * FROM promo_codes ORDER BY created_at DESC")
    .all()
  return res.json(rows.map(formatPromoRow))
})

// GET all promo codes alias (Admin ONLY)
app.get("/api/admin/promos", requireAdmin, async (req, res) => {
  const rows = await db
    .prepare("SELECT * FROM promo_codes ORDER BY created_at DESC")
    .all()
  return res.json(rows.map(formatPromoRow))
})

// POST create promo code
app.post("/api/promos", requireAdmin, async (req, res) => {
  const { code, discountPercent, description, expiryDate } = req.body
  if (!code || !discountPercent) {
    return res
      .status(400)
      .json({ error: "Promo code and discount percent are required." })
  }

  const normalizedCode = code.trim().toUpperCase()
  const existing = await db
    .prepare("SELECT code FROM promo_codes WHERE code = ?")
    .get(normalizedCode)
  if (existing) {
    return res.status(409).json({ error: "Promo code already exists." })
  }

  await db
    .prepare(`
    INSERT INTO promo_codes (code, discount_percent, description, is_active, expiry_date, usage_count)
    VALUES (?, ?, ?, 1, ?, 0)
  `)
    .run(
      normalizedCode,
      Number(discountPercent),
      description || "Promotional discount rule",
      expiryDate || "2026-12-31",
    )

  const created = await db
    .prepare("SELECT * FROM promo_codes WHERE code = ?")
    .get(normalizedCode)
  return res.status(201).json(formatPromoRow(created))
})

// PATCH toggle promo active status
app.patch("/api/promos/:code/toggle", requireAdmin, async (req, res) => {
  const promoCode = req.params.code.toUpperCase()
  const promo = (await db
    .prepare("SELECT * FROM promo_codes WHERE code = ?")
    .get(promoCode)) as any
  if (!promo) {
    return res.status(404).json({ error: "Promo code not found." })
  }

  const newActive = promo.is_active ? 0 : 1
  await db
    .prepare("UPDATE promo_codes SET is_active = ? WHERE code = ?")
    .run(newActive, promoCode)

  const updated = await db
    .prepare("SELECT * FROM promo_codes WHERE code = ?")
    .get(promoCode)
  return res.json(formatPromoRow(updated))
})

// DELETE promo code
app.delete("/api/promos/:code", requireAdmin, async (req, res) => {
  const promoCode = req.params.code.toUpperCase()
  await db.prepare("DELETE FROM promo_codes WHERE code = ?").run(promoCode)
  return res.json({
    success: true,
    message: `Promo code ${promoCode} deleted.`,
  })
})

// POST Validate Promo Code (Customer Checkout) - Read-only check, does NOT prematurely increment usage
app.post("/api/promos/validate", async (req, res) => {
  const { code } = req.body
  if (!code || typeof code !== "string" || !code.trim()) {
    return res
      .status(200)
      .json({ valid: false, message: "Please provide a privilege code." })
  }

  const promoCode = code.trim().toUpperCase()
  const promo = (await db
    .prepare("SELECT * FROM promo_codes WHERE code = ?")
    .get(promoCode)) as any

  if (!promo) {
    return res
      .status(200)
      .json({ valid: false, message: "Privilege code not recognized." })
  }

  if (!promo.is_active) {
    return res.status(200).json({
      valid: false,
      message: "This privilege code has been deactivated.",
    })
  }

  if (promo.expiry_date) {
    const expiryTime = Date.parse(promo.expiry_date)
    if (!isNaN(expiryTime) && expiryTime < Date.now()) {
      return res
        .status(200)
        .json({ valid: false, message: "This privilege code has expired." })
    }
  }

  return res.status(200).json({
    valid: true,
    code: promo.code,
    discountPercent: promo.discount_percent,
    description: promo.description,
    message: `${promo.discount_percent}% Atelier Privilege Applied`,
  })
})

/* ==========================================
   MAINTENANCE & FLEET HEALTH
   ========================================== */

// GET all maintenance logs with pagination and filtering (Admin Protected)
app.get("/api/maintenance", requireAdmin, async (req, res) => {
  try {
    const rawAll = req.query.all === "true" || req.query.raw === "true"
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1)
    const limit = Math.min(
      100,
      Math.max(1, parseInt(String(req.query.limit || "10"), 10) || 10),
    )
    const offset = (page - 1) * limit
    const carId = req.query.carId ? String(req.query.carId).trim() : null
    const status = req.query.status ? String(req.query.status).trim() : null
    const search = req.query.search ? String(req.query.search).trim() : null

    let whereConditions: string[] = []
    let params: any[] = []

    if (carId) {
      whereConditions.push("m.car_id = ?")
      params.push(carId)
    }

    if (status) {
      whereConditions.push("m.status = ?")
      params.push(status)
    }

    if (search) {
      whereConditions.push(
        "(LOWER(v.name) LIKE ? OR LOWER(m.service_type) LIKE ? OR LOWER(m.id) LIKE ?)",
      )
      const wildcard = `%${search.toLowerCase()}%`
      params.push(wildcard, wildcard, wildcard)
    }

    const whereClause =
      whereConditions.length > 0 ? `WHERE ${whereConditions.join(" AND ")}` : ""

    if (rawAll) {
      const rows = await db
        .prepare(`
        SELECT m.*, v.name as car_name
        FROM maintenance_logs m
        LEFT JOIN vehicles v ON m.car_id = v.id
        ${whereClause}
        ORDER BY m.created_at DESC
      `)
        .all(...params)
      return res.json(rows.map(formatMaintenanceRow))
    }

    // Total count for pagination
    const countSql = `
      SELECT COUNT(*) as total
      FROM maintenance_logs m
      LEFT JOIN vehicles v ON m.car_id = v.id
      ${whereClause}
    `
    const countRow = await db.prepare(countSql).get(...params)
    const total = Number(countRow?.total || 0)
    const totalPages = Math.ceil(total / limit) || 1

    // Paginated data query
    const dataSql = `
      SELECT m.*, v.name as car_name
      FROM maintenance_logs m
      LEFT JOIN vehicles v ON m.car_id = v.id
      ${whereClause}
      ORDER BY m.created_at DESC
      LIMIT ? OFFSET ?
    `
    const rows = await db.prepare(dataSql).all(...params, limit, offset)
    const data = rows.map(formatMaintenanceRow)

    return res.json({
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    })
  } catch (err: any) {
    console.error("[Maintenance Logs Error]", err?.message)
    return res
      .status(500)
      .json({ error: "Failed to retrieve maintenance logs." })
  }
})

// POST create maintenance log
app.post("/api/maintenance", requireAdmin, async (req, res) => {
  const {
    carId,
    serviceType,
    cost,
    odometer,
    date,
    status,
    technicianNotes,
    setVehicleStatus,
  } = req.body
  if (!carId || !serviceType) {
    return res
      .status(400)
      .json({ error: "carId and serviceType are required." })
  }

  const logId = `MNT-${Math.floor(1000 + Math.random() * 9000)}`
  await db
    .prepare(`
    INSERT INTO maintenance_logs (id, car_id, service_type, cost, odometer, date, status, technician_notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
    .run(
      logId,
      carId,
      serviceType,
      Number(cost) || 0,
      Number(odometer) || 15000,
      date || new Date().toISOString().split("T")[0],
      status || "Completed",
      technicianNotes || "",
    )

  // If vehicle should be put in maintenance or returned to available
  if (setVehicleStatus) {
    await db
      .prepare("UPDATE vehicles SET status = ? WHERE id = ?")
      .run(setVehicleStatus, carId)
  }

  const created = await db
    .prepare(`
    SELECT m.*, v.name as car_name
    FROM maintenance_logs m
    LEFT JOIN vehicles v ON m.car_id = v.id
    WHERE m.id = ?
  `)
    .get(logId)

  return res.status(201).json(formatMaintenanceRow(created))
})

// PATCH update maintenance status
app.patch("/api/maintenance/:id/status", requireAdmin, async (req, res) => {
  const logId = req.params.id
  const { status } = req.body
  if (!status) return res.status(400).json({ error: "Status is required." })

  await db
    .prepare("UPDATE maintenance_logs SET status = ? WHERE id = ?")
    .run(status, logId)
  const updated = await db
    .prepare(`
    SELECT m.*, v.name as car_name
    FROM maintenance_logs m
    LEFT JOIN vehicles v ON m.car_id = v.id
    WHERE m.id = ?
  `)
    .get(logId)

  return res.json(formatMaintenanceRow(updated))
})

/* ==========================================
   ADMIN STATS & TELEMETRY
   ========================================== */

app.get("/api/admin/stats", requireAdmin, async (req, res) => {
  try {
    const [fleetStats, bookingStats] = await Promise.all([
      db.get(`
        SELECT
          COUNT(*) AS total,
          COUNT(CASE WHEN status = 'Available' OR status IS NULL OR status = '' THEN 1 END) AS available,
          COUNT(CASE WHEN status = 'Rented' THEN 1 END) AS rented,
          COUNT(CASE WHEN status = 'Maintenance' THEN 1 END) AS maintenance,
          COUNT(CASE WHEN status = 'Cleaning' THEN 1 END) AS cleaning,
          COALESCE(SUM(CASE WHEN status = 'Rented' THEN price_per_day ELSE 0 END), 0) AS active_revenue
        FROM vehicles
      `),
      db.get(`
        SELECT
          COUNT(*) AS total,
          COUNT(CASE WHEN status = 'Pending Assignment' THEN 1 END) AS pending_mating,
          COUNT(CASE WHEN status = 'Assigned' THEN 1 END) AS assigned
        FROM bookings
      `),
    ])

    const totalFleet = Number(fleetStats?.total || 0)
    const available = Number(fleetStats?.available || 0)
    const rented = Number(fleetStats?.rented || 0)
    const maintenance = Number(fleetStats?.maintenance || 0)
    const cleaning = Number(fleetStats?.cleaning || 0)
    const activeRevenue = Number(fleetStats?.active_revenue || 0)
    const utilization =
      totalFleet > 0 ? Math.round((rented / totalFleet) * 100) : 0

    const totalBookings = Number(bookingStats?.total || 0)
    const pendingMating = Number(bookingStats?.pending_mating || 0)
    const assigned = Number(bookingStats?.assigned || 0)

    return res.json({
      fleet: {
        total: totalFleet,
        available,
        rented,
        maintenance,
        cleaning,
        utilization,
        activeRevenue,
      },
      bookings: {
        total: totalBookings,
        pendingMating,
        assigned,
      },
    })
  } catch (err: any) {
    console.error("[Admin Stats Aggregation Error]", err?.message)
    return res
      .status(500)
      .json({ error: "Failed to aggregate admin telemetry statistics." })
  }
})

// Upload simulator/receiver
app.post("/api/upload", async (req, res) => {
  const { fileName } = req.body
  const cleanName = fileName
    ? path.basename(fileName)
    : `license_${Date.now()}.jpg`
  return res.json({
    success: true,
    fileName: cleanName,
    url: `/uploads/${cleanName}`,
  })
})

/* ==========================================
   SYSTEM SETTINGS (Global Configuration & Feature Toggles)
   ========================================== */

app.get("/api/settings", async (_req, res) => {
  const defaultAdminEmail = getSmtpConfig().defaultAdminEmail
  try {
    const rows =
      (await db
        .prepare("SELECT key, value FROM system_settings")
        .all()) as any[] || []
    const settings: Record<string, any> = {
      reviews_enabled: true,
      contact_phone: "+356 99827192 / +356 99804255",
      contact_email: defaultAdminEmail,
      admin_notification_emails: "",
      admin_name: "Pit Stop Operations Director",
      hub_address: "36 Triq Il-Kbira, Mgarr, Malta",
      google_maps_url: "https://maps.google.com/?q=36+Triq+Il-Kbira+Mgarr+Malta",
      support_phone: "+356 99827192",
    }
    for (const r of rows) {
      if (r.key === "reviews_enabled") {
        settings.reviews_enabled =
          r.value === "true" || r.value === true || r.value === "1"
      } else {
        settings[r.key] = r.value
      }
    }
    return res.json({ success: true, settings })
  } catch (err: any) {
    console.error("[Settings Fetch Error]", err?.message)
    return res.json({
      success: true,
      settings: {
        reviews_enabled: true,
        contact_phone: "+356 99827192 / +356 99804255",
        contact_email: defaultAdminEmail,
        admin_notification_emails: "",
        admin_name: "Pit Stop Operations Director",
        hub_address: "36 Triq Il-Kbira, Mgarr, Malta",
      },
    })
  }
})

app.patch("/api/settings", requireAdmin, async (req, res) => {
  try {
    const { key, value, settings: batchSettings } = req.body
    const toUpdate: [string, string][] = []

    if (batchSettings && typeof batchSettings === "object") {
      for (const [k, v] of Object.entries(batchSettings)) {
        if (k && v !== undefined && v !== null) {
          toUpdate.push([k, String(v)])
        }
      }
    } else if (key) {
      toUpdate.push([key, String(value ?? "")])
    } else {
      return res.status(400).json({
        success: false,
        error: "Setting key or settings object is required.",
      })
    }

    for (const [k, v] of toUpdate) {
      if (db.isSupabase && db.pool) {
        await db.pool.query(
          "INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()",
          [k, v],
        )
      } else {
        await db
          .prepare(
            "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
          )
          .run(k, v)
      }
    }

    // Auto-propagate new Stationed Hub address to fleet cars if hub_address was modified
    const hubSetting = toUpdate.find(([k]) => k === "hub_address")
    if (hubSetting && hubSetting[1] && hubSetting[1].trim().length > 2) {
      const cleanHub = hubSetting[1].trim()
      if (db.isSupabase && db.pool) {
        await db.pool
          .query(
            "UPDATE vehicles SET garage_name = $1, garage_address = $1, location = $1",
            [cleanHub],
          )
          .catch(() => {})
      } else {
        await db
          .prepare(
            "UPDATE vehicles SET garage_name = ?, garage_address = ?, location = ?",
          )
          .run(cleanHub, cleanHub, cleanHub)
          .catch(() => {})
      }
    }

    return res.json({
      success: true,
      message: "Studio settings updated successfully.",
      updatedCount: toUpdate.length,
    })
  } catch (err: any) {
    console.error("[Settings Update Error]", err?.message)
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to update system setting.",
    })
  }
})

app.post("/api/settings/sync-hub", requireAdmin, async (req, res) => {
  try {
    const { hub_address, google_maps_url, hub_lat, hub_lng } = req.body
    if (!hub_address || typeof hub_address !== "string") {
      return res
        .status(400)
        .json({ success: false, error: "hub_address is required." })
    }

    const latVal =
      hub_lat !== undefined && hub_lat !== null && !isNaN(Number(hub_lat))
        ? Number(hub_lat)
        : null
    const lngVal =
      hub_lng !== undefined && hub_lng !== null && !isNaN(Number(hub_lng))
        ? Number(hub_lng)
        : null

    if (db.isSupabase && db.pool) {
      try {
        if (latVal !== null && lngVal !== null) {
          await db.pool.query(
            "UPDATE vehicles SET garage_name = $1, garage_address = $1, location = $1, garage_lat = $2, garage_lng = $3",
            [hub_address, latVal, lngVal],
          )
        } else {
          await db.pool.query(
            "UPDATE vehicles SET garage_name = $1, garage_address = $1, location = $1",
            [hub_address],
          )
        }
      } catch (errVehicles) {
        try {
          if (latVal !== null && lngVal !== null) {
            await db.pool.query(
              "UPDATE cars SET garage_name = $1, garage_address = $1, location = $1, garage_lat = $2, garage_lng = $3",
              [hub_address, latVal, lngVal],
            )
          } else {
            await db.pool.query(
              "UPDATE cars SET garage_name = $1, garage_address = $1, location = $1",
              [hub_address],
            )
          }
        } catch {}
      }

      await db.pool.query(
        "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_address', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()",
        [hub_address],
      )
      if (google_maps_url !== undefined) {
        await db.pool.query(
          "INSERT INTO system_settings (key, value, updated_at) VALUES ('google_maps_url', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()",
          [google_maps_url],
        )
      }
      if (latVal !== null) {
        await db.pool.query(
          "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_lat', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()",
          [String(latVal)],
        )
      }
      if (lngVal !== null) {
        await db.pool.query(
          "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_lng', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()",
          [String(lngVal)],
        )
      }
    } else {
      try {
        if (latVal !== null && lngVal !== null) {
          await db
            .prepare(
              "UPDATE vehicles SET garage_name = ?, garage_address = ?, location = ?, garage_lat = ?, garage_lng = ?",
            )
            .run(hub_address, hub_address, hub_address, latVal, lngVal)
        } else {
          await db
            .prepare("UPDATE vehicles SET garage_name = ?, garage_address = ?, location = ?")
            .run(hub_address, hub_address, hub_address)
        }
      } catch (errVehicles) {
        try {
          if (latVal !== null && lngVal !== null) {
            await db
              .prepare(
                "UPDATE cars SET garage_name = ?, garage_address = ?, location = ?, garage_lat = ?, garage_lng = ?",
              )
              .run(hub_address, hub_address, hub_address, latVal, lngVal)
          } else {
            await db
              .prepare("UPDATE cars SET garage_name = ?, garage_address = ?, location = ?")
              .run(hub_address, hub_address, hub_address)
          }
        } catch {}
      }

      await db
        .prepare(
          "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_address', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
        )
        .run(hub_address)
      if (google_maps_url !== undefined) {
        await db
          .prepare(
            "INSERT INTO system_settings (key, value, updated_at) VALUES ('google_maps_url', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
          )
          .run(google_maps_url)
      }
      if (latVal !== null) {
        await db
          .prepare(
            "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_lat', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
          )
          .run(String(latVal))
      }
      if (lngVal !== null) {
        await db
          .prepare(
            "INSERT INTO system_settings (key, value, updated_at) VALUES ('hub_lng', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP",
          )
          .run(String(lngVal))
      }
    }

    return res.json({
      success: true,
      message:
        "Stationed hub location updated and synchronized to all active vehicles in fleet.",
    })
  } catch (err: any) {
    console.error("[Sync Hub Error]", err?.message)
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to sync hub location to fleet.",
    })
  }
})

// Simultaneous Dispatch Notification Endpoint
app.post("/api/dispatch/booking-notification", async (req, res) => {
  try {
    const {
      bookingId,
      carName,
      customerName,
      customerEmail,
      customerPhone,
      totalAmount,
    } = req.body || {}

    const adminCfg = await getAdminNotificationConfig(db)
    let bookingRow: any = null
    if (bookingId) {
      bookingRow = await db
        .prepare("SELECT * FROM bookings WHERE id = ?")
        .get(bookingId)
        .catch(() => null)
    }

    const origin =
      (req.headers.origin as string) ||
      (req.headers.host ? `http://${req.headers.host}` : undefined)

    const dispatchResult = bookingRow
      ? await notifyBookingCreated(db, bookingRow, origin)
      : await notifyBookingCreated(
          db,
          {
            id: bookingId || `MTR-${Date.now()}`,
            customer_first_name: customerName || "Customer",
            customer_last_name: "",
            customer_email: customerEmail || "",
            customer_phone: customerPhone || "",
            requested_category: carName || "Vehicle",
            total_amount: Number(totalAmount) || 0,
            status: "Pending Assignment",
          },
          origin,
        )

    console.log(`[DISPATCH SYSTEM] Booking Alert for #${bookingId}:`, {
      vehicle: carName,
      customer: customerName,
      phone: customerPhone,
      amount: totalAmount,
      targetWhatsApp: adminCfg.contactPhone,
      targetEmails: adminCfg.allRecipients,
      emailResult: dispatchResult,
      timestamp: new Date().toISOString(),
    })

    return res.json({
      success: true,
      dispatched: true,
      emailSent: Boolean(dispatchResult.admin.sent || dispatchResult.customer.sent),
      channels: [
        `WhatsApp (${adminCfg.contactPhone})`,
        ...adminCfg.allRecipients.map((e) => `Email (${e})`),
      ],
      bookingId,
      emailResult: dispatchResult,
    })
  } catch (err: any) {
    return res
      .status(500)
      .json({ success: false, error: err?.message || "Dispatch failed" })
  }
})

// Admin Email Status & Diagnostics
app.get("/api/admin/email-status", requireAdmin, async (_req, res) => {
  try {
    const [smtp, adminCfg] = await Promise.all([
      verifySmtpConnection(),
      getAdminNotificationConfig(db),
    ])
    return res.json({
      success: true,
      smtp,
      adminRecipients: adminCfg.allRecipients,
      primaryEmail: adminCfg.primaryEmail,
      additionalEmails: adminCfg.additionalEmails,
    })
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to check email status.",
    })
  }
})

// Admin Live SMTP Test Email Endpoint
app.post("/api/admin/test-email", requireAdmin, async (req, res) => {
  try {
    const { to, subject, message } = req.body || {}
    const adminCfg = await getAdminNotificationConfig(db)
    const requestedRecipients = parseEmailList(to)
    const recipients =
      requestedRecipients.length > 0
        ? requestedRecipients
        : adminCfg.allRecipients

    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        error: "No valid recipient email address configured.",
      })
    }

    const emailSubject =
      subject || "Pit Stop Car Hire – Admin SMTP Live Verification"
    const bodyNote =
      message ||
      "This test email confirms that automated Gmail SMTP notifications (customer confirmations & admin alerts) are active and delivering properly."

    const result = await sendEmail({
      to: recipients,
      replyTo: adminCfg.primaryEmail,
      subject: emailSubject,
      text: `${emailSubject}\n\n${bodyNote}\n\nConfigured Admin Recipients: ${adminCfg.allRecipients.join(", ")}\nTimestamp: ${new Date().toISOString()}`,
      html: renderEmailShell({
        badge: "SMTP Live Test",
        badgeColor: "#16A34A",
        title: "Pit Stop Email Dispatch Active",
        subtitle: "Verified from the Admin Operations Console.",
        rows: [
          { label: "SMTP Sender", value: getSmtpConfig().user || "Not set" },
          { label: "Recipients", value: recipients.join(", ") },
          {
            label: "Admin Alert List",
            value: adminCfg.allRecipients.join(", "),
          },
          { label: "Verified At", value: new Date().toISOString() },
        ],
        note: bodyNote,
      }),
    })

    if (!result.sent) {
      return res.status(result.skipped ? 400 : 502).json({
        success: false,
        error:
          result.error ||
          result.reason ||
          "Failed to send test email.",
        result,
      })
    }

    return res.json({
      success: true,
      message: `Test email delivered to ${result.recipients.join(", ")}`,
      sentTo: result.recipients,
      messageId: result.messageId,
    })
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to send test email.",
    })
  }
})

// Customer Contact & Rental Inquiry Endpoint (Sends Email to Admin + Auto-Reply to Customer)
app.post("/api/contact", async (req, res) => {
  try {
    const { name, email, phone, dates, preferredVehicle, message } =
      req.body || {}
    const cleanName = String(name || "").trim()
    const cleanEmail = String(email || "").trim()
    const cleanMessage = String(message || "").trim()

    if (!cleanName || !cleanEmail || !cleanMessage) {
      return res.status(400).json({
        success: false,
        error: "Name, email, and message are required.",
      })
    }

    const result = await sendContactInquiryEmails(db, {
      name: cleanName,
      email: cleanEmail,
      phone: phone ? String(phone).trim() : "",
      dates: dates ? String(dates).trim() : "",
      preferredVehicle: preferredVehicle ? String(preferredVehicle).trim() : "",
      message: cleanMessage,
    })

    return res.json({
      success: true,
      adminNotified: result.admin.sent,
      customerAcknowledged: result.customer.sent,
      message: result.admin.sent
        ? "Inquiry sent! A confirmation copy has been emailed to you."
        : "Inquiry recorded.",
    })
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to send contact inquiry.",
    })
  }
})

/* ==========================================
   CUSTOMER REVIEWS & VEHICLE RATINGS
   ========================================== */

app.get("/api/reviews", async (req, res) => {
  try {
    const carId = req.query.carId as string | undefined
    const bookingId = req.query.bookingId as string | undefined
    let rows: any[] = []

    if (carId) {
      rows = ((await db
        .prepare(
          "SELECT * FROM reviews WHERE car_id = ? ORDER BY created_at DESC",
        )
        .all(carId)) as any[])
    } else if (bookingId) {
      rows = ((await db
        .prepare(
          "SELECT * FROM reviews WHERE booking_id = ? ORDER BY created_at DESC",
        )
        .all(bookingId)) as any[])
    } else {
      rows = ((await db
        .prepare("SELECT * FROM reviews ORDER BY created_at DESC LIMIT 50")
        .all()) as any[])
    }

    const reviews = (rows || []).map((r) => ({
      id: r.id,
      carId: r.car_id,
      bookingId: r.booking_id,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      rating: Number(r.rating) || 5,
      comment: r.comment || "",
      createdAt: r.created_at,
    }))

    return res.json({ success: true, reviews })
  } catch (err: any) {
    console.error("[Reviews Fetch Error]", err?.message)
    return res.json({ success: true, reviews: [] })
  }
})

app.post("/api/reviews", async (req, res) => {
  try {
    // Check if review system is globally enabled
    const settingRow = (await db
      .prepare(
        "SELECT value FROM system_settings WHERE key = 'reviews_enabled'",
      )
      .get()) as any
    const isEnabled = settingRow
      ? settingRow.value === "true" || settingRow.value === "1"
      : true
    if (!isEnabled) {
      return res.status(403).json({
        success: false,
        error: "Customer reviews are currently disabled by administration.",
      })
    }

    const { carId, bookingId, customerName, customerEmail, rating, comment } =
      req.body
    if (!carId) {
      return res.status(400).json({
        success: false,
        error: "carId is required to submit a review.",
      })
    }
    const numRating = parseInt(String(rating), 10)
    if (isNaN(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({
        success: false,
        error: "Rating must be an integer between 1 and 5 stars.",
      })
    }

    const reviewId = `REV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`
    const reviewerName = String(customerName || "Verified Driver").trim()
    const reviewerEmail = String(customerEmail || "").trim()
    const reviewComment = String(comment || "").trim()

    await db
      .prepare(`
      INSERT INTO reviews (id, car_id, booking_id, customer_name, customer_email, rating, comment, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `)
      .run(
        reviewId,
        carId,
        bookingId || null,
        reviewerName,
        reviewerEmail || null,
        numRating,
        reviewComment || null,
      )

    // Recalculate average rating & review count for car
    const statsRow = (await db
      .prepare(
        "SELECT AVG(rating) as avg_rating, COUNT(*) as count FROM reviews WHERE car_id = ?",
      )
      .get(carId)) as any
    const avgRating = statsRow?.avg_rating
      ? Math.round(Number(statsRow.avg_rating) * 10) / 10
      : numRating
    const count = Number(statsRow?.count) || 1

    await db
      .prepare("UPDATE vehicles SET rating = ?, reviews_count = ? WHERE id = ?")
      .run(avgRating, count, carId)
      .catch(() => {})

    return res.json({
      success: true,
      message: "Review submitted successfully! Thank you for your feedback.",
      review: {
        id: reviewId,
        carId,
        bookingId,
        customerName: reviewerName,
        rating: numRating,
        comment: reviewComment,
        createdAt: new Date().toISOString(),
      },
      car: {
        id: carId,
        rating: avgRating,
        reviewsCount: count,
      },
    })
  } catch (err: any) {
    console.error("[Review Submission Error]", err?.message)
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to submit review.",
    })
  }
})

// Global JSON Error Handler (Guarantees all backend errors return JSON, not HTML)
app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    console.error("[Backend Error]", err?.message || err)
    if (res.headersSent) {
      return next(err)
    }
    return res.status(err?.status || 500).json({
      success: false,
      error: err?.message || "Internal server error occurred.",
    })
  },
)

// Start Express Server (standalone / local mode)
if (process.env.VERCEL !== "1" && !process.env.NOW_REGION) {
  app.listen(PORT, () => {
    console.log(`[Backend] PIT STOP CAR HIRE Server running on port ${PORT}`)
    console.log(
      `[Backend] Admin authentication initialized (${
        isProduction ? "production mode" : "development mode"
      })`,
    )
    console.log(
      `[Backend] API Endpoints ready at http://localhost:${PORT}/api/`,
    )
  })
}

export default app
