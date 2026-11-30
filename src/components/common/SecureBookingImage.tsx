import React, { useEffect, useState } from "react"
import { CameraIcon, FileTextIcon } from "../Icons"

interface SecureBookingImageProps {
  src: string
  alt: string
  className?: string
  onResolved?: (resolvedUrl: string, mimeType: string) => void
}

/**
 * Fetches protected `/api/...` booking images (e.g. driver's license scans) with the
 * active JWT Authorization header and renders them via a revocable Blob Object URL.
 */
export default function SecureBookingImage({
  src,
  alt,
  className = "",
  onResolved,
}: SecureBookingImageProps) {
  const isDirectSource =
    src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("http")

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    isDirectSource ? src : null,
  )
  const [mimeType, setMimeType] = useState<string>(
    src.startsWith("data:application/pdf") ? "application/pdf" : "image/jpeg",
  )
  const [loading, setLoading] = useState<boolean>(!isDirectSource)
  const [failed, setFailed] = useState<boolean>(false)

  useEffect(() => {
    if (!src) {
      setResolvedUrl(null)
      setLoading(false)
      setFailed(true)
      return
    }

    if (isDirectSource) {
      setResolvedUrl(src)
      setLoading(false)
      setFailed(false)
      onResolved?.(src, mimeType)
      return
    }

    let cancelled = false
    let createdObjectUrl: string | null = null

    async function loadProtectedAsset() {
      setLoading(true)
      setFailed(false)

      const adminToken =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("motorly_admin_token")
          : null
      const customerToken =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("motorly_customer_token")
          : null
      const token = adminToken || customerToken

      const headers: Record<string, string> = {}
      if (token) {
        headers["Authorization"] = `Bearer ${token}`
      }

      const isLocalhost =
        typeof window !== "undefined" &&
        (window.location.hostname === "localhost" ||
          window.location.hostname === "127.0.0.1")

      const tryFetch = async (url: string) => {
        const res = await fetch(url, { headers, cache: "no-store" })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res
      }

      try {
        let res: Response
        try {
          res = await tryFetch(src)
        } catch (err) {
          if (isLocalhost && src.startsWith("/api/")) {
            res = await tryFetch(`http://localhost:3001${src}`)
          } else {
            throw err
          }
        }

        const contentType = res.headers.get("content-type") || "image/jpeg"
        const blob = await res.blob()
        if (cancelled) return

        createdObjectUrl = URL.createObjectURL(blob)
        setMimeType(contentType)
        setResolvedUrl(createdObjectUrl)
        setLoading(false)
        onResolved?.(createdObjectUrl, contentType)
      } catch {
        if (!cancelled) {
          setFailed(true)
          setLoading(false)
        }
      }
    }

    loadProtectedAsset()

    return () => {
      cancelled = true
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl)
      }
    }
  }, [src, isDirectSource])

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-800/80 text-stone-300 animate-pulse p-4 text-center">
        <div className="w-5 h-5 border-2 border-orange-500 border-t-transparent rounded-full animate-spin mb-2" />
        <span className="text-[10px] font-mono">Loading document...</span>
      </div>
    )
  }

  if (failed || !resolvedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-100 text-stone-500 p-4 text-center">
        <CameraIcon size={22} className="text-stone-400 mb-1" />
        <span className="text-xs font-semibold text-stone-600">
          License Image Unavailable
        </span>
        <span className="text-[10px] text-stone-400 mt-0.5">
          Verify physical license at garage handover
        </span>
      </div>
    )
  }

  if (mimeType.includes("pdf")) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-900 text-white p-4 text-center gap-1.5">
        <FileTextIcon size={26} className="text-orange-400" />
        <span className="text-xs font-bold">PDF License Document</span>
        <span className="text-[10px] text-stone-400">Click to open PDF</span>
      </div>
    )
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onError={() => setFailed(true)}
    />
  )
}
