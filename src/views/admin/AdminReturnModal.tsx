import React, { useState } from "react"
import type { BookingRecord, Car, ConditionPin } from "../../types"
import { CheckIcon, AlertTriangleIcon } from "../../components/Icons"
import PitStop5ViewSchematic from "../../components/contract/PitStop5ViewSchematic"

interface AdminReturnModalProps {
  booking: BookingRecord
  car?: Car
  onConfirm: (data: {
    odometerIn: number
    fuelIn: string
    cleanlinessPass: boolean
    damageFound: boolean
    damageFee: number
    damageSeverity: string
    damageLocation: string
    damageNotes: string
    inspectionNotes: string
    conditionPins?: ConditionPin[]
  }) => Promise<void>
  onClose: () => void
}

export default function AdminReturnModal({
  booking,
  car,
  onConfirm,
  onClose,
}: AdminReturnModalProps) {
  const currentOdo = booking.odometerOut || car?.currentOdometer || 15000
  const [odometerIn, setOdometerIn] = useState<string>(String(currentOdo + 120))
  const [fuelIn, setFuelIn] = useState<string>("Full (100%)")
  const [cleanlinessPass, setCleanlinessPass] = useState(true)
  const [damageFound, setDamageFound] = useState(false)
  const [damageFee, setDamageFee] = useState<string>("0")
  const [damageSeverity, setDamageSeverity] = useState<string>("Minor Cosmetic")
  const [damageLocation, setDamageLocation] = useState<string>("Rear Bumper")
  const [damageNotes, setDamageNotes] = useState<string>("")
  const [inspectionNotes, setInspectionNotes] = useState<string>("")
  const [conditionPins, setConditionPins] = useState<ConditionPin[]>(
    booking.conditionPins || []
  )
  const [showReturnSchematic, setShowReturnSchematic] = useState<boolean>(
    Boolean(booking.conditionPins && booking.conditionPins.length > 0)
  )
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const customerName =
    `${booking.customer?.firstName || ""} ${booking.customer?.lastName || ""}`.trim() ||
    "Valued Customer"

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault()
    const num = parseInt(odometerIn.replace(/,/g, ""), 10)
    if (isNaN(num) || num < 0) {
      setError("Please enter a valid return odometer reading.")
      return
    }
    const parsedFee = damageFound ? Math.max(0, Number(damageFee) || 0) : 0
    if (damageFound && isNaN(Number(damageFee))) {
      setError("Please enter a valid numeric damage assessment fee.")
      return
    }

    setIsSubmitting(true)
    setError(null)
    try {
      await onConfirm({
        odometerIn: num,
        fuelIn,
        cleanlinessPass,
        damageFound,
        damageFee: parsedFee,
        damageSeverity: damageFound ? damageSeverity : "",
        damageLocation: damageFound ? damageLocation : "",
        damageNotes: damageFound ? damageNotes.trim() : "",
        inspectionNotes: inspectionNotes.trim(),
        conditionPins,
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
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn"
    >
      <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-stone-200 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
              <CheckIcon size={16} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                Vehicle Return &amp; Final Check-In Audit
              </h3>
              <p className="text-[11px] text-stone-500">
                Booking:{" "}
                <span className="font-mono font-bold text-stone-700">
                  {booking.id}
                </span>{" "}
                • Finalizing releases invoice to customer
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-stone-100 text-stone-500 hover:text-stone-900 flex items-center justify-center font-bold text-xs cursor-pointer"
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
              {car ? car.name : "Vehicle"}{" "}
              {car?.plateNumber && `(${car.plateNumber})`}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-stone-500 font-medium">
              Departure Odometer:
            </span>
            <span className="font-mono text-stone-700">
              {currentOdo.toLocaleString()} km
            </span>
          </div>
        </div>

        <form onSubmit={handleConfirm} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                Final Return Odometer (km)
              </label>
              <input
                type="text"
                required
                value={odometerIn}
                onChange={(e) => setOdometerIn(e.target.value)}
                className="w-full h-9 px-3 text-xs font-mono font-bold bg-stone-50 rounded-lg border border-stone-200 text-stone-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-stone-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                Return Fuel Level
              </label>
              <select
                value={fuelIn}
                onChange={(e) => setFuelIn(e.target.value)}
                className="w-full h-9 px-3 text-xs font-semibold bg-stone-50 rounded-lg border border-stone-200 text-stone-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-stone-400"
              >
                <option value="Full (100%)">Full (100%)</option>
                <option value="3/4 (75%)">3/4 (75%)</option>
                <option value="1/2 (50%)">1/2 (50%)</option>
                <option value="1/4 (25%)">1/4 (25%)</option>
                <option value="Empty (<10%)">Empty (&lt;10%)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-stone-800">
              <input
                type="checkbox"
                checked={cleanlinessPass}
                onChange={(e) => setCleanlinessPass(e.target.checked)}
                className="rounded border-stone-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4"
              />
              <span>Cabin is clean &amp; vehicle interior cleared</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer text-xs text-stone-800">
              <input
                type="checkbox"
                checked={damageFound}
                onChange={(e) => setDamageFound(e.target.checked)}
                className="rounded border-stone-300 text-amber-600 focus:ring-amber-500 w-4 h-4"
              />
              <span className={damageFound ? "text-rose-700 font-bold" : ""}>
                Report damage / repair charges (added to final invoice)
              </span>
            </label>
          </div>

          {damageFound && (
            <div className="p-3.5 rounded-xl bg-rose-50/80 border border-rose-200 space-y-3 animate-fadeIn">
              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800">
                <AlertTriangleIcon size={14} className="text-rose-600" />
                <span>Damage Assessment &amp; Invoice Line Item</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-rose-800 uppercase mb-1">
                    Damage Fee (€) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={damageFee}
                    onChange={(e) => setDamageFee(e.target.value)}
                    placeholder="e.g. 150"
                    className="w-full h-9 px-2.5 text-xs font-mono font-bold bg-white rounded-lg border border-rose-300 text-stone-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-rose-800 uppercase mb-1">
                    Severity
                  </label>
                  <select
                    value={damageSeverity}
                    onChange={(e) => setDamageSeverity(e.target.value)}
                    className="w-full h-9 px-2 text-xs bg-white rounded-lg border border-rose-300 text-stone-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                  >
                    <option value="Minor Cosmetic">Minor Cosmetic</option>
                    <option value="Moderate Dent / Scratch">
                      Moderate Dent / Scratch
                    </option>
                    <option value="Major Structural">Major Structural</option>
                    <option value="Interior / Cleaning Fee">
                      Interior / Cleaning Fee
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-rose-800 uppercase mb-1">
                    Affected Area
                  </label>
                  <select
                    value={damageLocation}
                    onChange={(e) => setDamageLocation(e.target.value)}
                    className="w-full h-9 px-2 text-xs bg-white rounded-lg border border-rose-300 text-stone-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                  >
                    <option value="Front Bumper">Front Bumper</option>
                    <option value="Rear Bumper">Rear Bumper</option>
                    <option value="Driver Side">Driver Side</option>
                    <option value="Passenger Side">Passenger Side</option>
                    <option value="Windshield / Glass">
                      Windshield / Glass
                    </option>
                    <option value="Wheels / Tires">Wheels / Tires</option>
                    <option value="Interior Cabin">Interior Cabin</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-rose-800 uppercase mb-1">
                  Damage Description (shown on customer invoice)
                </label>
                <textarea
                  rows={2}
                  value={damageNotes}
                  onChange={(e) => setDamageNotes(e.target.value)}
                  placeholder="Describe scratch, dent, or cleaning issue..."
                  className="w-full p-2.5 text-xs bg-white rounded-lg border border-rose-300 text-stone-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                />
              </div>

              {/* 5-View Pin Damage Photo Audit on Existing/New Pin Positions */}
              <div className="pt-2 border-t border-rose-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-rose-900">
                    5-View Pin Return Damage Photos (Optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowReturnSchematic((prev) => !prev)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-[11px] font-bold text-rose-800 hover:bg-rose-100 cursor-pointer"
                  >
                    {showReturnSchematic ? "Hide 5-View Diagram" : "Open 5-View Diagram"}
                  </button>
                </div>
                {showReturnSchematic && (
                  <PitStop5ViewSchematic
                    pins={conditionPins}
                    mode="admin-return-damage"
                    actorRole="admin"
                    onAddPin={(pin) => setConditionPins((prev) => [...prev, pin])}
                    onUpdatePin={(updated) =>
                      setConditionPins((prev) =>
                        prev.map((p) => (p.id === updated.id ? updated : p))
                      )
                    }
                  />
                )}
              </div>
            </div>
          )}

          {!damageFound && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                  Final Audit Notes (Optional)
                </label>
                <input
                  type="text"
                  value={inspectionNotes}
                  onChange={(e) => setInspectionNotes(e.target.value)}
                  placeholder="Vehicle checked and returned in good condition"
                  className="w-full h-9 px-3 text-xs bg-stone-50 rounded-lg border border-stone-200 text-stone-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-stone-400"
                />
              </div>

              {conditionPins.length > 0 && (
                <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-stone-700">
                      Compare Pre-Handover 5-View Pins ({conditionPins.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowReturnSchematic((prev) => !prev)}
                      className="text-[11px] font-bold text-orange-600 hover:underline cursor-pointer"
                    >
                      {showReturnSchematic ? "Hide Diagram" : "Verify Pins Clean"}
                    </button>
                  </div>
                  {showReturnSchematic && (
                    <PitStop5ViewSchematic
                      pins={conditionPins}
                      mode="admin-return-damage"
                      actorRole="admin"
                      onAddPin={(pin) => setConditionPins((prev) => [...prev, pin])}
                      onUpdatePin={(updated) =>
                        setConditionPins((prev) =>
                          prev.map((p) => (p.id === updated.id ? updated : p))
                        )
                      }
                    />
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-stone-600 hover:bg-stone-100 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-2xs disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting
                ? "Finalizing & Releasing Invoice..."
                : "Complete Audit & Release Invoice"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
