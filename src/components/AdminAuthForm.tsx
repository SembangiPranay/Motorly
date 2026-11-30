import React, { useEffect, useState } from "react"
import { api } from "../services/api"
import { ArrowRightIcon, CheckIcon, LockIcon, MailIcon } from "./Icons"
import ForgotPasswordModal from "./ForgotPasswordModal"

interface AdminAuthFormProps {
  onSuccess: () => void
  initialResetToken?: string | null
  initialResetEmail?: string | null
  onClearResetToken?: () => void
  passcodeButtonLabel?: string
}

export default function AdminAuthForm({
  onSuccess,
  initialResetToken = null,
  initialResetEmail = null,
  onClearResetToken,
  passcodeButtonLabel = "Authorize & Unlock Console",
}: AdminAuthFormProps) {
  const [authMethod, setAuthMethod] = useState<"email" | "passcode">("email")
  const [emailInput, setEmailInput] = useState(
    initialResetEmail || "pitstopcarhire@gmail.com",
  )
  const [emailPassword, setEmailPassword] = useState("")
  const [showEmailPassword, setShowEmailPassword] = useState(false)
  const [passcode, setPasscode] = useState("")
  const [showPasscode, setShowPasscode] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [showForgotModal, setShowForgotModal] = useState(
    Boolean(initialResetToken),
  )

  useEffect(() => {
    if (initialResetToken) {
      setAuthMethod("email")
      if (initialResetEmail) setEmailInput(initialResetEmail)
      setShowForgotModal(true)
    }
  }, [initialResetToken, initialResetEmail])

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessNotice(null)
    setLoading(true)

    try {
      const res = await api.adminLogin(emailPassword, emailInput.trim())
      if (res.success) {
        setEmailPassword("")
        onSuccess()
      } else {
        setError(
          res.message || "Invalid administrator email or password. Access denied.",
        )
      }
    } catch {
      setError("Network error connecting to fleet authorization server.")
    } finally {
      setLoading(false)
    }
  }

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessNotice(null)
    setLoading(true)

    try {
      const res = await api.adminLogin(passcode)
      if (res.success) {
        setPasscode("")
        onSuccess()
      } else {
        setError(
          res.message || "Invalid administrator credentials. Access denied.",
        )
      }
    } catch {
      setError("Network error connecting to fleet authorization server.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {/* Tab Selection */}
      <div className="grid grid-cols-2 p-1 bg-stone-900 rounded-xl border border-stone-800 text-xs font-semibold">
        <button
          type="button"
          onClick={() => {
            setAuthMethod("email")
            setError(null)
          }}
          className={`py-2 rounded-lg transition-all flex items-center justify-center gap-2 cursor-pointer ${
            authMethod === "email"
              ? "bg-orange-600 text-white shadow-xs"
              : "text-stone-400 hover:text-white"
          }`}
        >
          <MailIcon size={14} />
          <span>Admin Email</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setAuthMethod("passcode")
            setError(null)
          }}
          className={`py-2 rounded-lg transition-all flex items-center justify-center gap-2 cursor-pointer ${
            authMethod === "passcode"
              ? "bg-orange-600 text-white shadow-xs"
              : "text-stone-400 hover:text-white"
          }`}
        >
          <LockIcon size={14} />
          <span>Master Passcode</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/80 border border-red-800/80 text-red-300 text-xs font-semibold text-center animate-shake">
          {error}
        </div>
      )}

      {successNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-2">
          <CheckIcon size={15} className="text-emerald-400 shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {/* Method 1: Admin Email + Password (Mirrors Customer Login Flow) */}
      {authMethod === "email" && (
        <form onSubmit={handleEmailSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-stone-300">
                Admin Email Address
              </label>
              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/60">
                Gmail Secured
              </span>
            </div>
            <div className="relative">
              <input
                type="email"
                required
                autoFocus
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="pitstopcarhire@gmail.com"
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-stone-900 border border-stone-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium placeholder:text-stone-500 transition-all"
              />
              <MailIcon
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-stone-300">
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setShowForgotModal(true)
                }}
                className="text-[11px] font-bold text-orange-400 hover:text-orange-300 cursor-pointer transition-colors"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <input
                type={showEmailPassword ? "text" : "password"}
                required
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                placeholder="Enter admin password"
                className="w-full px-4 py-3 pr-14 rounded-xl bg-stone-900 border border-stone-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 placeholder:text-stone-500 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowEmailPassword(!showEmailPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 text-xs font-semibold select-none cursor-pointer"
              >
                {showEmailPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !emailInput.trim() || !emailPassword}
            className="w-full bg-orange-600 hover:bg-orange-500 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer text-sm"
          >
            {loading ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <MailIcon size={16} />
                <span>Sign In with Email</span>
                <ArrowRightIcon size={16} />
              </>
            )}
          </button>
        </form>
      )}

      {/* Method 2: Master Security Passcode */}
      {authMethod === "passcode" && (
        <form onSubmit={handlePasscodeSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-stone-300">
                Master Security Passcode
              </label>
              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/60">
                Salted Bcrypt / JWT
              </span>
            </div>
            <div className="relative">
              <input
                type={showPasscode ? "text" : "password"}
                autoFocus
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter administrator passcode"
                className="w-full px-4 py-3 pr-14 rounded-xl bg-stone-900 border border-stone-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 font-mono tracking-wider placeholder:text-stone-500"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(!showPasscode)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 text-xs font-semibold select-none cursor-pointer"
              >
                {showPasscode ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !passcode}
            className="w-full bg-orange-600 hover:bg-orange-500 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer text-sm"
          >
            {loading ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <LockIcon size={16} />
                <span>{passcodeButtonLabel}</span>
                <ArrowRightIcon size={16} />
              </>
            )}
          </button>
        </form>
      )}

      <ForgotPasswordModal
        isOpen={showForgotModal}
        role="admin"
        initialEmail={emailInput.trim() || "pitstopcarhire@gmail.com"}
        initialResetToken={initialResetToken}
        onClose={() => {
          setShowForgotModal(false)
          if (onClearResetToken) onClearResetToken()
        }}
        onResetSuccess={(resetEmail) => {
          setEmailInput(resetEmail)
          setEmailPassword("")
          setError(null)
          setSuccessNotice(
            "Password reset complete! Sign in with your new password.",
          )
          if (onClearResetToken) onClearResetToken()
        }}
      />
    </>
  )
}
