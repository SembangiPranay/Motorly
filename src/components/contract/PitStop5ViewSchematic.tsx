import React, { useState, useRef } from "react"
import type { ConditionPin } from "../../types"

export type { ConditionPin }

export type SchematicMode =
  | "pre-handover"
  | "handover-locked"
  | "admin-return-damage"
  | "readonly"

interface PitStop5ViewSchematicProps {
  pins: ConditionPin[]
  onAddPin?: (pin: ConditionPin) => void
  onUpdatePin?: (pin: ConditionPin) => void
  onRemovePin?: (id: string) => void
  readOnly?: boolean
  mode?: SchematicMode
  actorRole?: "customer" | "admin"
}

function compressPinImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("Could not read image file"))
    reader.onload = (event) => {
      const result = event.target?.result as string
      const img = new Image()
      img.onerror = () => resolve(result)
      img.onload = () => {
        const maxDim = 720
        let width = img.width
        let height = img.height
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width)
            width = maxDim
          } else {
            width = Math.round((width * maxDim) / height)
            height = maxDim
          }
        }
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.fillStyle = "#ffffff"
          ctx.fillRect(0, 0, width, height)
          ctx.drawImage(img, 0, 0, width, height)
          resolve(canvas.toDataURL("image/jpeg", 0.72))
        } else {
          resolve(result)
        }
      }
      img.src = result
    }
    reader.readAsDataURL(file)
  })
}

