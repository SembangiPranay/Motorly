import { jsPDF } from "jspdf"
import type { BookingRecord, Car, ConditionPin } from "../types"

export interface InvoiceSettings {
  company_name?: string
  hub_address?: string
  contact_phone?: string
  contact_email?: string
  admin_name?: string
  invoice_footer_note?: string
}

export type BookingInvoiceState = "cancelled" | "hidden" | "released"

export function getBookingInvoiceState(booking: BookingRecord): BookingInvoiceState {
  if (booking.status === "Cancelled") {
    return "cancelled"
  }
  if (
    booking.status === "Completed" &&
    (booking.inspectionPassed !== false || Boolean(booking.checklistIn))
  ) {
    return "released"
  }
  return "hidden"
}

function loadImageAsync(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null)
      return
    }
    const img = new Image()
    if (!src.startsWith("data:")) {
      img.crossOrigin = "anonymous"
    }
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/**
 * Composites any signature PNG/JPG/WebP onto a guaranteed opaque white background
 * so transparent canvas strokes never flatten into a solid black rectangle in PDF/JPEG output.
 */
async function flattenSignatureToWhitePng(
  sigDataUrl: string,
  targetW = 560,
  targetH = 160,
): Promise<string | null> {
  if (!sigDataUrl || !sigDataUrl.startsWith("data:image")) return null
  const img = await loadImageAsync(sigDataUrl)
  if (!img || !img.naturalWidth || !img.naturalHeight) return null

  const canvas = document.createElement("canvas")
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext("2d")
  if (!ctx) return null

  // Pure white paper background
  ctx.fillStyle = "#FFFFFF"
  ctx.fillRect(0, 0, targetW, targetH)

  // Fit signature cleanly inside padding
  const pad = 12
  const availW = targetW - pad * 2
  const availH = targetH - pad * 2
  const scale = Math.min(availW / img.naturalWidth, availH / img.naturalHeight)
  const drawW = img.naturalWidth * scale
  const drawH = img.naturalHeight * scale
  const dx = pad + (availW - drawW) / 2
  const dy = pad + (availH - drawH) / 2

  ctx.drawImage(img, dx, dy, drawW, drawH)
  return canvas.toDataURL("image/png")
}

/**
 * Renders the crisp 5-View Vehicle Inspection Schematic (Front, Passenger, Rear, Driver, Top Aerial)
 * with numbered pre-handover pins (orange) and return damage pins (rose/red) onto a white PNG canvas.
 */
