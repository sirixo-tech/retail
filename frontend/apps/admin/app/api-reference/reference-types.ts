export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

export type GettingStartedDocId =
  | "introduction"
  | "authentication"
  | "pagination-errors"
  | "idempotency-webhooks";

export type QuickFilterKind = "all" | "public" | "protected" | "idempotent";

export type ServerPreset = "current" | "localhost" | "custom";

export interface OpenApiRef {
  $ref: string;
}

export interface OpenApiSchema {
  $ref?: string;
  type?: string | string[];
  format?: string;
  title?: string;
  description?: string;
  nullable?: boolean;
  default?: unknown;
  example?: unknown;
  examples?: unknown[];
  enum?: unknown[];
  const?: unknown;
  required?: string[];
  properties?: Record<string, OpenApiSchema>;
  items?: OpenApiSchema;
  additionalProperties?: boolean | OpenApiSchema;
  oneOf?: OpenApiSchema[];
  anyOf?: OpenApiSchema[];
  allOf?: OpenApiSchema[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number | boolean;
  exclusiveMaximum?: number | boolean;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
}

export interface OpenApiParameter {
  $ref?: string;
  name?: string;
  in?: "path" | "query" | "header" | "cookie" | string;
  required?: boolean;
  deprecated?: boolean;
  description?: string;
  example?: unknown;
  schema?: OpenApiSchema;
}

export interface OpenApiMediaType {
  schema?: OpenApiSchema;
  example?: unknown;
  examples?: Record<string, { value?: unknown; summary?: string }>;
}

export interface OpenApiRequestBody {
  $ref?: string;
  required?: boolean;
  description?: string;
  content?: Record<string, OpenApiMediaType>;
}

export interface OpenApiResponse {
  $ref?: string;
  description?: string;
  content?: Record<string, OpenApiMediaType>;
}

export interface OpenApiOperation {
  operationId?: string;
  tags?: string[];
  summary?: string;
  description?: string;
  deprecated?: boolean;
  security?: Array<Record<string, string[]>>;
  parameters?: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses?: Record<string, OpenApiResponse>;
  "x-permissions"?: string[];
  "x-platform-permissions"?: string[];
  "x-rate-limit"?: string;
  "x-idempotent"?: boolean;
  "x-middleware"?: string[];
}

export interface OpenApiSecurityScheme {
  type: string;
  scheme?: string;
  bearerFormat?: string;
  in?: string;
  name?: string;
  description?: string;
}

export interface OpenApiTag {
  name: string;
  description?: string;
}

export interface OpenApiSpec {
  openapi: string;
  info?: {
    title?: string;
    version?: string;
    description?: string;
  };
  servers?: Array<{
    url: string;
    description?: string;
  }>;
  tags?: OpenApiTag[];
  paths?: Record<string, Record<string, OpenApiOperation>>;
  components?: {
    schemas?: Record<string, OpenApiSchema>;
    parameters?: Record<string, OpenApiParameter>;
    securitySchemes?: Record<string, OpenApiSecurityScheme>;
  };
  "x-total-endpoints"?: number;
  "x-total-paths"?: number;
  "x-total-operations"?: number;
  "x-generated-at"?: string;
}

export interface ResolvedParameter {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required: boolean;
  deprecated: boolean;
  description: string;
  schema: OpenApiSchema;
  refName: string | null;
}

export interface ResolvedResponse {
  status: string;
  description: string;
  contentType: string | null;
  schema: OpenApiSchema | null;
}

export interface StudioOperation {
  /** Deep-link identifier formatted as `METHOD:/api/v1/...` */
  id: string;
  method: HttpMethod;
  path: string;
  tag: string;
  tags: string[];
  summary: string;
  description: string;
  operationId: string;
  parameters: ResolvedParameter[];
  pathParams: ResolvedParameter[];
  queryParams: ResolvedParameter[];
  headerParams: ResolvedParameter[];
  hasRequestBody: boolean;
  requestBodyRequired: boolean;
  requestBodyDescription: string;
  requestContentType: string | null;
  requestSchema: OpenApiSchema | null;
  responses: ResolvedResponse[];
  isPublic: boolean;
  securitySchemes: string[];
  permissions: string[];
  platformPermissions: string[];
  rateLimit: string | null;
  isIdempotent: boolean;
  supportsStoreId: boolean;
  deprecated: boolean;
  searchText: string;
}

export interface StudioTagGroup {
  name: string;
  description: string;
  operations: StudioOperation[];
}

export interface ParsedOpenApiSpec {
  raw: OpenApiSpec;
  operations: StudioOperation[];
  tagGroups: StudioTagGroup[];
  schemas: Record<string, OpenApiSchema>;
  securitySchemes: Record<string, OpenApiSecurityScheme>;
  byId: Map<string, StudioOperation>;
  byOperationId: Map<string, StudioOperation>;
  pathCount: number;
  operationCount: number;
  schemaCount: number;
  publicCount: number;
  protectedCount: number;
  idempotentCount: number;
}

export interface StudioAuthState {
  bearerToken: string;
  storeId: string;
  idempotencyKey: string;
  autoIdempotency: boolean;
}

const VALID_METHODS = new Set<string>([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
]);

const METHOD_SORT_ORDER: Record<string, number> = {
  GET: 0,
  POST: 1,
  PUT: 2,
  PATCH: 3,
  DELETE: 4,
  HEAD: 5,
  OPTIONS: 6,
};

export function extractRefName(ref: string | undefined): string | null {
  if (!ref || typeof ref !== "string") return null;
  const segments = ref.split("/");
  const last = segments[segments.length - 1];
  return last ? decodeURIComponent(last) : null;
}

export function resolveParameterRef(
  param: OpenApiParameter,
  sharedParams: Record<string, OpenApiParameter>,
): ResolvedParameter | null {
  let target: OpenApiParameter | undefined = param;
  let refName: string | null = null;

  if (param.$ref && param.$ref.startsWith("#/components/parameters/")) {
    const key = extractRefName(param.$ref);
    if (key && sharedParams[key]) {
      target = sharedParams[key];
      refName = key;
    }
  }

  if (!target?.name) return null;

  const location = target.in;
  const normalizedIn: ResolvedParameter["in"] =
    location === "path" ||
    location === "query" ||
    location === "header" ||
    location === "cookie"
      ? location
      : "query";

  return {
    name: target.name,
    in: normalizedIn,
    required: normalizedIn === "path" ? true : Boolean(target.required),
    deprecated: Boolean(target.deprecated),
    description: target.description ?? "",
    schema: target.schema ?? { type: "string" },
    refName,
  };
}

export function resolveSchemaRef(
  schema: OpenApiSchema | null | undefined,
  schemas: Record<string, OpenApiSchema>,
  visited: Set<string> = new Set(),
): {
  schema: OpenApiSchema | null;
  refName: string | null;
  isCircular: boolean;
} {
  if (!schema) {
    return { schema: null, refName: null, isCircular: false };
  }

  let current: OpenApiSchema = schema;
  let lastRefName: string | null = null;
  const seen = new Set(visited);

  while (current.$ref) {
    const name = extractRefName(current.$ref);
    if (!name) break;
    if (seen.has(name)) {
      return { schema: current, refName: name, isCircular: true };
    }
    const target = schemas[name];
    if (!target) {
      return { schema: current, refName: name, isCircular: false };
    }
    seen.add(name);
    lastRefName = name;
    // Preserve outer description if target has none
    current =
      current.description && !target.description
        ? { ...target, description: current.description }
        : target;
  }

  return { schema: current, refName: lastRefName, isCircular: false };
}

export function normalizeSchemaTypes(schema: OpenApiSchema): {
  primaryType: string;
  nullable: boolean;
  allTypes: string[];
} {
  if (Array.isArray(schema.type)) {
    const nullable = schema.type.includes("null") || Boolean(schema.nullable);
    const nonNull = schema.type.filter((t) => t !== "null");
    return {
      primaryType: nonNull[0] ?? (nullable ? "null" : "any"),
      nullable,
      allTypes: nonNull.length > 0 ? nonNull : ["null"],
    };
  }

  if (typeof schema.type === "string") {
    return {
      primaryType: schema.type,
      nullable: schema.type === "null" || Boolean(schema.nullable),
      allTypes: [schema.type],
    };
  }

  if (schema.properties || schema.additionalProperties) {
    return {
      primaryType: "object",
      nullable: Boolean(schema.nullable),
      allTypes: ["object"],
    };
  }
  if (schema.items) {
    return {
      primaryType: "array",
      nullable: Boolean(schema.nullable),
      allTypes: ["array"],
    };
  }
  if (schema.enum) {
    return {
      primaryType: "enum",
      nullable: Boolean(schema.nullable),
      allTypes: ["enum"],
    };
  }
  if (schema.oneOf) {
    return {
      primaryType: "oneOf",
      nullable: Boolean(schema.nullable),
      allTypes: ["oneOf"],
    };
  }
  if (schema.anyOf) {
    return {
      primaryType: "anyOf",
      nullable: Boolean(schema.nullable),
      allTypes: ["anyOf"],
    };
  }
  if (schema.allOf) {
    return {
      primaryType: "object",
      nullable: Boolean(schema.nullable),
      allTypes: ["object"],
    };
  }

  return {
    primaryType: "any",
    nullable: Boolean(schema.nullable),
    allTypes: ["any"],
  };
}

export function parseOpenApiSpec(spec: OpenApiSpec): ParsedOpenApiSpec {
  const schemas = spec.components?.schemas ?? {};
  const sharedParams = spec.components?.parameters ?? {};
  const securitySchemes = spec.components?.securitySchemes ?? {};
  const tagDescriptions = new Map<string, string>();

  for (const tag of spec.tags ?? []) {
    if (tag?.name) {
      tagDescriptions.set(tag.name, tag.description ?? "");
    }
  }

  const operations: StudioOperation[] = [];
  const byId = new Map<string, StudioOperation>();
  const byOperationId = new Map<string, StudioOperation>();
  const groupsMap = new Map<string, StudioOperation[]>();

  let publicCount = 0;
  let protectedCount = 0;
  let idempotentCount = 0;

  const pathsObj = spec.paths ?? {};
  for (const [path, methods] of Object.entries(pathsObj)) {
    if (!methods || typeof methods !== "object") continue;

    for (const [rawMethod, op] of Object.entries(methods)) {
      const lower = rawMethod.toLowerCase();
      if (!VALID_METHODS.has(lower) || !op || typeof op !== "object") continue;

      const method = rawMethod.toUpperCase() as HttpMethod;
      const tags =
        Array.isArray(op.tags) && op.tags.length > 0 ? op.tags : ["General"];
      const primaryTag = tags[0] ?? "General";

      const resolvedParams: ResolvedParameter[] = [];
      const seenParamKeys = new Set<string>();
      for (const rawParam of op.parameters ?? []) {
        const resolved = resolveParameterRef(rawParam, sharedParams);
        if (!resolved) continue;
        const key = `${resolved.in}:${resolved.name.toLowerCase()}`;
        if (seenParamKeys.has(key)) continue;
        seenParamKeys.add(key);
        resolvedParams.push(resolved);
      }

      const pathParams = resolvedParams.filter((p) => p.in === "path");
      const queryParams = resolvedParams.filter((p) => p.in === "query");
      const headerParams = resolvedParams.filter((p) => p.in === "header");

      const contentMap = op.requestBody?.content ?? {};
      const requestContentType =
        contentMap["application/json"] !== undefined
          ? "application/json"
          : contentMap["multipart/form-data"] !== undefined
            ? "multipart/form-data"
            : Object.keys(contentMap)[0] ?? null;

      const requestSchema = requestContentType
        ? contentMap[requestContentType]?.schema ?? null
        : null;

      const responses: ResolvedResponse[] = Object.entries(op.responses ?? {})
        .map(([status, def]) => {
          const resContent = def?.content ?? {};
          const resType =
            resContent["application/json"] !== undefined
              ? "application/json"
              : Object.keys(resContent)[0] ?? null;
          return {
            status,
            description: def?.description ?? "",
            contentType: resType,
            schema: resType ? resContent[resType]?.schema ?? null : null,
          };
        })
        .sort((a, b) => a.status.localeCompare(b.status, undefined, { numeric: true }));

      const permissions = Array.isArray(op["x-permissions"])
        ? op["x-permissions"]
        : [];
      const platformPermissions = Array.isArray(op["x-platform-permissions"])
        ? op["x-platform-permissions"]
        : [];

      const opSecuritySchemes: string[] = [];
      if (Array.isArray(op.security)) {
        for (const req of op.security) {
          if (req && typeof req === "object") {
            for (const key of Object.keys(req)) {
              if (!opSecuritySchemes.includes(key)) {
                opSecuritySchemes.push(key);
              }
            }
          }
        }
      }

      const isPublic = Array.isArray(op.security) && op.security.length === 0;
      const supportsStoreId = headerParams.some(
        (h) => h.name.toLowerCase() === "x-store-id",
      );
      const isIdempotent =
        Boolean(op["x-idempotent"]) ||
        headerParams.some((h) => h.name.toLowerCase() === "idempotency-key");

      if (isPublic) publicCount++;
      else protectedCount++;
      if (isIdempotent) idempotentCount++;

      const id = `${method}:${path}`;
      const summary = op.summary?.trim() || op.operationId || path;
      const operationId = op.operationId?.trim() || "";
      const description = op.description?.trim() || "";

      const studioOp: StudioOperation = {
        id,
        method,
        path,
        tag: primaryTag,
        tags,
        summary,
        description,
        operationId,
        parameters: resolvedParams,
        pathParams,
        queryParams,
        headerParams,
        hasRequestBody:
          Boolean(op.requestBody) ||
          method === "POST" ||
          method === "PUT" ||
          method === "PATCH",
        requestBodyRequired: Boolean(op.requestBody?.required),
        requestBodyDescription: op.requestBody?.description ?? "",
        requestContentType,
        requestSchema,
        responses,
        isPublic,
        securitySchemes: opSecuritySchemes,
        permissions,
        platformPermissions,
        rateLimit:
          typeof op["x-rate-limit"] === "string" && op["x-rate-limit"].trim()
            ? op["x-rate-limit"].trim()
            : null,
        isIdempotent,
        supportsStoreId,
        deprecated: Boolean(op.deprecated),
        searchText: [
          method,
          path,
          summary,
          primaryTag,
          operationId,
          ...permissions,
          ...platformPermissions,
        ]
          .join(" ")
          .toLowerCase(),
      };

      operations.push(studioOp);
      byId.set(id, studioOp);
      if (operationId) {
        byOperationId.set(operationId, studioOp);
      }

      const list = groupsMap.get(primaryTag);
      if (list) list.push(studioOp);
      else groupsMap.set(primaryTag, [studioOp]);
    }
  }

  operations.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      (METHOD_SORT_ORDER[a.method] ?? 9) - (METHOD_SORT_ORDER[b.method] ?? 9),
  );

