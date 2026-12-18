import React from "react";

export function AndroidIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-label="Android"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.996-3.4572c.1556-.269.0634-.6137-.2057-.7694-.269-.1556-.6138-.0634-.7694.2057l-2.0231 3.5042C15.3444 8.2435 13.7226 7.9 12 7.9c-1.7226 0-3.3444.3435-4.8793.9047L5.0976 5.3005c-.1556-.2691-.5004-.3613-.7694-.2057-.2691.1557-.3613.5004-.2057.7694l1.996 3.4572C2.6888 11.2863.3435 15.1118.0002 19.6436h23.9996c-.3433-4.5318-2.6886-8.3573-6.1196-10.3222" />
    </svg>
  );
}

export function AppleIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-label="Apple / iOS"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.38c.62-.75 1.04-1.8 0.93-2.85-.9.04-1.98.6-2.61 1.34-.56.65-.96 1.7-0.83 2.73 1 .08 2.02-.51 2.51-1.22z" />
    </svg>
  );
}

export const IosIcon = AppleIcon;

export function LinuxIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-label="Linux"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M12.003 2c-2.26 0-3.77 1.8-3.77 4.2v2.4c-.6.3-1.4.9-1.9 1.7-1 1.3-1.3 3-1.3 4.3 0 1 .2 1.9.6 2.5.3.4.6.8 1 1-.2.5-.3 1.1-.3 1.7 0 1 .5 1.8 1.4 2.3.9.5 2.1.7 3.5.7 1.3 0 2.5-.2 3.5-.7.9-.5 1.4-1.3 1.4-2.3 0-.6-.1-1.2-.3-1.7.4-.2.7-.6 1-1 .4-.6.6-1.5.6-2.5 0-1.3-.3-3-1.3-4.3-.5-.8-1.3-1.4-1.9-1.7V6.2c0-2.4-1.51-4.2-3.77-4.2zm-1.5 4c.4 0 .7.3.7.7s-.3.7-.7.7-.7-.3-.7-.7.3-.7.7-.7zm3 0c.4 0 .7.3.7.7s-.3.7-.7.7-.7-.3-.7-.7.3-.7.7-.7zm-1.5 2.4c.5 0 1 .2 1.4.5-.4.3-.9.5-1.4.5s-1-.2-1.4-.5c.4-.3.9-.5 1.4-.5z" />
    </svg>
  );
}

export function WindowsIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-label="Windows"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75V21.9L0 20.551M10.949 12.6H24V24l-12.951-1.8" />
    </svg>
  );
}

/** Official multi-color Google Play triangle brand mark (A10) */
export function GooglePlayIcon({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-label="Google Play" xmlns="http://www.w3.org/2000/svg">
      <path fill="#4285F4" d="M3.61 1.814L13.793 12 3.61 22.186a1.48 1.48 0 0 1-.61-1.2V3.014c0-.49.24-.92.61-1.2z" />
      <path fill="#34A853" d="M17.207 8.586L13.793 12 3.61 1.814c.32-.24.75-.3 1.15-.07l12.447 6.842z" />
      <path fill="#FBBC04" d="M20.39 10.757c.81.445.81 1.61 0 2.055l-3.183 1.75L13.793 12l3.414-3.414 3.183 2.171z" />
      <path fill="#EA4335" d="M13.793 12l3.414 3.414-12.447 6.842c-.4.22-.83.17-1.15-.07L13.793 12z" />
    </svg>
  );
}

/** Official 4-pane Microsoft Windows brand mark (A10) */
export function MicrosoftWindowsBrandIcon({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-label="Microsoft Windows" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="2" width="9.3" height="9.3" fill="#F25022" />
      <rect x="12.7" y="2" width="9.3" height="9.3" fill="#7FBA00" />
      <rect x="2" y="12.7" width="9.3" height="9.3" fill="#00A4EF" />
      <rect x="12.7" y="12.7" width="9.3" height="9.3" fill="#FFB900" />
    </svg>
  );
}
