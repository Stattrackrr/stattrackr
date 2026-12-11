"use client";

import Image from "next/image";
import { useEffect, useId, useState } from "react";

/** Festive hat perched on the mark. */
function SantaHat() {
  const uid = useId().replace(/:/g, "");
  const red = `st-santa-red-${uid}`;
  const shine = `st-santa-shine-${uid}`;
  const fur = `st-santa-fur-${uid}`;
  const pom = `st-santa-pom-${uid}`;

  return (
    <svg
      aria-hidden
      viewBox="0 0 120 90"
      className="pointer-events-none absolute z-10 overflow-visible"
      style={{
        width: "88%",
        height: "auto",
        top: "-34%",
        left: "14%",
        filter: "drop-shadow(0 3px 4px rgba(0,0,0,0.4))",
      }}
    >
      <defs>
        <linearGradient id={red} x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#FF4D5E" />
          <stop offset="42%" stopColor="#E11D2E" />
          <stop offset="100%" stopColor="#9F1239" />
        </linearGradient>
        <linearGradient id={shine} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.55" />
          <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={fur} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="55%" stopColor="#F1F5F9" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </radialGradient>
        <radialGradient id={pom} cx="35%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </radialGradient>
      </defs>

      {/* Soft contact shadow on the logo rim */}
      <ellipse cx="48" cy="72" rx="28" ry="6" fill="#000" opacity="0.22" />

      {/* Floppy red body — tip drapes to the right */}
      <path
        d="M22 62
           C24 40 34 22 52 14
           C62 10 72 12 78 20
           C86 30 92 38 102 36
           C96 44 86 48 78 50
           C68 52 58 58 52 66
           C42 70 30 70 22 62 Z"
        fill={`url(#${red})`}
      />
      {/* Cloth fold / shine */}
      <path
        d="M34 56
           C38 40 46 26 58 20
           C66 18 72 22 74 28
           C70 36 62 44 54 52
           C46 58 38 60 34 56 Z"
        fill={`url(#${shine})`}
      />

      {/* Curved fur brim that hugs the circular mark */}
      <path
        d="M14 58
           C22 48 36 44 52 46
           C68 48 82 56 88 66
           C80 74 64 78 48 76
           C30 74 16 68 14 58 Z"
        fill={`url(#${fur})`}
      />
      {/* Brim highlight rib */}
      <path
        d="M20 58
           C28 52 40 50 54 52
           C66 54 78 60 84 66
           C76 62 64 58 52 56
           C38 54 26 56 20 58 Z"
        fill="#FFFFFF"
        opacity="0.65"
      />

      {/* Pompon */}
      <circle cx="104" cy="34" r="11" fill={`url(#${pom})`} />
      <circle cx="100" cy="30" r="3.2" fill="#FFFFFF" opacity="0.85" />
    </svg>
  );
}

export function StatTrackrLogo({
  className = "w-16 h-16",
  onReady,
  santaHat = false,
}: {
  className?: string;
  onReady?: () => void;
  /** Tiny Santa hat on top of the mark. */
  santaHat?: boolean;
}) {
  const handleReady = () => {
    if (typeof onReady === 'function') onReady();
  };

  return (
    <div className={`${className} relative flex-shrink-0 overflow-visible`}>
      {santaHat ? <SantaHat /> : null}
      <Image
        src="/images/stattrackr-logo-512.webp"
        alt="StatTrackr Logo"
        width={200}
        height={200}
        className="w-full h-full object-contain"
        priority
        onLoad={handleReady}
        onError={handleReady}
      />
    </div>
  );
}

export function StatTrackrLogoWithText({ 
  logoSize = "w-12 h-12", 
  textSize = "text-3xl",
  className = "",
  isDark = false,
  textGradient = false,
  santaHat = false,
}: { 
  logoSize?: string;
  textSize?: string;
  className?: string;
  isDark?: boolean;
  /** Purple gradient text (left = purple, right = lighter purple) */
  textGradient?: boolean;
  santaHat?: boolean;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const textClassName = textGradient
    ? `font-bold ${textSize} bg-gradient-to-r from-purple-800 to-purple-400 bg-clip-text text-transparent`
    : `font-bold ${textSize} ${mounted && isDark ? 'text-white' : 'text-black'}`;

  return (
    <div className={`flex items-center gap-4 ${className}`}>
      <StatTrackrLogo className={logoSize} santaHat={santaHat} />
      <span className={textClassName}>
        StatTrackr
      </span>
    </div>
  );
}
