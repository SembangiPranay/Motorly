import { Router } from "express"
import { db } from "../db.ts"
import { requireAdmin } from "../auth.ts"
import { getSmtpConfig } from "../mailer.ts"

const router = Router()

router.get("/settings", async (_req, res) => {
  const defaultAdminEmail = getSmtpConfig().defaultAdminEmail
  try {
    const rows = ((await db.prepare("SELECT key, value FROM system_settings").all()) as any[]) || []
    const settings: Record<string, any> = {
      reviews_enabled: true,
      contact_phone: "+356 9982 7192",
      whatsapp_phone: "",
      whatsapp_phone_secondary: "",
      contact_email: defaultAdminEmail,
      admin_notification_emails: "",
      admin_name: "Pit Stop Operations Director",
      hub_address: "36 Triq Il-Kbira, Mgarr, Malta",
      hub_lat: "17.458701",
      hub_lng: "78.350579",
      google_maps_url: "https://maps.google.com/?q=36+Triq+Il-Kbira+Mgarr+Malta",
      support_phone: "+356 9982 7192",
    }
    for (const r of rows) {
      if (r.key === "reviews_enabled") {
        settings.reviews_enabled = r.value === "true" || r.value === true || r.value === "1"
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
        contact_phone: "+356 9982 7192",
        whatsapp_phone: "",
        whatsapp_phone_secondary: "",
        support_phone: "+356 9982 7192",
        contact_email: defaultAdminEmail,
        admin_notification_emails: "",
        admin_name: "Pit Stop Operations Director",
        hub_address: "36 Triq Il-Kbira, Mgarr, Malta",
      },
    })
  }
})

function readCoordinate(value: string | undefined): number | null {
  if (!value?.trim()) return null
  const coordinate = Number(value)
  return Number.isFinite(coordinate) ? coordinate : null
}

async function saveSettings(settings: Map<string, string>) {
  const keys = [...settings.keys()].sort()
  if (!keys.length) return

  // Acquire setting locks in the same order for overlapping saves.
  const batchSize = 200
  await db.transaction(async (tx) => {
    for (let index = 0; index < keys.length; index += batchSize) {
      const batch = keys.slice(index, index + batchSize)
      const values = batch.map(() => "(?, ?, CURRENT_TIMESTAMP)").join(", ")
      await tx.run(
        `INSERT INTO system_settings (key, value, updated_at) VALUES ${values}
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ...batch.flatMap((key) => [key, settings.get(key)]),
      )
    }

    const address = settings.get("hub_address")?.trim() || null
    const lat = readCoordinate(settings.get("hub_lat"))
    const lng = readCoordinate(settings.get("hub_lng"))
    if (address !== null || lat !== null || lng !== null) {
      await tx.run(
        `UPDATE vehicles SET
           garage_name = COALESCE(?, garage_name),
           garage_address = COALESCE(?, garage_address),
           location = COALESCE(?, location),
           garage_lat = COALESCE(?, garage_lat),
           garage_lng = COALESCE(?, garage_lng)`,
        address, address, address, lat, lng,
      )
    }
  })
}

router.patch("/settings", requireAdmin, async (req, res) => {
  const { key, value, settings: batchSettings } = req.body || {}
  const settings = new Map<string, string>()

  if (batchSettings && typeof batchSettings === "object" && !Array.isArray(batchSettings)) {
    for (const [name, entry] of Object.entries(batchSettings)) {
      if (name && entry != null) settings.set(name, String(entry))
    }
  } else if (typeof key === "string" && key) {
    settings.set(key, String(value ?? ""))
  } else {
    return res.status(400).json({ success: false, error: "Setting key or settings object is required." })
  }

  try {
    await saveSettings(settings)
    return res.json({
      success: true,
      message: "Studio settings updated successfully.",
      updatedCount: settings.size,
    })
  } catch (error) {
    console.error("[Settings Update Error]", error instanceof Error ? error.message : "Unexpected settings error")
    return res.status(500).json({ success: false, error: "Failed to save studio settings." })
  }
})

router.post("/settings/sync-hub", requireAdmin, async (req, res) => {
  const { hub_address, google_maps_url, hub_lat, hub_lng } = req.body || {}
  if (typeof hub_address !== "string" || !hub_address.trim()) {
    return res.status(400).json({ success: false, error: "hub_address is required." })
  }

  const settings = new Map([["hub_address", hub_address.trim()]])
  if (google_maps_url != null) settings.set("google_maps_url", String(google_maps_url))
  if (hub_lat != null && readCoordinate(String(hub_lat)) !== null) settings.set("hub_lat", String(hub_lat))
  if (hub_lng != null && readCoordinate(String(hub_lng)) !== null) settings.set("hub_lng", String(hub_lng))

  try {
    await saveSettings(settings)
    return res.json({
      success: true,
      message: "Stationed hub location updated and synchronized to all active vehicles in fleet.",
    })
  } catch (error) {
    console.error("[Sync Hub Error]", error instanceof Error ? error.message : "Unexpected settings error")
    return res.status(500).json({ success: false, error: "Failed to sync hub location to fleet." })
  }
})

export default router
