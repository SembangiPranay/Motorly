import React, { useState } from "react"
import type { BookingRecord, Car } from "../../types"
import { FUEL_LEVELS, parseInspectionOdometer } from "../../utils/inspection"
import { CheckIcon, AlertTriangleIcon } from "../../components/Icons"

export interface ReturnInspectionPayload {
  odometerIn: number
  fuelIn: string
  cleanlinessPass: boolean
  damageFound: boolean
  damageNotes?: string
  damagePhotos?: string[]
}

interface AdminReturnModalProps {
  booking: BookingRecord
  car?: Car
  onConfirm: (data: ReturnInspectionPayload) => Promise<void>
  onClose: () => void
}

export default function AdminReturnModal({
  booking,
  car,
  onConfirm,
  onClose,
}: AdminReturnModalProps) {
  const currentOdo = booking.odometerOut
  const [odometerIn, setOdometerIn] = useState("")
  const [fuelIn, setFuelIn] = useState("")
  const [cleanliness, setCleanliness] = useState("")
  const [damage, setDamage] = useState("")
  const damageFound = damage === "yes"
  const [damageNotes, setDamageNotes] = useState("")
  const [damagePhotos, setDamagePhotos] = useState<string[]>([])
  const [readingPhotos, setReadingPhotos] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const customerName = `${booking.customer?.firstName || ""} ${booking.customer?.lastName || ""}`.trim() || "Valued Customer"

  const attachPhotos = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ""
    if (!files.length) return
    setReadingPhotos(true)
    setError(null)
    try {
      const photos = await Promise.all(files.slice(0, 4 - damagePhotos.length).map(async (file) => {
        const bitmap = await createImageBitmap(file)
        try {
          const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height))
          const canvas = document.createElement("canvas")
          canvas.width = Math.max(1, Math.round(bitmap.width * scale))
          canvas.height = Math.max(1, Math.round(bitmap.height * scale))
          const context = canvas.getContext("2d")
          if (!context) throw new Error("Image processing unavailable.")
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          return canvas.toDataURL("image/jpeg", 0.75)
        } finally {
          bitmap.close()
        }
      }))
      setDamagePhotos((previous) => [...previous, ...photos].slice(0, 4))
    } catch {
      setError("One or more photos could not be opened. Use JPEG, PNG or WebP.")
    } finally {
      setReadingPhotos(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const num = parseInspectionOdometer(odometerIn)
    if (num === null) {
      setError("Please enter a valid return odometer reading.")
      return
    }
    if (currentOdo !== undefined && num < currentOdo) {
      setError("The return odometer cannot be lower than the departure reading.")
      return
    }
    setIsSubmitting(true)
    setError(null)
    try {
      await onConfirm({
        odometerIn: num,
        fuelIn,
        cleanlinessPass: cleanliness === "clean",
        damageFound,
        damageNotes: damageFound ? damageNotes : undefined,
        damagePhotos: damageFound ? damagePhotos : undefined,
      })
    } catch (err: any) {
      setError(err?.message || "Failed to complete return audit.")
      setIsSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
    >
      <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 shadow-2xl border border-stone-200 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
              <CheckIcon size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                Vehicle Return & Check-In Audit
              </h3>
              <p className="text-[11px] text-stone-500">
                Booking: <span className="font-mono font-bold text-stone-700">{booking.id}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-stone-100 text-stone-500 hover:text-stone-900 flex items-center justify-center font-bold text-xs"
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
            {error}
          </div>
        )}

        {/* Customer & Vehicle Info */}
        <div className="bg-stone-50 rounded-xl p-3 border border-stone-100 space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-stone-500 font-medium">Customer:</span>
            <span className="font-bold text-stone-900">{customerName}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-stone-500 font-medium">Vehicle:</span>
            <span className="font-bold text-stone-900">
              {car ? car.name : "Vehicle"} {car?.plateNumber && `(${car.plateNumber})`}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-stone-500 font-medium">Departure Odometer:</span>
            <span className="font-mono text-stone-700">
              {currentOdo === undefined ? "No reading recorded" : `${currentOdo.toLocaleString()} ${booking.checklistOut?.odometerUnit || "km"}`}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="return-odometer" className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
              Final Return Odometer ({booking.checklistOut?.odometerUnit || "km"})
            </label>
            <input
              id="return-odometer"
              type="text"
              inputMode="numeric"
              required
              value={odometerIn}
              onChange={(e) => setOdometerIn(e.target.value)}
              className="w-full h-9 px-3 text-xs font-mono font-bold bg-stone-50 rounded-lg border border-stone-200 text-stone-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-stone-400"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-stone-700">
              Return Fuel Level
              <select required value={fuelIn} onChange={(event) => setFuelIn(event.target.value)} className="mt-1 block w-full rounded-lg border border-stone-200 bg-stone-50 p-2">
                <option value="">Select measured fuel level</option>
                {FUEL_LEVELS.map((level) => <option key={level}>{level}</option>)}
              </select>
            </label>
            <label className="block text-xs font-bold text-stone-700">
              Cabin Cleanliness
              <select required value={cleanliness} onChange={(event) => setCleanliness(event.target.value)} className="mt-1 block w-full rounded-lg border border-stone-200 bg-stone-50 p-2">
                <option value="">Select inspection result</option>
                <option value="clean">Clean</option>
                <option value="dirty">Needs cleaning</option>
              </select>
            </label>
            <label className="block text-xs font-bold text-stone-700 sm:col-span-2">
              New damage detected?
              <select required value={damage} onChange={(event) => setDamage(event.target.value)} className="mt-1 block w-full rounded-lg border border-stone-200 bg-stone-50 p-2">
                <option value="">Select inspection result</option>
                <option value="no">No new damage</option>
                <option value="yes">New damage · Send to maintenance</option>
              </select>
            </label>
          </div>

          {damageFound && (
            <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-xs text-stone-800">
              <label className="block font-semibold">
                Damage notes
                <textarea
                  value={damageNotes}
                  onChange={(event) => setDamageNotes(event.target.value)}
                  maxLength={2000}
                  className="mt-1 block w-full rounded-lg border border-stone-300 bg-white p-2"
                />
              </label>
              <label className="block font-semibold">
                Damage photos
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={readingPhotos || damagePhotos.length >= 4}
                  onChange={attachPhotos}
                  className="mt-1 block w-full"
                />
              </label>
              {damagePhotos.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {damagePhotos.map((photo, index) => (
                    <button type="button" title={`Remove photo ${index + 1}`} key={index}
                      onClick={() => setDamagePhotos((previous) => previous.filter((_, i) => i !== index))}>
                      <img src={photo} alt={`Damage photo ${index + 1}`} className="h-12 w-16 rounded object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-stone-600 hover:bg-stone-100 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || readingPhotos}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-2xs disabled:opacity-50"
            >
              {isSubmitting ? "Completing..." : "Complete Return & Close Audit"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
