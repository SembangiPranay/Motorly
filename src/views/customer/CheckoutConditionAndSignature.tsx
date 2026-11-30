import React, { useRef, useState, useEffect } from "react"
import { CheckIcon, ShieldIcon } from "../../components/Icons"
import { compressConditionImageFile } from "../../utils/imageCompression"
import PitStop5ViewSchematic, { ConditionPin } from "../../components/contract/PitStop5ViewSchematic"

interface CheckoutConditionAndSignatureProps {
  clientSignature: string
  setClientSignature: (sig: string) => void
  conditionNotes?: string
  setConditionNotes?: (notes: string) => void
  onOpenLegalModal?: (tab: "privacy" | "terms" | "deposit" | "insurance") => void
  conditionPhotos?: string[]
  setConditionPhotos?: (photos: string[]) => void
  conditionPins?: ConditionPin[]
  setConditionPins?: (pins: ConditionPin[]) => void
}

export default function CheckoutConditionAndSignature({
  clientSignature,
  setClientSignature,
  conditionNotes = "",
  setConditionNotes,
  onOpenLegalModal,
  conditionPins = [],
  setConditionPins,
}: CheckoutConditionAndSignatureProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadRevision = useRef(0)
  const [uploadError, setUploadError] = useState("")
  const [uploading, setUploading] = useState(false)
  const [isDrawing, setIsDrawing] = useState(false)
  const [hasDrawn, setHasDrawn] = useState(false)
  const [typedName, setTypedName] = useState("")
  const [signatureMode, setSignatureMode] = useState<"draw" | "type" | "upload">("draw")
  const [showPaperModal, setShowPaperModal] = useState(false)
  const [conditionAcknowledged, setConditionAcknowledged] = useState(true)

  // Setup canvas drawing context
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.strokeStyle = "#17191C"
    ctx.lineWidth = 2.5
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
  }, [signatureMode])

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    setIsDrawing(true)
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const rect = canvas.getBoundingClientRect()
    const x = "touches" in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left
    const y = "touches" in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const rect = canvas.getBoundingClientRect()
    const x = "touches" in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left
    const y = "touches" in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top
    ctx.lineTo(x, y)
    ctx.stroke()
    setHasDrawn(true)
  }

  const stopDrawing = () => {
    if (isDrawing && canvasRef.current) {
      setIsDrawing(false)
      const dataUrl = canvasRef.current.toDataURL("image/png")
      setClientSignature(dataUrl)
    }
  }

  const clearSignature = () => {
    uploadRevision.current++
    const canvas = canvasRef.current
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height)
    setIsDrawing(false)
    setHasDrawn(false)
    setTypedName("")
    setClientSignature("")
    setUploading(false)
    setUploadError("")
  }

  const chooseSignatureMode = (mode: "draw" | "type") => {
    if (mode === signatureMode) return
    clearSignature()
    setSignatureMode(mode)
  }

  const uploadSignature = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ""
    if (!file) return

    const revision = ++uploadRevision.current
    setUploading(true)
    setUploadError("")
    try {
      if (file.type && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        throw new Error("Choose a PNG, JPG, or WebP image.")
      }
      const image = await compressConditionImageFile(file, 600, 0.9, "image/png")
      if (uploadRevision.current !== revision) return
      setIsDrawing(false)
      setHasDrawn(false)
      setTypedName("")
      setClientSignature(image)
      setSignatureMode("upload")
    } catch (error) {
      if (uploadRevision.current === revision) {
        setUploadError(error instanceof Error ? error.message : "Could not upload the signature.")
      }
    } finally {
      if (uploadRevision.current === revision) setUploading(false)
    }
  }

  const applyTypedSignature = (name: string) => {
    setTypedName(name)
    if (!name.trim()) {
      setClientSignature("")
      return
    }
    const canvas = document.createElement("canvas")
    canvas.width = 400
    canvas.height = 120
    const ctx = canvas.getContext("2d")
    if (ctx) {
      ctx.fillStyle = "#FFFFFF"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = "#17191C"
      ctx.font = "italic 32px 'Brush Script MT', 'Dancing Script', cursive, serif"
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText(name.trim(), 200, 60)
      setClientSignature(canvas.toDataURL("image/png"))
    }
  }

  return (
    <div className="bg-white rounded-xl border border-stone-200/90 p-5 sm:p-6 shadow-xs space-y-6">
      {/* Header */}
      <div className="flex items-center gap-2.5 border-b border-stone-100 pb-3">
        <span className="w-7 h-7 rounded-lg bg-[#17191C] text-white text-xs font-black flex items-center justify-center">
          6
        </span>
        <div className="flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#17191C] font-heading flex items-center gap-2">
              <span>Vehicle Condition Specification &amp; Client Endorsement</span>
              <span className="text-[10px] uppercase font-mono font-bold bg-orange-100 text-orange-800 px-2 py-0.5 rounded-full border border-orange-200">
                Official Paper Form
              </span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPaperModal(true)}
                className="text-[10px] font-mono font-bold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-2 py-0.5 rounded border border-orange-200 transition cursor-pointer"
              >
                View Physical Contract Form ↗
              </button>
              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Clause 2: Fair Wear &amp; Tear
              </span>
            </div>
          </div>
          <p className="text-[11px] text-stone-500 mt-0.5">
            Pre-rental vehicle bodywork standard from Pit Stop Car Hire (36 Triq Il-Kbira, Mgarr). Physical walkaround inspection &amp; departure photos occur at key handover.
          </p>
        </div>
      </div>

      {/* Reassuring Handover Inspection Notice */}
      <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200/90 flex items-start gap-3">
        <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5 font-bold text-xs">
          ⓘ
        </div>
        <div className="text-xs text-amber-950 space-y-1">
          <p className="font-bold text-amber-900">
            Official Pre-Rental Condition Inspection Notice (At Key Handover)
          </p>
          <p className="text-[11px] text-amber-800/90 leading-relaxed">
            Before receiving your keys, you or our Mgarr station manager can optionally tap any position on the 5-view diagram below to mark pre-existing marks and attach an optional photo. Once keys are handed over, pre-rental photos lock and only Admin can log return damage if reported. Under <strong>Clause 2</strong>, fair wear &amp; tear is excepted.
          </p>
        </div>
      </div>

      {/* 5-View Technical Diagram (Interactive Optional Pre-Handover Pinning & Photo per Pin) */}
      <div className="bg-stone-50/70 border border-stone-200/80 rounded-xl p-3.5 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            <span className="text-xs font-bold text-stone-900 font-heading">
              Pit Stop 5-View Vehicle Schematic (Front, Rear, Sides &amp; Aerial)
            </span>
          </div>
          <span className="text-[10px] font-mono text-stone-500">
            Fair Wear &amp; Tear Excepted (Clause 2)
          </span>
        </div>

        <PitStop5ViewSchematic
          pins={conditionPins}
          mode="pre-handover"
          actorRole="customer"
          onAddPin={(pin) => setConditionPins?.([...conditionPins, pin])}
          onUpdatePin={(updated) =>
            setConditionPins?.(
              conditionPins.map((p) => (p.id === updated.id ? updated : p))
            )
          }
          onRemovePin={(id) =>
            setConditionPins?.(conditionPins.filter((p) => p.id !== id))
          }
        />

        {/* Condition Check Confirmation */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200/80 text-xs">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={conditionAcknowledged}
              onChange={(e) => setConditionAcknowledged(e.target.checked)}
              className="w-4 h-4 rounded text-orange-600 focus:ring-orange-500 border-stone-300"
            />
            <span className="font-semibold text-[11px] text-stone-800">
              I acknowledge the vehicle will be received in good mechanical order with exterior, tyres, and glass inspected at handover (Clause 2).
            </span>
          </label>
        </div>
      </div>

      {/* Client Signature Pad directly matching the paper's "Client signature: ____________" */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-stone-900 font-heading">
            <span>Client signature:</span>
            <span className="text-rose-500">*</span>
            <span className="text-[10px] font-normal text-stone-500">
              (Endorses 5-view condition standard &amp; 21 Pit Stop rental clauses)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={signatureMode === "draw"} onClick={() => chooseSignatureMode("draw")}
              className="rounded-md border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 aria-pressed:bg-stone-100">
              Draw signature
            </button>
            <button type="button" aria-pressed={signatureMode === "type"} onClick={() => chooseSignatureMode("type")}
              className="rounded-md border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 aria-pressed:bg-stone-100">
              Type name
            </button>
            <button type="button" disabled={uploading} onClick={() => uploadInputRef.current?.click()}
              className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-800 disabled:opacity-60">
              {uploading ? "Preparing image..." : signatureMode === "upload" ? "Replace signature image" : "Upload from device"}
            </button>
            {clientSignature && (
              <button type="button" onClick={() => {
                clearSignature()
                if (signatureMode === "upload") setSignatureMode("draw")
              }} className="px-1 text-xs font-semibold text-stone-600 hover:text-stone-900">
                Clear
              </button>
            )}
          </div>
        </div>

        <input ref={uploadInputRef} type="file" accept="image/png,image/jpeg,image/webp"
          aria-label="Signature image file" className="hidden" onChange={uploadSignature} />
        {uploadError && <p role="alert" className="text-xs text-rose-700">{uploadError}</p>}

        {signatureMode === "draw" ? (
          <div className="relative border-2 border-dashed border-stone-300 rounded-xl bg-stone-50/50 hover:bg-stone-50 transition-colors">
            <canvas
              ref={canvasRef}
              width={500}
              height={120}
              onMouseDown={startDrawing}
              onMouseMove={draw}
              onMouseUp={stopDrawing}
              onMouseLeave={stopDrawing}
              onTouchStart={startDrawing}
              onTouchMove={draw}
              onTouchEnd={stopDrawing}
              className="w-full h-28 cursor-crosshair touch-none"
            />
            {!hasDrawn && (
              <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center text-stone-400 text-xs">
                <span className="font-heading font-medium">Draw client signature with finger or mouse here</span>
                <span className="text-[10px] mt-0.5">Endorses condition inspection &amp; 21 Pit Stop terms</span>
              </div>
            )}
          </div>
        ) : signatureMode === "type" ? (
          <div className="space-y-2">
            <input
              type="text"
              placeholder="Type your full legal name to sign digitally"
              value={typedName}
              onChange={(e) => applyTypedSignature(e.target.value)}
              className="w-full px-4 py-2.5 border border-stone-300 rounded-xl text-base font-medium italic focus:outline-none focus:ring-2 focus:ring-[#F97316] bg-stone-50 text-stone-900"
            />
            {typedName && (
              <div className="p-3 bg-stone-100 rounded-lg border border-stone-200 text-center">
                <span className="font-serif italic text-2xl text-stone-900 tracking-wider">
                  {typedName}
                </span>
              </div>
            )}
          </div>
        ) : (
          <img src={clientSignature} alt="Uploaded client signature"
            className="max-h-32 max-w-full rounded-lg border border-stone-200 bg-white object-contain p-2" />
        )}

        {/* Signature Status & Legal Confirmation */}
        <div className="flex items-center justify-between text-[11px] text-stone-500 pt-1">
          <div className="flex items-center gap-1.5">
            {clientSignature ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span className="font-semibold text-emerald-800">
                  Signature attached to the rental agreement
                </span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span className="text-amber-800">
                  Please provide signature before booking submission
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenLegalModal?.("terms")}
            className="text-orange-600 hover:underline font-semibold cursor-pointer"
          >
            Review 21 Rental Clauses →
          </button>
        </div>
      </div>

      {/* Official Paper Contract Form Modal */}
      {showPaperModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-fadeIn"
          onClick={() => setShowPaperModal(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-stone-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-stone-900 text-white flex items-center justify-between shrink-0">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-orange-400 block">
                  Authentic Documentation
                </span>
                <h3 className="text-sm font-bold text-white font-heading">
                  Pit Stop Car Hire — Official Paper Rental Agreement (Malta)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPaperModal(false)}
                className="w-7 h-7 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 flex items-center justify-center text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 bg-stone-100 flex-1">
              <div className="bg-white p-3 rounded-xl border border-stone-200 space-y-2">
                <span className="text-[11px] font-bold text-stone-900 block">
                  Page 1: Contract Header, 5-View Schematic &amp; Client Signature
                </span>
                <img
                  src="/images/contract/pitstop_5view_master_sheet.png"
                  alt="Authentic 5-View Schematic from Pit Stop Contract"
                  className="w-full rounded-lg border border-stone-200"
                />
              </div>
              <div className="text-[11px] text-stone-600 bg-white p-3 rounded-xl border border-stone-200 space-y-1">
                <strong className="text-stone-900 block font-bold">Pit Stop Car Hire Operational Details:</strong>
                <p>• Central Garage: 36 Triq Il-Kbira, Mgarr, Malta</p>
                <p>• Emergency &amp; Fleet Telemetry: 99827192 / 99804255</p>
                <p>• Standard Excess: €700 (Waived to €0 with Collision Waiver)</p>
                <p>• Clauses: 21 Operating Clauses governing territorial use, wear &amp; tear, and extension notices.</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
