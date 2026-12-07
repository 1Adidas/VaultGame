"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useTranslations, useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import Script from "next/script";
import Link from "next/link";
import { useAuthStore } from "@/lib/auth/store";
import { useToastStore } from "@/lib/toast/store";
import { api, getApiErrorMessage } from "@/lib/api/client";
import { Gamepad2, ArrowRight, ShieldCheck, Mail, Lock, User, Eye, EyeOff, Clock, RefreshCw } from "lucide-react";

type GoogleWindow = Window & {
  google?: {
    accounts: {
      id: {
        initialize: (cfg: Record<string, unknown>) => void;
        renderButton: (el: HTMLElement | null, opts: Record<string, unknown>) => void;
      };
    };
  };
};

const OTP_TTL_SECONDS = 600;
const RESEND_COOLDOWN_SECONDS = 60;

export default function RegisterPage() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const router = useRouter();
  const register = useAuthStore((s) => s.register);
  const loginWithGoogle = useAuthStore((s) => s.loginWithGoogle);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [step, setStep] = useState<"form" | "otp">("form");
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(OTP_TTL_SECONDS);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [otpError, setOtpError] = useState<string | null>(null);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (step !== "otp") return;
    const timer = window.setInterval(() => {
      setOtpSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  useEffect(() => {
    if (step === "otp") {
      const id = window.setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
      return () => window.clearTimeout(id);
    }
  }, [step]);

  const formatMmSs = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const updateOtpDigit = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, "");
    setOtpError(null);
    if (!digits) {
      const arr = Array.from({ length: 6 }, (_, i) => otpCode[i] || "");
      arr[index] = "";
      setOtpCode(arr.join("").trimEnd());
      return;
    }
    if (digits.length > 1) {
      const next = digits.slice(0, 6);
      setOtpCode(next);
      const focusIdx = Math.min(next.length, 5);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }
    const arr = Array.from({ length: 6 }, (_, i) => otpCode[i] || "");
    arr[index] = digits;
    setOtpCode(arr.join(""));
    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      setOtpError(null);
      const arr = Array.from({ length: 6 }, (_, i) => otpCode[i] || "");
      if (arr[index]) {
        arr[index] = "";
        setOtpCode(arr.join(""));
      } else if (index > 0) {
        arr[index - 1] = "";
        setOtpCode(arr.join(""));
        otpInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === "ArrowLeft" && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    setOtpError(null);
    setOtpCode(pasted);
    otpInputRefs.current[Math.min(pasted.length, 5)]?.focus();
  };

  const { success: toastSuccess, error: toastError } = useToastStore();

  const handleGoogleResponse = useCallback(async (response: { credential: string }) => {
    try {
      await loginWithGoogle(response.credential, true);
      const user = useAuthStore.getState().user;
      if (user) {
        const isAdmin = user.roles.includes("Admin");
        const msg = isAdmin
          ? (isVi
            ? `Đăng nhập quyền Quản trị thành công! Chào mừng trở lại, Admin ${user.fullName}! 🛠️`
            : isZh
              ? `管理员登录成功！欢迎回来，Admin ${user.fullName}！🛠️`
              : `Admin login successful! Welcome back, Admin ${user.fullName}! 🛠️`)
          : (isVi
            ? `Chào mừng bạn gia nhập Game Vault, ${user.fullName}! 🎉`
            : isZh
              ? `欢迎加入 Game Vault，${user.fullName}！🎉`
              : `Welcome to Game Vault, ${user.fullName}! 🎉`);
        toastSuccess(msg);
      }
      window.location.assign(`/${locale}`);
    } catch (err: unknown) {
      console.error(err);
      toastError(getApiErrorMessage(err, "Google registration failed"));
    }
  }, [loginWithGoogle, locale, router, isVi, isZh, toastSuccess, toastError]);

  const envGoogleClientId = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "").trim();
  const isGoogleAuthConfigured =
    Boolean(envGoogleClientId) && !/^your([_\s]|$)/i.test(envGoogleClientId);

  const isGoogleInitialized = useRef(false);

  const initGoogle = useCallback(() => {
    if (!isGoogleAuthConfigured) return;
    const google = (window as GoogleWindow).google;
    if (google && !isGoogleInitialized.current) {
      const buttonWidth = typeof window !== "undefined" ? Math.min(360, window.innerWidth - 64).toString() : "360";
      google.accounts.id.initialize({
        client_id: envGoogleClientId,
        callback: handleGoogleResponse,
      });
      const btnContainer = document.getElementById("google-signup-btn");
      if (btnContainer) {
        google.accounts.id.renderButton(
          btnContainer,
          { theme: "outline", size: "large", width: buttonWidth, text: "signup_with" }
        );
        isGoogleInitialized.current = true;
      }
    }
  }, [envGoogleClientId, isGoogleAuthConfigured, handleGoogleResponse]);

  useEffect(() => {
    if (isGoogleAuthConfigured && (window as GoogleWindow).google) {
      initGoogle();
    }
  }, [isGoogleAuthConfigured, initGoogle]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim().toLowerCase();
    const strictEmailRegex = /^[^\s@]+@(gamevault\.com|[^\s@]+\.[^\s@]{2,})$/i;
    if (!strictEmailRegex.test(trimmedEmail)) {
      toastError(
        isVi
          ? "Địa chỉ email không hợp lệ."
          : isZh
            ? "电子邮箱地址格式无效。"
            : "Invalid email address."
      );
      return;
    }
    if (password.length < 6) {
      toastError(
        isVi
          ? "Mật khẩu phải có tối thiểu 6 ký tự."
          : isZh
            ? "密码至少需要 6 个字符。"
            : "Password must be at least 6 characters."
      );
      return;
    }
    setLoading(true);
    try {
      if (step === "form") {
        await api.post("/auth/send-register-otp", { email: email.trim() });
        setOtpCode("");
        setOtpError(null);
        setOtpSecondsLeft(OTP_TTL_SECONDS);
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
        setStep("otp");
        toastSuccess(
          isVi
            ? `Đã gửi mã xác thực 6 số tới ${email.trim()}. Vui lòng kiểm tra hộp thư!`
            : isZh
              ? `已向 ${email.trim()} 发送 6 位验证码，请查收邮箱！`
              : `Sent a 6-digit verification code to ${email.trim()}. Please check your inbox!`
        );
        return;
      }

      if (otpSecondsLeft <= 0) {
        const expiredMsg = isVi
          ? "Mã xác thực đã hết hạn. Vui lòng bấm gửi lại mã mới."
          : isZh
            ? "验证码已过期，请重新发送。"
            : "Verification code expired. Please resend a new code.";
        setOtpError(expiredMsg);
        toastError(expiredMsg);
        return;
      }

      if (otpCode.trim().length < 6) {
        const shortMsg = isVi
          ? "Vui lòng nhập đủ 6 chữ số mã xác thực OTP."
          : isZh
            ? "请输入完整的 6 位 OTP 验证码。"
            : "Please enter the full 6-digit OTP code.";
        setOtpError(shortMsg);
        toastError(shortMsg);
        return;
      }

      await register(email, password, fullName, otpCode.trim());
      toastSuccess(
        isVi
          ? "Đăng ký tài khoản thành công! Chào mừng bạn đến với Game Vault! 🚀"
          : isZh
            ? "账号注册成功！欢迎来到 Game Vault！🚀"
            : "Account registered successfully! Welcome to Game Vault! 🚀"
      );
      window.location.assign(`/${locale}`);
    } catch (err: unknown) {
      console.error(err);
      const errMsg = getApiErrorMessage(
        err,
        isVi
          ? "Đăng ký thất bại! Vui lòng kiểm tra lại thông tin."
          : isZh
            ? "注册失败！请检查输入的信息。"
            : "Registration failed! Please verify your information."
      );
      if (step === "otp") {
        setOtpError(errMsg);
      }
      toastError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-12 px-4">
      {/* Google OAuth SDK Script */}
      {isGoogleAuthConfigured && (
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
          onLoad={initGoogle}
        />
      )}

      <div className="w-full max-w-md space-y-8">

        {/* Brand header */}
        <div className="text-center flex flex-col items-center space-y-3">
          <img src="/logo.png" alt="Game Vault Logo" className="size-20 object-contain drop-shadow-xl select-none" />
          <h1 className="text-2xl font-bold text-white tracking-tight">
            {isVi ? "Tạo tài khoản" : isZh ? "注册账户" : "Create an account"}
          </h1>
        </div>

        {/* Card */}
        <div className="rounded-3xl border border-white/[0.08] bg-[#0E131E] p-7 sm:p-8 shadow-2xl space-y-6">
          <form onSubmit={submit} className="space-y-4">

            {/* Full Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">
                {isVi ? "Họ và tên" : isZh ? "姓名 / 昵称" : "Full Name"}
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  placeholder={isVi ? "Nguyễn Văn A" : isZh ? "例如：张三" : "John Doe"}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#080B11] px-4 py-2.5 pl-10 text-xs sm:text-sm text-white placeholder:text-zinc-600 outline-none focus:border-white/30"
                />
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500" />
              </div>
            </div>

            {/* Email */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">
                {isVi ? "Địa chỉ Email" : isZh ? "电子邮箱" : "Email Address"}
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  placeholder="nguyenvana@gmail.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#080B11] px-4 py-2.5 pl-10 text-xs sm:text-sm text-white placeholder:text-zinc-600 outline-none focus:border-white/30"
                />
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500" />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300">
                {isVi ? "Mật khẩu" : isZh ? "登录密码" : "Password"}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#080B11] px-4 py-2.5 pl-10 pr-10 text-xs sm:text-sm text-white placeholder:text-zinc-600 outline-none focus:border-white/30"
                />
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500" />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <p className={`text-[11px] pt-0.5 ${password.length > 0 && password.length < 6 ? "text-rose-400" : "text-zinc-500"}`}>
                {isVi ? "Tối thiểu 6 ký tự bảo mật." : isZh ? "密码至少需要 6 个字符。" : "Minimum 6 characters."}
              </p>
            </div>

            {/* OTP Verification Step */}
            {step === "otp" && (
              <div className="rounded-2xl border border-white/[0.12] bg-[#0B101A] p-4 sm:p-5 space-y-4 shadow-inner">
                {/* Header + Expiration Countdown */}
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <ShieldCheck className="size-3.5 text-violet-400 shrink-0" />
                      <span>
                        {isVi ? "Xác thực Email" : isZh ? "验证邮箱" : "Email Verification"}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed truncate" title={email}>
                      {isVi
                        ? `Mã 6 số đã gửi tới ${email}`
                        : isZh
                          ? `6 位验证码已发送至 ${email}`
                          : `6-digit code sent to ${email}`}
                    </p>
                  </div>

                  <div
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-mono font-semibold tabular-nums transition-colors ${
                      otpSecondsLeft === 0
                        ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                        : otpSecondsLeft <= 120
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                          : "border-violet-500/35 bg-violet-500/10 text-violet-200"
                    }`}
                    aria-live="polite"
                  >
                    <Clock className="size-3.5" />
                    <span>{otpSecondsLeft > 0 ? formatMmSs(otpSecondsLeft) : (isVi ? "Hết hạn" : "Expired")}</span>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className={`h-full transition-all duration-1000 ease-linear ${
                      otpSecondsLeft === 0
                        ? "bg-rose-500"
                        : otpSecondsLeft <= 120
                          ? "bg-amber-400"
                          : "bg-gradient-to-r from-violet-500 to-cyan-400"
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, (otpSecondsLeft / OTP_TTL_SECONDS) * 100))}%` }}
                  />
                </div>

                {/* 6 Segmented OTP Cells */}
                <div className="grid grid-cols-6 gap-2">
                  {Array.from({ length: 6 }, (_, idx) => {
                    const char = otpCode[idx] || "";
                    return (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpInputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={idx === 0 ? "one-time-code" : "off"}
                        maxLength={6}
                        aria-label={`OTP digit ${idx + 1}`}
                        disabled={otpSecondsLeft === 0 || loading}
                        value={char}
                        onChange={(e) => updateOtpDigit(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        onPaste={handleOtpPaste}
                        className={`h-12 w-full rounded-xl border text-center text-lg font-mono font-bold tabular-nums text-white outline-none transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                          otpError
                            ? "border-rose-500/70 bg-rose-950/20 focus:border-rose-400 focus:ring-2 focus:ring-rose-500/25"
                            : char
                              ? "border-violet-500/60 bg-[#131B2E] focus:border-violet-400 focus:ring-2 focus:ring-violet-500/30"
                              : "border-white/15 bg-[#111827] hover:border-white/25 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/30"
                        }`}
                      />
                    );
                  })}
                </div>

                {/* Fixed-height Helper / Error + Resend Row (prevents layout shift) */}
                <div className="flex items-center justify-between gap-2 min-h-[20px] text-[11px]">
                  <span className={otpError || otpSecondsLeft === 0 ? "text-rose-400 font-medium" : "text-zinc-400"}>
                    {otpError
                      ? otpError
                      : otpSecondsLeft === 0
                        ? (isVi ? "Mã đã hết hạn, vui lòng gửi lại." : "Code expired, please resend.")
                        : (isVi ? "Hiệu lực 10 phút · Tối đa 5 lần sai" : "Valid 10 min · Max 5 attempts")}
                  </span>

                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0}
                    onClick={async () => {
                      setLoading(true);
                      setOtpError(null);
                      try {
                        await api.post("/auth/send-register-otp", { email: email.trim() });
                        setOtpCode("");
                        setOtpSecondsLeft(OTP_TTL_SECONDS);
                        setResendCooldown(RESEND_COOLDOWN_SECONDS);
                        toastSuccess(isVi ? "Đã gửi lại mã OTP mới!" : "New OTP sent!");
                        window.setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
                      } catch (err: unknown) {
                        const msg = getApiErrorMessage(err, "Failed to resend OTP");
                        setOtpError(msg);
                        toastError(msg);
                      } finally {
                        setLoading(false);
                      }
                    }}
                    className="shrink-0 inline-flex items-center gap-1 font-semibold text-violet-300 hover:text-violet-200 disabled:text-zinc-500 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                    <span>
                      {resendCooldown > 0
                        ? (isVi ? `Gửi lại (${resendCooldown}s)` : isZh ? `重发 (${resendCooldown}s)` : `Resend (${resendCooldown}s)`)
                        : (isVi ? "Gửi lại mã" : isZh ? "重新发送" : "Resend code")}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={loading || (step === "otp" && (otpSecondsLeft === 0 || otpCode.length < 6))}
                className="btn-primary w-full flex items-center justify-center gap-2 py-2.5 text-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>
                  {loading
                    ? (isVi ? "Đang xử lý..." : isZh ? "正在处理..." : "Processing...")
                    : step === "otp"
                      ? (isVi ? "Xác Nhận & Tạo Tài Khoản" : isZh ? "确认并注册" : "Verify & Create Account")
                      : (isVi ? "Tiếp Tục & Gửi Mã Xác Thực" : isZh ? "发送验证码并继续" : "Continue & Send OTP")}
                </span>
                <ArrowRight className="size-4" />
              </button>
            </div>
          </form>

          {isGoogleAuthConfigured && (
            <>
              {/* Divider */}
              <div className="relative my-4 flex items-center justify-center">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-white/[0.08]" />
                </div>
                <span className="relative bg-[#0E131E] px-3 text-[10px] uppercase font-bold tracking-wider text-zinc-500 select-none">
                  {isVi ? "Hoặc" : isZh ? "或者" : "Or"}
                </span>
              </div>

              {/* Google OAuth container */}
              <div className="flex justify-center w-full min-h-[44px]">
                <div id="google-signup-btn" />
              </div>
            </>
          )}

          {/* Bottom Switch Link */}
          <div className="border-t border-white/[0.06] pt-5 text-center text-xs text-zinc-400">
            <span>{isVi ? "Đã có tài khoản Game Vault? " : isZh ? "已有 Game Vault 账号？" : "Already have an account? "}</span>
            <Link
              href={`/${locale}/login`}
              className="font-bold text-white hover:underline ml-1"
            >
              {isVi ? "Đăng nhập ngay" : isZh ? "立即登录" : "Sign in"}
            </Link>
          </div>
        </div>

        {/* Guarantees */}
        <div className="flex items-center justify-center gap-6 text-[11px] text-zinc-500">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 text-zinc-400" />
            <span>{isVi ? "Bảo mật tuyệt đối" : isZh ? "安全加密连接" : "Secure Authentication"}</span>
          </div>
          <span>•</span>
          <div>
            <span>{isVi ? "Bản quyền chính hãng" : isZh ? "正版数字授权" : "Genuine Licenses"}</span>
          </div>
        </div>

      </div>
    </div>
  );
}
