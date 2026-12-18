import type { StudioAuthState, StudioOperation } from "./reference-types";

export type SdkLanguage = "curl" | "typescript" | "flutter" | "php";

export interface SdkLanguageMeta {
  id: SdkLanguage;
  label: string;
  shortLabel: string;
  filename: string;
}

export const SDK_LANGUAGES: SdkLanguageMeta[] = [
  { id: "curl", label: "cURL", shortLabel: "cURL", filename: "request.sh" },
  { id: "typescript", label: "TypeScript", shortLabel: "TS", filename: "client.ts" },
  { id: "flutter", label: "Flutter (Dio)", shortLabel: "Dio", filename: "api_client.dart" },
  { id: "php", label: "Laravel PHP", shortLabel: "PHP", filename: "Request.php" },
];

export interface SdkGeneratorContext {
  operation: StudioOperation;
  baseUrl: string;
  pathValues: Record<string, string>;
  queryValues: Record<string, string>;
  auth: StudioAuthState;
  bodyJson: string;
}

export interface CodeToken {
  kind: "plain" | "keyword" | "string" | "number" | "comment" | "key" | "flag" | "type";
  value: string;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed || "https://api.example.com";
}

export function resolveOperationPath(
  path: string,
  pathValues: Record<string, string>,
  encodeValues = true,
): string {
  return path.replace(/\{([^}]+)\}/g, (match, rawName: string) => {
    const cleanName = rawName.replace(/\?$/, "");
    const entered = (pathValues[cleanName] ?? "").trim();
    if (!entered) return match;
    return encodeValues ? encodeURIComponent(entered) : entered;
  });
}

export function buildFullRequestUrl(
  baseUrl: string,
  path: string,
  pathValues: Record<string, string>,
  queryValues: Record<string, string>,
): string {
  const base = normalizeBaseUrl(baseUrl);
  const resolvedPath = resolveOperationPath(path, pathValues, true);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(queryValues)) {
    if (k.trim() && v.trim()) {
      params.set(k.trim(), v.trim());
    }
  }
  const qs = params.toString();
  return `${base}${resolvedPath}${qs ? `?${qs}` : ""}`;
}

function escapeSingleQuoteShell(value: string): string {
  return value.replace(/'/g, "'\\''");
}

function escapeDoubleQuote(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapeSingleQuoteCode(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function parseJsonSafe(raw: string): { valid: boolean; parsed: unknown } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, parsed: null };
  try {
    return { valid: true, parsed: JSON.parse(trimmed) };
  } catch {
    return { valid: false, parsed: null };
  }
}

function collectSnippetHeaders(ctx: SdkGeneratorContext): Array<[string, string]> {
  const headers: Array<[string, string]> = [["Accept", "application/json"]];
  const hasBody =
    ctx.operation.method === "POST" ||
    ctx.operation.method === "PUT" ||
    ctx.operation.method === "PATCH";

  if (hasBody) {
    headers.push(["Content-Type", ctx.operation.requestContentType || "application/json"]);
  }

  const token = ctx.auth.bearerToken.trim();
  if (token) {
    headers.push(["Authorization", `Bearer ${token}`]);
  } else if (!ctx.operation.isPublic) {
    headers.push(["Authorization", "Bearer <YOUR_BEARER_TOKEN>"]);
  }

  const storeId = ctx.auth.storeId.trim();
  if (storeId) {
    headers.push(["X-Store-Id", storeId]);
  }

  const idemKey = ctx.auth.idempotencyKey.trim();
  if (idemKey) {
    headers.push(["Idempotency-Key", idemKey]);
  } else if (ctx.operation.isIdempotent) {
    headers.push(["Idempotency-Key", "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09"]);
  }

  return headers;
}

function indentLines(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line, i) => (i === 0 ? line : `${pad}${line}`))
    .join("\n");
}

