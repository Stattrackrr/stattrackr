"use client";

import { supabase } from "@/lib/supabaseClient";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Lock, Eye, EyeOff, User } from "lucide-react";
import { StatTrackrLogoWithText } from "@/components/StatTrackrLogo";

export default function UpdatePasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [checkingSession, setCheckingSession] = useState(true);
  // New accounts made by guest checkout have no username or name yet: ask for them here.
  const [needsProfile, setNeedsProfile] = useState(false);
  const [isSetup, setIsSetup] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");

  useEffect(() => {
    const establishSessionAndCheck = async () => {
      // 1) Tokens in sessionStorage (captured by inline script before React)
      let params: URLSearchParams | null = null;
      if (typeof window !== "undefined") {
        const stored = sessionStorage.getItem("sb_recovery");
        if (stored) {
          sessionStorage.removeItem("sb_recovery");
          params = new URLSearchParams(stored);
        }
      }
      // 2) Tokens in hash (if inline script didn't run first)
      if (!params && typeof window !== "undefined" && window.location.hash) {
        const hash = window.location.hash.replace(/^#/, "");
        if (hash.includes("access_token")) params = new URLSearchParams(hash);
      }
      const accessToken = params?.get("access_token") ?? null;
      const refreshToken = params?.get("refresh_token") ?? null;

      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (error) {
          setError(error.message);
          setCheckingSession(false);
          return;
        }
        // Clean URL and reload so session is confirmed
        window.location.replace(`/auth/update-password${window.location.search}`);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.replace("/login?redirect=/auth/update-password");
        return;
      }
      const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
      const setup = new URLSearchParams(window.location.search).get("setup") === "1";
      setIsSetup(setup);
      setUserId(session.user.id);
      setNeedsProfile(!String(meta.username ?? "").trim());
      setUsername(String(meta.username ?? ""));
      setFirstName(String(meta.first_name ?? ""));
      setLastName(String(meta.last_name ?? ""));
      setCheckingSession(false);
    };
    establishSessionAndCheck();
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (needsProfile && (!username.trim() || !firstName.trim())) {
      setError("Please enter a username and your first name.");
      return;
    }
    setLoading(true);
    try {
      const profile = needsProfile
        ? {
            username: username.trim(),
            first_name: firstName.trim(),
            last_name: lastName.trim(),
          }
        : null;
      const { error } = await supabase.auth.updateUser(
        profile ? { password, data: profile } : { password }
      );
      if (error) throw error;
      if (profile && userId) {
        // Same columns the account page keeps in sync, so names show in the profiles table.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- profiles not in supabase Database type yet
        const { error: profileError } = await (supabase as any)
          .from("profiles")
          .update({
            username: profile.username,
            first_name: profile.first_name,
            last_name: profile.last_name || null,
            full_name: [profile.first_name, profile.last_name].filter(Boolean).join(" "),
            updated_at: new Date().toISOString(),
          })
          .eq("id", userId);
        if (profileError) console.error("Could not save profile names:", profileError.message);
      }
      // A new Pro account is already signed in: take them straight to the board.
      router.replace(isSetup || needsProfile ? "/props?sport=all" : "/login?reset=success");
    } catch (err: any) {
      setError(err?.message || "Failed to update password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#050d1a] flex items-center justify-center">
        <div className="w-10 h-10 border-2 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050d1a] flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-8">
          <StatTrackrLogoWithText logoSize="w-12 h-12" textSize="text-xl" isDark={true} />
        </div>
        <div className="bg-[#0a1929] rounded-2xl border border-gray-800 shadow-2xl p-8">
          <h1 className="text-xl font-bold text-white mb-2 text-center">
            {needsProfile ? "Finish setting up your account" : "Set new password"}
          </h1>
          <p className="text-gray-500 text-sm text-center mb-6">
            {needsProfile
              ? "Pick a username and password. You'll use the password to log in next time."
              : "Enter your new password below."}
          </p>

          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div className="p-4 rounded-xl bg-red-950/50 border border-red-900/50 text-red-400 text-sm">
                {error}
              </div>
            )}

            {needsProfile && (
              <>
                <div>
                  <label htmlFor="setup-username" className="block text-sm font-medium text-gray-400 mb-2">Username</label>
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                    <input
                      id="setup-username"
                      type="text"
                      autoComplete="nickname"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full h-12 pl-12 pr-4 bg-[#050d1a] border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50"
                      placeholder="Choose a username"
                      required
                    />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="setup-first-name" className="block text-sm font-medium text-gray-400 mb-2">First name</label>
                    <div className="relative">
                      <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                      <input
                        id="setup-first-name"
                        type="text"
                        autoComplete="given-name"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        className="w-full h-12 pl-12 pr-4 bg-[#050d1a] border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50"
                        placeholder="First name"
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="setup-last-name" className="block text-sm font-medium text-gray-400 mb-2">Last name</label>
                    <div className="relative">
                      <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                      <input
                        id="setup-last-name"
                        type="text"
                        autoComplete="family-name"
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        className="w-full h-12 pl-12 pr-4 bg-[#050d1a] border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50"
                        placeholder="Last name"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-400 mb-2">
                {needsProfile ? "Password" : "New password"}
              </label>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-12 pl-12 pr-12 bg-[#050d1a] border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50"
                  placeholder="At least 6 characters"
                  required
                  minLength={6}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-400 mb-2">Confirm password</label>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full h-12 pl-12 pr-4 bg-[#050d1a] border border-gray-700 rounded-xl text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50"
                  placeholder="Confirm your password"
                  required
                  minLength={6}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 bg-purple-600 hover:bg-purple-700 text-white font-semibold rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="flex justify-center">
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                </div>
              ) : (
                needsProfile ? "Save and open my board" : "Update password"
              )}
            </button>
          </form>

          <p className="mt-6 text-center">
            <a href="/login" className="text-sm text-purple-400 hover:text-purple-300 font-medium">
              Back to sign in
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
