import { useEffect, useState } from "react"
import { api } from "../services/api"

export default function useCarAvailability(carId: string | undefined, pickup: string, dropoff: string) {
  const [attempt, setAttempt] = useState(0)
  const key = JSON.stringify([carId, pickup, dropoff, attempt])
  const [check, setCheck] = useState<{
    key: string
    result: Awaited<ReturnType<typeof api.checkCarAvailability>>
  }>()

  useEffect(() => {
    if (!carId) return
    let active = true
    api.checkCarAvailability(carId, pickup, dropoff).then((result) => {
      if (active) setCheck({ key, result })
    })
    return () => { active = false }
  }, [carId, pickup, dropoff, key])

  const result = check?.key === key ? check.result : undefined

  return {
    loading: Boolean(carId && !result),
    isAvailable: result?.isAvailable === true,
    conflict: result?.conflict ?? undefined,
    error: result?.error,
    retry: () => setAttempt((previous) => previous + 1),
  }
}
