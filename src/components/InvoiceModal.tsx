import React from "react"
import type { BookingRecord, Car } from "../types"
import {
  PrinterIcon,
  DownloadIcon,
  PhoneIcon,
  MailIcon,
  CheckIcon,
  LocationIcon,
  ClockIcon,
  TagIcon,
  LockIcon,
} from "./Icons"
import {
  downloadBookingInvoicePng,
  downloadBookingInvoicePdf,
  getBookingInvoiceState,
  type InvoiceSettings,
} from "../utils/invoiceGenerator"
import { openWhatsAppDirect } from "../utils/whatsapp"
import PitStopLogo from "./PitStopLogo"

interface InvoiceModalProps {
  booking: BookingRecord | null
  car?: Car
  settings?: InvoiceSettings
  onClose: () => void
}

export default function InvoiceModal({
  booking,
  car,
  settings,
  onClose,
}: InvoiceModalProps) {
  if (!booking) return null

  const invoiceState = getBookingInvoiceState(booking)
  const isCancelled = invoiceState === "cancelled"
  const isHidden = invoiceState === "hidden"
  const isReleased = invoiceState === "released"

  const hubAddress =
    settings?.hub_address ||
    car?.garageAddress ||
    car?.garageName ||
    "36 Triq Il-Kbira, Mgarr, Malta"
  const contactPhone = settings?.contact_phone || "+356 9982 7192"
  const contactEmail = settings?.contact_email || "pitstopcarhire@gmail.com"
  const adminName = settings?.admin_name || "Pit Stop Operations Director"

  const customerName =
    (booking.customer as any).name ||
    `${booking.customer.firstName || ""} ${booking.customer.lastName || ""}`.trim() ||
    "Verified Client"
  const customerLicense =
    booking.driver?.licenseNumber ||
    (booking.customer as any).licenseNumber ||
    "Verified at Counter"

  // Pricing components
  const dailyRate = car?.pricePerDay || 55
  const quotedTotalAmount = Number(booking.totalAmount) || 0
  const isExtensionApproved =
    booking.extensionStatus === "Approved" && Boolean(booking.extensionQuote)
  const extensionAmount = isExtensionApproved
    ? Number(
        booking.extensionQuote?.totalQuotedAmount ||
          (booking.extensionQuote as any)?.quotedPrice ||
          (booking.extensionQuote as any)?.rateAmount ||
          0,
      )
    : 0

  const deliveryFee = Number(booking.deliveryFee) || 0
  const returnFee = Number(booking.returnFee) || 0
  const optionalServicesCost = Number(booking.optionalServicesCost) || 0
  const depositAmount = Number(
    booking.securityDeposit ?? car?.securityDeposit ?? 700,
  )

  // Damage details from return inspection
  const damageFee = Number(booking.checklistIn?.damageFee) || 0
  const hasDamage = Boolean(booking.checklistIn?.damageFound || damageFee > 0)
  const damageSeverity = booking.checklistIn?.damageSeverity || "Damage"
  const damageLocation = booking.checklistIn?.damageLocation || "Exterior"
  const damageNotes = booking.checklistIn?.damageNotes || ""

  const baseRentalSubtotal = Math.max(
    0,
    quotedTotalAmount -
      extensionAmount -
      damageFee -
      deliveryFee -
      returnFee -
      optionalServicesCost,
  )
  const settledTotal = isCancelled ? 0 : quotedTotalAmount

  const odometerOutLabel =
    booking.odometerOut != null
      ? `${booking.odometerOut.toLocaleString()} km`
      : isCancelled
        ? "Not Dispatched"
        : "Recorded at Handover"
  const fuelOutLabel = booking.fuelLevelOut || (isCancelled ? "N/A" : "Full (100%)")
  const odometerInLabel =
    booking.odometerIn != null
      ? `${booking.odometerIn.toLocaleString()} km`
      : isCancelled
        ? "Not Returned"
        : "Audited at Return"
  const fuelInLabel =
    booking.fuelLevelIn ||
    booking.checklistIn?.fuelLevelIn ||
    (isCancelled ? "N/A" : "Full (100%)")

  const handlePrint = () => {
    window.print()
  }

  const handleDownloadPng = async () => {
    try {
      await downloadBookingInvoicePng(booking, car, settings)
    } catch (err) {
      console.error("Failed to generate invoice PNG", err)
      alert("Failed to generate invoice image. Please use Print / Save as PDF.")
    }
  }

  const handleDownloadPdf = async () => {
    try {
      await downloadBookingInvoicePdf(booking, car, settings)
    } catch (err) {
      console.error("Failed to generate invoice PDF", err)
      alert("Failed to generate invoice PDF. Please try Print / Save as PDF.")
    }
  }

  const handleSendWhatsApp = () => {
    const statusLine = isCancelled
      ? "Status: CANCELLED / DECLINED (No Charge Applied)"
      : hasDamage
        ? `Status: COMPLETED & AUDITED (Includes €${damageFee.toFixed(2)} Damage Assessment)`
        : "Status: COMPLETED, PAID & AUDITED"
    const text = `*PIT STOP CAR HIRE - ${isCancelled ? "CANCELLATION NOTICE" : "OFFICIAL TRIP INVOICE"}*\nRef #${booking.id}\nClient: ${customerName}\nVehicle: ${car?.brand || ""} ${car?.model || "Fleet Vehicle"} (${car?.plateNumber || "Malta Fleet"})\nDuration: ${booking.pickupDate} to ${booking.returnDate}\nTotal Charged: €${settledTotal.toFixed(2)}\n${statusLine}\n\nPit Stop Car Hire (Mgarr, Malta)`
    openWhatsAppDirect(booking.customer.phone, text)
  }

  const handleSendEmail = () => {
    const subject = encodeURIComponent(
      isCancelled
        ? `Pit Stop Car Hire - Cancellation Notice #${booking.id}`
        : `Pit Stop Car Hire - Official Trip Invoice #${booking.id}`,
    )
    const body = encodeURIComponent(
      isCancelled
        ? `Hello ${customerName},\n\nThis notice confirms that reservation #${booking.id} was cancelled/declined and no rental charges (€0.00) were billed.\n\nBest regards,\n${adminName}\nPit Stop Car Hire`
        : `Hello ${customerName},\n\nPlease find your official trip receipt and completed rental invoice for reservation #${booking.id}.\n\nVehicle: ${car?.brand || ""} ${car?.model || "Fleet Vehicle"} (${car?.plateNumber || "Malta Fleet"})\nRental Period: ${booking.pickupDate} to ${booking.returnDate}\n${hasDamage ? `Return Damage Assessment: €${damageFee.toFixed(2)} (${damageSeverity} - ${damageLocation})\n` : ""}Total Amount Settled: €${settledTotal.toFixed(2)}\nReturn Status: Inspected & Finalized\n\nThank you for driving with Pit Stop Car Hire.\n\nBest regards,\n${adminName}`,
    )
    window.location.href = `mailto:${booking.customer.email}?subject=${subject}&body=${body}`
  }

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto animate-fade-in print:p-0 print:bg-white print:static"
      onClick={onClose}
    >
      <div
        className="bg-white text-stone-900 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden border border-stone-200 flex flex-col max-h-[92vh] print:max-h-none print:shadow-none print:border-none print:rounded-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Control Bar (Hidden on Print) */}
        <div className="p-3 sm:px-6 sm:py-3.5 bg-stone-900 text-white flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 print:hidden">
          <div className="flex items-center gap-2">
            <PitStopLogo size="sm" showText={false} variant="badge" />
            <div>
              <span className="font-heading font-black text-xs sm:text-sm tracking-wide uppercase">
                {isCancelled
                  ? "Cancellation Notice"
                  : isHidden
                    ? "Invoice Status"
                    : "Official Trip Invoice"}
              </span>
              <span className="ml-2 font-mono text-[10px] text-stone-400">
                #{booking.id}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {!isHidden && (
              <>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="px-2.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  title="Print or Save as PDF"
                >
                  <PrinterIcon size={14} />
                  <span className="hidden sm:inline">Print / PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="px-2.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  title="Download high-resolution PNG image"
                >
                  <DownloadIcon size={14} />
                  <span className="hidden sm:inline">Download PNG</span>
                </button>
              </>
            )}

            {booking.customer.phone && !isHidden && (
              <button
                type="button"
                onClick={handleSendWhatsApp}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title="Send summary via WhatsApp"
              >
                <PhoneIcon size={13} />
                <span className="hidden md:inline">WhatsApp</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white flex items-center justify-center text-sm font-bold transition cursor-pointer ml-1"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Hidden / Pending Final Audit Guard */}
        {isHidden ? (
          <div className="p-8 sm:p-12 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <LockIcon size={26} />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <span className="inline-block px-3 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-mono font-bold uppercase tracking-wider">
                {booking.status}
              </span>
              <h3 className="text-lg font-extrabold text-stone-900 font-heading">
                Invoice Pending Return &amp; Final Inspection
              </h3>
              <p className="text-xs text-stone-500 leading-relaxed">
                Final invoices are issued only after the vehicle is returned,
                keys are handed back to the admin, and the post-trip vehicle
                inspection is completed.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-stone-900 hover:bg-black text-white text-xs font-bold transition cursor-pointer"
            >
              Close
            </button>
          </div>
        ) : (
          <>
            {/* Scrollable Printable Invoice Document Body */}
            <div className="p-4 sm:p-8 overflow-y-auto space-y-6 print:p-8 print:overflow-visible">
              {/* Cancellation Notice Banner */}
              {isCancelled && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-1">
                  <div className="font-extrabold text-sm flex items-center gap-2 text-rose-700">
                    <span>✕ Reservation Cancelled / Declined</span>
                  </div>
                  <p className="text-rose-700 leading-relaxed">
                    This booking request was cancelled or declined before
                    vehicle dispatch. No rental fees or security deposits were
                    collected or settled (€0.00 charged).
                  </p>
                </div>
              )}

              {/* Header row: Brand & Invoice Meta */}
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pb-6 border-b border-stone-200">
                <div>
                  <div className="flex items-center gap-2">
                    <PitStopLogo size="lg" showText={false} variant="badge" />
                    <div>
                      <h1 className="font-heading font-black text-xl tracking-tight text-stone-950">
                        PIT STOP CAR HIRE
                      </h1>
                      <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500">
                        Executive Fleet Management &amp; Dispatch
                      </p>
                    </div>
                  </div>
                  <div className="text-xs text-stone-500 mt-3 space-y-0.5 font-sans leading-relaxed">
                    <p className="flex items-center gap-1">
                      <LocationIcon size={12} className="text-[#F97316] shrink-0" />
                      <span>{hubAddress}</span>
                    </p>
                    <p>
                      Tel: {contactPhone} • Email: {contactEmail}
                    </p>
                    <p className="text-[10px] font-mono text-stone-400">
                      Tax / Commercial Registry: MT-MGARR-PS-99827
                    </p>
                  </div>
                </div>

                <div className="sm:text-right flex flex-col sm:items-end">
                  {isCancelled ? (
                    <span className="inline-block px-3 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-mono font-bold tracking-wider uppercase mb-1.5">
                      ✕ CANCELLED • NO CHARGE
                    </span>
                  ) : hasDamage ? (
                    <span className="inline-block px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-xs font-mono font-bold tracking-wider uppercase mb-1.5">
                      ● AUDITED • DAMAGE BILLED
                    </span>
                  ) : (
                    <span className="inline-block px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-mono font-bold tracking-wider uppercase mb-1.5">
                      ● PAID &amp; SETTLED
                    </span>
                  )}

                  <div className="font-mono text-xs text-stone-500 space-y-0.5">
                    <p>
                      <strong className="text-stone-800">Document:</strong>{" "}
                      {isCancelled ? `VOID-${booking.id}` : `INV-${booking.id}`}
                    </p>
                    <p>
                      <strong className="text-stone-800">Booking Ref:</strong>{" "}
                      {booking.id}
                    </p>
                    <p>
                      <strong className="text-stone-800">Date Issued:</strong>{" "}
                      {new Date(
                        booking.createdAt || Date.now(),
                      ).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </p>
                    <p>
                      <strong className="text-stone-800">Type:</strong>{" "}
                      {booking.notes?.includes("WALK-IN") ||
                      booking.notes?.includes("Walk-In")
                        ? "Counter Walk-In Dispatch"
                        : "Direct Web Reservation"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Customer & Vehicle Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-6 border-b border-stone-200 text-xs">
                {/* Client Info */}
                <div className="bg-stone-50 rounded-xl p-4 border border-stone-200/80 space-y-1.5">
                  <span className="text-[10px] font-mono font-bold text-stone-400 uppercase tracking-wider block">
                    {isCancelled
                      ? "Applicant Details (Voided)"
                      : "Billed To (Client & Verified Driver)"}
                  </span>
                  <p className="font-bold text-stone-900 text-sm">
                    {customerName}
                  </p>
                  <p className="text-stone-600 font-mono">
                    Phone: {booking.customer.phone || "On File"}
                  </p>
                  <p className="text-stone-600">
                    Email:{" "}
                    {booking.customer.email || "guest@pitstopcarhire.com"}
                  </p>
                  <p className="text-stone-500 text-[11px] pt-1 border-t border-stone-200/60">
                    Driver License:{" "}
                    <span className="font-mono font-bold text-stone-800">
                      {customerLicense}
                    </span>
                  </p>
                </div>

                {/* Vehicle & Hub Specs */}
                <div className="bg-stone-50 rounded-xl p-4 border border-stone-200/80 space-y-1.5">
                  <span className="text-[10px] font-mono font-bold text-stone-400 uppercase tracking-wider block">
                    {isCancelled
                      ? "Requested Fleet Vehicle"
                      : "Mated Fleet Vehicle & Staging"}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-stone-900 text-sm">
                      {car?.name ||
                        `${car?.brand || "Fleet"} ${car?.model || booking.requestedCategory || "Vehicle"}`}{" "}
                      {car?.year ? `(${car.year})` : ""}
                    </span>
                    <span className="px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-stone-200 text-stone-800">
                      {car?.type || booking.requestedCategory || "Standard"}
                    </span>
                  </div>
                  <p className="text-stone-700 font-mono font-bold">
                    Plate: {car?.plateNumber || booking.carPlateNumber || "Pending"}
                  </p>
                  <p className="text-stone-600">
                    Handoff Hub: {car?.garageName || hubAddress}
                    {car?.garageBay ? ` (${car.garageBay})` : ""}
                  </p>
                  <p className="text-stone-500 text-[11px] pt-1 border-t border-stone-200/60">
                    Policy Coverage:{" "}
                    {car?.insurancePolicy || "Comprehensive Fleet Insurance"}
                  </p>
                </div>
              </div>

              {/* Trip Timeline & Inspection Telemetry */}
              <div
                className={`rounded-xl p-4 border text-xs space-y-3 ${
                  isCancelled
                    ? "bg-stone-50 border-stone-200"
                    : "bg-orange-50/50 border-orange-100"
                }`}
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="font-mono font-bold text-stone-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <ClockIcon size={14} className="text-[#F97316]" />
                    {isCancelled
                      ? "Requested Schedule (Cancelled)"
                      : "Trip Itinerary & Audit Return Verification"}
                  </span>
                  {isCancelled ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                      Cancelled — Never Dispatched
                    </span>
                  ) : hasDamage ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                      Return Audited • Damage Reported
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      Return Audit Cleared
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-stone-700">
                  <div className="space-y-1">
                    <p className="text-[10px] text-stone-500 uppercase font-mono font-bold">
                      {isCancelled
                        ? "Scheduled Departure"
                        : "Departure & Key Release"}
                    </p>
                    <p className="font-bold text-stone-900">
                      {booking.pickupDate}
                    </p>
                    <p className="text-[11px] text-stone-500 font-mono">
                      Odometer Out: {odometerOutLabel} • Fuel: {fuelOutLabel}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="text-[10px] text-stone-500 uppercase font-mono font-bold">
                      {isCancelled
                        ? "Scheduled Return"
                        : "Final Return & Key Check-in"}
                    </p>
                    <p className="font-bold text-stone-900">
                      {booking.returnDate}
                    </p>
                    <p className="text-[11px] text-stone-500 font-mono">
                      Odometer In: {odometerInLabel} • Fuel: {fuelInLabel}
                    </p>
                  </div>
                </div>

                {!isCancelled && isExtensionApproved && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-bold">
                      <CheckIcon
                        size={14}
                        className="text-emerald-600 shrink-0"
                      />
                      Trip Extension Approved (+
                      {booking.extensionQuote?.durationValue ?? 1}{" "}
                      {booking.extensionQuote?.durationUnit ?? "days"})
                    </span>
                    <span className="font-mono font-bold text-emerald-700">
                      +€{extensionAmount.toFixed(2)} added
                    </span>
                  </div>
                )}

                {!isCancelled && hasDamage && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="flex items-center gap-1.5 font-bold text-rose-700">
                        <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                        Return Damage Reported: {damageSeverity} (
                        {damageLocation})
                      </span>
                      {damageNotes && (
                        <p className="text-[11px] text-rose-700 font-medium">
                          {damageNotes}
                        </p>
                      )}
                    </div>
                    {damageFee > 0 && (
                      <span className="font-mono font-bold text-rose-700 shrink-0">
                        +€{damageFee.toFixed(2)} billed
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Financial Breakdown Table */}
              <div>
                <h4 className="font-mono font-bold text-xs uppercase tracking-wider text-stone-500 mb-2">
                  Itemized Rental Charges &amp; Settlements
                </h4>
                <div className="rounded-xl border border-stone-200 overflow-hidden text-xs">
                  <table className="w-full text-left">
                    <thead className="bg-stone-100 text-stone-700 font-mono uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-4 font-bold">Description</th>
                        <th className="py-2.5 px-4 font-bold text-center">
                          Unit Rate
                        </th>
                        <th className="py-2.5 px-4 font-bold text-right">
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      <tr>
                        <td className="py-3 px-4">
                          <p className="font-bold text-stone-900">
                            Primary Vehicle Rental Reservation
                          </p>
                          <p className="text-[11px] text-stone-500">
                            {car?.name ||
                              `${car?.brand || "Fleet"} ${car?.model || "Car"}`}{" "}
                            •{" "}
                            {isCancelled
                              ? "Cancelled prior to dispatch"
                              : "Booked rental duration (incl. VAT)"}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-center font-mono text-stone-600">
                          €{dailyRate}/day
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-bold ${
                            isCancelled
                              ? "text-stone-400 line-through"
                              : "text-stone-900"
                          }`}
                        >
                          €{baseRentalSubtotal.toFixed(2)}
                        </td>
                      </tr>

                      {!isCancelled && deliveryFee > 0 && (
                        <tr>
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-stone-800">
                              Custom Delivery Location Fee
                            </p>
                            {booking.deliveryLocationCustom && (
                              <p className="text-[11px] text-stone-500">
                                {booking.deliveryLocationCustom}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-stone-500">
                            Delivery
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-stone-800">
                            +€{deliveryFee.toFixed(2)}
                          </td>
                        </tr>
                      )}

                      {!isCancelled && returnFee > 0 && (
                        <tr>
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-stone-800">
                              Custom Return Location Fee
                            </p>
                            {booking.returnLocationCustom && (
                              <p className="text-[11px] text-stone-500">
                                {booking.returnLocationCustom}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-stone-500">
                            Return
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-stone-800">
                            +€{returnFee.toFixed(2)}
                          </td>
                        </tr>
                      )}

                      {!isCancelled && optionalServicesCost > 0 && (
                        <tr>
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-stone-800">
                              Optional Add-On Services
                            </p>
                            {Array.isArray(booking.optionalServices) &&
                              booking.optionalServices.length > 0 && (
                                <p className="text-[11px] text-stone-500">
                                  {booking.optionalServices.join(", ")}
                                </p>
                              )}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-stone-500">
                            Add-Ons
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-stone-800">
                            +€{optionalServicesCost.toFixed(2)}
                          </td>
                        </tr>
                      )}

                      {!isCancelled && isExtensionApproved && (
                        <tr className="bg-emerald-50/30">
                          <td className="py-3 px-4">
                            <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                              <CheckIcon
                                size={12}
                                className="text-emerald-600"
                              />
                              Manager-Quoted Extension (+
                              {booking.extensionQuote?.durationValue ?? 1}{" "}
                              {booking.extensionQuote?.durationUnit ?? "days"})
                            </p>
                            <p className="text-[11px] text-emerald-700">
                              Authorized extension to {booking.returnDate}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-stone-600">
                            Flat Quote
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-800">
                            +€{extensionAmount.toFixed(2)}
                          </td>
                        </tr>
                      )}

                      {!isCancelled && booking.promoCode && (
                        <tr className="bg-emerald-50/20">
                          <td className="py-3 px-4">
                            <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                              <TagIcon size={12} className="text-emerald-600" />
                              Privilege Voucher ({booking.promoCode})
                            </p>
                            <p className="text-[11px] text-emerald-700">
                              Promotional discount applied to rental base
                            </p>
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-emerald-700 font-bold">
                            Privilege
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                            Applied
                          </td>
                        </tr>
                      )}

                      {!isCancelled && (
                        <tr>
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-stone-800">
                              Collision Damage Waiver &amp; Roadside Protection
                            </p>
                            <p className="text-[11px] text-stone-500">
                              Full comprehensive commercial insurance
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-stone-500">
                            Standard
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-stone-600">
                            €0.00 (Included)
                          </td>
                        </tr>
                      )}

                      {/* Vehicle Damage Assessment line item when damage is recorded */}
                      {!isCancelled && hasDamage && (
                        <tr className="bg-rose-50/70 border-t border-rose-200">
                          <td className="py-2.5 px-4">
                            <p className="font-bold text-rose-900 flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-rose-600 inline-block" />
                              Vehicle Damage Assessment &amp; Repair
                            </p>
                            <p className="text-[11px] text-rose-700">
                              [{damageSeverity}] {damageLocation}
                              {damageNotes ? ` • ${damageNotes}` : ""}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-rose-800 text-xs font-semibold">
                            Return Audit
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-rose-700">
                            +€{damageFee.toFixed(2)}
                          </td>
                        </tr>
                      )}

                      <tr>
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-stone-800">
                            Refundable Security Deposit
                          </p>
                          <p
                            className={`text-[11px] ${
                              isCancelled
                                ? "text-stone-500"
                                : "text-emerald-700"
                            }`}
                          >
                            {isCancelled
                              ? "Not collected — booking cancelled"
                              : "Returned after vehicle audit clearance"}
                          </p>
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono text-stone-500">
                          €{depositAmount.toFixed(2)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-bold ${
                            isCancelled
                              ? "text-stone-500"
                              : "text-emerald-700"
                          }`}
                        >
                          {isCancelled ? "Voided (€0.00)" : "Released (€0.00 net)"}
                        </td>
                      </tr>
                    </tbody>
                    <tfoot className="bg-stone-50/80 border-t border-stone-200">
                      <tr>
                        <td
                          colSpan={2}
                          className="py-3.5 px-4 text-right font-bold text-stone-700 text-sm font-heading"
                        >
                          {isCancelled
                            ? "TOTAL AMOUNT CHARGED:"
                            : "TOTAL SETTLED AMOUNT PAID:"}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono font-black text-xl ${
                            isCancelled ? "text-rose-700" : "text-[#F97316]"
                          }`}
                        >
                          €{settledTotal.toFixed(2)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Official Sign-off & Stamp */}
              <div className="pt-4 border-t border-stone-200 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-stone-500">
                <div className="space-y-0.5 text-center sm:text-left">
                  <p className="font-bold text-stone-800">
                    {isCancelled
                      ? `Processed By: ${adminName}`
                      : `Audited & Authorized By: ${adminName}`}
                  </p>
                  <p className="text-[11px]">
                    {isCancelled
                      ? "Pit Stop Central Garage (36 Triq Il-Kbira, Mgarr) • Reservation Cancelled"
                      : "Pit Stop Central Garage (36 Triq Il-Kbira, Mgarr) • Vehicle Keys Returned & Checked"}
                  </p>
                </div>

                {isCancelled ? (
                  <div className="border-2 border-rose-600/40 rounded-xl px-4 py-2 text-center text-rose-700 font-mono font-black tracking-widest uppercase text-xs rotate-[-2deg] bg-rose-50/70">
                    ✕ CANCELLED · €0.00 CHARGED
                  </div>
                ) : (
                  <div className="border-2 border-emerald-600/40 rounded-xl px-4 py-2 text-center text-emerald-800 font-mono font-black tracking-widest uppercase text-xs rotate-[-2deg] bg-emerald-50/50">
                    ✓ OFFICIAL RECEIPT · PAID
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer Controls (Hidden on Print) */}
            <div className="p-3 sm:px-6 bg-stone-100 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <p className="text-[11px] text-stone-500 font-mono">
                Generated directly from Pit Stop Car Hire Dispatch Database
              </p>

              <div className="flex items-center gap-2">
                {!isCancelled && (
                  <button
                    type="button"
                    onClick={handleSendEmail}
                    className="px-3 py-1.5 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <MailIcon size={13} />
                    <span>Email Receipt</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="px-3.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  title="Download high-resolution image format"
                >
                  <DownloadIcon size={14} />
                  <span>Download PNG</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="px-3.5 py-1.5 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  title="Download printable official A4 PDF document"
                >
                  <DownloadIcon size={14} />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-1.5 rounded-lg bg-stone-900 hover:bg-black text-white text-xs font-bold transition cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