function toPhpValue(val: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 4);
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return String(val);
  if (typeof val === "string") return `'${escapeSingleQuoteCode(val)}'`;
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    const items = val.map((item) => `${childPad}${toPhpValue(item, indent + 4)}`);
    return `[\n${items.join(",\n")},\n${pad}]`;
  }
  if (typeof val === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "[]";
    const rows = entries.map(
      ([k, v]) => `${childPad}'${escapeSingleQuoteCode(k)}' => ${toPhpValue(v, indent + 4)}`,
    );
    return `[\n${rows.join(",\n")},\n${pad}]`;
  }
  return "null";
}

function toDartValue(val: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 2);
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return String(val);
  if (typeof val === "string") {
    return `'${escapeSingleQuoteCode(val).replace(/\$/g, "\\$")}'`;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    const items = val.map((item) => `${childPad}${toDartValue(item, indent + 2)}`);
    return `[\n${items.join(",\n")},\n${pad}]`;
  }
  if (typeof val === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "<String, dynamic>{}";
    const rows = entries.map(
      ([k, v]) =>
        `${childPad}'${escapeSingleQuoteCode(k).replace(/\$/g, "\\$")}': ${toDartValue(v, indent + 2)}`,
    );
    return `{\n${rows.join(",\n")},\n${pad}}`;
  }
  return "null";
}

export function generateCurlSnippet(ctx: SdkGeneratorContext): string {
  const url = buildFullRequestUrl(
    ctx.baseUrl,
    ctx.operation.path,
    ctx.pathValues,
    ctx.queryValues,
  );
  const headers = collectSnippetHeaders(ctx);
  const hasBody =
    (ctx.operation.method === "POST" ||
      ctx.operation.method === "PUT" ||
      ctx.operation.method === "PATCH") &&
    ctx.bodyJson.trim().length > 0;

  const lines: string[] = [
    `curl --request ${ctx.operation.method} \\`,
    `  --url '${escapeSingleQuoteShell(url)}' \\`,
  ];

  headers.forEach(([k, v], idx) => {
    const isLast = !hasBody && idx === headers.length - 1;
    lines.push(
      `  --header '${escapeSingleQuoteShell(k)}: ${escapeSingleQuoteShell(v)}'${isLast ? "" : " \\"}`,
    );
  });

  if (hasBody) {
    const { valid, parsed } = parseJsonSafe(ctx.bodyJson);
    const formatted = valid ? JSON.stringify(parsed, null, 2) : ctx.bodyJson.trim();
    lines.push(`  --data '${escapeSingleQuoteShell(formatted)}'`);
  }

  return lines.join("\n");
}

export function generateTypeScriptSnippet(ctx: SdkGeneratorContext): string {
  const url = buildFullRequestUrl(
    ctx.baseUrl,
    ctx.operation.path,
    ctx.pathValues,
    ctx.queryValues,
  );
  const headers = collectSnippetHeaders(ctx);
  const hasBody =
    (ctx.operation.method === "POST" ||
      ctx.operation.method === "PUT" ||
      ctx.operation.method === "PATCH") &&
    ctx.bodyJson.trim().length > 0;

  const { valid, parsed } = parseJsonSafe(ctx.bodyJson);
  const lines: string[] = [];

  if (hasBody) {
    const payloadCode = valid ? JSON.stringify(parsed, null, 2) : ctx.bodyJson.trim();
    lines.push(`const payload = ${payloadCode};`, "");
  }

  lines.push(`const response = await fetch("${escapeDoubleQuote(url)}", {`);
  lines.push(`  method: "${ctx.operation.method}",`);
  lines.push(`  headers: {`);
  for (const [k, v] of headers) {
    lines.push(`    "${escapeDoubleQuote(k)}": "${escapeDoubleQuote(v)}",`);
  }
  lines.push(`  },`);
  if (hasBody) {
    lines.push(`  body: JSON.stringify(payload),`);
  }
  lines.push(`});`, "");
  lines.push(`if (!response.ok) {`);
  lines.push(`  throw new Error(\`HTTP \${response.status}: \${await response.text()}\`);`);
  lines.push(`}`, "");
  lines.push(`const { data, meta } = await response.json();`);
  lines.push(`console.log(data, meta);`);

  return lines.join("\n");
}

