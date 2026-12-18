"use client";

import { FileText, Home, MapPin, Moon, ShoppingBag, Sun, User } from "lucide-react";
import { AiChatAvatar } from "./ai-chat-avatar";

export interface StorefrontNavDockProps {
  storeName: string;
  logoUrl?: string | null;
  primaryColor: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  activeTab: "home" | "categories" | "orders" | "cart" | "track" | "account";
  cartCount: number;
  ordersCount: number;
  isSignedIn: boolean;
  customerShortName?: string;
  phoneSignInEnabled?: boolean;
  hideMobileBar?: boolean;
  hideDesktopRail?: boolean;
  onHome: () => void;
  onCategories?: () => void;
  onOrders: () => void;
  onCart: () => void;
  onTrack: () => void;
  onAccount: () => void;
  onAiChat?: () => void;
}

export function StorefrontNavDock({
  storeName,
  logoUrl,
  primaryColor,
  darkMode,
  onToggleDarkMode,
  activeTab,
  cartCount,
  ordersCount,
  isSignedIn,
  customerShortName,
  phoneSignInEnabled = true,
  hideMobileBar = false,
  hideDesktopRail = true,
  onHome,
  onCategories,
  onOrders,
  onCart,
  onTrack,
  onAccount,
  onAiChat,
}: StorefrontNavDockProps) {
  const initialLetter = (storeName.trim()[0] || "S").toUpperCase();
  const accountLabel = isSignedIn ? customerShortName || "Account" : "Sign in";

  const activePillClass = darkMode
    ? "bg-white/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
    : "bg-slate-900/9 text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]";

  const idlePillClass = darkMode
    ? "text-slate-300 hover:bg-white/8 hover:text-white"
    : "text-slate-600 hover:bg-slate-900/5 hover:text-slate-900";

  return (
    <>
      {/* Desktop Left Vertical Plain Solid Rail */}
      {!hideDesktopRail ? (
      <aside
        aria-label="Storefront navigation rail"
        className={`fixed left-0 top-0 bottom-0 z-40 hidden w-[84px] flex-col items-center justify-between border-r px-2.5 py-4 md:flex ${
          darkMode
            ? "border-slate-800 bg-[#111827]"
            : "border-slate-200 bg-white"
        }`}
      >
        {/* Top Brand Tile */}
        <button
          type="button"
          onClick={onHome}
          title={storeName}
          className="grid size-12 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-2xl text-white shadow-lg ring-1 ring-white/25 transition hover:scale-105"
          style={{ backgroundColor: primaryColor }}
        >
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={storeName}
              className="size-8 rounded-lg object-contain"
            />
          ) : (
            <span className="text-[18px] font-bold tracking-tight">{initialLetter}</span>
          )}
        </button>

        {/* Center Glass Navigation Pill */}
        <nav
          aria-label="Primary storefront destinations"
          className="sf-glass-dock flex w-full flex-col items-center gap-1.5 rounded-[28px] px-1.5 py-3"
        >
          <button
            type="button"
            onClick={onHome}
            className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-2xl py-2 transition ${
              activeTab === "home" ? activePillClass : idlePillClass
            }`}
          >
            <Home
              size={18}
              style={activeTab === "home" ? { color: primaryColor } : undefined}
            />
            <span className="text-[11px] font-semibold">Home</span>
          </button>

          <button
            type="button"
            onClick={onOrders}
            className={`relative flex w-full cursor-pointer flex-col items-center gap-1 rounded-2xl py-2 transition ${
              activeTab === "orders" ? activePillClass : idlePillClass
            }`}
          >
            <FileText
              size={18}
              style={activeTab === "orders" ? { color: primaryColor } : undefined}
            />
            <span className="text-[11px] font-semibold">Orders</span>
            {ordersCount > 0 ? (
              <span
                className="absolute right-2 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-xs"
                style={{ backgroundColor: primaryColor }}
              >
                {ordersCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={onCart}
            className="relative flex w-full cursor-pointer flex-col items-center gap-1 py-1.5 transition hover:opacity-95"
          >
            <span
              className="relative grid size-10 place-items-center rounded-full text-white shadow-md ring-2 ring-white/25 transition-transform hover:scale-105"
              style={{ backgroundColor: primaryColor }}
            >
              <ShoppingBag size={18} />
              {cartCount > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-slate-900 shadow-sm">
                  {cartCount}
                </span>
              ) : null}
            </span>
            <span
              className={`text-[11px] font-semibold ${
                darkMode ? "text-slate-200" : "text-slate-800"
              }`}
            >
              Cart
            </span>
          </button>

          <button
            type="button"
            onClick={onTrack}
            className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-2xl py-2 transition ${
              activeTab === "track" ? activePillClass : idlePillClass
            }`}
          >
            <MapPin
              size={18}
              style={activeTab === "track" ? { color: primaryColor } : undefined}
            />
            <span className="text-[11px] font-semibold">Track</span>
          </button>
        </nav>

        {/* Bottom Utility Glass Pill: AI Chat, Theme & Account */}
        <div className="sf-glass-dock flex w-full flex-col items-center gap-1.5 rounded-[28px] px-1.5 py-2.5">
          {onAiChat ? (
            <button
              type="button"
              onClick={onAiChat}
              title={`Ask ${storeName} AI`}
              aria-label={`Ask ${storeName} AI`}
              className="cursor-pointer transition hover:scale-105 active:scale-95"
            >
              <AiChatAvatar primaryColor={primaryColor} size="sm" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onToggleDarkMode}
            title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            className={`grid size-9 cursor-pointer place-items-center rounded-xl transition ${
              darkMode
                ? "hover:bg-white/10 text-amber-300"
                : "hover:bg-slate-900/5 text-slate-600"
            }`}
          >
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          {phoneSignInEnabled ? (
            <button
              type="button"
              onClick={onAccount}
              className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-2xl py-2 transition ${
                activeTab === "account" ? activePillClass : idlePillClass
              }`}
            >
              <User
                size={17}
                style={isSignedIn ? { color: primaryColor } : undefined}
              />
              <span className="max-w-full truncate px-1 text-[10.5px] font-semibold">
                {accountLabel}
              </span>
            </button>
          ) : null}
        </div>
      </aside>
      ) : null}

      {/* Desktop Floating Plain Solid AI Chat Button when Left Rail is hidden (Default Theme) */}
      {hideDesktopRail && onAiChat ? (
        <button
          type="button"
          onClick={onAiChat}
          title={`Ask ${storeName} AI`}
          aria-label={`Ask ${storeName} AI`}
          className={`fixed bottom-5 left-5 z-40 hidden md:flex items-center gap-2.5 rounded-full border p-1.5 pr-4 shadow-lg transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${
            darkMode
              ? "border-slate-700 bg-[#111827] text-white"
              : "border-slate-200 bg-white text-slate-900"
          }`}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#c84a0a] shadow-sm">
            <svg viewBox="0 0 24 24" className="size-5 text-white" fill="currentColor">
              <circle cx="12" cy="5" r="1.4" />
              <circle cx="12" cy="9.5" r="1.5" />
              <circle cx="12" cy="14.5" r="1.5" />
              <circle cx="12" cy="19" r="1.4" />
              <circle cx="7.5" cy="9.5" r="1.2" />
              <circle cx="7.5" cy="14.5" r="1.2" />
              <circle cx="4" cy="12" r="1.1" />
              <circle cx="16.5" cy="9.5" r="1.2" />
              <circle cx="16.5" cy="14.5" r="1.2" />
              <circle cx="20" cy="12" r="1.1" />
            </svg>
          </span>
          <span className="text-[12.5px] font-bold tracking-tight">Ask AI</span>
        </button>
      ) : null}

      {/* Mobile Edge-to-Edge Native App Bottom Navigation (Zepto Reference Style — Preserves All Preset Options) */}
      {!hideMobileBar ? (
        <nav
          aria-label="Mobile storefront navigation"
          className={`fixed inset-x-0 bottom-0 z-40 md:hidden border-t pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_rgba(15,23,42,0.07)] ${
            darkMode
              ? "border-[#262C38] bg-[#141820]"
              : "border-slate-200/90 bg-white"
          }`}
        >
          <div className="flex h-[62px] items-center px-1.5">
            <div className="grid flex-1 grid-cols-4 items-center">
              {/* 1. Home */}
              <button
                type="button"
                onClick={onHome}
                className="group relative flex flex-col items-center justify-center gap-1 py-1.5 transition active:scale-90 cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="size-[23px] transition-transform duration-200 group-active:scale-95" fill="none">
                  {activeTab === "home" ? (
                    <>
                      <path
                        d="M3.75 10.65a2.5 2.5 0 0 1 .93-1.95l5.76-4.61a2.5 2.5 0 0 1 3.12 0l5.76 4.61a2.5 2.5 0 0 1 .93 1.95v7.6a2.5 2.5 0 0 1-2.5 2.5h-11.5a2.5 2.5 0 0 1-2.5-2.5v-7.6Z"
                        fill={primaryColor}
                      />
                      <path
                        d="M9.5 16.5v-3.25a2.5 2.5 0 0 1 5 0v3.25"
                        stroke="#ffffff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                      />
                    </>
                  ) : (
                    <>
                      <path
                        d="M4.25 10.6a2.25 2.25 0 0 1 .84-1.75l5.5-4.4a2.25 2.25 0 0 1 2.82 0l5.5 4.4a2.25 2.25 0 0 1 .84 1.75v7.4a2.25 2.25 0 0 1-2.25 2.25h-11A2.25 2.25 0 0 1 4.25 18v-7.4Z"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M9.75 20.25v-4.5a2.25 2.25 0 0 1 4.5 0v4.5"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                        strokeLinecap="round"
                      />
                    </>
                  )}
                </svg>
                <span
                  className={`text-[11px] leading-none tracking-[-0.01em] ${
                    activeTab === "home"
                      ? "font-bold"
                      : darkMode
                        ? "font-medium text-slate-400"
                        : "font-medium text-[#525866]"
                  }`}
                  style={activeTab === "home" ? { color: primaryColor } : undefined}
                >
                  Home
                </span>
              </button>

              {/* 2. Categories */}
              <button
                type="button"
                onClick={onCategories ?? onHome}
                className="group relative flex flex-col items-center justify-center gap-1 py-1.5 transition active:scale-90 cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="size-[23px] transition-transform duration-200 group-active:scale-95" fill="none">
                  {activeTab === "categories" ? (
                    <>
                      <rect x="3.75" y="3.75" width="7.25" height="7.25" rx="2.2" fill={primaryColor} />
                      <rect x="3.75" y="13" width="7.25" height="7.25" rx="2.2" fill={primaryColor} />
                      <rect x="13" y="13" width="7.25" height="7.25" rx="2.2" fill={primaryColor} />
                      <rect
                        x="16.65"
                        y="3.1"
                        width="5.7"
                        height="5.7"
                        rx="1.6"
                        transform="rotate(45 16.65 3.1)"
                        fill={primaryColor}
                        fillOpacity="0.82"
                      />
                    </>
                  ) : (
                    <>
                      <rect
                        x="4"
                        y="4"
                        width="6.75"
                        height="6.75"
                        rx="2"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                      />
                      <rect
                        x="4"
                        y="13.25"
                        width="6.75"
                        height="6.75"
                        rx="2"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                      />
                      <rect
                        x="13.25"
                        y="13.25"
                        width="6.75"
                        height="6.75"
                        rx="2"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                      />
                      <rect
                        x="16.65"
                        y="3.45"
                        width="5.2"
                        height="5.2"
                        rx="1.4"
                        transform="rotate(45 16.65 3.45)"
                        stroke={darkMode ? "#94a3b8" : "#525866"}
                        strokeWidth="1.85"
                      />
                    </>
                  )}
                </svg>
                <span
                  className={`text-[11px] leading-none tracking-[-0.01em] ${
                    activeTab === "categories"
                      ? "font-bold"
                      : darkMode
                        ? "font-medium text-slate-400"
                        : "font-medium text-[#525866]"
                  }`}
                  style={activeTab === "categories" ? { color: primaryColor } : undefined}
                >
                  Categories
                </span>
              </button>

              {/* 3. Orders (Zepto Bag-with-Cycle Reference Style) */}
              <button
                type="button"
                onClick={onOrders}
                className="group relative flex flex-col items-center justify-center gap-1 py-1.5 transition active:scale-90 cursor-pointer"
              >
                <span className="relative">
                  <svg viewBox="0 0 24 24" className="size-[23px] transition-transform duration-200 group-active:scale-95" fill="none">
                    {activeTab === "orders" ? (
                      <>
                        <path
                          d="M5.5 8.5A1.75 1.75 0 0 1 7.25 6.75h9.5A1.75 1.75 0 0 1 18.5 8.5l.7 9.75a2.25 2.25 0 0 1-2.24 2.42H7.04a2.25 2.25 0 0 1-2.24-2.42l.7-9.75Z"
                          fill={primaryColor}
                        />
                        <path d="M9 6.75V5.75a3 3 0 0 1 6 0v1" stroke={primaryColor} strokeWidth="1.9" strokeLinecap="round" />
                        <path
                          d="M14.75 13.75a2.75 2.75 0 1 1-.8-1.95M14.75 10.5v1.6h-1.6"
                          stroke="#ffffff"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </>
                    ) : (
                      <>
                        <path
                          d="M5.5 8.5A1.75 1.75 0 0 1 7.25 6.75h9.5A1.75 1.75 0 0 1 18.5 8.5l.7 9.75a2.25 2.25 0 0 1-2.24 2.42H7.04a2.25 2.25 0 0 1-2.24-2.42l.7-9.75Z"
                          stroke={darkMode ? "#94a3b8" : "#525866"}
                          strokeWidth="1.85"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M9 6.75V5.75a3 3 0 0 1 6 0v1"
                          stroke={darkMode ? "#94a3b8" : "#525866"}
                          strokeWidth="1.85"
                          strokeLinecap="round"
                        />
                        <path
                          d="M14.65 13.85a2.65 2.65 0 1 1-.78-1.88M14.65 10.75v1.5h-1.5"
                          stroke={darkMode ? "#94a3b8" : "#525866"}
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </>
                    )}
                  </svg>
                  {ordersCount > 0 ? (
                    <span
                      className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold text-white shadow-xs ring-2 ring-white dark:ring-[#141820]"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {ordersCount}
                    </span>
                  ) : null}
                </span>
                <span
                  className={`text-[11px] leading-none tracking-[-0.01em] ${
                    activeTab === "orders"
                      ? "font-bold"
                      : darkMode
                        ? "font-medium text-slate-400"
                        : "font-medium text-[#525866]"
                  }`}
                  style={activeTab === "orders" ? { color: primaryColor } : undefined}
                >
                  Orders
                </span>
              </button>

              {/* 5. Profile / Login (or Track when Phone Sign-In disabled) */}
              <button
                type="button"
                onClick={phoneSignInEnabled ? onAccount : onTrack}
                className="group relative flex flex-col items-center justify-center gap-1 py-1.5 transition active:scale-90 cursor-pointer"
              >
                {phoneSignInEnabled ? (
                  <>
                    <svg viewBox="0 0 24 24" className="size-[23px] transition-transform duration-200 group-active:scale-95" fill="none">
                      {activeTab === "account" ? (
                        <>
                          <circle cx="12" cy="8.25" r="3.75" fill={primaryColor} />
                          <path
                            d="M4.75 19.25c0-3.35 3.1-5.5 7.25-5.5s7.25 2.15 7.25 5.5a1 1 0 0 1-1 1H5.75a1 1 0 0 1-1-1Z"
                            fill={primaryColor}
                          />
                        </>
                      ) : (
                        <>
                          <circle
                            cx="12"
                            cy="8.25"
                            r="3.6"
                            stroke={darkMode ? "#94a3b8" : "#525866"}
                            strokeWidth="1.85"
                          />
                          <path
                            d="M5 19.5c.35-3.15 3.15-5.25 7-5.25s6.65 2.1 7 5.25"
                            stroke={darkMode ? "#94a3b8" : "#525866"}
                            strokeWidth="1.85"
                            strokeLinecap="round"
                          />
                        </>
                      )}
                    </svg>
                    <span
                      className={`max-w-full truncate px-1 text-[11px] leading-none tracking-[-0.01em] ${
                        activeTab === "account"
                          ? "font-bold"
                          : darkMode
                            ? "font-medium text-slate-400"
                            : "font-medium text-[#525866]"
                      }`}
                      style={activeTab === "account" ? { color: primaryColor } : undefined}
                    >
                      {isSignedIn ? customerShortName || "Profile" : "Login"}
                    </span>
                  </>
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" className="size-[23px] transition-transform duration-200 group-active:scale-95" fill="none">
                      {activeTab === "track" ? (
                        <>
                          <path
                            d="M12 21s6.75-5.4 6.75-10.5a6.75 6.75 0 1 0-13.5 0C5.25 15.6 12 21 12 21Z"
                            fill={primaryColor}
                          />
                          <circle cx="12" cy="10.5" r="2.4" fill="#ffffff" />
                        </>
                      ) : (
                        <>
                          <path
                            d="M12 20.5s6.5-5.15 6.5-10a6.5 6.5 0 1 0-13 0c0 4.85 6.5 10 6.5 10Z"
                            stroke={darkMode ? "#94a3b8" : "#525866"}
                            strokeWidth="1.85"
                            strokeLinejoin="round"
                          />
                          <circle
                            cx="12"
                            cy="10.5"
                            r="2.25"
                            stroke={darkMode ? "#94a3b8" : "#525866"}
                            strokeWidth="1.85"
                          />
                        </>
                      )}
                    </svg>
                    <span
                      className={`text-[11px] leading-none tracking-[-0.01em] ${
                        activeTab === "track"
                          ? "font-bold"
                          : darkMode
                            ? "font-medium text-slate-400"
                            : "font-medium text-[#525866]"
                      }`}
                      style={activeTab === "track" ? { color: primaryColor } : undefined}
                    >
                      Track
                    </span>
                  </>
                )}
              </button>
            </div>

            {/* Right Sleek Ask AI Feature Tile (Echoing the reference bar's right accent badge without crowding tabs) */}
            {onAiChat ? (
              <button
                type="button"
                onClick={onAiChat}
                aria-label={`Ask ${storeName} AI`}
                className="ml-1 flex h-[48px] w-[52px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl bg-[#141820] text-white shadow-sm ring-1 ring-white/10 transition active:scale-90 dark:bg-[#c84a0a] cursor-pointer"
              >
                <svg viewBox="0 0 24 24" className="size-[19px] text-white" fill="currentColor">
                  <circle cx="12" cy="5" r="1.45" />
                  <circle cx="12" cy="9.5" r="1.55" />
                  <circle cx="12" cy="14.5" r="1.55" />
                  <circle cx="12" cy="19" r="1.45" />
                  <circle cx="7.5" cy="9.5" r="1.25" />
                  <circle cx="7.5" cy="14.5" r="1.25" />
                  <circle cx="4" cy="12" r="1.15" />
                  <circle cx="16.5" cy="9.5" r="1.25" />
                  <circle cx="16.5" cy="14.5" r="1.25" />
                  <circle cx="20" cy="12" r="1.15" />
                </svg>
                <span className="text-[9.5px] font-bold leading-none tracking-tight text-white/95">
                  Ask AI
                </span>
              </button>
            ) : null}
          </div>
        </nav>
      ) : null}
    </>
  );
}
