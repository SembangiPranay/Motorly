const maltaClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Malta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function maltaWallTime(timestamp: number): number {
  const parts = Object.fromEntries(
    maltaClock.formatToParts(timestamp).map(({ type, value }) => [type, Number(value)]),
  )
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

export function rentalDateTime(date: string, time: string): string {
  return [date, time].filter(Boolean).join(" ")
}

export function maltaCalendarDate(timestamp = Date.now()): Date {
  const wallDate = new Date(maltaWallTime(timestamp))
  return new Date(wallDate.getUTCFullYear(), wallDate.getUTCMonth(), wallDate.getUTCDate())
}

export function parseMaltaRentalTime(value: string): number {
  // Calendar selections are local garage times. ISO timestamps with an offset already name an instant.
  if (/\b(?:GMT|UTC)\b|(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return Date.parse(value)

  const calendar = /^(?:([A-Z][a-z]{2}) (\d{1,2}), (\d{4})|(\d{4})-(\d{2})-(\d{2})) (\d{1,2}):(\d{2})(?::(\d{2}))?(?: (AM|PM))?$/.exec(value)
  let wallTime: number
  if (calendar) {
    const [, monthName, day, year, isoYear, isoMonth, isoDay, hours, minutes, seconds, meridiem] = calendar
    const rawHour = Number(hours)
    if (meridiem && (rawHour < 1 || rawHour > 12)) return NaN
    const hour = meridiem ? rawHour % 12 + (meridiem === "PM" ? 12 : 0) : rawHour
    const month = monthName ? months.indexOf(monthName) : Number(isoMonth) - 1
    const dayOfMonth = Number(day || isoDay)
    const minute = Number(minutes)
    const second = Number(seconds || 0)
    if (month < 0 || hour > 23 || minute > 59 || second > 59) return NaN
    const wallDate = new Date(Date.UTC(Number(year || isoYear), month, dayOfMonth, hour, minute, second))
    if (wallDate.getUTCMonth() !== month || wallDate.getUTCDate() !== dayOfMonth) return NaN
    wallTime = wallDate.getTime()
  } else {
    wallTime = Date.parse(/^\d{4}-\d{2}-\d{2}T/.test(value) ? `${value}Z` : `${value} UTC`)
  }
  if (!Number.isFinite(wallTime)) return Date.parse(value)

  const wholeSecond = Math.floor(wallTime / 1000) * 1000
  const candidate = wholeSecond - (maltaWallTime(wholeSecond) - wholeSecond)
  const corrected = candidate - (maltaWallTime(candidate) - wholeSecond)
  return maltaWallTime(corrected) === wholeSecond ? corrected + (wallTime - wholeSecond) : NaN
}

export function isSameMaltaRentalDay(start: number, end: number): boolean {
  return Math.floor(maltaWallTime(start) / 86400000) === Math.floor(maltaWallTime(end) / 86400000)
}

export const PICKUP_GRACE_MS = 15 * 60 * 1000
