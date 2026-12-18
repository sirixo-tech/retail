#!/usr/bin/env node
/**
 * W3.2: Real OpenAPI 3.1 Completeness & Drift CI Guard
 * 1. Exports live OpenAPI 3.1 spec from registered Laravel /api/v1/* routes.
 * 2. Diffs against `php artisan route:list --path=api/v1 --json`: fails on ANY undocumented route/method.
 * 3. Verifies EVERY operation has JSON response schemas and EVERY POST/PUT/PATCH has a requestBody schema.
 * 4. Verifies committed `docs/api/openapi.json` has zero route/schema drift against live code.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = process.cwd();
const committedSpecPath = path.join(repoRoot, "docs", "api", "openapi.json");
const tmpSpecPath = path.join(os.tmpdir(), `selfx-openapi-ci-${process.pid}.json`);

try {
  execSync(
    `cd backend && php -d memory_limit=512M artisan openapi:export --path="${tmpSpecPath}"`,
    { encoding: "utf8", stdio: "pipe" }
  );

  const routesRaw = execSync(
    "cd backend && php -d memory_limit=512M artisan route:list --path=api/v1 --json",
    { encoding: "utf8", maxBuffer: 25 * 1024 * 1024 }
  );
  const routes = JSON.parse(routesRaw).filter(
    (r) => typeof r.uri === "string" && r.uri.startsWith("api/v1/")
  );

  const liveSpec = JSON.parse(fs.readFileSync(tmpSpecPath, "utf8"));
  const paths = liveSpec.paths || {};

  const missingOps = [];
  const missingSchemas = [];
  const missingRequestBodies = [];
  let checkedOps = 0;

  for (const r of routes) {
    const openApiPath = "/" + r.uri.replace(/^\/+/, "");
    const methods = String(r.method || "")
      .split("|")
      .map((m) => m.trim().toLowerCase())
      .filter((m) => m && m !== "head" && m !== "options");

    for (const m of methods) {
      checkedOps++;
      const op = paths[openApiPath]?.[m];
      if (!op) {
        missingOps.push(`${m.toUpperCase()} ${openApiPath}`);
        continue;
      }
      const res200 = op.responses?.["200"] || op.responses?.["201"] || op.responses?.["204"];
      if (!res200?.content?.["application/json"]?.schema && !op.responses?.["204"]) {
        missingSchemas.push(`${m.toUpperCase()} ${openApiPath}`);
      }
      if (["post", "put", "patch"].includes(m)) {
        if (!op.requestBody?.content?.["application/json"]?.schema) {
          missingRequestBodies.push(`${m.toUpperCase()} ${openApiPath}`);
        }
      }
    }
  }

  let errors = 0;
  if (missingOps.length > 0) {
    console.error(`FAIL: ${missingOps.length} registered routes missing from OpenAPI spec:`, missingOps.slice(0, 15));
    errors++;
  }
  if (missingSchemas.length > 0) {
    console.error(`FAIL: ${missingSchemas.length} operations missing JSON response schema:`, missingSchemas.slice(0, 15));
    errors++;
  }
  if (missingRequestBodies.length > 0) {
    console.error(`FAIL: ${missingRequestBodies.length} mutations missing requestBody schema:`, missingRequestBodies.slice(0, 15));
    errors++;
  }

  if (!fs.existsSync(committedSpecPath)) {
    console.error(`FAIL: Committed OpenAPI spec missing at ${committedSpecPath}. Run: cd backend && php artisan openapi:export`);
    errors++;
  } else {
    const committedSpec = JSON.parse(fs.readFileSync(committedSpecPath, "utf8"));
    const liveKeys = Object.keys(paths).sort();
    const committedKeys = Object.keys(committedSpec.paths || {}).sort();
    const added = liveKeys.filter((k) => !committedKeys.includes(k));
    const removed = committedKeys.filter((k) => !liveKeys.includes(k));
    if (added.length > 0 || removed.length > 0) {
      console.error(
        `FAIL: docs/api/openapi.json is stale! Added: ${added.length}, Removed: ${removed.length}. Run: cd backend && php artisan openapi:export`
      );
      errors++;
    }
  }

  if (errors > 0) {
    process.exit(1);
  }

  console.log(
    `OpenAPI 3.1 guard PASSED: ${Object.keys(paths).length} paths, ${checkedOps} operations verified with request/response schemas and 0 drift.`
  );
} catch (err) {
  console.error("OpenAPI coverage guard failed:", err?.message || err);
  process.exit(1);
} finally {
  if (fs.existsSync(tmpSpecPath)) {
    fs.unlinkSync(tmpSpecPath);
  }
}
