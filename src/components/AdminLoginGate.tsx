import React from "react"
import AdminAuthForm from "./AdminAuthForm"

interface AdminLoginGateProps {
  onSuccess: () => void
  onNavigateHome: () => void
  initialResetToken?: string | null
  initialResetEmail?: string | null
  onClearResetToken?: () => void
}

export default function AdminLoginGate({
  onSuccess,
  onNavigateHome,
  initialResetToken = null,
  initialResetEmail = null,
  onClearResetToken,
}: AdminLoginGateProps) {
  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-12 bg-[#FAF7F2]">
      <div className="w-full max-w-md bg-[#141619] rounded-3xl p-8 sm:p-10 text-white shadow-2xl border border-stone-800 space-y-6">
        <div className="text-center space-y-3">
          <div className="flex justify-center pb-1">
            <div className="w-12 h-12 rounded-2xl bg-orange-600 text-white flex items-center justify-center font-black text-xl shadow-lg border border-orange-500/30">
              P
            </div>
          </div>
          <div className="inline-block px-3 py-1 rounded-full bg-orange-950/80 border border-orange-800/60 text-orange-400 text-[10px] font-extrabold uppercase tracking-wider font-mono">
            Restricted Operational Console
          </div>
          <h2 className="text-2xl font-black tracking-tight font-heading">
            Admin Authentication
          </h2>
          <p className="text-xs text-stone-400 leading-relaxed max-w-xs mx-auto">
            Authorized fleet managers only. Sign in with your Pit Stop admin
            email and password to access live fleet telemetry and dispatch.
          </p>
        </div>

        <AdminAuthForm
          onSuccess={onSuccess}
          initialResetToken={initialResetToken}
          initialResetEmail={initialResetEmail}
          onClearResetToken={onClearResetToken}
          passcodeButtonLabel="Authorize & Unlock Console"
        />

        <div className="pt-2 border-t border-stone-800 text-center">
          <button
            type="button"
            onClick={onNavigateHome}
            className="text-xs font-semibold text-stone-400 hover:text-white transition cursor-pointer"
          >
            &larr; Return to Customer Storefront
          </button>
        </div>
      </div>
    </div>
  )
}
