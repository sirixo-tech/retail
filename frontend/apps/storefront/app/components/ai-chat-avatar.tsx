"use client";

export interface AiChatAvatarProps {
  primaryColor?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_MAP = {
  sm: { outer: "h-9 w-9 p-[3px]", svg: "h-4 w-4" },
  md: { outer: "h-[48px] w-[48px] p-[3.5px]", svg: "h-[22px] w-[22px]" },
  lg: { outer: "h-12 w-12 p-[4px]", svg: "h-6 w-6" },
};

// Exact 7x7 dotted 4-point sparkle matrix matching Image 1
const SPARKLE_DOTS: [number, number][] = [
  // Center vertical spine (x = 3)
  [3, 0],
  [3, 1],
  [3, 2],
  [3, 3],
  [3, 4],
  [3, 5],
  [3, 6],
  // Center horizontal spine (y = 3)
  [0, 3],
  [1, 3],
  [2, 3],
  [4, 3],
  [5, 3],
  [6, 3],
  // Inner diamond corners
  [2, 2],
  [4, 2],
  [2, 4],
  [4, 4],
];

export function AiChatAvatar({
  primaryColor = "#16a34a",
  size = "md",
  className = "",
}: AiChatAvatarProps) {
  const dims = SIZE_MAP[size];

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#15141a]/92 ring-1 ring-white/18 shadow-[0_8px_22px_rgba(0,0,0,0.38)] ${dims.outer} ${className}`}
    >
      {/* Inner theme-colored luminous gradient sphere */}
      <span
        className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full"
        style={{
          background: `radial-gradient(circle at 28% 72%, color-mix(in srgb, ${primaryColor} 68%, #ffffff) 0%, ${primaryColor} 46%, color-mix(in srgb, ${primaryColor} 48%, #1e1b4b) 100%)`,
          boxShadow: `inset 0 1px 2px rgba(255,255,255,0.45), inset 0 -3px 8px rgba(0,0,0,0.32)`,
        }}
      >
        {/* Subtle rotating sheen layer */}
        <span
          className="sf-ai-orb-spin pointer-events-none absolute -inset-2 rounded-full opacity-55"
          style={{
            background: `conic-gradient(from 210deg at 50% 50%, rgba(255,255,255,0.34), transparent 35%, color-mix(in srgb, ${primaryColor} 35%, #0f172a) 68%, rgba(255,255,255,0.22))`,
          }}
        />

        {/* Crisp white dotted 4-point sparkle matrix (Image 1) */}
        <svg
          viewBox="0 0 28 28"
          className={`sf-ai-sparkle-pulse relative z-10 ${dims.svg}`}
          fill="none"
          aria-hidden="true"
        >
          {SPARKLE_DOTS.map(([gx, gy], idx) => (
            <circle
              key={idx}
              cx={2 + gx * 4}
              cy={2 + gy * 4}
              r={1.32}
              fill="#ffffff"
            />
          ))}
        </svg>
      </span>
    </span>
  );
}
