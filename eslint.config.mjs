/**
 * SelfX Retail — Root ESLint Flat Configuration (Zero-Dependency Baseline)
 *
 * Enforces core JavaScript/TypeScript code quality and security guardrails
 * across Next.js frontend apps and shared packages without requiring extra
 * heavy plugin packages during offline CI runs.
 */
export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/node_modules.nosync/**",
      "**/.next/**",
      "**/.next.nosync/**",
      "**/dist/**",
      "**/build/**",
      "backend/**",
      "pos_app/**",
      "kiosk_app/**",
      "print-agent/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    files: ["frontend/**/*.{js,mjs,cjs,jsx,ts,tsx}", "scripts/**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        window: "readonly",
        document: "readonly",
        navigator: "readonly",
        console: "readonly",
        fetch: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        Headers: "readonly",
        Request: "readonly",
        Response: "readonly",
        AbortController: "readonly",
        AbortSignal: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        process: "readonly",
      },
    },
    rules: {
      "no-debugger": "error",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "no-var": "warn",
      "prefer-const": "warn",
      eqeqeq: ["warn", "smart"],
      "no-duplicate-imports": "warn",
    },
  },
];
