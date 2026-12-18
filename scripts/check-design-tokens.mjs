#!/usr/bin/env node
/**
 * SelfX Design-System Token Lint Guard
 *
 * Flags hard-coded hex colors (e.g. bg-[#f97316], text-[#...], style={{ color: '#...' }}),
 * hard-coded fontFamily overrides, native date/time pickers, and banned `Sparkles` icon
 * imports/usages outside allowlisted token/chart/brand files.
 *
 * Usage:
 *   node scripts/check-design-tokens.mjs          # checks new/restyled Super Admin & UI files
 *   node scripts/check-design-tokens.mjs --strict # scans all frontend apps
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const strict = process.argv.includes("--strict");

const TARGETS = strict
  ? [
      "frontend/apps/admin/app",
      "frontend/apps/console/app",
      "frontend/apps/storefront/app",
      "frontend/packages/ui/src",
    ]
  : [
      "frontend/apps/admin/app/(app)/page.tsx",
      "frontend/apps/admin/app/(app)/shell.tsx",
      "frontend/apps/admin/app/(app)/admin-ui.tsx",
      "frontend/apps/admin/app/(app)/staff/page.tsx",
      "frontend/apps/admin/app/(app)/roles/page.tsx",
      "frontend/apps/admin/app/(app)/tenants/page.tsx",
      "frontend/apps/admin/app/(app)/tenants/new/page.tsx",
      "frontend/apps/admin/app/(app)/organizations/page.tsx",
      "frontend/apps/admin/app/(app)/organizations/new/page.tsx",
      "frontend/apps/admin/app/(app)/orders/page.tsx",
      "frontend/apps/admin/app/(app)/payment-links/page.tsx",
      "frontend/apps/admin/app/(app)/payment-links/new/page.tsx",
      "frontend/apps/admin/app/(app)/payments-overview/page.tsx",
      "frontend/apps/admin/app/(app)/transactions/page.tsx",
      "frontend/apps/admin/app/(app)/transactions/[id]/page.tsx",
      "frontend/apps/admin/app/(app)/pending-payments/page.tsx",
      "frontend/apps/admin/app/(app)/invoices/page.tsx",
      "frontend/apps/admin/app/(app)/currencies/page.tsx",
      "frontend/apps/admin/app/(app)/languages/page.tsx",
      "frontend/apps/admin/app/(app)/license/page.tsx",
      "frontend/apps/admin/app/(app)/components/account-onboarding-form.tsx",
      "frontend/apps/admin/app/(app)/components/entity-card.tsx",
      "frontend/apps/admin/app/(app)/components/gateways-panel.tsx",
      "frontend/apps/console/app/(app)/settings/localization/page.tsx",
      "frontend/apps/console/app/pay/[token]/page.tsx",
      "frontend/packages/ui/src/localization.ts",
      "frontend/apps/console/app/(app)/time-slots/page.tsx",
      "frontend/apps/console/app/(app)/popular-items/page.tsx",
      "frontend/apps/console/app/(app)/products/ai-image-studio.tsx",
      "frontend/apps/console/app/(app)/products/license-keys/page.tsx",
      "frontend/apps/console/app/(app)/products/opening/page.tsx",
      "frontend/apps/console/app/(app)/settings/whitelabel/page.tsx",
      "frontend/apps/console/app/(app)/staff/roles/page.tsx",
      "frontend/apps/console/app/(app)/online-store/banner-studio.tsx",
      "frontend/apps/console/app/(app)/online-store/delivery-slots/page.tsx",
      "frontend/apps/console/app/(app)/loyalty/page.tsx",
      "frontend/packages/ui/src/pagination-bar.tsx",
      "frontend/packages/ui/src/error-state-banner.tsx",
      "frontend/packages/ui/src/date-picker.tsx",
      "frontend/packages/ui/src/date-time-picker.tsx",
      "frontend/packages/ui/src/not-found-view.tsx",
    ];

const ALLOWLIST_FILES = [
  "styles.css",
  "globals.css",
  "chart.tsx",
  "platform-icons.tsx",
];

const HEX_CLASS_RE = /(?:bg|text|border|ring|fill|stroke)-\[#[0-9a-fA-F]{3,8}\]/g;
const INLINE_FONT_RE = /fontFamily\s*:/g;
const NATIVE_PICKER_RE = /type=["'](?:date|time|datetime-local)["']/g;
const SPARKLES_ICON_RE = /\bSparkles\b/g;

function walk(targetPath) {
  const full = path.resolve(ROOT, targetPath);
  if (!fs.existsSync(full)) return [];
  const stat = fs.statSync(full);
  if (stat.isFile()) return [full];
  const results = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const child = path.join(full, entry.name);
    if (entry.isDirectory()) results.push(...walk(child));
    else if (/\.(ts|tsx)$/.test(entry.name)) results.push(child);
  }
  return results;
}

let violations = 0;

for (const target of TARGETS) {
  for (const file of walk(target)) {
    const rel = path.relative(ROOT, file);
    if (ALLOWLIST_FILES.some((a) => rel.endsWith(a))) continue;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      const hexMatches = line.match(HEX_CLASS_RE);
      if (hexMatches) {
        violations += hexMatches.length;
        console.error(`[TOKEN-HEX] ${rel}:${idx + 1} -> ${hexMatches.join(", ")}`);
      }
      if (INLINE_FONT_RE.test(line)) {
        violations += 1;
        console.error(`[TOKEN-FONT] ${rel}:${idx + 1} -> inline fontFamily disallowed`);
      }
      if (!/^\s*(?:\/\/|\*)/.test(line)) {
        const sparklesMatches = line.match(SPARKLES_ICON_RE);
        if (sparklesMatches) {
          violations += sparklesMatches.length;
          console.error(
            `[BANNED-ICON] ${rel}:${idx + 1} -> Sparkles icon is disallowed (use Wand2, Bot, Cpu, Zap, Crown, Award, Flame, or Gem instead)`,
          );
        }
      }
      if (!strict && !/^\s*(?:\/\/|\*)/.test(line)) {
        const pickerMatches = line.match(NATIVE_PICKER_RE);
        if (pickerMatches) {
          violations += pickerMatches.length;
          console.error(`[NATIVE-PICKER] ${rel}:${idx + 1} -> ${pickerMatches.join(", ")} (use DatePicker / TimePicker / CalendarDateRangePicker from @selfx/ui)`);
        }
      }
    });
  }
}

if (violations > 0) {
  console.error(`\nDesign token check failed with ${violations} violation(s). Use semantic tokens from @selfx/ui.`);
  process.exit(1);
}

console.log("Design token check passed (0 violations).");