export function generateFlutterDioSnippet(ctx: SdkGeneratorContext): string {
  const base = normalizeBaseUrl(ctx.baseUrl);
  const resolvedPath = resolveOperationPath(ctx.operation.path, ctx.pathValues, true);
  const headers = collectSnippetHeaders(ctx);
  const activeQuery = Object.entries(ctx.queryValues).filter(
    ([k, v]) => k.trim().length > 0 && v.trim().length > 0,
  );
  const hasBody =
    (ctx.operation.method === "POST" ||
      ctx.operation.method === "PUT" ||
      ctx.operation.method === "PATCH") &&
    ctx.bodyJson.trim().length > 0;

  const { valid, parsed } = parseJsonSafe(ctx.bodyJson);

  const lines: string[] = [
    `import 'package:dio/dio.dart';`,
    ``,
    `final dio = Dio(BaseOptions(`,
    `  baseUrl: '${escapeSingleQuoteCode(base)}',`,
    `  headers: {`,
  ];

  for (const [k, v] of headers) {
    lines.push(
      `    '${escapeSingleQuoteCode(k)}': '${escapeSingleQuoteCode(v).replace(/\$/g, "\\$")}',`,
    );
  }
  lines.push(`  },`);
  lines.push(`));`, ``);

  lines.push(`final response = await dio.request<Map<String, dynamic>>(`);
  lines.push(`  '${escapeSingleQuoteCode(resolvedPath)}',`);
  lines.push(`  options: Options(method: '${ctx.operation.method}'),`);

  if (activeQuery.length > 0) {
    lines.push(`  queryParameters: {`);
    for (const [k, v] of activeQuery) {
      lines.push(
        `    '${escapeSingleQuoteCode(k.trim())}': '${escapeSingleQuoteCode(v.trim()).replace(/\$/g, "\\$")}',`,
      );
    }
    lines.push(`  },`);
  }

  if (hasBody) {
    const dartBody = valid ? toDartValue(parsed, 2) : indentLines(ctx.bodyJson.trim(), 2);
    lines.push(`  data: ${dartBody},`);
  }

  lines.push(`);`, ``);
  lines.push(`final data = response.data?['data'];`);
  lines.push(`print(data);`);

  return lines.join("\n");
}

export function generateLaravelPhpSnippet(ctx: SdkGeneratorContext): string {
  const url = buildFullRequestUrl(
    ctx.baseUrl,
    ctx.operation.path,
    ctx.pathValues,
    ctx.queryValues,
  );
  const headers = collectSnippetHeaders(ctx);
  const bearerHeader = headers.find(([k]) => k === "Authorization");
  const bearerToken = bearerHeader ? bearerHeader[1].replace(/^Bearer\s+/i, "") : null;
  const extraHeaders = headers.filter(
    ([k]) => k !== "Accept" && k !== "Content-Type" && k !== "Authorization",
  );

  const methodFn = ctx.operation.method.toLowerCase();
  const hasBody =
    (ctx.operation.method === "POST" ||
      ctx.operation.method === "PUT" ||
      ctx.operation.method === "PATCH") &&
    ctx.bodyJson.trim().length > 0;
  const { valid, parsed } = parseJsonSafe(ctx.bodyJson);

  const lines: string[] = [
    `<?php`,
    ``,
    `use Illuminate\\Support\\Facades\\Http;`,
    ``,
  ];

  const chain: string[] = [`$response = Http::acceptJson()`];
  if (bearerToken) {
    chain.push(`    ->withToken('${escapeSingleQuoteCode(bearerToken)}')`);
  }
  if (extraHeaders.length > 0) {
    chain.push(`    ->withHeaders([`);
    for (const [k, v] of extraHeaders) {
      chain.push(`        '${escapeSingleQuoteCode(k)}' => '${escapeSingleQuoteCode(v)}',`);
    }
    chain.push(`    ])`);
  }

  const safeMethod = ["get", "post", "put", "patch", "delete"].includes(methodFn)
    ? methodFn
    : "send";

  if (safeMethod === "send") {
    chain.push(
      `    ->send('${ctx.operation.method}', '${escapeSingleQuoteCode(url)}')`,
    );
  } else if (hasBody) {
    const phpBody = valid ? toPhpValue(parsed, 4) : "[]";
    chain.push(
      `    ->${safeMethod}('${escapeSingleQuoteCode(url)}', ${phpBody});`,
    );
  } else {
    chain.push(`    ->${safeMethod}('${escapeSingleQuoteCode(url)}');`);
  }

  lines.push(...chain, ``);
  lines.push(`$payload = $response->throw()->json();`);
  lines.push(`$data = $payload['data'] ?? null;`);

  return lines.join("\n");
}

