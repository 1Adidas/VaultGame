"use client";

import { useState, useEffect, useRef, useCallback, Suspense } from "react";
import { useTranslations, useLocale } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";
import Link from "next/link";
import { useAuthStore } from "@/lib/auth/store";
import { useToastStore } from "@/lib/toast/store";
import { api, getStoredTokens, getApiErrorMessage } from "@/lib/api/client";
import { resolveImageUrl } from "@/lib/utils";
import { Mail, Lock, Eye, EyeOff, ArrowRight, ShieldCheck, Gamepad2, X } from "lucide-react";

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

function getApiErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null) {
    return (err as { response?: { data?: { error?: { code?: string } } } }).response?.data?.error?.code;
  }
  return undefined;
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[70vh] items-center justify-center">
          <div className="size-8 animate-spin rounded-full border-2 border-violet-500 border-t-transparent" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get("redirect");
  const isLauncher = searchParams.get("launcher") === "1" || searchParams.get("launcher") === "true";
  const launcherPort = searchParams.get("port") || "45678";
  const [launcherConnected, setLauncherConnected] = useState(false);
  const hasSentSuccessRef = useRef(false);

  const user = useAuthStore((s) => s.user);
  const login = useAuthStore((s) => s.login);
  const loginWithGoogle = useAuthStore((s) => s.loginWithGoogle);

  const sendToLauncher = useCallback(async (token: string, refreshToken?: string) => {
    hasSentSuccessRef.current = true;

    // 1. Send token directly to local Launcher loopback listener (silent handshake)
    try {
      await fetch(
        `http://127.0.0.1:${launcherPort}/callback?token=${encodeURIComponent(token)}&refreshToken=${encodeURIComponent(refreshToken || "")}`,
        { mode: "no-cors" }
      ).catch(() => { });
    } catch { }

    // 2. Also trigger deep link protocol as guaranteed fallback / window activator
    try {
      const deepLink = `gamevault://auth?token=${encodeURIComponent(token)}&refreshToken=${encodeURIComponent(refreshToken || "")}`;
      window.location.href = deepLink;
    } catch { }

    setLauncherConnected(true);
  }, [launcherPort]);

  useEffect(() => {
    // When opened from GameVault Launcher, never auto-forward an existing browser session
    // so the user can explicitly choose Google Sign-In, another account, or continue with the active browser account.
    if (isLauncher) return;

    if (user) {
      if (user.roles?.includes("Admin")) {
        router.replace(`/${locale}/admin`);
        return;
      }
      const destination = redirectUrl ? decodeURIComponent(redirectUrl) : `/${locale}`;
      const safeDestination = destination.startsWith("/") && !destination.startsWith("//") ? destination : `/${locale}`;
      router.replace(safeDestination);
    }
  }, [user, isLauncher, redirectUrl, locale, router]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showLauncherEmailForm, setShowLauncherEmailForm] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);

  const handleContinueWithWebUser = useCallback(async () => {
    if (!user) return;
    if (user.roles?.includes("Admin")) {
      setError(
        isVi
          ? "Tài khoản Quản trị viên (Admin) không được phép sử dụng trên Launcher. Vui lòng đăng nhập bằng tài khoản người chơi."
          : isZh
            ? "管理员账号无法登录启动器。请使用玩家账号登录。"
            : "Admin accounts are not allowed on Launcher. Please use a player account."
      );
      return;
    }

    try {
      const res = await api.post<{ data?: { accessToken?: string; refreshToken?: string } }>("/auth/handoff");
      const handoffAccess = res.data?.data?.accessToken;
      const handoffRefresh = res.data?.data?.refreshToken;
      if (handoffAccess) {
        await sendToLauncher(handoffAccess, handoffRefresh || undefined);
        return;
      }
    } catch {
      // Fallback to active tokens only if handoff endpoint is unavailable
    }

    const { accessToken, refreshToken } = getStoredTokens();
    if (!accessToken) {
      setError(
        isVi
          ? "Phiên đăng nhập trên trình duyệt đã hết hạn. Vui lòng đăng nhập lại."
          : isZh
            ? "浏览器会话已失效，请重新登录。"
            : "Active browser session expired. Please sign in again."
      );
      return;
    }

    await sendToLauncher(accessToken, refreshToken || undefined);
  }, [user, isVi, isZh, sendToLauncher]);

  const [showForgotModal, setShowForgotModal] = useState(() => searchParams.get("forgot") === "1");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotStep, setForgotStep] = useState(1);
  const [codeDigits, setCodeDigits] = useState<string[]>(Array(8).fill(""));
  const [newPassword, setNewPassword] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotSuccess, setForgotSuccess] = useState("");
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const [needsVerification, setNeedsVerification] = useState(false);
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [verifyOtp, setVerifyOtp] = useState("");
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState("");
  const [verifyInfo, setVerifyInfo] = useState("");
  const verifyEmailAction = useAuthStore((s) => s.verifyEmail);

  const rememberMeRef = useRef(rememberMe);
  useEffect(() => {
    rememberMeRef.current = rememberMe;
  }, [rememberMe]);

  const handleDigitChange = (index: number, value: string) => {
    const char = value.slice(-1).toUpperCase();
    if (char && !/^[A-Z0-9]$/.test(char)) return;

    const newDigits = [...codeDigits];
    newDigits[index] = char;
    setCodeDigits(newDigits);

    if (char && index < 7) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (!codeDigits[index] && index > 0) {
        const newDigits = [...codeDigits];
        newDigits[index - 1] = "";
        setCodeDigits(newDigits);
        inputRefs.current[index - 1]?.focus();
      } else {
        const newDigits = [...codeDigits];
        newDigits[index] = "";
        setCodeDigits(newDigits);
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData("text").trim().toUpperCase().slice(0, 8);
    if (!/^[A-Z0-9]{1,8}$/.test(pastedData)) return;

    const newDigits = [...codeDigits];
    for (let i = 0; i < pastedData.length; i++) {
      newDigits[i] = pastedData[i];
    }
    setCodeDigits(newDigits);

    const focusIndex = Math.min(pastedData.length, 7);
    inputRefs.current[focusIndex]?.focus();
  };

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      await api.post("/auth/forgot-password", { email: forgotEmail });
      setForgotSuccess(
        isVi
          ? "Mã xác nhận đã được gửi đến email của bạn!"
          : isZh
            ? "重置验证码已发送至您的电子邮箱！"
            : "A reset code has been sent to your email!"
      );
      setForgotStep(2);
    } catch (err: unknown) {
      console.error(err);
      setForgotError(
        getApiErrorMessage(err) ||
        (isVi
          ? "Có lỗi xảy ra, vui lòng kiểm tra email!"
          : isZh
            ? "发生错误，请检查邮箱地址是否正确！"
            : "An error occurred, please verify your email!")
      );
    } finally {
      setForgotLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = codeDigits.join("");
    if (code.length < 8) {
      setForgotError(
        isVi
          ? "Vui lòng nhập đầy đủ 8 ký tự!"
          : isZh
            ? "请输入完整的 8 位验证码！"
            : "Please enter all 8 characters!"
      );
      return;
    }
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      await api.post("/auth/verify-reset-code", { email: forgotEmail, code });
      setForgotSuccess(
        isVi
          ? "Mã xác nhận hợp lệ!"
          : isZh
            ? "验证码验证成功！"
            : "Verification code is valid!"
      );
      setForgotStep(3);
    } catch (err: unknown) {
      console.error(err);
      setForgotError(
        getApiErrorMessage(err) ||
        (isVi
          ? "Mã xác nhận không hợp lệ hoặc đã hết hạn!"
          : isZh
            ? "验证码无效或已过期！"
            : "Invalid or expired reset code!")
      );
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPassword = newPassword.trim();
    if (!trimmedPassword) return;
    if (trimmedPassword.length < 6) {
      setForgotError(
        isVi
          ? "Mật khẩu mới phải có tối thiểu 6 ký tự."
          : isZh
            ? "新密码至少需要 6 个字符。"
            : "New password must be at least 6 characters."
      );
      return;
    }
    const code = codeDigits.join("");
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      await api.post("/auth/reset-password", {
        token: `${forgotEmail}|${code}`,
        newPassword: trimmedPassword
      });
      useToastStore.getState().success(
        isVi
          ? "Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay."
          : isZh
            ? "重置密码成功！您现在可以使用新密码登录。"
            : "Password reset successfully! You can now log in."
      );
      setShowForgotModal(false);
      setForgotEmail("");
      setCodeDigits(Array(8).fill(""));
      setNewPassword("");
      setForgotStep(1);
    } catch (err: unknown) {
      console.error(err);
      setForgotError(
        getApiErrorMessage(err) ||
        (isVi
          ? "Có lỗi xảy ra khi đặt lại mật khẩu!"
          : isZh
            ? "重置密码失败，请稍后重试！"
            : "Failed to reset password!")
      );
    } finally {
      setForgotLoading(false);
    }
  };

  const handleGoogleResponse = useCallback(async (response: { credential?: string }) => {
    setError("");
    try {
      // Strictly isolated Google login for GameVault Launcher:
      // never overwrites or reuses the browser's active Web session.
      if (isLauncher) {
        const { data } = await api.post<{
          data?: {
            accessToken: string;
            refreshToken?: string;
            user?: { fullName?: string; roles?: string[] };
          };
        }>("/auth/google", { idToken: response.credential });

        const authData = data?.data;
        if (!authData?.accessToken) {
          setError(
            isVi
              ? "Không thể xác thực tài khoản Google."
              : isZh
                ? "无法验证 Google 账号。"
                : "Failed to authenticate Google account."
          );
          return;
        }

        if (authData.user?.roles?.includes("Admin")) {
          setError(
            isVi
              ? "Tài khoản Quản trị viên (Admin) không được phép đăng nhập vào Launcher."
              : isZh
                ? "管理员账号无法登录启动器。"
                : "Admin accounts are not allowed to sign in to the Launcher."
          );
          return;
        }

        sendToLauncher(authData.accessToken, authData.refreshToken || undefined);
        return;
      }

      if (!response.credential) return;
      await loginWithGoogle(response.credential, rememberMeRef.current);
      const loggedInUser = useAuthStore.getState().user;

      if (loggedInUser) {
        const isAdmin = loggedInUser.roles.includes("Admin");
        const msg = isAdmin
          ? (isVi
            ? `Đăng nhập quyền Quản trị thành công! Chào mừng trở lại, Admin ${loggedInUser.fullName}! 🛠️`
            : isZh
              ? `管理员登录成功！欢迎回来，Admin ${loggedInUser.fullName}！🛠️`
              : `Admin login successful! Welcome back, Admin ${loggedInUser.fullName}! 🛠️`)
          : (isVi
            ? `Đăng nhập thành công! Chào mừng bạn quay trở lại, ${loggedInUser.fullName}! 🎉`
            : isZh
              ? `登录成功！欢迎回来，${loggedInUser.fullName}！🎉`
              : `Login successful! Welcome back, ${loggedInUser.fullName}! 🎉`);
        useToastStore.getState().success(msg);
      }
      const destination = redirectUrl ? decodeURIComponent(redirectUrl) : `/${locale}`;
      const safeDestination = destination.startsWith("/") && !destination.startsWith("//") ? destination : `/${locale}`;
      window.location.assign(safeDestination);
    } catch (err: unknown) {
      const errCode = getApiErrorCode(err);
      const errMsg = getApiErrorMessage(err);
      if (errCode === "AUTH_EMAIL_NOT_VERIFIED") {
        setNeedsVerification(true);
        setError(
          errMsg ||
          (isVi
            ? "Tài khoản chưa xác thực email. Vui lòng gửi mã OTP và xác thực trước khi đăng nhập."
            : "Email not verified. Please verify your email before logging in.")
        );
      } else if (errCode === "AUTH_INACTIVE") {
        setNeedsVerification(false);
        setError(
          isVi
            ? "Tài khoản của bạn đã bị khóa"
            : isZh
              ? "您的账号已被封禁"
              : "Your account has been locked"
        );
      } else {
        setNeedsVerification(false);
        setError(errMsg || "Google sign in failed");
      }
    }
  }, [loginWithGoogle, locale, router, redirectUrl, isVi, isZh, isLauncher, sendToLauncher]);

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
        auto_select: false,
      });
      const btnContainer = document.getElementById("google-signin-btn");
      if (btnContainer) {
        google.accounts.id.renderButton(
          btnContainer,
          { theme: "outline", size: "large", width: buttonWidth }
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

  const handleOpenVerifyModal = async () => {
    setShowVerifyModal(true);
    setVerifyOtp("");
    setVerifyError("");
    setVerifyInfo("");
    if (email.trim()) {
      setVerifyLoading(true);
      try {
        await api.post("/auth/resend-verification", { email: email.trim() });
        setVerifyInfo(
          isVi
            ? `Đã gửi mã xác thực 6 số tới ${email.trim()}.`
            : `Sent a 6-digit verification code to ${email.trim()}.`
        );
      } catch (e: unknown) {
        setVerifyError(getApiErrorMessage(e, "Không thể gửi mã xác thực."));
      } finally {
        setVerifyLoading(false);
      }
    }
  };

  const handleConfirmVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyOtp.trim()) return;
    setVerifyLoading(true);
    setVerifyError("");
    try {
      if (isLauncher) {
        const { data: resData } = await api.post<{
          data?: {
            accessToken: string;
            refreshToken?: string;
            user?: { fullName?: string; roles?: string[] };
          };
        }>("/auth/verify-email", { email: email.trim(), otpCode: verifyOtp.trim() });

        const authData = resData?.data;
        if (!authData?.accessToken) {
          setVerifyError(isVi ? "Không thể xác thực tài khoản." : "Failed to verify account.");
          return;
        }
        if (authData.user?.roles?.includes("Admin")) {
          setVerifyError(
            isVi
              ? "Tài khoản Quản trị viên (Admin) không được phép đăng nhập vào Launcher."
              : "Admin accounts are not allowed on Launcher."
          );
          return;
        }
        setShowVerifyModal(false);
        setNeedsVerification(false);
        setError("");
        sendToLauncher(authData.accessToken, authData.refreshToken || undefined);
        return;
      }

      await verifyEmailAction(email.trim(), verifyOtp.trim(), rememberMe);
      setShowVerifyModal(false);
      setNeedsVerification(false);
      setError("");
      useToastStore.getState().success(isVi ? "Xác thực email thành công!" : "Email verified successfully!");
      const destination = redirectUrl ? decodeURIComponent(redirectUrl) : `/${locale}`;
      const safeDestination = destination.startsWith("/") && !destination.startsWith("//") ? destination : `/${locale}`;
      window.location.assign(safeDestination);
    } catch (err: unknown) {
      setVerifyError(getApiErrorMessage(err, "Mã xác thực không hợp lệ hoặc đã hết hạn."));
    } finally {
      setVerifyLoading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setNeedsVerification(false);
    try {
      if (isLauncher) {
        // Direct login for Launcher without destroying or clobbering active browser session
        const { data: resData } = await api.post<{
          data?: {
            accessToken: string;
            refreshToken?: string;
            user?: { fullName?: string; roles?: string[] };
          };
        }>("/auth/login", { email, password });

        const authData = resData?.data;
        if (!authData?.accessToken) {
          setError(
            isVi
              ? "Email hoặc mật khẩu không chính xác."
              : isZh
                ? "账号或密码错误，请重试。"
                : "Invalid email or password."
          );
          return;
        }

        if (authData.user?.roles?.includes("Admin")) {
          setError(
            isVi
              ? "Tài khoản Quản trị viên (Admin) không được phép đăng nhập vào Launcher."
              : isZh
                ? "管理员账号无法登录启动器。"
                : "Admin accounts are not allowed to sign in to the Launcher."
          );
          return;
        }

        sendToLauncher(authData.accessToken, authData.refreshToken || undefined);
        return;
      }

      await login(email, password, rememberMe);
      const user = useAuthStore.getState().user;
      const { accessToken, refreshToken } = getStoredTokens();

      if (user) {
        const isAdmin = user.roles.includes("Admin");
        const msg = isAdmin
          ? (isVi ? `Đăng nhập quyền Quản trị thành công! Chào mừng trở lại, Admin ${user.fullName}! 🛠️` : isZh ? `管理员登录成功！欢迎回来，Admin ${user.fullName}！🛠️` : `Admin login successful! Welcome back, Admin ${user.fullName}! 🛠️`)
          : (isVi ? `Đăng nhập thành công! Chào mừng bạn quay trở lại, ${user.fullName}! 🎉` : isZh ? `登录成功！欢迎回来，${user.fullName}！🎉` : `Login successful! Welcome back, ${user.fullName}! 🎉`);
        useToastStore.getState().success(msg);
      }
      const destination = redirectUrl ? decodeURIComponent(redirectUrl) : `/${locale}`;
      const safeDestination = destination.startsWith("/") && !destination.startsWith("//") ? destination : `/${locale}`;
      window.location.assign(safeDestination);
    } catch (err: unknown) {
      const errCode = getApiErrorCode(err);
      const errMsg = getApiErrorMessage(err);
      if (errCode === "AUTH_EMAIL_NOT_VERIFIED") {
        setNeedsVerification(true);
        setError(
          errMsg ||
          (isVi
            ? "Tài khoản chưa xác thực email. Vui lòng xác thực email trước khi đăng nhập."
            : "Email not verified. Please verify your email first.")
        );
      } else if (errCode === "AUTH_INACTIVE") {
        setNeedsVerification(false);
        setError(
          isVi
            ? "Tài khoản của bạn đã bị khóa"
            : isZh
              ? "您的账号已被封禁"
              : "Your account has been locked"
        );
      } else {
        setNeedsVerification(false);
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 429) {
          setError(
            isVi
              ? "Bạn đã thử quá nhiều lần. Vui lòng đợi 1 phút rồi thử lại."
              : isZh
                ? "尝试次数过多，请等待 1 分钟后再试。"
                : "Too many login attempts. Please wait 1 minute and try again."
          );
        } else if (errMsg && !/invalid email or password/i.test(errMsg)) {
          setError(errMsg);
        } else {
          setError(isVi ? "Email hoặc mật khẩu không chính xác." : isZh ? "账号或密码错误，请重试。" : "Invalid email or password.");
        }
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {isGoogleAuthConfigured && (
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
          onLoad={initGoogle}
        />
      )}

      <div className="min-h-[80vh] flex items-center justify-center py-8 px-4">
        <div className="w-full max-w-md space-y-7">

          {/* Brand header */}
          <div className="text-center flex flex-col items-center space-y-3">
            {!isLauncher && (
              <img src="/logo.png" alt="Game Vault Logo" className="size-20 object-contain drop-shadow-xl select-none" />
            )}
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {isLauncher
                ? (isVi ? "Ủy quyền GameVault Launcher" : isZh ? "授权登录 GameVault 启动器" : "Authorize GameVault Launcher")
                : (isVi ? "Đăng nhập tài khoản" : isZh ? "登录账户" : "Sign in to your account")}
            </h1>
          </div>

          {launcherConnected ? (
            <div className="rounded-3xl border border-emerald-500/40 bg-[#0E131E] p-8 text-center space-y-4 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in duration-300">
              <div className="size-16 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-3xl font-bold shadow-lg shadow-emerald-500/10">
                ✓
              </div>
              <h3 className="text-xl font-bold text-emerald-300">
                {isVi ? "Đăng nhập thành công!" : isZh ? "登录成功！" : "Successfully Logged In!"}
              </h3>
              <p className="text-sm text-slate-300 max-w-sm mx-auto leading-relaxed">
                {isVi
                  ? "Tài khoản của bạn đã được kết nối với GameVault Launcher. Cửa sổ Launcher đã tự động mở sẵn trên máy, bạn có thể đóng tab trình duyệt này."
                  : isZh
                    ? "您的账户已成功关联 GameVault 启动器。启动器已自动在桌面打开，您可以关闭此标签页。"
                    : "Your account is now connected. GameVault Launcher has automatically opened, you can safely close this tab."}
              </p>
              <div className="pt-2 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    try { window.close(); } catch { }
                    router.replace(`/${locale}`);
                  }}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110 text-white font-bold text-xs shadow-lg shadow-emerald-900/40 transition-all cursor-pointer"
                >
                  {isVi ? "Về trang chủ Web" : isZh ? "浏览网页商城" : "Go to Web Store"}
                </button>
              </div>
            </div>
          ) : isLauncher ? (
            /* Dedicated Professional OAuth Card for GameVault Launcher */
            <div className="rounded-3xl border border-white/[0.08] bg-[#0E131E]/95 backdrop-blur-xl p-7 sm:p-8 shadow-2xl shadow-black/80 space-y-6">

              {error && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400 text-left leading-relaxed space-y-2">
                  <p>{error}</p>
                  {needsVerification && (
                    <button
                      type="button"
                      onClick={handleOpenVerifyModal}
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white text-black font-semibold text-xs hover:bg-zinc-200 transition cursor-pointer"
                    >
                      {isVi ? "Gửi mã & Xác thực email ngay" : "Send code & verify email"}
                    </button>
                  )}
                </div>
              )}

              {/* 1. Fast Path: User already signed in on Web */}
              {user && (
                <div className="space-y-3.5">
                  <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center gap-3.5 text-left">
                    <div className="size-11 rounded-full bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center text-white font-extrabold text-sm flex-shrink-0 shadow-lg shadow-cyan-500/20 overflow-hidden border border-white/10">
                      {user.avatarUrl && !avatarError ? (
                        <img
                          src={resolveImageUrl(user.avatarUrl)}
                          alt={user.fullName || "User"}
                          className="size-full object-cover"
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarError(true)}
                        />
                      ) : (
                        <span>{user.fullName?.charAt(0)?.toUpperCase() || "U"}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white truncate">{user.fullName || "User"}</div>
                      <div className="text-xs text-zinc-400 truncate">{user.email}</div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleContinueWithWebUser}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-extrabold text-xs sm:text-sm shadow-xl shadow-cyan-500/20 transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
                  >
                    <span>
                      {isVi
                        ? `Tiếp tục với tư cách ${user.fullName || "tài khoản này"}`
                        : isZh
                          ? `以 ${user.fullName || "当前账户"} 身份继续`
                          : `Continue as ${user.fullName || "this account"}`}
                    </span>
                    <ArrowRight className="size-4" />
                  </button>

                  <div className="relative flex items-center justify-center py-2">
                    <div className="border-t border-white/[0.08] w-full" />
                    <span className="bg-[#0E131E] px-3 text-[10px] font-mono font-bold text-zinc-400 tracking-wider uppercase shrink-0">
                      {isVi ? "Hoặc dùng tài khoản khác" : isZh ? "或者使用其他方式" : "Or use another account"}
                    </span>
                    <div className="border-t border-white/[0.08] w-full" />
                  </div>
                </div>
              )}

              {/* 2. Google Sign-In */}
              <div className="space-y-3">
                {isGoogleAuthConfigured ? (
                  <div className="flex justify-center w-full min-h-[44px]">
                    <div id="google-signin-btn" />
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 text-center">
                    {isVi
                      ? "Đăng nhập Google chưa được cấu hình (NEXT_PUBLIC_GOOGLE_CLIENT_ID)."
                      : isZh
                        ? "尚未配置 Google 登录 (NEXT_PUBLIC_GOOGLE_CLIENT_ID)。"
                        : "Google Sign-In is not configured (NEXT_PUBLIC_GOOGLE_CLIENT_ID)."}
                  </div>
                )}
              </div>

              {/* 3. Secondary: Toggle Email & Password Form */}
              <div className="pt-1 text-center">
                {!showLauncherEmailForm ? (
                  <button
                    type="button"
                    onClick={() => setShowLauncherEmailForm(true)}
                    className="text-xs text-zinc-400 hover:text-cyan-400 transition-colors underline underline-offset-4 cursor-pointer"
                  >
                    {isVi
                      ? "Đăng nhập bằng Email & Mật khẩu khác"
                      : isZh
                        ? "使用账号邮箱与密码登录"
                        : "Sign in with Email & Password instead"}
                  </button>
                ) : (
                  <form onSubmit={submit} className="space-y-3.5 text-left pt-3 border-t border-white/[0.08]">
                    <div className="flex items-center justify-between pb-1">
                      <span className="text-xs font-semibold text-zinc-300">
                        {isVi ? "Tài khoản Email GameVault" : isZh ? "GameVault 邮箱账户" : "GameVault Email Account"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowLauncherEmailForm(false)}
                        className="text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                      >
                        {isVi ? "Thu gọn" : isZh ? "收起" : "Collapse"}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="relative">
                        <input
                          type="email"
                          required
                          placeholder="nguyenvana@gmail.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#080B11] px-4 py-2.5 pl-10 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
                        />
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500" />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="relative">
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          placeholder="••••••••"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#080B11] px-4 py-2.5 pl-10 pr-10 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
                        />
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500" />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                        >
                          {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      {loading
                        ? (isVi ? "Đang xử lý..." : isZh ? "正在登录..." : "Logging in...")
                        : (isVi ? "Xác thực vào Launcher" : isZh ? "确认登录启动器" : "Authenticate to Launcher")}
                    </button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            /* Form Card */
            <div className="rounded-3xl border border-white/[0.08] bg-[#0E131E] p-7 sm:p-8 shadow-2xl space-y-6">
              <form onSubmit={submit} className="space-y-4">

                {/* Email */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-300">
                    {isVi ? "Địa chỉ Email" : isZh ? "电子邮箱" : "Email Address"}
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      required
                      placeholder="name@gmail.com"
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
                </div>

                {/* Remember me & Forgot Password */}
                <div className="flex items-center justify-between text-xs pt-1">
                  <label className="flex items-center gap-2 cursor-pointer select-none text-zinc-400 hover:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="size-4 rounded border-zinc-700 bg-zinc-900 text-white focus:ring-0 cursor-pointer"
                    />
                    <span>{isVi ? "Ghi nhớ đăng nhập" : isZh ? "记住我的登录状态" : "Remember me"}</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotModal(true);
                      setForgotStep(1);
                      setForgotEmail("");
                      setCodeDigits(Array(8).fill(""));
                      setNewPassword("");
                      setForgotError("");
                      setForgotSuccess("");
                    }}
                    className="font-medium text-zinc-400 hover:text-white transition-colors"
                  >
                    {isVi ? "Quên mật khẩu?" : isZh ? "忘记密码？" : "Forgot password?"}
                  </button>
                </div>

                {error && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400 space-y-2">
                    <p>{error}</p>
                    {needsVerification && !isLauncher && (
                      <button
                        type="button"
                        onClick={handleOpenVerifyModal}
                        className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white text-black font-semibold text-xs hover:bg-zinc-200 transition cursor-pointer"
                      >
                        {isVi ? "Gửi mã & Xác thực email ngay" : "Send code & verify email"}
                      </button>
                    )}
                  </div>
                )}

                {/* Submit */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-primary w-full flex items-center justify-center gap-2 py-2.5 text-sm"
                  >
                    <span>{loading ? (isVi ? "Đang đăng nhập..." : isZh ? "正在登录..." : "Signing in...") : (isVi ? "Đăng Nhập" : isZh ? "立即登录" : "Sign In")}</span>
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
                    <div id="google-signin-btn" />
                  </div>
                </>
              )}

              {/* Switch to Register */}
              <div className="border-t border-white/[0.06] pt-5 text-center text-xs text-zinc-400">
                <span>{isVi ? "Chưa có tài khoản Game Vault? " : isZh ? "还没有 Game Vault 账号？" : "Don't have an account? "}</span>
                <Link
                  href={`/${locale}/register`}
                  className="font-bold text-white hover:underline ml-1"
                >
                  {isVi ? "Đăng ký ngay" : isZh ? "立即注册" : "Create one"}
                </Link>
              </div>
            </div>
          )}

          {/* Guarantees */}
          <div className="flex items-center justify-center gap-6 text-[11px] text-zinc-500">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-zinc-400" />
              <span>{isVi ? "Bảo mật tài khoản 100%" : isZh ? "安全加密连接" : "Encrypted Connection"}</span>
            </div>
            <span>•</span>
            <div>
              <span>Game Vault 2026</span>
            </div>
          </div>

        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-[#0E131E] border border-white/10 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
              <h3 className="text-base font-bold text-white">
                {forgotStep === 3
                  ? (isVi ? "Đặt Lại Mật Khẩu" : isZh ? "重置密码" : "Reset Password")
                  : (isVi ? "Khôi Phục Mật Khẩu" : isZh ? "找回密码" : "Recover Password")}
              </h3>
              <button
                onClick={() => setShowForgotModal(false)}
                className="p-1 rounded text-zinc-400 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              {forgotStep === 1 && (isVi
                ? "Nhập email tài khoản của bạn để nhận mã xác nhận đặt lại mật khẩu."
                : isZh
                  ? "输入您的账号邮箱以接收重置密码验证码。"
                  : "Enter your email to receive a password reset code.")}
              {forgotStep === 2 && (isVi
                ? "Nhập mã xác nhận 8 ký tự được gửi trong hòm thư email của bạn."
                : isZh
                  ? "请输入发送至您邮箱的 8 位验证码。"
                  : "Enter the 8-character verification code from your email.")}
              {forgotStep === 3 && (isVi
                ? "Nhập mật khẩu mới để hoàn tất việc cập nhật tài khoản."
                : isZh
                  ? "请输入新密码以完成账号密码更新。"
                  : "Enter your new password to complete reset.")}
            </p>

            {forgotStep === 1 && (
              <form onSubmit={handleRequestCode} className="space-y-4">
                <input
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="nguyenvana@gmail.com"
                  className="w-full rounded-xl border border-white/10 bg-[#080B11] p-3 text-xs sm:text-sm text-white outline-none focus:border-white/30"
                />

                {forgotError && <p className="text-xs text-rose-400">{forgotError}</p>}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowForgotModal(false)}
                    className="btn-secondary text-xs py-2 px-4"
                  >
                    {isVi ? "Đóng" : isZh ? "关闭" : "Close"}
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="btn-primary text-xs py-2 px-4"
                  >
                    {forgotLoading ? (isVi ? "Đang gửi..." : isZh ? "正在发送..." : "Sending...") : (isVi ? "Gửi Mã Xác Nhận" : isZh ? "发送验证码" : "Send Code")}
                  </button>
                </div>
              </form>
            )}

            {forgotStep === 2 && (
              <form onSubmit={handleVerifyCode} className="space-y-4">
                <div className="flex gap-2 justify-between">
                  {codeDigits.map((digit, index) => (
                    <input
                      key={index}
                      ref={(el) => { inputRefs.current[index] = el; }}
                      type="text"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleDigitChange(index, e.target.value)}
                      onKeyDown={(e) => handleDigitKeyDown(index, e)}
                      onPaste={handlePaste}
                      className="w-9 h-11 text-center text-lg font-bold text-white bg-[#080B11] border border-white/10 rounded-xl focus:border-white/40 outline-none uppercase font-mono"
                    />
                  ))}
                </div>

                {forgotSuccess && <p className="text-xs text-emerald-400 font-medium">{forgotSuccess}</p>}
                {forgotError && <p className="text-xs text-rose-400">{forgotError}</p>}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotStep(1)}
                    className="btn-secondary text-xs py-2 px-4"
                  >
                    {isVi ? "Quay lại" : isZh ? "上一步" : "Back"}
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="btn-primary text-xs py-2 px-4"
                  >
                    {forgotLoading ? (isVi ? "Đang kiểm tra..." : isZh ? "正在验证..." : "Verifying...") : (isVi ? "Xác Nhận Mã" : isZh ? "确认验证码" : "Verify Code")}
                  </button>
                </div>
              </form>
            )}

            {forgotStep === 3 && (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={isVi ? "Nhập mật khẩu mới..." : isZh ? "输入新密码..." : "Enter new password..."}
                  className="w-full rounded-xl border border-white/10 bg-[#080B11] p-3 text-xs sm:text-sm text-white outline-none focus:border-white/30"
                />

                {forgotSuccess && <p className="text-xs text-emerald-400 font-medium">{forgotSuccess}</p>}
                {forgotError && <p className="text-xs text-rose-400">{forgotError}</p>}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotStep(2)}
                    className="btn-secondary text-xs py-2 px-4"
                  >
                    {isVi ? "Quay lại" : isZh ? "上一步" : "Back"}
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="btn-primary text-xs py-2 px-4"
                  >
                    {forgotLoading ? (isVi ? "Đang cập nhật..." : isZh ? "正在更新..." : "Updating...") : (isVi ? "Lưu Mật Khẩu Mới" : isZh ? "保存新密码" : "Save Password")}
                  </button>
                </div>
              </form>
            )}

          </div>
        </div>
      )}

      {/* Email Verification Modal */}
      {showVerifyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="w-full max-w-md bg-[#0E131E] border border-white/10 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h3 className="text-base font-bold text-white">
                {isVi ? "Xác Thực Email Tài Khoản" : "Verify Account Email"}
              </h3>
              <button
                type="button"
                onClick={() => setShowVerifyModal(false)}
                className="p-1 rounded text-zinc-400 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              {isVi
                ? `Nhập mã OTP 6 chữ số đã gửi về ${email.trim()} (tối đa 5 lần nhập sai).`
                : `Enter the 6-digit OTP sent to ${email.trim()} (max 5 attempts).`}
            </p>
            <form onSubmit={handleConfirmVerifyEmail} className="space-y-4">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={verifyOtp}
                onChange={(e) => setVerifyOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="w-full text-center tracking-[0.4em] font-mono font-bold rounded-xl border border-white/10 bg-[#080B11] p-3 text-lg text-white outline-none focus:border-white/30"
              />
              {verifyInfo && <p className="text-xs text-emerald-400">{verifyInfo}</p>}
              {verifyError && <p className="text-xs text-rose-400">{verifyError}</p>}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={verifyLoading}
                  onClick={handleOpenVerifyModal}
                  className="text-xs text-zinc-400 hover:text-white underline cursor-pointer"
                >
                  {isVi ? "Gửi lại mã" : "Resend code"}
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowVerifyModal(false)}
                    className="btn-secondary text-xs py-2 px-4"
                  >
                    {isVi ? "Đóng" : "Close"}
                  </button>
                  <button
                    type="submit"
                    disabled={verifyLoading || verifyOtp.length < 6}
                    className="btn-primary text-xs py-2 px-4"
                  >
                    {verifyLoading ? "..." : (isVi ? "Xác nhận" : "Verify")}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
