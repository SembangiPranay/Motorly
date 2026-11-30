export const FUEL_LEVELS = [
  "100% (Full)", "87% (7/8)", "75% (3/4)", "62% (5/8)", "50% (1/2)",
  "37% (3/8)", "25% (1/4)", "12% (1/8)", "0% (Empty)",
]

export function parseInspectionOdometer(value: unknown): number | null {
  const reading = typeof value === "number" ? value
    : typeof value === "string" && /^\d+(,\d{3})*$/.test(value.trim())
      ? Number(value.replace(/,/g, ""))
      : NaN
  return Number.isInteger(reading) && reading >= 0 && reading <= 2147483647 ? reading : null
}

export function parseInspectionFuel(value: unknown): string {
  if (typeof value !== "string") return ""
  const fuel = value.trim()
  return /^(?:100|\d{1,2})%(?: \([^()]+\))?$|^(?:full|empty)$/i.test(fuel) ? fuel : ""
}

export function parseHandover(data: {
  odometerOut?: unknown
  fuelOut?: unknown
  licenseVerified?: unknown
  depositSecured?: unknown
  keysGiven?: unknown
}) {
  const odometerOut = parseInspectionOdometer(data.odometerOut)
  if (odometerOut === null) return { error: "Enter the measured departure odometer reading." } as const
  const fuelOut = parseInspectionFuel(data.fuelOut)
  if (!fuelOut) return { error: "Enter the measured departure fuel level." } as const
  if (data.licenseVerified !== true || data.depositSecured !== true || data.keysGiven !== true) {
    return { error: "Confirm the licence, deposit and key handover before dispatch." } as const
  }
  return { odometerOut, fuelOut, licenseVerified: true, depositSecured: true, keysGiven: true }
}
