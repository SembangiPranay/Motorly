import React, { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { api } from "../services/api"
import { CheckIcon, LockIcon, MailIcon, ArrowRightIcon } from "./Icons"

interface ForgotPasswordModalProps {
  isOpen: boolean
  role: "admin" | "customer"
  initialEmail?: string
  initialResetToken?: string | null
  onClose: () => void
  onResetSuccess?: (email: string) => void
}

export default function ForgotPasswordModal({
  isOpen,
  role,
  initialEmail = "",
  initialResetToken = null,
  onClose,
  onResetSuccess,
}: ForgotPasswordModalProps) {
  const [step, setStep] = useState<"request" | "verify" | "done">("request")
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState("")
  const [resetToken, setResetToken] = useState<string | null>(initialResetToken)
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [verifyingToken, setVerifyingToken] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setError(null)
    if (initialEmail) setEmail(initialEmail)

    if (initialResetToken) {
      setResetToken(initialResetToken)
      setStep("verify")
      setVerifyingToken(true)
      api
        .verifyResetToken(initialResetToken, role)
        .then((res) => {
          if (res.valid) {
            if (res.email) setEmail(res.email)
            setInfoMessage(
              "Reset link verified. Enter a new password for your account below.",
            )
          } else {
            setResetToken(null)
            setStep("request")
            setError(
              res.message ||
                "This reset link has expired or already been used. Request a new code below.",
            )
          }
        })
        .catch(() => {
          setResetToken(null)
          setStep("request")
          setError("Could not verify reset link. Please request a new code.")
        })
        .finally(() => setVerifyingToken(false))
    } else {
      setResetToken(null)
      setStep("request")
      setCode("")
      setNewPassword("")
      setConfirmPassword("")
      setInfoMessage(null)
    }
  }, [isOpen, initialEmail, initialResetToken, role])

  if (!isOpen) return null

  const isDark = role === "admin"

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfoMessage(null)
    const cleanEmail = email.trim().toLowerCase()
    if (!cleanEmail) {
      setError("Please enter your email address.")
      return
    }

    setLoading(true)
    try {
      const res = await api.forgotPassword(cleanEmail, role)
      if (res.success) {
        setResetToken(null)
        setInfoMessage(
          res.message ||
            `A 6-digit verification code and reset link have been sent to ${cleanEmail}.`,
        )
        setStep("verify")
      } else {
        setError(res.message || "Unable to send password reset email.")
      }
    } catch {
      setError("Network error while sending password reset email.")
    } finally {
      setLoading(false)
    }
  }

  const handleResendCode = async () => {
    setError(null)
    setInfoMessage(null)
    setLoading(true)
    try {
      const res = await api.forgotPassword(email.trim().toLowerCase(), role)
      if (res.success) {
        setInfoMessage(
          res.message || "A fresh 6-digit verification code has been sent.",
        )
      } else {
        setError(res.message || "Unable to resend verification code.")
      }
    } catch {
      setError("Network error while resending verification code.")
    } finally {
      setLoading(false)
    }
  }

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!resetToken && !/^\d{6}$/.test(code.trim())) {
      setError("Please enter the 6-digit verification code sent to your email.")
      return
    }
    if (newPassword.trim().length < 6) {
      setError("New password must be at least 6 characters long.")
      return
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.")
      return
    }

    setLoading(true)
    try {
      const res = await api.resetPassword({
        email: email.trim().toLowerCase(),
        code: resetToken ? undefined : code.trim(),
        token: resetToken || undefined,
        newPassword: newPassword.trim(),
        role,
      })

      if (res.success) {
        setStep("done")
        setInfoMessage(
          res.message ||
            "Your password has been updated. You can now sign in with your new password.",
        )
        if (onResetSuccess) {
          onResetSuccess(res.email || email.trim().toLowerCase())
        }
      } else {
        setError(res.message || "Failed to reset password.")
      }
    } catch {
      setError("Network error resetting password.")
    } finally {
      setLoading(false)
    }
  }

  const cardBg = isDark
    ? "bg-[#141619] text-white border-stone-800"
    : "bg-white text-stone-900 border-stone-200"
  const inputCls = isDark
    ? "w-full px-3.5 py-2.5 rounded-xl bg-stone-900 border border-stone-700 text-white text-sm placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-orange-500"
    : "w-full px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-300 text-stone-900 text-sm placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
  const mutedText = isDark ? "text-stone-400" : "text-stone-500"
  const labelCls = isDark
    ? "block text-xs font-bold text-stone-300 mb-1.5"
    : "block text-xs font-bold text-stone-700 mb-1.5"

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        className={`rounded-3xl max-w-md w-full p-6 sm:p-8 space-y-5 shadow-2xl relative border my-auto ${cardBg}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close password reset dialog"
          className={`absolute top-5 right-5 p-1.5 rounded-full transition cursor-pointer ${
            isDark
              ? "text-stone-400 hover:text-white hover:bg-stone-800"
              : "text-stone-400 hover:text-stone-700 hover:bg-stone-100"
          }`}
        >
          ✕
        </button>

        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              isDark
                ? "bg-orange-600/15 border border-orange-500/30 text-orange-400"
                : "bg-orange-50 border border-orange-200/70 text-orange-600"
            }`}
          >
            {step === "done" ? <CheckIcon size={22} /> : <LockIcon size={22} />}
          </div>
          <div>
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-orange-500 block">
              {role === "admin" ? "Admin Console Recovery" : "Account Recovery"}
            </span>
            <h3 className="text-lg sm:text-xl font-black font-heading leading-tight">
              {step === "done"
                ? "Password Updated"
                : step === "verify"
                  ? "Verify & Set Password"
                  : "Reset Password via Email"}
            </h3>
          </div>
        </div>

        {error && (
          <div
            className={`p-3 rounded-xl text-xs font-semibold border ${
              isDark
                ? "bg-red-950/80 border-red-800 text-red-300"
                : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            {error}
          </div>
        )}

        {infoMessage && step !== "done" && (
          <div
            className={`p-3 rounded-xl text-xs font-semibold border ${
              isDark
                ? "bg-emerald-950/60 border-emerald-800/70 text-emerald-300"
                : "bg-emerald-50 border-emerald-200 text-emerald-800"
            }`}
          >
            {infoMessage}
          </div>
        )}

        {verifyingToken ? (
          <div className="py-8 flex flex-col items-center justify-center gap-3">
            <div className="w-7 h-7 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
            <p className={`text-xs ${mutedText}`}>Verifying reset link...</p>
          </div>
        ) : step === "request" ? (
          <form onSubmit={handleRequestCode} className="space-y-4">
            <p className={`text-xs leading-relaxed ${mutedText}`}>
              {role === "admin"
                ? "Enter your authorized admin email address. We will send a 6-digit verification code and reset link via Gmail."
                : "Enter your registered email address. We will send a 6-digit verification code and reset link to your inbox."}
            </p>

            <div>
              <label className={labelCls}>
                {role === "admin" ? "Admin Email Address" : "Account Email Address"}
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={
                    role === "admin"
                      ? "pitstopcarhire@gmail.com"
                      : "your.email@example.com"
                  }
                  className={`${inputCls} pl-10`}
                />
                <MailIcon
                  size={15}
                  className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${mutedText}`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !email.trim()}
              className="w-full bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white font-extrabold py-3 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              {loading ? (
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Send Reset Code &amp; Link</span>
                  <ArrowRightIcon size={15} />
                </>
              )}
            </button>
          </form>
        ) : step === "verify" ? (
          <form onSubmit={handleResetSubmit} className="space-y-4">
            {!resetToken && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className={labelCls.replace(" mb-1.5", "")}>
                    6-Digit Email Code *
                  </label>
                  <button
                    type="button"
                    onClick={handleResendCode}
                    disabled={loading}
                    className="text-[11px] font-bold text-orange-500 hover:text-orange-400 cursor-pointer disabled:opacity-50"
                  >
                    Resend code
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  autoFocus
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="Enter 6-digit code"
                  className={`${inputCls} font-mono tracking-[0.28em] text-center text-base font-bold`}
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className={labelCls.replace(" mb-1.5", "")}>
                  New Password *
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className={`text-[11px] font-semibold cursor-pointer ${mutedText}`}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                autoFocus={Boolean(resetToken)}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>Confirm New Password *</label>
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className={inputCls}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white font-extrabold py-3 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              {loading ? (
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <LockIcon size={15} />
                  <span>Update Password</span>
                </>
              )}
            </button>

            {!resetToken && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setStep("request")
                    setError(null)
                    setInfoMessage(null)
                  }}
                  className={`text-xs font-semibold hover:underline cursor-pointer ${mutedText}`}
                >
                  Use a different email address
                </button>
              </div>
            )}
          </form>
        ) : (
          <div className="space-y-4">
            <div
              className={`p-4 rounded-2xl text-xs font-semibold leading-relaxed border ${
                isDark
                  ? "bg-emerald-950/60 border-emerald-800 text-emerald-300"
                  : "bg-emerald-50 border-emerald-200 text-emerald-800"
              }`}
            >
              {infoMessage}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full bg-orange-600 hover:bg-orange-500 text-white font-extrabold py-3 px-4 rounded-xl text-sm transition cursor-pointer shadow-md"
            >
              Continue to Sign In
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