export default function PitStop5ViewSchematic({
  pins,
  onAddPin,
  onUpdatePin,
  onRemovePin,
  readOnly = false,
  mode,
  actorRole = "customer",
}: PitStop5ViewSchematicProps) {
  const effectiveMode: SchematicMode = mode || (readOnly ? "readonly" : "pre-handover")
  const canDropNewPin =
    (effectiveMode === "pre-handover" || effectiveMode === "admin-return-damage") &&
    Boolean(onAddPin)
  const canEditPreHandover = effectiveMode === "pre-handover"
  const canEditReturnDamage = effectiveMode === "admin-return-damage"

  const [activePinPrompt, setActivePinPrompt] = useState<{
    view: "front" | "rear" | "driver" | "passenger" | "aerial"
    viewLabel: string
    x: number
    y: number
  } | null>(null)
  const [promptNote, setPromptNote] = useState("")
  const [promptPhoto, setPromptPhoto] = useState<string | undefined>(undefined)

  const [selectedPinId, setSelectedPinId] = useState<string | null>(null)
  const [editNoteDraft, setEditNoteDraft] = useState("")
  const [editBeforePhotoDraft, setEditBeforePhotoDraft] = useState<string | undefined>(undefined)
  const [editDamageNoteDraft, setEditDamageNoteDraft] = useState("")
  const [editDamagePhotoDraft, setEditDamagePhotoDraft] = useState<string | undefined>(undefined)
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; title: string } | null>(null)

  const newPinFileRef = useRef<HTMLInputElement | null>(null)
  const editBeforeFileRef = useRef<HTMLInputElement | null>(null)
  const editDamageFileRef = useRef<HTMLInputElement | null>(null)

  const selectedPin = pins.find((p) => p.id === selectedPinId) || null

  const openPinInspector = (pin: ConditionPin) => {
    setSelectedPinId(pin.id)
    setEditNoteDraft(pin.note || "")
    setEditBeforePhotoDraft(pin.beforePhoto)
    setEditDamageNoteDraft(pin.damageNote || "")
    setEditDamagePhotoDraft(pin.damagePhoto)
  }

  const handleViewClick = (
    e: React.MouseEvent<HTMLDivElement>,
    view: "front" | "rear" | "driver" | "passenger" | "aerial",
    viewLabel: string
  ) => {
    if (!canDropNewPin || !onAddPin) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100)
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100)

    setActivePinPrompt({ view, viewLabel, x, y })
    setPromptPhoto(undefined)
    setPromptNote(
      effectiveMode === "admin-return-damage"
        ? `Return damage on ${viewLabel}`
        : `Condition check on ${viewLabel}`
    )
  }

  const handleSavePin = () => {
    if (!activePinPrompt || !onAddPin) return
    const isReturnDamage = effectiveMode === "admin-return-damage"
    const cleanNote =
      promptNote.trim() ||
      (isReturnDamage
        ? `Return damage on ${activePinPrompt.viewLabel}`
        : `Mark on ${activePinPrompt.viewLabel}`)
    const nowIso = new Date().toISOString()

    const newPin: ConditionPin = {
      id: "pin-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
      view: activePinPrompt.view,
      viewLabel: activePinPrompt.viewLabel,
      x: activePinPrompt.x,
      y: activePinPrompt.y,
      note: isReturnDamage ? "No pre-rental mark (added at return)" : cleanNote,
      beforePhoto: !isReturnDamage ? promptPhoto : undefined,
      addedBy: actorRole,
      createdAt: nowIso,
      damagePhoto: isReturnDamage ? promptPhoto : undefined,
      damageNote: isReturnDamage ? cleanNote : undefined,
      damageReportedAt: isReturnDamage ? nowIso : undefined,
    }
    onAddPin(newPin)
    setActivePinPrompt(null)
    setPromptNote("")
    setPromptPhoto(undefined)
  }

  const handleSavePinEdits = () => {
    if (!selectedPin) return
    const updated: ConditionPin = { ...selectedPin }
    if (canEditPreHandover) {
      updated.note = editNoteDraft.trim() || selectedPin.note
      updated.beforePhoto = editBeforePhotoDraft
    }
    if (canEditReturnDamage) {
      const cleanDmgNote = editDamageNoteDraft.trim()
      updated.damagePhoto = editDamagePhotoDraft
      updated.damageNote = cleanDmgNote || undefined
      updated.damageReportedAt =
        editDamagePhotoDraft || cleanDmgNote
          ? selectedPin.damageReportedAt || new Date().toISOString()
          : undefined
    }
    onUpdatePin?.(updated)
    setSelectedPinId(null)
  }

  const renderPinsForView = (viewKey: ConditionPin["view"]) =>
    pins
      .filter((p) => p.view === viewKey)
      .map((p) => {
        const pinNum = pins.indexOf(p) + 1
        const hasDamage = Boolean(p.damagePhoto || p.damageNote)
        const hasBefore = Boolean(p.beforePhoto)
        return (
          <button
            key={p.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              openPinInspector(p)
            }}
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-auto cursor-pointer group/pin focus:outline-none"
            title={`#${pinNum}: ${p.note}${hasDamage ? ` | Return Damage: ${p.damageNote || "Photo attached"}` : ""}`}
          >
            <span
              className={`w-5 h-5 rounded-full text-white font-black text-[10px] flex items-center justify-center shadow-md border-2 border-white transition-transform group-hover/pin:scale-110 ${
                hasDamage ? "bg-rose-600 ring-2 ring-rose-300" : "bg-orange-600"
              }`}
            >
              {pinNum}
            </span>
            {(hasBefore || hasDamage) && (
              <span
                className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-white ${
                  hasDamage ? "bg-amber-400" : "bg-emerald-500"
                }`}
              />
            )}
          </button>
        )
      })

  return (
    <div className="space-y-4">
      {/* Lifecycle Mode Banner */}
      {effectiveMode === "pre-handover" && (
        <div className="px-3 py-2 rounded-xl bg-orange-50/80 border border-orange-200/80 text-[11px] text-orange-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Optional Pre-Handover Pinning:</strong> Tap any spot on the 5 vehicle views to mark a position and optionally attach a photo before keys are handed over.
          </span>
          <span className="font-mono text-[10px] font-bold text-orange-700 bg-white px-2 py-0.5 rounded border border-orange-200">
            Photos Optional
          </span>
        </div>
      )}
      {effectiveMode === "handover-locked" && (
        <div className="px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 text-[11px] text-stone-700 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Keys Handed Over — Photo Uploads Locked:</strong> Customer &amp; pre-handover photo additions are disabled. Only Pit Stop Admin can log return damage photos upon key return.
          </span>
          <span className="font-mono text-[10px] font-bold text-stone-600 bg-white px-2 py-0.5 rounded border border-stone-200">
            Locked Post-Handover
          </span>
        </div>
      )}
      {effectiveMode === "admin-return-damage" && (
        <div className="px-3 py-2 rounded-xl bg-rose-50/70 border border-rose-200 text-[11px] text-rose-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Admin Return Inspection:</strong> Tap an existing pin to add a return damage photo to that <strong>same position</strong> (or tap the diagram to mark new damage). Leave unchanged if clean.
          </span>
          <span className="font-mono text-[10px] font-bold text-rose-700 bg-white px-2 py-0.5 rounded border border-rose-200">
            Admin Damage Audit Only
          </span>
        </div>
      )}

      {/* 5-View Technical Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 bg-white p-3.5 sm:p-5 rounded-2xl border border-stone-200/90 shadow-2xs">
        {/* VIEW 1: FRONT VIEW */}
        <div className="border border-stone-200/70 rounded-xl p-3 bg-stone-50/50 flex flex-col items-center relative group">
          <div className="w-full flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              1. Front View (Headlights &amp; Bumper)
            </span>
            {canDropNewPin && (
              <span className="text-[9px] font-mono text-stone-400 group-hover:text-orange-600 transition">
                Tap to pin mark
              </span>
            )}
          </div>
          <div
            onClick={(e) => handleViewClick(e, "front", "Front View")}
            className={`w-full max-w-[210px] aspect-[4/3] relative flex items-center justify-center ${
              canDropNewPin ? "cursor-crosshair" : ""
            }`}
          >
            <svg
              viewBox="0 0 200 150"
              className="w-full h-full text-stone-900 select-none pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* Roof & Windshield */}
              <path d="M 46 62 L 62 18 L 138 18 L 154 62 Z" fill="#F4F4F5" />
              <line x1="62" y1="18" x2="62" y2="62" stroke="#D4D4D8" strokeWidth="1" />
              <line x1="138" y1="18" x2="138" y2="62" stroke="#D4D4D8" strokeWidth="1" />

              {/* Hood & Main Body Contour */}
              <path
                d="M 28 62 C 28 62 55 58 100 58 C 145 58 172 62 172 62 C 182 62 188 72 188 88 L 188 116 C 188 122 182 126 176 126 L 160 126 C 156 126 156 118 156 118 L 44 118 C 44 118 44 126 40 126 L 24 126 C 18 126 12 122 12 116 L 12 88 C 12 72 18 62 28 62 Z"
                fill="#FFFFFF"
              />

              {/* Headlights (Authentic Maltese Hatchback Contours) */}
              <path d="M 24 72 L 52 72 C 48 88 44 92 22 86 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.5" />
              <circle cx="36" cy="80" r="5" fill="#FFFFFF" stroke="#CA8A04" strokeWidth="1" />
              <path d="M 176 72 L 148 72 C 152 88 156 92 178 86 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.5" />
              <circle cx="164" cy="80" r="5" fill="#FFFFFF" stroke="#CA8A04" strokeWidth="1" />

              {/* Upper Grille with Pit Stop Logo Notch */}
              <path d="M 64 74 L 136 74 C 132 82 124 85 100 85 C 76 85 68 82 64 74 Z" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.2" />

              {/* Lower Bumper Air Dam & Fog Lights */}
              <rect x="52" y="98" width="96" height="16" rx="3" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.2" />
              <line x1="72" y1="98" x2="72" y2="114" stroke="#A1A1AA" strokeWidth="1" />
              <line x1="100" y1="98" x2="100" y2="114" stroke="#A1A1AA" strokeWidth="1" />
              <line x1="128" y1="98" x2="128" y2="114" stroke="#A1A1AA" strokeWidth="1" />
              <rect x="26" y="100" width="16" height="8" rx="2" fill="#FAFAFA" stroke="#71717A" strokeWidth="1" />
              <rect x="158" y="100" width="16" height="8" rx="2" fill="#FAFAFA" stroke="#71717A" strokeWidth="1" />

              {/* Malta Registration Plate */}
              <rect x="74" y="87" width="52" height="12" rx="2" fill="#FFFFFF" stroke="#18181B" strokeWidth="1" />
              <text x="100" y="96" fontSize="6.5" fontFamily="monospace" fontWeight="bold" textAnchor="middle" fill="#000" stroke="none">PIT STOP</text>

              {/* Side Mirrors */}
              <path d="M 44 64 L 22 56 L 22 68 Z" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.2" />
              <path d="M 156 64 L 178 56 L 178 68 Z" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.2" />

              {/* Wheels */}
              <rect x="18" y="112" width="18" height="24" rx="4" fill="#27272A" stroke="#18181B" strokeWidth="1.5" />
              <rect x="164" y="112" width="18" height="24" rx="4" fill="#27272A" stroke="#18181B" strokeWidth="1.5" />
            </svg>

            {/* Render Pins on Front View */}
            {renderPinsForView("front")}
          </div>
        </div>

        {/* VIEW 2: PASSENGER SIDE PROFILE (Facing Left) */}
        <div className="border border-stone-200/70 rounded-xl p-3 bg-stone-50/50 flex flex-col items-center relative group">
          <div className="w-full flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              2. Passenger Side Profile
            </span>
            {canDropNewPin && (
              <span className="text-[9px] font-mono text-stone-400 group-hover:text-orange-600 transition">
                Tap to pin mark
              </span>
            )}
          </div>
          <div
            onClick={(e) => handleViewClick(e, "passenger", "Passenger Side Profile")}
            className={`w-full aspect-[2/1] relative flex items-center justify-center ${
              canDropNewPin ? "cursor-crosshair" : ""
            }`}
          >
            <svg
              viewBox="0 0 280 130"
              className="w-full h-full text-stone-900 select-none pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* Silhouette facing left */}
              <path
                d="M 265 92 L 245 92 C 240 70 215 70 210 92 L 95 92 C 90 70 65 70 60 92 L 20 92 C 12 92 8 85 8 76 C 8 68 18 64 36 60 L 80 54 L 125 24 L 205 24 L 245 42 L 260 52 C 270 56 272 65 272 74 C 272 85 270 92 265 92 Z"
                fill="#FFFFFF"
              />
              {/* Windows */}
              <path d="M 88 52 L 128 28 L 165 28 L 165 52 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />
              <path d="M 172 28 L 202 28 L 235 46 L 240 52 L 172 52 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />
              {/* Door Seams */}
              <line x1="168" y1="28" x2="168" y2="88" stroke="#A1A1AA" strokeWidth="1.2" />
              <line x1="94" y1="52" x2="94" y2="88" stroke="#A1A1AA" strokeWidth="1.2" />
              {/* Handles */}
              <rect x="144" y="56" width="12" height="3" rx="1.5" fill="#18181B" stroke="none" />
              <rect x="180" y="56" width="12" height="3" rx="1.5" fill="#18181B" stroke="none" />
              {/* Front & Rear Wheels (Alloy Styling) */}
              <circle cx="78" cy="92" r="22" fill="#27272A" stroke="#18181B" strokeWidth="2" />
              <circle cx="78" cy="92" r="12" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.5" />
              <circle cx="78" cy="92" r="4" fill="#18181B" stroke="none" />
              <circle cx="228" cy="92" r="22" fill="#27272A" stroke="#18181B" strokeWidth="2" />
              <circle cx="228" cy="92" r="12" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.5" />
              <circle cx="228" cy="92" r="4" fill="#18181B" stroke="none" />
              {/* Front Lamp Wrap */}
              <path d="M 12 74 L 28 66 L 36 78 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1" />
              {/* Rear Lamp Wrap */}
              <path d="M 268 64 L 255 64 L 258 76 L 268 74 Z" fill="#EF4444" stroke="#DC2626" strokeWidth="1" />
            </svg>

            {renderPinsForView("passenger")}
          </div>
        </div>

        {/* VIEW 3: REAR VIEW */}
        <div className="border border-stone-200/70 rounded-xl p-3 bg-stone-50/50 flex flex-col items-center relative group">
          <div className="w-full flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              3. Rear View (Boot, Glass &amp; Lights)
            </span>
            {canDropNewPin && (
              <span className="text-[9px] font-mono text-stone-400 group-hover:text-orange-600 transition">
                Tap to pin mark
              </span>
            )}
          </div>
          <div
            onClick={(e) => handleViewClick(e, "rear", "Rear View")}
            className={`w-full max-w-[210px] aspect-[4/3] relative flex items-center justify-center ${
              canDropNewPin ? "cursor-crosshair" : ""
            }`}
          >
            <svg
              viewBox="0 0 200 150"
              className="w-full h-full text-stone-900 select-none pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* Roof & Rear Windshield */}
              <path d="M 48 60 L 64 22 L 136 22 L 152 60 Z" fill="#F4F4F5" />
              <line x1="100" y1="22" x2="100" y2="60" stroke="#D4D4D8" strokeWidth="1" strokeDasharray="3 3" />

              {/* Trunk Hatch & Main Rear Body */}
              <path
                d="M 26 60 C 26 60 55 58 100 58 C 145 58 174 60 174 60 C 184 60 188 72 188 88 L 188 116 C 188 122 182 126 176 126 L 160 126 C 156 126 156 118 156 118 L 44 118 C 44 118 44 126 40 126 L 24 126 C 18 126 12 122 12 116 L 12 88 C 12 72 16 60 26 60 Z"
                fill="#FFFFFF"
              />

              {/* Rear Tail Lamps */}
              <path d="M 20 70 L 46 70 C 42 90 38 94 18 86 Z" fill="#EF4444" stroke="#DC2626" strokeWidth="1.5" />
              <path d="M 180 70 L 154 70 C 158 90 162 94 182 86 Z" fill="#EF4444" stroke="#DC2626" strokeWidth="1.5" />

              {/* Boot Hatch Seam Line */}
              <path d="M 44 60 L 50 102 L 150 102 L 156 60" stroke="#A1A1AA" strokeWidth="1.2" />

              {/* Number Plate & Handle */}
              <rect x="72" y="78" width="56" height="15" rx="2" fill="#FFFFFF" stroke="#18181B" strokeWidth="1.2" />
              <text x="100" y="89" fontSize="7" fontFamily="monospace" fontWeight="bold" textAnchor="middle" fill="#000" stroke="none">MALTA</text>
              <rect x="88" y="72" width="24" height="3" rx="1.5" fill="#71717A" stroke="none" />

              {/* Rear Bumper & Reflector Inserts */}
              <rect x="24" y="106" width="16" height="5" rx="1.5" fill="#EF4444" stroke="#DC2626" strokeWidth="1" />
              <rect x="160" y="106" width="16" height="5" rx="1.5" fill="#EF4444" stroke="#DC2626" strokeWidth="1" />
              <circle cx="148" cy="120" r="4" fill="#52525B" stroke="#27272A" strokeWidth="1" />

              {/* Wheels */}
              <rect x="18" y="112" width="18" height="24" rx="4" fill="#27272A" stroke="#18181B" strokeWidth="1.5" />
              <rect x="164" y="112" width="18" height="24" rx="4" fill="#27272A" stroke="#18181B" strokeWidth="1.5" />
            </svg>

            {renderPinsForView("rear")}
          </div>
        </div>

        {/* VIEW 4: DRIVER SIDE PROFILE (Facing Right) */}
        <div className="border border-stone-200/70 rounded-xl p-3 bg-stone-50/50 flex flex-col items-center relative group">
          <div className="w-full flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              4. Driver Side Profile
            </span>
            {canDropNewPin && (
              <span className="text-[9px] font-mono text-stone-400 group-hover:text-orange-600 transition">
                Tap to pin mark
              </span>
            )}
          </div>
          <div
            onClick={(e) => handleViewClick(e, "driver", "Driver Side Profile")}
            className={`w-full aspect-[2/1] relative flex items-center justify-center ${
              canDropNewPin ? "cursor-crosshair" : ""
            }`}
          >
            <svg
              viewBox="0 0 280 130"
              className="w-full h-full text-stone-900 select-none pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* Silhouette facing right */}
              <path
                d="M 15 92 L 35 92 C 40 70 65 70 70 92 L 185 92 C 190 70 215 70 220 92 L 260 92 C 268 92 272 85 272 76 C 272 68 262 64 244 60 L 200 54 L 155 24 L 75 24 L 35 42 L 20 52 C 10 56 8 65 8 74 C 8 85 10 92 15 92 Z"
                fill="#FFFFFF"
              />
              {/* Windows */}
              <path d="M 192 52 L 152 28 L 115 28 L 115 52 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />
              <path d="M 108 28 L 78 28 L 45 46 L 40 52 L 108 52 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />
              {/* Door Seams */}
              <line x1="112" y1="28" x2="112" y2="88" stroke="#A1A1AA" strokeWidth="1.2" />
              <line x1="186" y1="52" x2="186" y2="88" stroke="#A1A1AA" strokeWidth="1.2" />
              {/* Handles */}
              <rect x="124" y="56" width="12" height="3" rx="1.5" fill="#18181B" stroke="none" />
              <rect x="88" y="56" width="12" height="3" rx="1.5" fill="#18181B" stroke="none" />
              {/* Fuel Flap */}
              <rect x="42" y="58" width="10" height="12" rx="2" stroke="#A1A1AA" strokeWidth="1" fill="#FAFAFA" />
              {/* Wheels */}
              <circle cx="52" cy="92" r="22" fill="#27272A" stroke="#18181B" strokeWidth="2" />
              <circle cx="52" cy="92" r="12" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.5" />
              <circle cx="52" cy="92" r="4" fill="#18181B" stroke="none" />
              <circle cx="202" cy="92" r="22" fill="#27272A" stroke="#18181B" strokeWidth="2" />
              <circle cx="202" cy="92" r="12" fill="#E4E4E7" stroke="#71717A" strokeWidth="1.5" />
              <circle cx="202" cy="92" r="4" fill="#18181B" stroke="none" />
              {/* Front Lamp */}
              <path d="M 268 74 L 252 66 L 244 78 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1" />
              {/* Rear Lamp */}
              <path d="M 12 64 L 25 64 L 22 76 L 12 74 Z" fill="#EF4444" stroke="#DC2626" strokeWidth="1" />
            </svg>

            {renderPinsForView("driver")}
          </div>
        </div>

        {/* VIEW 5: TOP AERIAL VIEW (Spans full width on desktop) */}
        <div className="md:col-span-2 border border-stone-200/70 rounded-xl p-3 bg-stone-50/50 flex flex-col items-center relative group">
          <div className="w-full flex items-center justify-between mb-1.5 px-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              5. Top Aerial View (Roof, Bonnet &amp; Boot)
            </span>
            {canDropNewPin && (
              <span className="text-[9px] font-mono text-stone-400 group-hover:text-orange-600 transition">
                Tap to pin mark
              </span>
            )}
          </div>
          <div
            onClick={(e) => handleViewClick(e, "aerial", "Top Aerial View")}
            className={`w-full max-w-[420px] aspect-[2.4/1] relative flex items-center justify-center ${
              canDropNewPin ? "cursor-crosshair" : ""
            }`}
          >
            <svg
              viewBox="0 0 320 130"
              className="w-full h-full text-stone-900 select-none pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* Outer Body Boundary */}
              <path
                d="M 32 32 C 22 32 16 46 16 65 C 16 84 22 98 32 98 L 275 98 C 292 98 304 84 304 65 C 304 46 292 32 275 32 Z"
                fill="#FFFFFF"
              />

              {/* Front Windscreen */}
              <path d="M 85 36 L 102 46 L 102 84 L 85 94 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />

              {/* Roof Panel with Sunroof Line */}
              <rect x="110" y="42" width="105" height="46" rx="4" fill="#FAFAFA" stroke="#A1A1AA" strokeWidth="1.2" />
              <line x1="150" y1="42" x2="150" y2="88" stroke="#D4D4D8" strokeWidth="1" strokeDasharray="3 3" />

              {/* Rear Windscreen */}
              <path d="M 224 45 L 244 38 L 244 92 L 224 85 Z" fill="#F4F4F5" stroke="#71717A" strokeWidth="1.2" />

              {/* Centerlines & Seams */}
              <line x1="20" y1="65" x2="80" y2="65" stroke="#D4D4D8" strokeWidth="1" />
              <line x1="250" y1="65" x2="300" y2="65" stroke="#D4D4D8" strokeWidth="1" />

              {/* Side Mirrors */}
              <rect x="88" y="22" width="10" height="8" rx="2" fill="#71717A" stroke="#18181B" strokeWidth="1" />
              <rect x="88" y="100" width="10" height="8" rx="2" fill="#71717A" stroke="#18181B" strokeWidth="1" />
            </svg>

            {renderPinsForView("aerial")}
          </div>
        </div>
      </div>

      {/* New Pin Creation Modal (with Optional Photo Attachment for This Position) */}
      {activePinPrompt && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActivePinPrompt(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-stone-200 animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-6 h-6 rounded-full text-white text-xs font-bold flex items-center justify-center ${
                    effectiveMode === "admin-return-damage" ? "bg-rose-600" : "bg-orange-600"
                  }`}
                >
                  {pins.length + 1}
                </span>
                <div>
                  <span className="font-bold text-stone-900 text-sm block">
                    {effectiveMode === "admin-return-damage"
                      ? `Return Damage on ${activePinPrompt.viewLabel}`
                      : `Mark on ${activePinPrompt.viewLabel}`}
                  </span>
                  <span className="text-[10px] font-mono text-stone-400">
                    Position ({activePinPrompt.x}%, {activePinPrompt.y}%)
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivePinPrompt(null)}
                className="text-stone-400 hover:text-stone-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-stone-700 block">
                {effectiveMode === "admin-return-damage"
                  ? "Return Damage Description:"
                  : "Condition Description:"}
              </label>
              <input
                type="text"
                value={promptNote}
                onChange={(e) => setPromptNote(e.target.value)}
                placeholder="e.g. 2cm bumper stone chip, alloy scuff..."
                className="w-full text-xs px-3 py-2 border border-stone-300 rounded-lg focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSavePin()
                }}
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {(effectiveMode === "admin-return-damage"
                  ? ["New bumper scratch", "Door dent", "Curbed wheel", "Broken lens"]
                  : ["Stone chip", "Light scratch", "Wheel curb scuff", "Clean"]
                ).map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setPromptNote(sample)}
                    className="text-[10px] bg-stone-100 hover:bg-stone-200 px-2 py-0.5 rounded text-stone-700 cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Photo for This Exact Pin Position */}
            <div className="space-y-2 pt-2 border-t border-stone-100">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-stone-700">
                  {effectiveMode === "admin-return-damage"
                    ? "Return Damage Photo (Optional)"
                    : "Photo at This Position (Optional)"}
                </label>
                <input
                  ref={newPinFileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const compressed = await compressPinImageFile(file).catch(() => undefined)
                    if (compressed) setPromptPhoto(compressed)
                    if (e.target) e.target.value = ""
                  }}
                />
                <button
                  type="button"
                  onClick={() => newPinFileRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 text-[11px] font-bold cursor-pointer"
                >
                  {promptPhoto ? "Replace Photo" : "+ Attach Photo"}
                </button>
              </div>
              {promptPhoto ? (
                <div className="relative rounded-lg overflow-hidden border border-stone-200 aspect-[16/9] bg-stone-100">
                  <img src={promptPhoto} alt="Pin Preview" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPromptPhoto(undefined)}
                    className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-stone-400">
                  Adding a photo is optional and based on customer / admin preference.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
              <button
                type="button"
                onClick={() => setActivePinPrompt(null)}
                className="px-3 py-1.5 text-xs text-stone-600 font-semibold hover:bg-stone-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePin}
                className={`px-4 py-1.5 text-xs text-white font-bold rounded-lg shadow-xs cursor-pointer ${
                  effectiveMode === "admin-return-damage"
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-orange-600 hover:bg-orange-700"
                }`}
              >
                Save Pin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Pin Inspector / Side-by-Side Before & Return Damage Modal */}
      {selectedPin && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedPinId(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-stone-200 animate-fadeIn max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-6 h-6 rounded-full text-white text-xs font-bold flex items-center justify-center ${
                    selectedPin.damagePhoto || selectedPin.damageNote
                      ? "bg-rose-600"
                      : "bg-orange-600"
                  }`}
                >
                  {pins.indexOf(selectedPin) + 1}
                </span>
                <div>
                  <span className="font-bold text-stone-900 text-sm block">
                    {selectedPin.viewLabel}
                  </span>
                  <span className="text-[10px] font-mono text-stone-400">
                    Pin Position ({selectedPin.x}%, {selectedPin.y}%)
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPinId(null)}
                className="text-stone-400 hover:text-stone-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Pre-Handover Record Section */}
            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  1. Before Key Handover
                </span>
                {!canEditPreHandover && (
                  <span className="text-[10px] font-mono text-stone-500 bg-white px-1.5 py-0.5 rounded border border-stone-200">
                    Locked
                  </span>
                )}
              </div>

              {canEditPreHandover ? (
                <>
                  <input
                    type="text"
                    value={editNoteDraft}
                    onChange={(e) => setEditNoteDraft(e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-semibold text-stone-700">
                      Pre-Handover Photo (Optional)
                    </span>
                    <input
                      ref={editBeforeFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const compressed = await compressPinImageFile(file).catch(() => undefined)
                        if (compressed) setEditBeforePhotoDraft(compressed)
                        if (e.target) e.target.value = ""
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => editBeforeFileRef.current?.click()}
                      className="px-2 py-1 rounded bg-white border border-stone-300 text-[10px] font-bold text-stone-800 hover:bg-stone-100 cursor-pointer"
                    >
                      {editBeforePhotoDraft ? "Replace Photo" : "+ Add Photo"}
                    </button>
                  </div>
                  {editBeforePhotoDraft && (
                    <div className="relative rounded-lg overflow-hidden border border-stone-200 aspect-[16/9] bg-white">
                      <img
                        src={editBeforePhotoDraft}
                        alt="Before Handover"
                        className="w-full h-full object-cover cursor-pointer"
                        onClick={() =>
                          setZoomPhoto({
                            url: editBeforePhotoDraft,
                            title: `${selectedPin.viewLabel} — Before Handover`,
                          })
                        }
                      />
                      <button
                        type="button"
                        onClick={() => setEditBeforePhotoDraft(undefined)}
                        className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs font-medium text-stone-800">{selectedPin.note}</p>
                  {selectedPin.beforePhoto ? (
                    <div
                      className="rounded-lg overflow-hidden border border-stone-200 aspect-[16/9] bg-white cursor-pointer"
                      onClick={() =>
                        setZoomPhoto({
                          url: selectedPin.beforePhoto!,
                          title: `${selectedPin.viewLabel} — Before Handover`,
                        })
                      }
                    >
                      <img
                        src={selectedPin.beforePhoto}
                        alt="Before Handover"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] text-stone-400 italic">
                      No pre-handover photo attached at this position.
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Return / Damage Audit Section at the SAME Pin Position */}
            {(canEditReturnDamage || selectedPin.damagePhoto || selectedPin.damageNote) && (
              <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-800">
                    2. Return Key Inspection &amp; Damage Check
                  </span>
                  <span className="text-[10px] font-mono font-bold text-rose-700 bg-white px-1.5 py-0.5 rounded border border-rose-200">
                    Admin Only
                  </span>
                </div>

                {canEditReturnDamage ? (
                  <>
                    <p className="text-[10px] text-rose-800/80">
                      Only attach a return photo if new damage is reported at this position; otherwise leave blank to preserve the pre-handover record.
                    </p>
                    <input
                      type="text"
                      value={editDamageNoteDraft}
                      onChange={(e) => setEditDamageNoteDraft(e.target.value)}
                      placeholder="Optional return damage note (leave blank if no damage)..."
                      className="w-full text-xs px-2.5 py-1.5 bg-white border border-rose-200 rounded-lg"
                    />
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] font-semibold text-rose-900">
                        Return Damage Photo
                      </span>
                      <input
                        ref={editDamageFileRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          const compressed = await compressPinImageFile(file).catch(() => undefined)
                          if (compressed) setEditDamagePhotoDraft(compressed)
                          if (e.target) e.target.value = ""
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => editDamageFileRef.current?.click()}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                      >
                        {editDamagePhotoDraft ? "Replace Damage Photo" : "+ Upload Damage Photo"}
                      </button>
                    </div>
                    {editDamagePhotoDraft && (
                      <div className="relative rounded-lg overflow-hidden border border-rose-200 aspect-[16/9] bg-white">
                        <img
                          src={editDamagePhotoDraft}
                          alt="Return Damage"
                          className="w-full h-full object-cover cursor-pointer"
                          onClick={() =>
                            setZoomPhoto({
                              url: editDamagePhotoDraft,
                              title: `${selectedPin.viewLabel} — Return Damage`,
                            })
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setEditDamagePhotoDraft(undefined)}
                          className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold cursor-pointer"
                        >
                          Clear Photo
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {selectedPin.damageNote && (
                      <p className="text-xs font-semibold text-rose-900">
                        {selectedPin.damageNote}
                      </p>
                    )}
                    {selectedPin.damagePhoto && (
                      <div
                        className="rounded-lg overflow-hidden border border-rose-200 aspect-[16/9] bg-white cursor-pointer"
                        onClick={() =>
                          setZoomPhoto({
                            url: selectedPin.damagePhoto!,
                            title: `${selectedPin.viewLabel} — Return Damage`,
                          })
                        }
                      >
                        <img
                          src={selectedPin.damagePhoto}
                          alt="Return Damage"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-stone-100">
              {canEditPreHandover && onRemovePin ? (
                <button
                  type="button"
                  onClick={() => {
                    onRemovePin(selectedPin.id)
                    setSelectedPinId(null)
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                >
                  Delete Pin
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPinId(null)}
                  className="px-3 py-1.5 text-xs text-stone-600 font-semibold hover:bg-stone-100 rounded-lg cursor-pointer"
                >
                  Close
                </button>
                {(canEditPreHandover || canEditReturnDamage) && onUpdatePin && (
                  <button
                    type="button"
                    onClick={handleSavePinEdits}
                    className="px-4 py-1.5 text-xs bg-stone-900 hover:bg-black text-white font-bold rounded-lg shadow-xs cursor-pointer"
                  >
                    Save Changes
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <div className="max-w-2xl w-full space-y-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between text-white text-xs">
              <span className="font-bold">{zoomPhoto.title}</span>
              <button
                type="button"
                onClick={() => setZoomPhoto(null)}
                className="px-2.5 py-1 bg-white/10 hover:bg-white/20 rounded-lg font-bold cursor-pointer"
              >
                Close ✕
              </button>
            </div>
            <img
              src={zoomPhoto.url}
              alt={zoomPhoto.title}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-black"
            />
          </div>
        </div>
      )}

      {/* Itemized Pinned Marks List */}
      {pins.length > 0 && (
        <div className="bg-orange-50/50 border border-orange-200/80 rounded-xl p-3 sm:p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between border-b border-orange-100 pb-1.5">
            <span className="font-bold text-stone-900 font-heading text-xs flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-orange-500" />
              Recorded Condition &amp; Damage Pins ({pins.length})
            </span>
            <span className="text-[10px] font-mono text-stone-500">
              Clause 2: Tap pin to inspect / compare photos
            </span>
          </div>
          <div className="space-y-1.5">
            {pins.map((p, idx) => {
              const hasDmg = Boolean(p.damagePhoto || p.damageNote)
              return (
                <div
                  key={p.id}
                  onClick={() => openPinInspector(p)}
                  className={`flex items-center justify-between gap-2 bg-white px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer transition hover:border-orange-300 ${
                    hasDmg ? "border-rose-200 bg-rose-50/30" : "border-orange-100"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full text-white text-[9px] font-bold flex items-center justify-center shrink-0 ${
                        hasDmg ? "bg-rose-600" : "bg-orange-600"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-stone-800">{p.viewLabel}:</span>
                        <span className="text-stone-600 truncate">{p.note}</span>
                      </div>
                      {hasDmg && (
                        <div className="text-[10px] font-semibold text-rose-700 mt-0.5">
                          Return Damage: {p.damageNote || "Photo logged by Admin"}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.beforePhoto && (
                      <img
                        src={p.beforePhoto}
                        alt="Before"
                        className="w-8 h-8 rounded object-cover border border-stone-200"
                        title="Before Handover Photo"
                      />
                    )}
                    {p.damagePhoto && (
                      <img
                        src={p.damagePhoto}
                        alt="Return Damage"
                        className="w-8 h-8 rounded object-cover border-2 border-rose-400"
                        title="Return Damage Photo"
                      />
                    )}
                    <span className="text-[10px] font-bold text-stone-500 px-1.5 py-0.5 bg-stone-100 rounded">
                      {canEditReturnDamage
                        ? hasDmg
                          ? "Edit"
                          : "+ Damage"
                        : canEditPreHandover
                        ? "Edit"
                        : "View"}
                    </span>
                    {canEditPreHandover && onRemovePin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRemovePin(p.id)
                        }}
                        className="text-stone-400 hover:text-red-600 p-1 cursor-pointer transition text-xs"
                        title="Remove Pin"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
