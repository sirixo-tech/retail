import {
  normalizeSchemaTypes,
  resolveSchemaRef,
  synthesizeExampleFromSchema,
  type OpenApiSchema,
  type StudioAuthState,
  type StudioOperation,
} from "./reference-types";

export type RequestLanguageTab = "shell" | "javascript" | "php" | "dart" | "python";
export type ShellVariant = "curl" | "httpie" | "powershell";
export type CodeLanguage =
  | "curl"
  | "httpie"
  | "powershell"
  | "javascript"
  | "php"
  | "dart"
  | "python"
  | "json";

export interface LanguageTabMeta {
  id: RequestLanguageTab;
  label: string;
}

export interface ShellVariantMeta {
  id: ShellVariant;
  label: string;
}

export const REQUEST_LANGUAGE_TABS: LanguageTabMeta[] = [
  { id: "shell", label: "Shell" },
  { id: "javascript", label: "JavaScript" },
  { id: "php", label: "PHP" },
  { id: "dart", label: "Dart" },
  { id: "python", label: "Python" },
];

export const SHELL_VARIANTS: ShellVariantMeta[] = [
  { id: "curl", label: "cURL" },
  { id: "httpie", label: "HTTPie" },
  { id: "powershell", label: "PowerShell" },
];

export interface SdkGeneratorContext {
  operation: StudioOperation;
  baseUrl: string;
  pathValues: Record<string, string>;
  queryValues: Record<string, string>;
  customHeaders?: Record<string, string>;
  auth: StudioAuthState;
  bodyJson: string;
}

export interface CodeToken {
  kind: "plain" | "keyword" | "string" | "number" | "comment" | "key" | "flag" | "type";
  value: string;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed || "https://retail.sirixo.com";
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

function escapePowerShellSingle(value: string): string {
  return value.replace(/'/g, "''");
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

  if (ctx.customHeaders) {
    for (const [k, v] of Object.entries(ctx.customHeaders)) {
      const key = k.trim();
      const val = v.trim();
      if (!key || !val) continue;
      const existingIdx = headers.findIndex(([hk]) => hk.toLowerCase() === key.toLowerCase());
      if (existingIdx >= 0) {
        headers[existingIdx] = [key, val];
      } else {
        headers.push([key, val]);
      }
    }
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

function toPythonValue(val: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 4);
  if (val === null || val === undefined) return "None";
  if (typeof val === "boolean") return val ? "True" : "False";
  if (typeof val === "number") return String(val);
  if (typeof val === "string") return `"${escapeDoubleQuote(val)}"`;
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    const items = val.map((item) => `${childPad}${toPythonValue(item, indent + 4)}`);
    return `[\n${items.join(",\n")},\n${pad}]`;
  }
  if (typeof val === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const rows = entries.map(
      ([k, v]) => `${childPad}"${escapeDoubleQuote(k)}": ${toPythonValue(v, indent + 4)}`,
    );
    return `{\n${rows.join(",\n")},\n${pad}}`;
  }
  return "None";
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
    `curl --location --request ${ctx.operation.method} '${escapeSingleQuoteShell(url)}' \\`,
  ];

  headers.forEach(([k, v], idx) => {
    const isLast = !hasBody && idx === headers.length - 1;
    lines.push(
      `--header '${escapeSingleQuoteShell(k)}: ${escapeSingleQuoteShell(v)}'${isLast ? "" : " \\"}`,
    );
  });

  if (hasBody) {
    const { valid, parsed } = parseJsonSafe(ctx.bodyJson);
    const formatted = valid ? JSON.stringify(parsed, null, 2) : ctx.bodyJson.trim();
    lines.push(`--data-raw '${escapeSingleQuoteShell(formatted)}'`);
  }

  return lines.join("\n");
}

export function generateHttpieSnippet(ctx: SdkGeneratorContext): string {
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

  const lines: string[] = [];
  if (hasBody) {
    const { valid, parsed } = parseJsonSafe(ctx.bodyJson);
    const formatted = valid ? JSON.stringify(parsed, null, 2) : ctx.bodyJson.trim();
    lines.push(`echo '${escapeSingleQuoteShell(formatted)}' | \\`);
  }

  lines.push(`http ${ctx.operation.method} '${escapeSingleQuoteShell(url)}' \\`);
  headers.forEach(([k, v], idx) => {
    const isLast = idx === headers.length - 1;
    lines.push(
      `  '${escapeSingleQuoteShell(k)}:${escapeSingleQuoteShell(v)}'${isLast ? "" : " \\"}`,
    );
  });

  return lines.join("\n");
}

export function generatePowerShellSnippet(ctx: SdkGeneratorContext): string {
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

  const lines: string[] = [`$headers = @{`];
  for (const [k, v] of headers) {
    lines.push(`  '${escapePowerShellSingle(k)}' = '${escapePowerShellSingle(v)}'`);
  }
  lines.push(`}`, ``);

  if (hasBody) {
    const { valid, parsed } = parseJsonSafe(ctx.bodyJson);
    const formatted = valid ? JSON.stringify(parsed, null, 2) : ctx.bodyJson.trim();
    lines.push(`$body = @'`, formatted, `'@`, ``);
    lines.push(
      `Invoke-RestMethod -Method ${ctx.operation.method} -Uri '${escapePowerShellSingle(url)}' -Headers $headers -Body $body`,
    );
  } else {
    lines.push(
      `Invoke-RestMethod -Method ${ctx.operation.method} -Uri '${escapePowerShellSingle(url)}' -Headers $headers`,
    );
  }

  return lines.join("\n");
}

export function generateJavaScriptSnippet(ctx: SdkGeneratorContext): string {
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
  lines.push(`const result = await response.json();`);
  lines.push(`console.log(result);`);

  return lines.join("\n");
}

export function generatePhpSnippet(ctx: SdkGeneratorContext): string {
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
    chain.push(`    ->send('${ctx.operation.method}', '${escapeSingleQuoteCode(url)}');`);
  } else if (hasBody) {
    const phpBody = valid ? toPhpValue(parsed, 4) : "[]";
    chain.push(`    ->${safeMethod}('${escapeSingleQuoteCode(url)}', ${phpBody});`);
  } else {
    chain.push(`    ->${safeMethod}('${escapeSingleQuoteCode(url)}');`);
  }