function render5ViewSchematicDataUrl(pins: ConditionPin[] = []): string {
  const w = 960
  const h = 620
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d")
  if (!ctx) return ""

  ctx.fillStyle = "#FFFFFF"
  ctx.fillRect(0, 0, w, h)

  const drawBox = (x: number, y: number, bw: number, bh: number, title: string) => {
    ctx.fillStyle = "#FAFAFA"
    ctx.strokeStyle = "#E4E4E7"
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(x, y, bw, bh, 12)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = "#52525B"
    ctx.font = "bold 16px -apple-system, BlinkMacSystemFont, sans-serif"
    ctx.fillText(title.toUpperCase(), x + 14, y + 24)
  }

  // Grid boxes: Row 1 (Front, Passenger), Row 2 (Rear, Driver), Row 3 (Top Aerial wide)
  const boxW = 456
  const boxH = 186
  const col1X = 16
  const col2X = 488
  const row1Y = 12
  const row2Y = 212
  const row3Y = 412
  const row3H = 194

  drawBox(col1X, row1Y, boxW, boxH, "1. Front View")
  drawBox(col2X, row1Y, boxW, boxH, "2. Passenger Side")
  drawBox(col1X, row2Y, boxW, boxH, "3. Rear View")
  drawBox(col2X, row2Y, boxW, boxH, "4. Driver Side")
  drawBox(col1X, row3Y, col2X + boxW - col1X, row3H, "5. Top Aerial View (Roof, Bonnet & Boot)")

  // Helper to draw clean monochrome technical vehicle outlines inside each viewport
  const strokeMain = "#18181B"
  const strokeMuted = "#71717A"
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  // 1. FRONT VIEW (inner area: col1X + 108, row1Y + 34, 240 x 142)
  const drawFrontCar = (vx: number, vy: number, vw: number, vh: number) => {
    ctx.save()
    ctx.translate(vx, vy)
    ctx.scale(vw / 200, vh / 150)
    // Windshield
    ctx.fillStyle = "#F4F4F5"
    ctx.strokeStyle = strokeMain
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(46, 62)
    ctx.lineTo(62, 18)
    ctx.lineTo(138, 18)
    ctx.lineTo(154, 62)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Hood & bumper
    ctx.fillStyle = "#FFFFFF"
    ctx.beginPath()
    ctx.moveTo(28, 62)
    ctx.quadraticCurveTo(100, 56, 172, 62)
    ctx.lineTo(186, 86)
    ctx.lineTo(186, 118)
    ctx.lineTo(14, 118)
    ctx.lineTo(14, 86)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Lights
    ctx.fillStyle = "#FEF08A"
    ctx.strokeStyle = "#CA8A04"
    ctx.lineWidth = 1.5
    ctx.fillRect(22, 72, 28, 14)
    ctx.strokeRect(22, 72, 28, 14)
    ctx.fillRect(150, 72, 28, 14)
    ctx.strokeRect(150, 72, 28, 14)

    // Grille & Plate
    ctx.fillStyle = "#E4E4E7"
    ctx.strokeStyle = strokeMuted
    ctx.fillRect(62, 73, 76, 12)
    ctx.strokeRect(62, 73, 76, 12)
    ctx.fillStyle = "#FFFFFF"
    ctx.strokeStyle = strokeMain
    ctx.fillRect(72, 88, 56, 13)
    ctx.strokeRect(72, 88, 56, 13)

    // Tyres
    ctx.fillStyle = "#27272A"
    ctx.fillRect(18, 118, 22, 22)
    ctx.fillRect(160, 118, 22, 22)
    ctx.restore()
  }

  // 2 & 4. SIDE PROFILE (facingLeft = true for Passenger, false for Driver)
  const drawSideCar = (vx: number, vy: number, vw: number, vh: number, facingLeft: boolean) => {
    ctx.save()
    ctx.translate(vx, vy)
    if (!facingLeft) {
      ctx.translate(vw, 0)
      ctx.scale(-vw / 280, vh / 130)
    } else {
      ctx.scale(vw / 280, vh / 130)
    }
    ctx.fillStyle = "#FFFFFF"
    ctx.strokeStyle = strokeMain
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(265, 92)
    ctx.lineTo(245, 92)
    ctx.arc(225, 92, 20, 0, Math.PI, true)
    ctx.lineTo(98, 92)
    ctx.arc(78, 92, 20, 0, Math.PI, true)
    ctx.lineTo(18, 92)
    ctx.quadraticCurveTo(8, 86, 10, 70)
    ctx.lineTo(36, 58)
    ctx.lineTo(80, 52)
    ctx.lineTo(125, 22)
    ctx.lineTo(205, 22)
    ctx.lineTo(248, 44)
    ctx.lineTo(268, 56)
    ctx.lineTo(272, 86)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Windows
    ctx.fillStyle = "#F4F4F5"
    ctx.strokeStyle = strokeMuted
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(90, 50)
    ctx.lineTo(128, 27)
    ctx.lineTo(165, 27)
    ctx.lineTo(165, 50)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(172, 27)
    ctx.lineTo(202, 27)
    ctx.lineTo(235, 45)
    ctx.lineTo(238, 50)
    ctx.lineTo(172, 50)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Door seam
    ctx.beginPath()
    ctx.moveTo(168, 27)
    ctx.lineTo(168, 88)
    ctx.stroke()

    // Wheels
    for (const wx of [78, 225]) {
      ctx.fillStyle = "#27272A"
      ctx.beginPath()
      ctx.arc(wx, 92, 20, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = "#E4E4E7"
      ctx.beginPath()
      ctx.arc(wx, 92, 11, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  // 3. REAR VIEW
  const drawRearCar = (vx: number, vy: number, vw: number, vh: number) => {
    ctx.save()
    ctx.translate(vx, vy)
    ctx.scale(vw / 200, vh / 150)
    ctx.fillStyle = "#F4F4F5"
    ctx.strokeStyle = strokeMain
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(48, 60)
    ctx.lineTo(64, 22)
    ctx.lineTo(136, 22)
    ctx.lineTo(152, 60)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = "#FFFFFF"
    ctx.beginPath()
    ctx.moveTo(26, 60)
    ctx.lineTo(174, 60)
    ctx.lineTo(186, 84)
    ctx.lineTo(186, 118)
    ctx.lineTo(14, 118)
    ctx.lineTo(14, 84)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Tail lamps
    ctx.fillStyle = "#EF4444"
    ctx.strokeStyle = "#DC2626"
    ctx.lineWidth = 1.5
    ctx.fillRect(20, 68, 26, 18)
    ctx.fillRect(154, 68, 26, 18)

    // Plate
    ctx.fillStyle = "#FFFFFF"
    ctx.strokeStyle = strokeMain
    ctx.fillRect(72, 78, 56, 15)
    ctx.strokeRect(72, 78, 56, 15)

    // Tyres
    ctx.fillStyle = "#27272A"
    ctx.fillRect(18, 118, 22, 22)
    ctx.fillRect(160, 118, 22, 22)
    ctx.restore()
  }

  // 5. TOP AERIAL VIEW
  const drawAerialCar = (vx: number, vy: number, vw: number, vh: number) => {
    ctx.save()
    ctx.translate(vx, vy)
    ctx.scale(vw / 320, vh / 130)
    ctx.fillStyle = "#FFFFFF"
    ctx.strokeStyle = strokeMain
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.roundRect(18, 30, 284, 70, 22)
    ctx.fill()
    ctx.stroke()

    // Windscreens & Roof
    ctx.fillStyle = "#F4F4F5"
    ctx.strokeStyle = strokeMuted
    ctx.lineWidth = 1.4
    ctx.fillRect(82, 37, 22, 56)
    ctx.strokeRect(82, 37, 22, 56)
    ctx.fillStyle = "#FAFAFA"
    ctx.fillRect(110, 41, 102, 48)
    ctx.strokeRect(110, 41, 102, 48)
    ctx.fillStyle = "#F4F4F5"
    ctx.fillRect(218, 37, 24, 56)
    ctx.strokeRect(218, 37, 24, 56)

    // Wing mirrors
    ctx.fillStyle = "#52525B"
    ctx.fillRect(88, 20, 12, 8)
    ctx.fillRect(88, 102, 12, 8)
    ctx.restore()
  }

  const viewRects: Record<ConditionPin["view"], { x: number; y: number; w: number; h: number }> = {
    front: { x: col1X + 110, y: row1Y + 34, w: 236, h: 144 },
    passenger: { x: col2X + 42, y: row1Y + 32, w: 372, h: 146 },
    rear: { x: col1X + 110, y: row2Y + 34, w: 236, h: 144 },
    driver: { x: col2X + 42, y: row2Y + 32, w: 372, h: 146 },
    aerial: { x: col1X + 248, y: row3Y + 34, w: 432, h: 152 },
  }

  drawFrontCar(viewRects.front.x, viewRects.front.y, viewRects.front.w, viewRects.front.h)
  drawSideCar(viewRects.passenger.x, viewRects.passenger.y, viewRects.passenger.w, viewRects.passenger.h, true)
  drawRearCar(viewRects.rear.x, viewRects.rear.y, viewRects.rear.w, viewRects.rear.h)
  drawSideCar(viewRects.driver.x, viewRects.driver.y, viewRects.driver.w, viewRects.driver.h, false)
  drawAerialCar(viewRects.aerial.x, viewRects.aerial.y, viewRects.aerial.w, viewRects.aerial.h)

  // Draw numbered inspection pins
  pins.forEach((p, idx) => {
    const r = viewRects[p.view]
    if (!r) return
    const px = r.x + (Math.max(0, Math.min(100, p.x)) / 100) * r.w
    const py = r.y + (Math.max(0, Math.min(100, p.y)) / 100) * r.h
    const isDamage = Boolean(p.damagePhoto || p.damageNote)

    ctx.save()
    ctx.beginPath()
    ctx.arc(px, py, 14, 0, Math.PI * 2)
    ctx.fillStyle = isDamage ? "#E11D48" : "#EA580C"
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = "#FFFFFF"
    ctx.stroke()

    ctx.fillStyle = "#FFFFFF"
    ctx.font = "bold 14px -apple-system, BlinkMacSystemFont, sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(String(idx + 1), px, py + 1)

    if (p.beforePhoto || p.damagePhoto) {
      ctx.beginPath()
      ctx.arc(px + 10, py - 10, 5, 0, Math.PI * 2)
      ctx.fillStyle = isDamage ? "#FBBF24" : "#10B981"
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = "#FFFFFF"
      ctx.stroke()
    }
    ctx.restore()
  })

  return canvas.toDataURL("image/png")
}

function drawF1CarMarkPdf(doc: jsPDF, x: number, y: number) {
  doc.saveGraphicsState()
  doc.setDrawColor(24, 24, 27)
  doc.setFillColor(249, 115, 22)
  doc.setLineWidth(0.45)

  // Sleek orange & ink Pit Stop open-wheel silhouette (scale ~24mm x 8mm)
  doc.line(x, y + 6.5, x + 23, y + 6.5)
  doc.setFillColor(24, 24, 27)
  doc.circle(x + 4.5, y + 5.2, 1.9, "S")
  doc.circle(x + 17.5, y + 5.2, 1.8, "S")
  doc.setFillColor(249, 115, 22)
  doc.circle(x + 4.5, y + 5.2, 0.7, "F")
  doc.circle(x + 17.5, y + 5.2, 0.7, "F")

  doc.setDrawColor(24, 24, 27)
  doc.line(x + 1, y + 2.5, x + 3.2, y + 2.5)
  doc.line(x + 1, y + 2.5, x + 2.2, y + 4.8)
  doc.line(x + 6.5, y + 4.8, x + 15.4, y + 4.8)
  doc.line(x + 6.2, y + 3.4, x + 10.2, y + 2.0)
  doc.line(x + 10.2, y + 2.0, x + 14.5, y + 3.4)
  doc.line(x + 14.5, y + 3.4, x + 22.5, y + 4.8)
  doc.line(x + 19.6, y + 5.2, x + 23, y + 5.0)
  doc.restoreGraphicsState()
}

function getAgreementComputedData(booking: BookingRecord, car?: Car, settings?: InvoiceSettings) {
  const invoiceState = getBookingInvoiceState(booking)
  const isCancelled = invoiceState === "cancelled"
  const isReleased = invoiceState === "released"

  const hubAddress =
    settings?.hub_address || "36 Triq IL-Kbira, Mgarr, Malta"
  const contactPhone = settings?.contact_phone || "99827192 / 99804255"
  const contactEmail = settings?.contact_email || "pitstopcarhire@gmail.com"
  const adminName = settings?.admin_name || "Pit Stop Operations Director"

  const customerName =
    (booking.customer as any)?.name ||
    `${booking.customer?.firstName || ""} ${booking.customer?.lastName || ""}`.trim() ||
    "Client"
  const licenseInfo = booking.driver?.licenseNumber
    ? `${booking.driver.licenseNumber}${booking.driver.licenseState ? ` (${booking.driver.licenseState})` : ""}`
    : (booking.customer as any)?.licenseNumber || "Verified ID"
  const customerPhone = booking.customer?.phone || "N/A"
  const customerEmail = booking.customer?.email || ""

  const carTitle = car ? `${car.name} (${car.type})` : booking.carType || "Fleet Vehicle"
  const carReg = car?.plateNumber || "TBA / Counter"
  const dailyRate = Number(car?.pricePerDay || 55)
  const depositAmount = Number(booking.securityDeposit ?? car?.securityDeposit ?? 700)
  const deliveryFee = Number(booking.deliveryFee) || 0
  const returnFee = Number(booking.returnFee) || 0
  const optionalCost = Number(booking.optionalServicesCost) || 0
  const damageFee = Number(booking.checklistIn?.damageFee) || 0
  const hasDamage = Boolean(booking.checklistIn?.damageFound || damageFee > 0)
  const totalSum = isCancelled ? 0 : Number(booking.totalAmount) || 0
  const optionalServicesList =
    booking.optionalServices && booking.optionalServices.length > 0
      ? booking.optionalServices.join(", ")
      : "None selected"

  const createdLabel = booking.createdAt
    ? booking.createdAt.split(/[T,]/)[0]
    : new Date().toLocaleDateString("en-GB")

  return {
    invoiceState,
    isCancelled,
    isReleased,
    hubAddress,
    contactPhone,
    contactEmail,
    adminName,
    customerName,
    licenseInfo,
    customerPhone,
    customerEmail,
    carTitle,
    carReg,
    dailyRate,
    depositAmount,
    deliveryFee,
    returnFee,
    optionalCost,
    damageFee,
    hasDamage,
    totalSum,
    optionalServicesList,
    createdLabel,
  }
}

const CLAUSES_PAGE_1 = [
  "1)  The vehicle (Car, Van and Scooter) and other rentals (Stroller, Booster and Playpen) shall be used exclusively for the purpose of social domestic and pleasure purposes or business purposes within Malta and Gozo.",
  "2)  The vehicle is in good mechanical condition, and state of repair and must be returned in the same state and condition, wear and tear excepted at the termination of hire.",
  "3)  The Person who is using our rental services must inform Pit Stop Car Hire of any loss of damage/s to, or fault/s in the vehicle or rental. Use of the vehicle or rental when damaged or faulty shall be at the person's responsibility/risk who is using our rental. Unauthorized repairs are not allowed, and if such repairs are done, the Person who is using our rental services shall be responsible for any faults/issues or damages caused as a result.",
  "4)  The Person who is using our rental services shall be responsible for the normal insurance excess amount of €700 in respect to any claims that could arise. This amount may only be exempt in accordance with the option given overleaf at an extra cost.",
  "5)  The vehicle is provided with fully comprehensive insurance. If the vehicle is used or driven against the terms of either this agreement or the insurance policy, the Person who is using our rental services shall be liable for the payment of all damages.",
]

const CLAUSES_PAGE_2 = [
  "6)  The Person who is using our rental services declares that he/she has examined the insurance policy regarding the vehicle, accepts the terms, and acknowledges that he/she is aware of his/her rights and responsibilities under the said insurance policy and that these have been explained to him/her.",
  "7)  The Person who is using our rental services confirms holding a valid full driving licence recognized in Malta and Gozo for the full duration of the hire and meets applicable age and licensing conditions.",
  "8)  The Person who is using our rental services is responsible to delegate and replace to Pit Stop Car Hire in any right or remedies for the scope of enforcing such rights and remedies or to obtain relief or compensation from third parties in respect of any loss or damage to or in relation with their agreement within the time the rental is being used.",
  "9)  Pit Stop Car Hire shall not be responsible for any loss of or damage to any property, stored property or transported property in the vehicle by the Person who is using our rental services. The Person who is using our rental services will be responsible for all risks during the duration of the agreement and yields all claims against Pit Stop Car Hire.",
  "10) Pit Stop Car Hire may at any time repossess the vehicle without giving notice to the Person who is using our rental services provided there is a justified reason. Pit Stop Car Hire's rights under this agreement may only be waived when a written instrument duly signed by its accredited representative is presented.",
  "11) The Person who is using our rental services accepts to pay any fines for traffic violations or road contraventions. The Person who is using our rental services will also be responsible for any related fees incurred for recovery of a towed vehicle due to law infringement, and gives permission to Pit Stop Car Hire to charge them to his/her credit card account (including in absence) along with any administration charges, or settle on the spot in cash with receipts provided.",
  "12) Pit Stop Car Hire does not accept liability for delays as a consequence of breakdowns or similar occurrences.",
  "13) Any tyre damages, including punctures, are the Hirer's (Person who is using our rental services) responsibility and as such shall be paid by the Person who is using our rental services.",
  "14) The Person who is using our rental services will be charged accordingly on a minimum of a 24-hour basis. However this is waived off if the car keys are left at our premises at the agreed date, time and place. If the Hirer does not do so, then it will be understood that the Hirer intends to extend the hire of his/her rental.",
  "15) Pit Stop Car Hire cannot guarantee the automatic extension of any rental agreement and reserves the right to claim back the vehicle from the Person who is using our rental services in the case of an unauthorized rental extension.",
  "16) A fee of €80 will be charged if necessary if the vehicle is returned excessively/unusually dirty (e.g., pet hair, spilled food/drink, excessive garbage, stickers on windows, the presence of bodily fluids, etc.).",
  "17) The Person who is using our rental services agrees to and is responsible not to drive the vehicle at excessive speeds which go above local laws; off-roading is forbidden.",
  "18) The Person who is using our rental services agrees and must not drive the vehicle through floodwater or park in any known flood areas according to the advisory supplied with the vehicle. The Person using our rental services shall be responsible for any costs and damages induced by non-conforming to these terms.",
  "19) The Person who is using our rental services agrees never to leave the vehicle prior to engaging the steering lock, removing the key from the ignition and arming the anti-theft device where applicable, and will be liable for any costs and damages induced by non-conforming to these related terms.",
  "20) The Person who is using our rental services also agrees that the vehicle shall not be used by or for the following non-allowed purposes: (a) By a driver who is not authorized to use the vehicle; (b) By any driver known or suspected to be under the influence of alcohol, drugs, or anything else known to cause deficiency in driving ability; (c) For any unlawful purpose; (d) In any abusive or careless manner; (e) To carry individuals or property for rental; (f) To tow or push anything; (g) For any race, competition or training activity.",
  "21) The Person who is using our rental services acknowledges that all details entered on Page 1, together with the 5-View condition schematic and financial terms above, form a binding rental agreement upon endorsement.",
]

/**
 * Generates an executive, crisp 2-Page A4 PDF matching Pit Stop Car Hire's official physical
 * rental agreement (Page 1: Contract, Finances, Clean Signature, 5-View Schematic & Clauses 1–5;
 * Page 2: Overleaf Clauses 6–21 & Final Return/Audit Sign-Off).
 */
export async function generateBookingInvoicePdf(
  booking: BookingRecord,
  car?: Car,
  settings?: InvoiceSettings,
): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  const data = getAgreementComputedData(booking, car, settings)
  const pins = booking.conditionPins || []

  // Prepare async images up front so no blank/black boxes can occur
  const flattenedSigPng = booking.clientSignature?.startsWith("data:image")
    ? await flattenSignatureToWhitePng(booking.clientSignature)
    : null
  const schematicPng = render5ViewSchematicDataUrl(pins)

  // ===========================================================================
  // PAGE 1 — OFFICIAL RENTAL AGREEMENT & VEHICLE DISPATCH SHEET
  // ===========================================================================
  // Top Accent Bar
  doc.setFillColor(249, 115, 22)
  doc.rect(0, 0, 210, 2.4, "F")

  // Brand Title & F1 Mark
  doc.setTextColor(24, 24, 27)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(17)
  doc.text("PIT STOP CAR HIRE", 14, 13.5)
  drawF1CarMarkPdf(doc, 14.5, 15.2)

  doc.setFont("helvetica", "normal")
  doc.setFontSize(8.2)
  doc.setTextColor(113, 113, 122)
  doc.text(`Official Maltese Fleet Rental Agreement  •  Ref #${booking.id}`, 41, 20.8)

  // Right-aligned Mgarr Garage Header Info
  doc.setTextColor(39, 39, 42)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9)
  doc.text("36 Triq IL-Kbira, Mgarr", 196, 12.5, { align: "right" })
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8.5)
  doc.text("99827192  |  99804255", 196, 17, { align: "right" })
  doc.setTextColor(113, 113, 122)
  doc.text(data.contactEmail, 196, 21.2, { align: "right" })

  // Status Pill Badge
  const pillColor: [number, number, number] = data.isCancelled
    ? [225, 29, 72]
    : data.isReleased
      ? [5, 150, 105]
      : booking.status === "Checked Out"
        ? [217, 119, 6]
        : [37, 99, 235]
  const pillLabel = data.isCancelled
    ? "CANCELLED / VOID"
    : data.isReleased
      ? "FINALIZED & SETTLED"
      : booking.status === "Checked Out"
        ? "ACTIVE / KEYS OUT"
        : booking.status === "Assigned"
          ? "CONFIRMED DISPATCH"
          : "PENDING APPROVAL"
  doc.setFillColor(...pillColor)
  doc.roundedRect(14, 24.5, 42, 5.2, 1.2, 1.2, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(6.8)
  doc.text(pillLabel, 35, 28, { align: "center" })

  // Header divider
  doc.setDrawColor(212, 212, 216)
  doc.setLineWidth(0.35)
  doc.line(14, 31.5, 196, 31.5)

  // Contract Particulars Grid (Matching Physical Agreement Fields)
  const drawField = (x: number, y: number, w: number, h: number, labelText: string, valText: string) => {
    doc.setFillColor(250, 250, 250)
    doc.setDrawColor(228, 228, 231)
    doc.setLineWidth(0.25)
    doc.roundedRect(x, y, w, h, 1.2, 1.2, "FD")
    doc.setFont("helvetica", "bold")
    doc.setFontSize(6.8)
    doc.setTextColor(113, 113, 122)
    doc.text(labelText.toUpperCase(), x + 2.5, y + 3.8)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(8.8)
    doc.setTextColor(24, 24, 27)
    const cleanVal = doc.splitTextToSize(valText || "—", w - 5)[0] || "—"
    doc.text(cleanVal, x + 2.5, y + 8.3)
  }

  let fy = 34
  drawField(14, fy, 42, 10, "Date", data.createdLabel)
  drawField(58, fy, 74, 10, "Name", data.customerName)
  drawField(134, fy, 62, 10, "ID / Licence", data.licenseInfo)

  fy += 11.5
  drawField(14, fy, 68, 10, "Mob number", data.customerPhone)
  drawField(84, fy, 112, 10, "Email & Pickup Point", `${data.customerEmail || "N/A"}  •  ${booking.pickupLocation || "Central Garage (Mgarr)"}`)

  fy += 11.5
  drawField(14, fy, 118, 10, "Hiring (Assigned Vehicle)", data.carTitle)
  drawField(134, fy, 62, 10, "REG (Plate)", data.carReg)

  fy += 11.5
  drawField(14, fy, 68, 10, "From", booking.pickupDate)
  drawField(84, fy, 68, 10, "till", booking.returnDate)
  drawField(154, fy, 42, 10, "Return Location", booking.returnLocation || "Central Garage")

  fy += 11.5
  doc.setFillColor(255, 247, 237)
  doc.setDrawColor(253, 186, 116)
  doc.roundedRect(14, fy, 182, 6.2, 1.2, 1.2, "FD")
  doc.setFont("helvetica", "italic")
  doc.setFontSize(7.6)
  doc.setTextColor(154, 52, 18)
  doc.text("If Rental will be extended please advise before return date & time (+356 9982 7192).", 17, fy + 4.2)

  // Split Middle Section: Left = Financial Breakdown + Optional/Remarks | Right = Signature + 5-View Schematic
  const midY = fy + 9
  const leftX = 14
  const leftW = 79
  const rightX = 97
  const rightW = 99

  // Left Financial Card
  doc.setFillColor(255, 255, 255)
  doc.setDrawColor(212, 212, 216)
  doc.setLineWidth(0.3)
  doc.roundedRect(leftX, midY, leftW, 116, 1.8, 1.8, "FD")

  doc.setFillColor(24, 24, 27)
  doc.roundedRect(leftX, midY, leftW, 7.2, 1.8, 1.8, "F")
  doc.rect(leftX, midY + 4, leftW, 3.2, "F")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.8)
  doc.setTextColor(255, 255, 255)
  doc.text("RENTAL RATES & SETTLEMENT", leftX + 3, midY + 5)

  let ly = midY + 13
  const drawMoneyRow = (labelText: string, amountText: string, highlight = false, warn = false) => {
    doc.setFont("helvetica", highlight ? "bold" : "normal")
    doc.setFontSize(8.2)
    doc.setTextColor(warn ? 190 : 63, warn ? 18 : 63, warn ? 60 : 70)
    doc.text(labelText, leftX + 3, ly)
    doc.setFont("helvetica", "bold")
    doc.setTextColor(warn ? 190 : 24, warn ? 18 : 24, warn ? 60 : 27)
    doc.text(amountText, leftX + leftW - 3, ly, { align: "right" })
    doc.setDrawColor(244, 244, 245)
    doc.line(leftX + 3, ly + 1.8, leftX + leftW - 3, ly + 1.8)
    ly += 7.2
  }

  drawMoneyRow("The Sum of (Rate)", `€${data.dailyRate.toFixed(2)} Per Day`)
  drawMoneyRow("Deposit of (Pre-Auth)", `€${data.depositAmount.toFixed(2)}`)
  drawMoneyRow("Delivery to location Fee", `€${data.deliveryFee.toFixed(2)}`)
  drawMoneyRow("Return to location Fee", `€${data.returnFee.toFixed(2)}`)
  if (data.optionalCost > 0) {
    drawMoneyRow("Optional Services Fee", `€${data.optionalCost.toFixed(2)}`)
  }
  if (booking.extensionStatus === "Approved" && booking.extensionQuote?.totalQuotedAmount) {
    drawMoneyRow("Approved Extension", `€${Number(booking.extensionQuote.totalQuotedAmount).toFixed(2)}`)
  }
  if (data.hasDamage) {
    drawMoneyRow(`Damage (${booking.checklistIn?.damageSeverity || "Audit"})`, `+ €${data.damageFee.toFixed(2)}`, true, true)
  }

  // Total Sum Highlight Box
  doc.setFillColor(data.isCancelled ? 254 : 255, data.isCancelled ? 242 : 247, data.isCancelled ? 242 : 237)
  doc.setDrawColor(data.isCancelled ? 252 : 253, data.isCancelled ? 165 : 186, data.isCancelled ? 165 : 116)
  doc.roundedRect(leftX + 3, ly - 1.5, leftW - 6, 9, 1.2, 1.2, "FD")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9.2)
  doc.setTextColor(data.isCancelled ? 185 : 24, data.isCancelled ? 28 : 24, data.isCancelled ? 28 : 27)
  doc.text("Total Sum:", leftX + 5.5, ly + 4.3)
  doc.text(
    data.isCancelled ? "€0.00 (VOID)" : `€${data.totalSum.toFixed(2)}`,
    leftX + leftW - 5.5,
    ly + 4.3,
    { align: "right" },
  )
  ly += 12

  // Optional Services & Remarks Box inside bottom of left panel
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.2)
  doc.setTextColor(113, 113, 122)
  doc.text("OPTIONAL SERVICES:", leftX + 3, ly)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.8)
  doc.setTextColor(39, 39, 42)
  const optLines = doc.splitTextToSize(data.optionalServicesList, leftW - 6).slice(0, 2)
  doc.text(optLines, leftX + 3, ly + 4)
  ly += 13

  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.2)
  doc.setTextColor(113, 113, 122)
  doc.text("REMARKS / INSPECTION NOTES:", leftX + 3, ly)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.6)
  doc.setTextColor(39, 39, 42)
  const remarkText =
    booking.remarks ||
    booking.checklistIn?.damageNotes ||
    booking.inspectionNotes ||
    "Standard counter handover & fair wear inspection."
  const remLines = doc.splitTextToSize(remarkText, leftW - 6).slice(0, 4)
  doc.text(remLines, leftX + 3, ly + 4)

  // Right Panel: Crisp White Client Signature Box + 5-View Vehicle Schematic
  doc.setFillColor(255, 255, 255)
  doc.setDrawColor(212, 212, 216)
  doc.roundedRect(rightX, midY, rightW, 25, 1.8, 1.8, "FD")

  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.6)
  doc.setTextColor(63, 63, 70)
  doc.text("Client signature:", rightX + 3, midY + 4.8)

  // White sub-box for signature stroke
  doc.setFillColor(255, 255, 255)
  doc.rect(rightX + 27, midY + 1.5, rightW - 30, 19.5, "F")
  if (flattenedSigPng) {
    doc.addImage(flattenedSigPng, "PNG", rightX + 28, midY + 2, rightW - 32, 18.5)
  } else if (booking.clientSignature && !booking.clientSignature.startsWith("data:")) {
    doc.setFont("times", "bolditalic")
    doc.setFontSize(14)
    doc.setTextColor(24, 24, 27)
    doc.text(booking.clientSignature, rightX + 30, midY + 14)
  } else {
    doc.setFont("helvetica", "italic")
    doc.setFontSize(8)
    doc.setTextColor(161, 161, 170)
    doc.text("Pending signature at dispatch counter", rightX + 30, midY + 13)
  }
  doc.setDrawColor(161, 161, 170)
  doc.line(rightX + 27, midY + 21.5, rightX + rightW - 3, midY + 21.5)

  // 5-View Vehicle Condition Schematic Container
  const schemY = midY + 27.5
  doc.setFillColor(255, 255, 255)
  doc.setDrawColor(212, 212, 216)
  doc.roundedRect(rightX, schemY, rightW, 88.5, 1.8, 1.8, "FD")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.4)
  doc.setTextColor(24, 24, 27)
  doc.text("5-VIEW VEHICLE CONDITION SCHEMATIC", rightX + 3, schemY + 4.6)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(6.6)
  doc.setTextColor(113, 113, 122)
  doc.text(
    pins.length > 0 ? `${pins.length} inspection pin(s) logged` : "Clean baseline",
    rightX + rightW - 3,
    schemY + 4.6,
    { align: "right" },
  )
  if (schematicPng) {
    doc.addImage(schematicPng, "PNG", rightX + 2, schemY + 6.5, rightW - 4, 62)
  }

  // Pin notes / Telemetry summary under schematic
  doc.setDrawColor(244, 244, 245)
  doc.line(rightX + 3, schemY + 70, rightX + rightW - 3, schemY + 70)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(6.8)
  doc.setTextColor(63, 63, 70)
  if (pins.length > 0) {
    const pinSummary = pins
      .slice(0, 3)
      .map((p, i) => `#${i + 1} ${p.viewLabel}: ${p.damageNote ? `${p.damageNote} (Return Damage)` : p.note}`)
      .join("  |  ")
    const wrappedPins = doc.splitTextToSize(pinSummary, rightW - 6).slice(0, 2)
    doc.text(wrappedPins, rightX + 3, schemY + 74)
  } else {
    doc.text("No pre-rental scratches or cosmetic defects pinned on 5-view inspection.", rightX + 3, schemY + 74.5)
  }
  doc.setFont("helvetica", "bold")
  doc.setTextColor(82, 82, 91)
  doc.text(
    `Odometer: ${booking.odometerOut ?? "Counter"} -> ${booking.odometerIn ?? "Return"} km  |  Fuel: ${booking.fuelLevelOut || "Full"} -> ${booking.fuelLevelIn || "Return"}`,
    rightX + 3,
    schemY + 84.5,
  )

  // Bottom Clauses 1 - 5 on Page 1
  let c1Y = midY + 121
  doc.setDrawColor(212, 212, 216)
  doc.line(14, c1Y - 2, 196, c1Y - 2)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.6)
  doc.setTextColor(24, 24, 27)
  doc.text("RENTAL CONDITIONS & EXCESS TERMS (CLAUSES 1 – 5)", 14, c1Y + 1.5)
  c1Y += 5.5

  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.3)
  doc.setTextColor(63, 63, 70)
  for (const clause of CLAUSES_PAGE_1) {
    const lines = doc.splitTextToSize(clause, 182)
    doc.text(lines, 14, c1Y)
    c1Y += lines.length * 3.15 + 1.6
  }

  // Page 1 Footer
  doc.setDrawColor(228, 228, 231)
  doc.line(14, 286, 196, 286)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7)
  doc.setTextColor(113, 113, 122)
  doc.text(
    `Page 1 of 2  •  Pit Stop Car Hire (${data.hubAddress})  •  Overleaf: Terms & Conditions Clauses 6–21`,
    105,
    290.5,
    { align: "center" },
  )

  // ===========================================================================
  // PAGE 2 — OVERLEAF TERMS & CONDITIONS (CLAUSES 6–21) + AUDIT SIGN-OFF
  // ===========================================================================
  doc.addPage()
  doc.setFillColor(249, 115, 22)
  doc.rect(0, 0, 210, 2.4, "F")

  doc.setTextColor(24, 24, 27)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(13)
  doc.text("PIT STOP CAR HIRE — CONDITIONS OF HIRE (CLAUSES 6 – 21)", 14, 13)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.setTextColor(113, 113, 122)
  doc.text(`Contract #${booking.id}  •  Client: ${data.customerName}  •  ${data.carTitle} (${data.carReg})`, 14, 18)

  doc.setDrawColor(212, 212, 216)
  doc.line(14, 21, 196, 21)

  let c2Y = 26.5
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.65)
  doc.setTextColor(39, 39, 42)

  for (const clause of CLAUSES_PAGE_2) {
    const lines = doc.splitTextToSize(clause, 182)
    doc.text(lines, 14, c2Y)
    c2Y += lines.length * 3.35 + 1.9
  }

  // Execution & Audit Settlement Sign-Off Box at Bottom of Page 2
  const signBoxY = Math.max(c2Y + 4, 248)
  doc.setFillColor(250, 250, 250)
  doc.setDrawColor(212, 212, 216)
  doc.roundedRect(14, signBoxY, 182, 31, 2, 2, "FD")

  // Left: Authorized Pit Stop Officer
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.5)
  doc.setTextColor(24, 24, 27)
  doc.text("AUTHORIZED BY PIT STOP CAR HIRE", 18, signBoxY + 6)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.5)
  doc.setTextColor(82, 82, 91)
  doc.text(`Officer: ${data.adminName}`, 18, signBoxY + 11)
  doc.text(`Audit Status: ${pillLabel}`, 18, signBoxY + 15.5)
  doc.text(
    data.isReleased
      ? data.hasDamage
        ? `Final Settlement: €${data.totalSum.toFixed(2)} (incl. €${data.damageFee.toFixed(2)} damage fee)`
        : `Final Settlement: €${data.totalSum.toFixed(2)} (Returned Clean)`
      : data.isCancelled
        ? "Cancelled — No rental charge payable (€0.00)"
        : "Pending Final Return Key Check-In",
    18,
    signBoxY + 20,
  )
  doc.text(`Garage: ${data.hubAddress}  •  ${data.contactPhone}`, 18, signBoxY + 25.5)

  // Right: Client Final Endorsement
  doc.setDrawColor(228, 228, 231)
  doc.line(112, signBoxY + 3, 112, signBoxY + 28)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(7.5)
  doc.setTextColor(24, 24, 27)
  doc.text("RENTER ENDORSEMENT (CLAUSES 1 – 21)", 116, signBoxY + 6)

  doc.setFillColor(255, 255, 255)
  doc.rect(116, signBoxY + 8, 76, 15, "F")
  if (flattenedSigPng) {
    doc.addImage(flattenedSigPng, "PNG", 117, signBoxY + 8.5, 74, 14)
  } else if (booking.clientSignature && !booking.clientSignature.startsWith("data:")) {
    doc.setFont("times", "bolditalic")
    doc.setFontSize(12)
    doc.setTextColor(24, 24, 27)
    doc.text(booking.clientSignature, 119, signBoxY + 18)
  } else {
    doc.setFont("helvetica", "italic")
    doc.setFontSize(7.5)
    doc.setTextColor(161, 161, 170)
    doc.text("Signed digitally / at dispatch counter", 119, signBoxY + 17)
  }
  doc.setFont("helvetica", "normal")
  doc.setFontSize(6.8)
  doc.setTextColor(113, 113, 122)
  doc.text(`Client: ${data.customerName}  •  Ref #${booking.id}`, 116, signBoxY + 27)

  // Page 2 Footer
  doc.setDrawColor(228, 228, 231)
  doc.line(14, 286, 196, 286)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7)
  doc.setTextColor(113, 113, 122)
  doc.text(
    settings?.invoice_footer_note ||
      `Page 2 of 2  •  Pit Stop Car Hire — Official Agreement & Financial Record  •  Ref #${booking.id}`,
    105,
    290.5,
    { align: "center" },
  )

  return doc
}

