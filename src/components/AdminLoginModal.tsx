import React from "react"
import { createPortal } from "react-dom"
import { ShieldIcon } from "./Icons"
import AdminAuthForm from "./AdminAuthForm"

interface AdminLoginModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
}

export default function AdminLoginModal({
  isOpen,
  onClose,
  onSuccess,
}: AdminLoginModalProps) {
  if (!isOpen) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-md p-3 sm:p-4 overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-[#141619] text-white rounded-3xl max-w-md w-full max-h-[92vh] overflow-y-auto p-6 sm:p-8 shadow-2xl relative space-y-6 my-auto border border-stone-800 animate-scale-up"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-5 right-5 text-stone-400 hover:text-white p-1.5 rounded-full hover:bg-stone-800 transition-colors cursor-pointer"
          aria-label="Close"
        >
          ✕
        </button>

        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-orange-600/10 border border-orange-500/30 text-orange-500 flex items-center justify-center mx-auto shadow-inner">
            <ShieldIcon size={24} />
          </div>
          <span className="inline-block px-3 py-0.5 rounded-full bg-orange-950/80 border border-orange-800/60 text-orange-400 text-[10px] font-mono font-bold uppercase tracking-wider">
            Fleet Operations Console
          </span>
          <h3 className="text-xl sm:text-2xl font-black text-white font-heading">
            Admin Authentication
          </h3>
          <p className="text-xs text-stone-400 max-w-xs mx-auto leading-relaxed">
            Sign in with your Pit Stop administrator email and password to
            access fleet telemetry, reservations, and dispatch.
          </p>
        </div>

        <AdminAuthForm
          onSuccess={onSuccess}
          passcodeButtonLabel="Unlock Admin Panel"
        />
      </div>
    </div>,
    document.body,
  )
}
