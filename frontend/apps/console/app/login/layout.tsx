import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-login-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-login-mono",
  display: "swap",
});

export default function LoginLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      {children}
    </div>
  );
}