  const tagGroups: StudioTagGroup[] = Array.from(groupsMap.entries())
    .map(([name, ops]) => ({
      name,
      description: tagDescriptions.get(name) ?? "",
      operations: [...ops].sort(
        (a, b) =>
          a.path.localeCompare(b.path) ||
          (METHOD_SORT_ORDER[a.method] ?? 9) - (METHOD_SORT_ORDER[b.method] ?? 9),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    raw: spec,
    operations,
    tagGroups,
    schemas,
    securitySchemes,
    byId,
    byOperationId,
    pathCount: Object.keys(pathsObj).length,
    operationCount: operations.length,
    schemaCount: Object.keys(schemas).length,
    publicCount,
    protectedCount,
    idempotentCount,
  };
}

export function synthesizeExampleFromSchema(
  rawSchema: OpenApiSchema | null | undefined,
  schemas: Record<string, OpenApiSchema>,
  options: {
    brandDomain?: string;
    maxDepth?: number;
    fieldName?: string;
  } = {},
): unknown {
  const brandDomain = (options.brandDomain || "example.com").replace(
    /^https?:\/\//i,
    "",
  );
  const maxDepth = options.maxDepth ?? 6;

  function synth(
    schema: OpenApiSchema | null | undefined,
    depth: number,
    visitedRefs: Set<string>,
    fieldName?: string,
  ): unknown {
    if (!schema) return null;
    if (depth > maxDepth) return {};

    if (schema.example !== undefined) return schema.example;
    if (schema.const !== undefined) return schema.const;
    if (schema.default !== undefined) return schema.default;

    let current = schema;
    const nextVisited = new Set(visitedRefs);

    if (current.$ref) {
      const refName = extractRefName(current.$ref);
      if (refName) {
        if (nextVisited.has(refName)) {
          return `<${refName}>`;
        }
        const target = schemas[refName];
        if (target) {
          nextVisited.add(refName);
          current = target;
        }
      }
    }

    if (current.example !== undefined) return current.example;
    if (current.default !== undefined) return current.default;

    if (Array.isArray(current.enum) && current.enum.length > 0) {
      return current.enum[0];
    }

    if (Array.isArray(current.allOf) && current.allOf.length > 0) {
      const merged: Record<string, unknown> = {};
      for (const part of current.allOf) {
        const res = synth(part, depth + 1, nextVisited);
        if (res && typeof res === "object" && !Array.isArray(res)) {
          Object.assign(merged, res);
        }
      }
      return merged;
    }

    if (Array.isArray(current.oneOf) && current.oneOf.length > 0) {
      return synth(current.oneOf[0], depth + 1, nextVisited, fieldName);
    }

    if (Array.isArray(current.anyOf) && current.anyOf.length > 0) {
      return synth(current.anyOf[0], depth + 1, nextVisited, fieldName);
    }

    const { primaryType } = normalizeSchemaTypes(current);
    const key = (fieldName || "").toLowerCase();

    if (primaryType === "null") {
      return null;
    }

    if (primaryType === "object") {
      const obj: Record<string, unknown> = {};
      const props = current.properties ?? {};
      const entries = Object.entries(props);
      if (entries.length > 0) {
        for (const [propKey, propSchema] of entries) {
          obj[propKey] = synth(propSchema, depth + 1, nextVisited, propKey);
        }
        return obj;
      }
      if (
        current.additionalProperties &&
        typeof current.additionalProperties === "object"
      ) {
        return {
          key: synth(current.additionalProperties, depth + 1, nextVisited, "key"),
        };
      }
      return {};
    }

    if (primaryType === "array") {
      if (!current.items) return [];
      return [synth(current.items, depth + 1, nextVisited, fieldName)];
    }

    if (primaryType === "boolean") {
      if (key.includes("skip") || key.includes("deleted") || key.includes("void")) {
        return false;
      }
      return true;
    }

    if (primaryType === "integer" || primaryType === "number") {
      const min =
        typeof current.minimum === "number"
          ? current.minimum
          : typeof current.exclusiveMinimum === "number"
            ? current.exclusiveMinimum + (primaryType === "integer" ? 1 : 0.5)
            : 0;
      if (key.includes("discount")) {
        return Math.max(min, 0);
      }
      if (key.endsWith("_paise") || key.includes("amount") || key.includes("price")) {
        return Math.max(min, 14900);
      }
      if (key === "qty" || key.includes("quantity")) {
        return Math.max(min, 2);
      }
      if (key === "page") return 1;
      if (key === "per_page" || key === "limit") return 25;
      if (key === "total" || key === "count") return 42;
      if (key.includes("lat")) return 12.9716;
      if (key.includes("lng") || key.includes("lon")) return 77.5946;
      if (key.includes("rate") || key.includes("percent") || key.includes("gst")) {
        return 18;
      }
      return primaryType === "integer" ? Math.max(Math.ceil(min), 1) : Math.max(min, 1.5);
    }

    // String formats & domain-aware defaults
    if (current.format === "uuid" || key.endsWith("_id") || key === "id" || key.endsWith("_uuid")) {
      return "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09";
    }
    if (current.format === "date-time" || key.endsWith("_at") || key.includes("timestamp")) {
      return "2026-04-15T10:30:00Z";
    }
    if (current.format === "date" || key.endsWith("_date")) {
      return "2026-04-15";
    }
    if (current.format === "email" || key.includes("email")) {
      return `ops@${brandDomain}`;
    }
    if (current.format === "uri" || current.format === "url" || key.endsWith("_url")) {
      return `https://${brandDomain}/resource`;
    }
    if (key.includes("phone") || key.includes("mobile")) {
      return "+919876543210";
    }
    if (key.includes("currency")) {
      return "INR";
    }
    if (key.includes("pincode") || key.includes("postal") || key.includes("zip")) {
      return "560001";
    }
    if (key.includes("barcode") || key.includes("ean")) {
      return "8901234567890";
    }
    if (key.includes("sku")) {
      return "SKU-1042";
    }
    if (key.includes("coupon")) {
      return "WELCOME10";
    }
    if (key.includes("reference")) {
      return "REF-2026-001";
    }
    if (key.includes("request_id")) {
      return "req_01j9x7m2k4p8";
    }
    if (key.includes("token")) {
      return "eyJhbGciOiJIUzI1NiJ9.example";
    }
    if (key.includes("status")) {
      return "active";
    }
    if (key.includes("slug")) {
      return "flagship-store";
    }
    if (key.includes("name") || key.includes("title")) {
      return "Flagship Retail Item";
    }
    if (key.includes("note") || key.includes("reason") || key.includes("description")) {
      return "Processed via API Studio";
    }
    return "string";
  }

  return synth(rawSchema, 0, new Set(), options.fieldName);
}

export function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveStatusTone(status: string): "ok" | "warn" | "danger" | "neutral" {
  const code = Number.parseInt(status, 10);
  if (Number.isNaN(code)) return "neutral";
  if (code >= 200 && code < 300) return "ok";
  if (code >= 300 && code < 500) return "warn";
  if (code >= 500) return "danger";
  return "neutral";
}

export function httpStatusReason(status: string): string {
  switch (status) {
    case "200":
      return "OK";
    case "201":
      return "Created";
    case "202":
      return "Accepted";
    case "204":
      return "No Content";
    case "301":
      return "Moved";
    case "302":
      return "Found";
    case "304":
      return "Not Modified";
    case "400":
      return "Bad Request";
    case "401":
      return "Unauthorized";
    case "403":
      return "Forbidden";
    case "404":
      return "Not Found";
    case "409":
      return "Conflict";
    case "422":
      return "Unprocessable";
    case "429":
      return "Too Many Requests";
    case "500":
      return "Server Error";
    case "502":
      return "Bad Gateway";
    case "503":
      return "Unavailable";
    default:
      return "";
  }
}

export function shortMethodLabel(method: HttpMethod): string {
  if (method === "DELETE") return "DEL";
  if (method === "OPTIONS") return "OPT";
  return method;
}

/** Right-aligned uppercase method label/pill inside the Apidog-style left sidebar. */
export function methodNavBadgeClasses(method: HttpMethod, active: boolean): string {
  if (active) {
    switch (method) {
      case "GET":
        return "bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300";
      case "POST":
        return "bg-orange-500/15 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300";
      case "PUT":
      case "PATCH":
        return "bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300";
      case "DELETE":
        return "bg-rose-500/15 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300";
      default:
        return "bg-surface-muted text-ink";
    }
  }
  switch (method) {
    case "GET":
      return "text-emerald-600 dark:text-emerald-400";
    case "POST":
      return "text-orange-600 dark:text-orange-400";
    case "PUT":
    case "PATCH":
      return "text-sky-600 dark:text-sky-400";
    case "DELETE":
      return "text-rose-600 dark:text-rose-400";
    default:
      return "text-faint";
  }
}

/** Soft colored pill for the single-line endpoint URL bar. */
export function methodEndpointPillClasses(method: HttpMethod): string {
  switch (method) {
    case "GET":
      return "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300";
    case "POST":
      return "bg-orange-500/12 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300";
    case "PUT":
    case "PATCH":
      return "bg-sky-500/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300";
    case "DELETE":
      return "bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300";
    default:
      return "bg-surface-muted text-muted";
  }
}

export function methodMicroBadgeClasses(method: HttpMethod): string {
  switch (method) {
    case "GET":
      return "bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25";
    case "POST":
      return "bg-orange-500/10 text-orange-700 border-orange-500/20 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/25";
    case "PUT":
    case "PATCH":
      return "bg-sky-500/10 text-sky-700 border-sky-500/20 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/25";
    case "DELETE":
      return "bg-rose-500/10 text-rose-700 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/25";
    default:
      return "bg-slate-500/10 text-slate-700 border-slate-500/20 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/25";
  }
}

export function methodSolidBadgeClasses(method: HttpMethod): string {
  switch (method) {
    case "GET":
      return "bg-emerald-600 text-white dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35";
    case "POST":
      return "bg-orange-600 text-white dark:bg-orange-500/20 dark:text-orange-300 dark:ring-1 dark:ring-orange-500/35";
    case "PUT":
    case "PATCH":
      return "bg-sky-600 text-white dark:bg-sky-500/20 dark:text-sky-300 dark:ring-1 dark:ring-sky-500/35";
    case "DELETE":
      return "bg-rose-600 text-white dark:bg-rose-500/20 dark:text-rose-300 dark:ring-1 dark:ring-rose-500/35";
    default:
      return "bg-slate-700 text-white dark:bg-slate-700/60 dark:text-slate-200";
  }
}