export function generateSdkSnippet(
  language: SdkLanguage,
  ctx: SdkGeneratorContext,
): string {
  switch (language) {
    case "curl":
      return generateCurlSnippet(ctx);
    case "typescript":
      return generateTypeScriptSnippet(ctx);
    case "flutter":
      return generateFlutterDioSnippet(ctx);
    case "php":
      return generateLaravelPhpSnippet(ctx);
  }
}

const JS_DART_PHP_KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "await",
  "async",
  "if",
  "else",
  "throw",
  "new",
  "return",
  "import",
  "final",
  "use",
  "true",
  "false",
  "null",
  "print",
  "console",
]);

const CODE_TYPES = new Set([
  "Dio",
  "BaseOptions",
  "Options",
  "Map",
  "String",
  "dynamic",
  "Error",
  "JSON",
  "Http",
  "Response",
]);

/**
 * Lightweight, safe syntax tokenizer (zero HTML string injection) for the
 * obsidian dark code viewport.
 */
export function tokenizeCodeLine(
  line: string,
  lang: SdkLanguage | "json",
): CodeToken[] {
  if (lang === "json") {
    const tokens: CodeToken[] = [];
    const regex =
      /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ kind: "plain", value: line.slice(lastIndex, match.index) });
      }
      if (match[1] !== undefined) {
        tokens.push({ kind: match[2] ? "key" : "string", value: match[1] });
        if (match[2]) {
          tokens.push({ kind: "plain", value: match[2] });
        }
      } else if (match[3] !== undefined) {
        tokens.push({ kind: "keyword", value: match[3] });
      } else {
        tokens.push({ kind: "number", value: match[0] });
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push({ kind: "plain", value: line.slice(lastIndex) });
    }
    return tokens;
  }

  if (lang === "curl") {
    const tokens: CodeToken[] = [];
    const regex =
      /(\bcurl\b)|(--[a-z-]+|\s-[A-Za-z])|('(?:[^'\\]|\\.)*')|(https?:\/\/[^\s']+)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ kind: "plain", value: line.slice(lastIndex, match.index) });
      }
      if (match[1]) tokens.push({ kind: "keyword", value: match[1] });
      else if (match[2]) tokens.push({ kind: "flag", value: match[2] });
      else if (match[3]) tokens.push({ kind: "string", value: match[3] });
      else if (match[4]) tokens.push({ kind: "type", value: match[4] });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push({ kind: "plain", value: line.slice(lastIndex) });
    }
    return tokens;
  }

  // TypeScript, Flutter (Dart), Laravel PHP
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("#")) {
    return [{ kind: "comment", value: line }];
  }

  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\$[a-zA-Z_][a-zA-Z0-9_]*)|(\b[A-Za-z_][A-Za-z0-9_]*\b)|(\b-?\d+(?:\.\d+)?\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "plain", value: line.slice(lastIndex, match.index) });
    }
    if (match[1]) {
      tokens.push({ kind: "comment", value: match[1] });
    } else if (match[2]) {
      tokens.push({ kind: "string", value: match[2] });
    } else if (match[3]) {
      tokens.push({ kind: "flag", value: match[3] });
    } else if (match[4]) {
      const word = match[4];
      if (JS_DART_PHP_KEYWORDS.has(word)) {
        tokens.push({ kind: "keyword", value: word });
      } else if (CODE_TYPES.has(word)) {
        tokens.push({ kind: "type", value: word });
      } else {
        tokens.push({ kind: "plain", value: word });
      }
    } else if (match[5]) {
      tokens.push({ kind: "number", value: match[5] });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length) {
    tokens.push({ kind: "plain", value: line.slice(lastIndex) });
  }
  return tokens;
}
