"use client";

import { useEffect, useMemo, useState } from "react";

export interface AnimatedSearchPlaceholderProps {
  visible: boolean;
  terms?: string | string[] | null;
  transition?: "fade" | "slide" | "typewriter";
  prefix?: string;
  darkMode?: boolean;
  className?: string;
}

export function AnimatedSearchPlaceholder({
  visible,
  terms,
  transition = "fade",
  prefix = "Search for",
  darkMode = false,
  className = "",
}: AnimatedSearchPlaceholderProps) {
  const termList = useMemo(() => {
    const raw = Array.isArray(terms)
      ? terms
      : typeof terms === "string"
        ? terms.split(",")
        : [];
    const cleaned = raw.map((t) => String(t).trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : ["Milk", "Atta", "Rice", "Snacks", "Beverages"];
  }, [terms]);

  const [termIdx, setTermIdx] = useState(0);
  const [fadingOut, setFadingOut] = useState(false);

  // Typewriter state
  const [typedText, setTypedText] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    setTermIdx(0);
    setTypedText("");
    setIsDeleting(false);
    setFadingOut(false);
  }, [termList.join("|"), transition]);

  // Fade / Slide timer
  useEffect(() => {
    if (!visible || transition === "typewriter" || termList.length <= 1) return;

    if (transition === "fade") {
      let swapTimer: ReturnType<typeof setTimeout> | null = null;
      const interval = setInterval(() => {
        setFadingOut(true);
        swapTimer = setTimeout(() => {
          setTermIdx((i) => (i + 1) % termList.length);
          setFadingOut(false);
        }, 220);
      }, 2600);
      return () => {
        clearInterval(interval);
        if (swapTimer) clearTimeout(swapTimer);
      };
    }

    // Slide transition
    const interval = setInterval(() => {
      setTermIdx((i) => (i + 1) % termList.length);
    }, 2600);
    return () => clearInterval(interval);
  }, [visible, transition, termList.length]);

  // Real character-by-character typewriter effect
  useEffect(() => {
    if (!visible || transition !== "typewriter") return;
    const target = termList[termIdx % termList.length] || "";
    let timer: ReturnType<typeof setTimeout>;

    if (!isDeleting && typedText.length < target.length) {
      timer = setTimeout(() => {
        setTypedText(target.slice(0, typedText.length + 1));
      }, 78);
    } else if (!isDeleting && typedText.length >= target.length) {
      timer = setTimeout(() => {
        if (termList.length > 1) {
          setIsDeleting(true);
        }
      }, 1500);
    } else if (isDeleting && typedText.length > 0) {
      timer = setTimeout(() => {
        setTypedText(target.slice(0, typedText.length - 1));
      }, 42);
    } else {
      timer = setTimeout(() => {
        setIsDeleting(false);
        setTermIdx((i) => (i + 1) % termList.length);
      }, 220);
    }

    return () => clearTimeout(timer);
  }, [visible, transition, termList, termIdx, typedText, isDeleting]);

  if (!visible) return null;

  const currentTerm = termList[termIdx % termList.length] || "";

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none select-none absolute inset-y-0 left-0 right-0 flex items-center overflow-hidden whitespace-nowrap ${
        darkMode ? "text-slate-400" : "text-slate-400"
      } ${className}`}
    >
      <span className="truncate flex items-center gap-1">
        <span>{prefix}</span>
        {transition === "typewriter" ? (
          <span className="inline-flex items-center">
            <span>&ldquo;{typedText}</span>
            <span
              className={`sf-caret-blink inline-block w-[1.5px] h-[1.05em] mx-[0.5px] align-middle ${
                darkMode ? "bg-slate-300" : "bg-slate-500"
              }`}
            />
            <span>&rdquo;</span>
          </span>
        ) : transition === "slide" ? (
          <span key={`slide-${termIdx}`} className="sf-placeholder-slide inline-block">
            &ldquo;{currentTerm}&rdquo;
          </span>
        ) : (
          <span
            className={`inline-block transition-opacity duration-200 ${
              fadingOut ? "opacity-0" : "opacity-100"
            }`}
          >
            &ldquo;{currentTerm}&rdquo;
          </span>
        )}
      </span>
    </span>
  );
}
