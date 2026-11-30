import React, { useMemo, useState } from "react"
import type { BookingRecord, Car } from "../../types"
import {
  BellIcon,
  CheckIcon,
  PhoneIcon,
  KeyIcon,
  AlertTriangleIcon,
  CalendarIcon,
  CarIcon,
  ArrowRightIcon,
  LocationIcon,
  ClockIcon,
} from "../../components/Icons"
import { getWhatsAppUrls } from "../../utils/whatsapp"
import { api } from "../../services/api"

interface AdminNotificationsViewProps {
  bookings: BookingRecord[]
  cars: Car[]
  onApprove: (id: string) => Promise<void>
  onDecline: (id: string) => Promise<void>
  onOpenGiveKeys: (booking: BookingRecord) => void
  onOpenReturn: (booking: BookingRecord) => void
  onOpenInvoice: (booking: BookingRecord) => void
  onViewBookingDetails?: (booking: BookingRecord) => void
  onUpdateBooking?: (updated: BookingRecord) => void
  onShowToast?: (msg: string) => void
}

const getCustomerFullName = (b: BookingRecord) => {
  const first = b.customer?.firstName || ""
  const last = b.customer?.lastName || ""
  return `${first} ${last}`.trim() || "Valued Customer"
}

export default function AdminNotificationsView({
  bookings,
  cars,
  onApprove,
  onDecline,
  onOpenGiveKeys,
  onOpenReturn,
  onOpenInvoice,
  onViewBookingDetails,
  onUpdateBooking,
  onShowToast,
}: AdminNotificationsViewProps) {
  const [busyExtId, setBusyExtId] = useState<string | null>(null)
  const carMap = useMemo(() => {
    const map = new Map<string, Car>()
    cars.forEach((c) => map.set(c.id, c))
    return map
  }, [cars])

  // 0. Separated Extra-Day / Extension Add-On Requests
  const pendingExtensions = useMemo(() => {
    return bookings.filter((b) => {
      const ext = (b.extensionStatus || "").toLowerCase()
      return ext === "requested" || ext === "pending" || ext === "quoted"
    })
  }, [bookings])

  // 1. Pending approvals: Any booking awaiting admin clearance
  const pendingRequests = useMemo(() => {
    return bookings.filter((b) => {
      const s = (b.status || "").toLowerCase()
      if (s.includes("completed") || s.includes("cancelled") || s.includes("declined")) return false
      return !b.approvedByAdmin || s.includes("pending") || s.includes("advance")
    })
  }, [bookings])

  // 2. Pickups awaiting key handover: MUST be approved by admin AND in assigned/confirmed state
  const pendingPickups = useMemo(() => {
    return bookings.filter((b) => {
      const s = (b.status || "").toLowerCase()
      if (s.includes("completed") || s.includes("cancelled") || s.includes("declined") || s.includes("checked out") || s.includes("checked_out") || s.includes("active")) return false
      return b.approvedByAdmin === true && (s.includes("assigned") || s.includes("approved") || s.includes("confirmed"))
    })
  }, [bookings])

  // 3. Active trips due for return audit
  const pendingReturns = useMemo(() => {
    return bookings.filter((b) => {
      const s = (b.status || "").toLowerCase()
      return s.includes("checked out") || s.includes("checked_out") || s.includes("active")
    })
  }, [bookings])

  const totalAlertsCount =
    pendingExtensions.length + pendingRequests.length + pendingPickups.length + pendingReturns.length

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-stone-900">
              Notification & Clearance Center
            </h2>
            {totalAlertsCount > 0 ? (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                {totalAlertsCount} Action{totalAlertsCount > 1 ? "s" : ""} Required
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                All Clear
              </span>
            )}
          </div>
          <p className="text-xs text-stone-500 mt-1">
            Review incoming reservation requests, dispatch vehicle keys, and audit completed returns.
          </p>
        </div>
      </div>

      {totalAlertsCount === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-12 text-center">
          <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
            <CheckIcon size={24} />
          </div>
          <h3 className="text-sm font-bold text-stone-800">All caught up!</h3>
          <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
            There are currently no pending reservation requests, vehicle dispatches, or returns needing audit.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Section 0: Separated Add-On Extension Requests (Unmistakable Queue) */}
          {pendingExtensions.length > 0 && (
            <div className="bg-white border-2 border-indigo-300 rounded-xl overflow-hidden shadow-xs">
              <div className="p-4 bg-indigo-50/80 border-b border-indigo-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-xs font-bold">
                    <ClockIcon size={14} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-indigo-950">
                      Add-On Extension Requests ({pendingExtensions.length})
                    </h3>
                    <p className="text-[11px] text-indigo-700">
                      Separated from new bookings — extra days/hours requested on existing rentals.
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white uppercase tracking-wider">
                  Extension Add-On Queue
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-indigo-50/40 border-b border-indigo-100 text-stone-500 uppercase tracking-wider text-[10px] font-bold">
                      <th className="py-2.5 px-4 w-36">Booking Ref</th>
                      <th className="py-2.5 px-4">Customer &amp; Vehicle</th>
                      <th className="py-2.5 px-4">Extra Duration &amp; Reason</th>
                      <th className="py-2.5 px-4">Ext. Status</th>
                      <th className="py-2.5 px-4 text-right min-w-[230px]">Extension Decision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-indigo-100/70">
                    {pendingExtensions.map((b) => {
                      const car = b.matchedCarId ? carMap.get(b.matchedCarId) : null
                      const cName = getCustomerFullName(b)
                      const isExtBusy = busyExtId === b.id
                      const extraDur = b.extensionRequest?.extraDuration ?? 1
                      const extraUnit = b.extensionRequest?.unit ?? "days"
                      return (
                        <tr key={b.id} className="hover:bg-indigo-50/30 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            {onViewBookingDetails ? (
                              <button
                                type="button"
                                onClick={() => onViewBookingDetails(b)}
                                className="hover:text-indigo-700 underline decoration-indigo-300 transition text-left cursor-pointer"
                              >
                                {b.id} ↗
                              </button>
                            ) : (
                              b.id
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-stone-900">{cName}</div>
                            <div className="text-[11px] text-stone-500">
                              {car ? `${car.name} (${car.plateNumber || "Fleet"})` : b.carType || "Vehicle"}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 font-black text-[11px]">
                              +{extraDur} {extraUnit}
                            </span>
                            {b.extensionRequest?.customerNotes && (
                              <div className="text-[11px] text-stone-600 italic mt-0.5">
                                &ldquo;{b.extensionRequest.customerNotes}&rdquo;
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                              {b.extensionStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onViewBookingDetails && (
                                <button
                                  type="button"
                                  onClick={() => onViewBookingDetails(b)}
                                  className="h-8 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                                >
                                  Quote / Review
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isExtBusy}
                                onClick={async () => {
                                  setBusyExtId(b.id)
                                  try {
                                    const res = await api.approveExtension(b.id)
                                    if (res.booking) onUpdateBooking?.(res.booking)
                                    onShowToast?.(`Extension approved for #${b.id}!`)
                                  } catch (err: any) {
                                    onShowToast?.(err?.message || "Failed to approve extension")
                                  } finally {
                                    setBusyExtId(null)
                                  }
                                }}
                                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isExtBusy}
                                onClick={async () => {
                                  setBusyExtId(b.id)
                                  try {
                                    const res = await api.declineExtension(b.id)
                                    if (res.booking) onUpdateBooking?.(res.booking)
                                    onShowToast?.(`Extension declined for #${b.id}.`)
                                  } catch (err: any) {
                                    onShowToast?.(err?.message || "Failed to decline extension")
                                  } finally {
                                    setBusyExtId(null)
                                  }
                                }}
                                className="h-8 px-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Decline
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Section 1: New Reservation Requests */}
          {pendingRequests.length > 0 && (
            <div className="bg-white border border-amber-200 rounded-xl overflow-hidden shadow-xs">
              <div className="p-4 bg-amber-50/70 border-b border-amber-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded bg-amber-500 text-white flex items-center justify-center text-xs font-bold">
                    !
                  </div>
                  <h3 className="text-sm font-bold text-amber-950">
                    New Reservation Requests Awaiting Clearance ({pendingRequests.length})
                  </h3>
                </div>
                <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                  Action Required
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-stone-50/80 border-b border-stone-200 text-stone-500 uppercase tracking-wider text-[10px] font-bold">
                      <th className="py-2.5 px-4 w-36">Booking Ref</th>
                      <th className="py-2.5 px-4">Requested Vehicle</th>
                      <th className="py-2.5 px-4">Customer Contact</th>
                      <th className="py-2.5 px-4">Requested Dates</th>
                      <th className="py-2.5 px-4">Total Amount</th>
                      <th className="py-2.5 px-4 text-right min-w-[160px]">Immediate Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {pendingRequests.map((b) => {
                      const car = b.matchedCarId ? carMap.get(b.matchedCarId) : null
                      const cName = getCustomerFullName(b)
                      const cPhone = b.customer?.phone || ""
                      const { webUrl } = getWhatsAppUrls(
                        cPhone,
                        `Hello ${cName}, regarding your Pit Stop Car Hire reservation ${b.id}...`
                      )

                      return (
                        <tr key={b.id} className="hover:bg-amber-50/30 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            {onViewBookingDetails ? (
                              <button
                                type="button"
                                onClick={() => onViewBookingDetails(b)}
                                className="hover:text-orange-600 underline decoration-stone-300 hover:decoration-orange-500 transition text-left"
                                title="View booking details"
                              >
                                {b.id} ↗
                              </button>
                            ) : (
                              b.id
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-stone-900">
                              {car ? car.name : "Vehicle Requested"}
                            </div>
                            {car?.plateNumber && (
                              <div className="text-[10px] font-mono text-stone-500">
                                {car.plateNumber}
                              </div>
                            )}
                            {b.deliveryType === "custom" && (
                              <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                  <LocationIcon size={10} className="text-amber-700" />
                                  <span>{b.deliveryLocationCustom || "Custom Delivery"}</span>
                                </span>
                                {b.deliveryCoordinates && (
                                  <a
                                    href={`https://www.google.com/maps?q=${b.deliveryCoordinates.lat},${b.deliveryCoordinates.lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-600 hover:text-blue-800 underline"
                                    title="Open GPS Location in Google Maps"
                                  >
                                    <span>📍 {b.deliveryCoordinates.lat.toFixed(4)}, {b.deliveryCoordinates.lng.toFixed(4)} ↗</span>
                                  </a>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-stone-900">{cName}</div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="font-mono text-stone-500 text-[11px]">
                                {cPhone || "—"}
                              </span>
                              {cPhone && (
                                <a
                                  href={webUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200/80"
                                >
                                  <PhoneIcon size={9} />
                                  <span>WhatsApp</span>
                                </a>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-stone-700">
                            {b.pickupDate} → {b.returnDate}
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            €{b.totalAmount}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onApprove(b.id)}
                                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 transition shadow-2xs"
                              >
                                <CheckIcon size={12} />
                                <span>Accept</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDecline(b.id)}
                                className="h-8 px-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold transition"
                              >
                                Decline
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Section 2: Approved / Ready for Pickup */}
          {pendingPickups.length > 0 && (
            <div className="bg-white border border-blue-200 rounded-xl overflow-hidden shadow-xs">
              <div className="p-4 bg-blue-50/70 border-b border-blue-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded bg-blue-600 text-white flex items-center justify-center text-xs font-bold">
                    <KeyIcon size={13} />
                  </div>
                  <h3 className="text-sm font-bold text-blue-950">
                    Ready For Key Handover ({pendingPickups.length})
                  </h3>
                </div>
                <span className="text-[11px] font-bold text-blue-800 uppercase tracking-wider">
                  Customer Arriving
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-stone-50/80 border-b border-stone-200 text-stone-500 uppercase tracking-wider text-[10px] font-bold">
                      <th className="py-2.5 px-4 w-36">Booking Ref</th>
                      <th className="py-2.5 px-4">Allocated Car</th>
                      <th className="py-2.5 px-4">Driver Name</th>
                      <th className="py-2.5 px-4">Pickup Date</th>
                      <th className="py-2.5 px-4">Total</th>
                      <th className="py-2.5 px-4 text-right min-w-[140px]">Key Dispatch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {pendingPickups.map((b) => {
                      const car = b.matchedCarId ? carMap.get(b.matchedCarId) : null
                      const cName = getCustomerFullName(b)
                      const cPhone = b.customer?.phone || ""
                      return (
                        <tr key={b.id} className="hover:bg-blue-50/30 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            {onViewBookingDetails ? (
                              <button
                                type="button"
                                onClick={() => onViewBookingDetails(b)}
                                className="hover:text-orange-600 underline decoration-stone-300 hover:decoration-orange-500 transition text-left"
                                title="View booking details"
                              >
                                {b.id} ↗
                              </button>
                            ) : (
                              b.id
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-stone-900">
                              {car ? car.name : "Vehicle"}
                            </div>
                            {car?.plateNumber && (
                              <div className="text-[10px] font-mono text-stone-500">
                                {car.plateNumber}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-stone-900">{cName}</div>
                            <div className="text-[11px] font-mono text-stone-500">
                              {cPhone || "—"}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-stone-700">{b.pickupDate}</td>
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            €{b.totalAmount}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenGiveKeys(b)}
                              className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1 transition shadow-2xs"
                            >
                              <KeyIcon size={12} />
                              <span>Give Keys</span>
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Section 3: Active Rentals / Returns Inspection */}
          {pendingReturns.length > 0 && (
            <div className="bg-white border border-stone-200 rounded-xl overflow-hidden shadow-xs">
              <div className="p-4 bg-stone-50/70 border-b border-stone-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded bg-stone-800 text-white flex items-center justify-center text-xs font-bold">
                    <CheckIcon size={13} />
                  </div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Active Rentals & Due Returns ({pendingReturns.length})
                  </h3>
                </div>
                <span className="text-[11px] font-bold text-stone-600 uppercase tracking-wider">
                  Audit Checkpoint
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-stone-50/80 border-b border-stone-200 text-stone-500 uppercase tracking-wider text-[10px] font-bold">
                      <th className="py-2.5 px-4 w-36">Booking Ref</th>
                      <th className="py-2.5 px-4">Vehicle On Road</th>
                      <th className="py-2.5 px-4">Renting Driver</th>
                      <th className="py-2.5 px-4">Return Schedule</th>
                      <th className="py-2.5 px-4">Total</th>
                      <th className="py-2.5 px-4 text-right min-w-[140px]">Audit Check-In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {pendingReturns.map((b) => {
                      const car = b.matchedCarId ? carMap.get(b.matchedCarId) : null
                      const cName = getCustomerFullName(b)
                      const cPhone = b.customer?.phone || ""
                      return (
                        <tr key={b.id} className="hover:bg-stone-50/70 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            {onViewBookingDetails ? (
                              <button
                                type="button"
                                onClick={() => onViewBookingDetails(b)}
                                className="hover:text-orange-600 underline decoration-stone-300 hover:decoration-orange-500 transition text-left"
                                title="View booking details"
                              >
                                {b.id} ↗
                              </button>
                            ) : (
                              b.id
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-stone-900">
                              {car ? car.name : "Vehicle"}
                            </div>
                            {car?.plateNumber && (
                              <div className="text-[10px] font-mono text-stone-500">
                                {car.plateNumber}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-stone-900">{cName}</div>
                            <div className="text-[11px] font-mono text-stone-500">
                              {cPhone || "—"}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-stone-700">{b.returnDate}</td>
                          <td className="py-3 px-4 font-mono font-bold text-stone-900">
                            €{b.totalAmount}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenReturn(b)}
                              className="h-8 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center gap-1 transition shadow-2xs"
                            >
                              <CheckIcon size={12} />
                              <span>Inspect Return</span>
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