  lines.push(...chain, ``);
  lines.push(`$data = $response->throw()->json();`);

  return lines.join("\n");
}

export function generateDartSnippet(ctx: SdkGeneratorContext): string {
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
  lines.push(`print(response.data);`);

  return lines.join("\n");
}

export function generatePythonSnippet(ctx: SdkGeneratorContext): string {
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

  const lines: string[] = [
    `import requests`,
    ``,
    `url = "${escapeDoubleQuote(url)}"`,
    `headers = {`,
  ];

  for (const [k, v] of headers) {
    lines.push(`    "${escapeDoubleQuote(k)}": "${escapeDoubleQuote(v)}",`);
  }
  lines.push(`}`);

  if (hasBody) {
    const pyBody = valid ? toPythonValue(parsed, 0) : "{}";
    lines.push(`payload = ${pyBody}`, ``);
    lines.push(
      `response = requests.request("${ctx.operation.method}", url, headers=headers, json=payload)`,
    );
  } else {
    lines.push(``, `response = requests.request("${ctx.operation.method}", url, headers=headers)`);
  }

  lines.push(`print(response.json())`);
  return lines.join("\n");
}

export function resolveCodeLanguage(
  tab: RequestLanguageTab,
  shellVariant: ShellVariant,
): CodeLanguage {
  if (tab === "shell") return shellVariant;
  return tab;
}

export function generateSdkSnippet(
  language: CodeLanguage,
  ctx: SdkGeneratorContext,
): string {
  switch (language) {
    case "curl":
      return generateCurlSnippet(ctx);
    case "httpie":
      return generateHttpieSnippet(ctx);
    case "powershell":
      return generatePowerShellSnippet(ctx);
    case "javascript":
      return generateJavaScriptSnippet(ctx);
    case "php":
      return generatePhpSnippet(ctx);
    case "dart":
      return generateDartSnippet(ctx);
    case "python":
      return generatePythonSnippet(ctx);
    case "json":
      return ctx.bodyJson || "{}";
  }
}