/**
 * Generates a crisp Page-1 PNG visual replica of the Pit Stop Car Hire agreement
 * (with properly awaited, white-flattened client signature and 5-view schematic).
 */
export async function generateBookingInvoicePng(
  booking: BookingRecord,
  car?: Car,
  settings?: InvoiceSettings,
): Promise<string> {
  const width = 1400
  const height = 1980
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas context unavailable")

  const data = getAgreementComputedData(booking, car, settings)
  const pins = booking.conditionPins || []

  const flattenedSigPng = booking.clientSignature?.startsWith("data:image")
    ? await flattenSignatureToWhitePng(booking.clientSignature)
    : null
  const sigImg = flattenedSigPng ? await loadImageAsync(flattenedSigPng) : null
  const schematicUrl = render5ViewSchematicDataUrl(pins)
  const schematicImg = schematicUrl ? await loadImageAsync(schematicUrl) : null

  // Crisp White Paper Sheet
  ctx.fillStyle = "#FFFFFF"
  ctx.fillRect(0, 0, width, height)

  // Top Orange Brand Rule
  ctx.fillStyle = "#F97316"
  ctx.fillRect(0, 0, width, 16)

  // Header
  ctx.fillStyle = "#18181B"
  ctx.font = "bold 46px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillText("PIT STOP CAR HIRE", 70, 95)

  ctx.font = "bold 24px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.textAlign = "right"
  ctx.fillText("36 Triq IL-Kbira, Mgarr, Malta", width - 70, 76)
  ctx.font = "22px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#52525B"
  ctx.fillText("Tel: 99827192  |  99804255", width - 70, 108)
  ctx.fillText(data.contactEmail, width - 70, 138)
  ctx.textAlign = "left"

  // Divider
  ctx.strokeStyle = "#D4D4D8"
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(70, 164)
  ctx.lineTo(width - 70, 164)
  ctx.stroke()

  // Fields Block
  ctx.font = "bold 24px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#18181B"
  ctx.fillText(`Contract Ref: #${booking.id}`, 70, 212)
  ctx.fillText(`Date: ${data.createdLabel}`, 520, 212)
  ctx.fillText(`Status: ${data.isCancelled ? "CANCELLED / VOID" : booking.status.toUpperCase()}`, 940, 212)

  ctx.font = "24px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#3F3F46"
  ctx.fillText(`Name: ${data.customerName}`, 70, 260)
  ctx.fillText(`ID / Licence: ${data.licenseInfo}`, 760, 260)
  ctx.fillText(`Mob number: ${data.customerPhone}`, 70, 305)
  ctx.fillText(`Hiring: ${data.carTitle}   •   REG: ${data.carReg}`, 70, 350)
  ctx.fillText(`From: ${booking.pickupDate}   till: ${booking.returnDate}`, 70, 395)

  ctx.fillStyle = "#FFF7ED"
  ctx.fillRect(70, 422, width - 140, 42)
  ctx.font = "italic 21px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#9A3412"
  ctx.fillText("If Rental will be extended please advise before return date & time.", 90, 450)

  // Left Financials Card
  const fy = 490
  ctx.strokeStyle = "#D4D4D8"
  ctx.strokeRect(70, fy, 540, 740)
  ctx.fillStyle = "#18181B"
  ctx.fillRect(70, fy, 540, 50)
  ctx.fillStyle = "#FFFFFF"
  ctx.font = "bold 22px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillText("RENTAL RATES & SETTLEMENT", 92, fy + 33)

  ctx.fillStyle = "#18181B"
  ctx.font = "23px -apple-system, BlinkMacSystemFont, sans-serif"
  let rowY = fy + 95
  const drawPngRow = (l: string, v: string, bold = false) => {
    ctx.font = `${bold ? "bold " : ""}22px -apple-system, BlinkMacSystemFont, sans-serif`
    ctx.fillStyle = "#27272A"
    ctx.fillText(l, 92, rowY)
    ctx.textAlign = "right"
    ctx.fillText(v, 590, rowY)
    ctx.textAlign = "left"
    rowY += 54
  }
  drawPngRow("The Sum of:", `€${data.dailyRate.toFixed(2)} Per Day`)
  drawPngRow("Deposit of:", `€${data.depositAmount.toFixed(2)}`)
  drawPngRow("Delivery to location Fee:", `€${data.deliveryFee.toFixed(2)}`)
  drawPngRow("Return to location Fee:", `€${data.returnFee.toFixed(2)}`)
  if (data.hasDamage) {
    drawPngRow("Damage Assessment:", `+ €${data.damageFee.toFixed(2)}`, true)
  }
  drawPngRow("Total Sum:", data.isCancelled ? "€0.00 (VOID)" : `€${data.totalSum.toFixed(2)}`, true)

  ctx.font = "bold 20px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#71717A"
  ctx.fillText("OPTIONAL SERVICES:", 92, rowY + 12)
  ctx.font = "20px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#27272A"
  ctx.fillText(data.optionalServicesList.slice(0, 44), 92, rowY + 46)

  // Right Signature + 5-View Schematic
  const rx = 640
  ctx.fillStyle = "#FFFFFF"
  ctx.strokeStyle = "#D4D4D8"
  ctx.strokeRect(rx, fy, 690, 170)
  ctx.font = "bold 22px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#27272A"
  ctx.fillText("Client signature:", rx + 20, fy + 40)

  if (sigImg) {
    const scale = Math.min(430 / sigImg.naturalWidth, 120 / sigImg.naturalHeight)
    const dw = sigImg.naturalWidth * scale
    const dh = sigImg.naturalHeight * scale
    ctx.drawImage(sigImg, rx + 220, fy + 25, dw, dh)
  } else if (booking.clientSignature && !booking.clientSignature.startsWith("data:")) {
    ctx.font = "italic bold 36px Georgia, serif"
    ctx.fillText(booking.clientSignature, rx + 220, fy + 100)
  } else {
    ctx.font = "italic 20px -apple-system, BlinkMacSystemFont, sans-serif"
    ctx.fillStyle = "#A1A1AA"
    ctx.fillText("Pending counter signature", rx + 220, fy + 95)
  }

  ctx.strokeRect(rx, fy + 190, 690, 550)
  if (schematicImg) {
    ctx.drawImage(schematicImg, rx + 15, fy + 205, 660, 426)
  }

  // Front Clauses 1 - 5
  let py = 1280
  ctx.strokeStyle = "#D4D4D8"
  ctx.beginPath()
  ctx.moveTo(70, py)
  ctx.lineTo(width - 70, py)
  ctx.stroke()
  py += 40
  ctx.font = "bold 22px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#18181B"
  ctx.fillText("TERMS & CONDITIONS (CLAUSES 1 – 5; DOWNLOAD PDF FOR FULL 2-PAGE CLAUSES 1–21)", 70, py)
  py += 40
  ctx.font = "20px -apple-system, BlinkMacSystemFont, sans-serif"
  ctx.fillStyle = "#3F3F46"
  for (const c of CLAUSES_PAGE_1) {
    const words = c.split(" ")
    let line = ""
    for (const word of words) {
      const test = line ? `${line} ${word}` : word
      if (ctx.measureText(test).width > width - 140) {
        ctx.fillText(line, 70, py)
        py += 30
        line = word
      } else {
        line = test
      }
    }
    if (line) {
      ctx.fillText(line, 70, py)
      py += 38
    }
  }

  return canvas.toDataURL("image/png")
}

export async function downloadBookingInvoicePng(
  booking: BookingRecord,
  car?: Car,
  settings?: InvoiceSettings,
) {
  const dataUrl = await generateBookingInvoicePng(booking, car, settings)
  const link = document.createElement("a")
  link.href = dataUrl
  link.download = `PitStop_Agreement_${booking.id}.png`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

export async function downloadBookingInvoicePdf(
  booking: BookingRecord,
  car?: Car,
  settings?: InvoiceSettings,
) {
  const pdf = await generateBookingInvoicePdf(booking, car, settings)
  pdf.save(`PitStop_Agreement_${booking.id}.pdf`)
}