/** Generates a clean Markdown reference page for the "Copy Page" button. */
export function generateOperationMarkdown(
  operation: StudioOperation,
  baseUrl: string,
  schemas: Record<string, OpenApiSchema>,
  brandDomain: string,
): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const lines: string[] = [
    `# ${operation.summary}`,
    ``,
    `\`${operation.method} ${cleanBase}${operation.path}\``,
    ``,
  ];

  if (operation.description) {
    lines.push(operation.description, ``);
  }

  const renderParamList = (label: string, params: StudioOperation["parameters"]) => {
    if (params.length === 0) return;
    lines.push(`## ${label}`, ``);
    for (const p of params) {
      const { primaryType } = normalizeSchemaTypes(p.schema);
      const req = p.required ? " *(required)*" : "";
      const desc = p.description ? ` — ${p.description}` : "";
      lines.push(`- \`${p.name}\` (\`${primaryType}\`)${req}${desc}`);
    }
    lines.push(``);
  };

  renderParamList("Path Parameters", operation.pathParams);
  renderParamList("Query Parameters", operation.queryParams);
  renderParamList("Headers", operation.headerParams);

  if (operation.hasRequestBody && operation.requestSchema) {
    const resolved = resolveSchemaRef(operation.requestSchema, schemas).schema;
    lines.push(`## Request Body (\`${operation.requestContentType || "application/json"}\`)`, ``);
    if (resolved?.properties) {
      const reqSet = new Set(resolved.required ?? []);
      for (const [propName, propSchema] of Object.entries(resolved.properties)) {
        const eff = resolveSchemaRef(propSchema, schemas).schema ?? propSchema;
        const { primaryType } = normalizeSchemaTypes(eff);
        const req = reqSet.has(propName) ? " *(required)*" : "";
        const desc = propSchema.description || eff.description || "";
        lines.push(`- \`${propName}\` (\`${primaryType}\`)${req}${desc ? ` — ${desc}` : ""}`);
      }
      lines.push(``);
    }

    const reqSample = synthesizeExampleFromSchema(operation.requestSchema, schemas, {
      brandDomain,
      maxDepth: 5,
    });
    lines.push("```json", JSON.stringify(reqSample, null, 2), "```", ``);
  }

  if (operation.responses.length > 0) {
    const primaryRes = operation.responses[0];
    lines.push(`## Response (${primaryRes.status})`, ``);
    if (primaryRes.description) {
      lines.push(primaryRes.description, ``);
    }
    if (primaryRes.schema) {
      const resSample = synthesizeExampleFromSchema(primaryRes.schema, schemas, {
        brandDomain,
        maxDepth: 5,
      });
      lines.push("```json", JSON.stringify(resSample, null, 2), "```", ``);
    }
  }

  return lines.join("\n").trim() + "\n";
}

const CODE_KEYWORDS = new Set([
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
  "from",
  "final",
  "use",
  "true",
  "false",
  "null",
  "True",
  "False",
  "None",
  "print",
  "console",
  "Invoke-RestMethod",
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
  "requests",
]);

/**
 * Lightweight, safe syntax tokenizer (zero HTML string injection) for the
 * dark code cards.
 */
export function tokenizeCodeLine(line: string, lang: CodeLanguage): CodeToken[] {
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

  if (lang === "curl" || lang === "httpie") {
    const tokens: CodeToken[] = [];
    const regex =
      /(\b(?:curl|http|echo)\b)|(--[a-z-]+|\s-[A-Za-z])|('(?:[^'\\]|\\.)*')|(https?:\/\/[^\s']+)/g;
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

  if (lang === "powershell") {
    const tokens: CodeToken[] = [];
    const regex =
      /(\bInvoke-RestMethod\b)|(-[A-Z][a-zA-Z]+)|(\$[a-zA-Z_][a-zA-Z0-9_]*)|('(?:''|[^'])*')/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ kind: "plain", value: line.slice(lastIndex, match.index) });
      }
      if (match[1]) tokens.push({ kind: "keyword", value: match[1] });
      else if (match[2]) tokens.push({ kind: "flag", value: match[2] });
      else if (match[3]) tokens.push({ kind: "key", value: match[3] });
      else if (match[4]) tokens.push({ kind: "string", value: match[4] });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < line.length) {
      tokens.push({ kind: "plain", value: line.slice(lastIndex) });
    }
    return tokens;
  }

  // JavaScript, Dart, PHP, Python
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
      if (CODE_KEYWORDS.has(word)) {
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
