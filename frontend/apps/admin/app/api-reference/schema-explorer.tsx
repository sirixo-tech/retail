"use client";

import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  extractRefName,
  normalizeSchemaTypes,
  resolveSchemaRef,
  type OpenApiSchema,
  type ResolvedParameter,
} from "./reference-types";

interface ExpandSignal {
  mode: "default" | "expand" | "collapse";
  version: number;
}

export interface SchemaExplorerProps {
  schema: OpenApiSchema | null;
  schemas: Record<string, OpenApiSchema>;
  title?: string;
  contentType?: string | null;
  emptyMessage?: string;
  defaultOpenDepth?: number;
}

/** Renders backtick-delimited spans inside schema descriptions as inline code spans. */
export function InlineCodeText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const parts = useMemo(() => text.split(/(`[^`]+`)/g), [text]);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={i}
              className="mx-0.5 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11.5px] text-ink"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </span>
  );
}

function collectConstraints(schema: OpenApiSchema): string[] {
  const list: string[] = [];
  if (typeof schema.minimum === "number") list.push(`min: ${schema.minimum}`);
  if (typeof schema.exclusiveMinimum === "number") list.push(`> ${schema.exclusiveMinimum}`);
  if (typeof schema.maximum === "number") list.push(`max: ${schema.maximum}`);
  if (typeof schema.exclusiveMaximum === "number") list.push(`< ${schema.exclusiveMaximum}`);
  if (typeof schema.minLength === "number") list.push(`minLen: ${schema.minLength}`);
  if (typeof schema.maxLength === "number") list.push(`maxLen: ${schema.maxLength}`);
  if (typeof schema.minItems === "number") list.push(`minItems: ${schema.minItems}`);
  if (typeof schema.maxItems === "number") list.push(`maxItems: ${schema.maxItems}`);
  if (schema.pattern) list.push(`pattern: /${schema.pattern}/`);
  return list;
}

function mergeAllOf(
  schema: OpenApiSchema,
  schemas: Record<string, OpenApiSchema>,
  visited: Set<string>,
): OpenApiSchema {
  if (!Array.isArray(schema.allOf) || schema.allOf.length === 0) return schema;
  const mergedProps: Record<string, OpenApiSchema> = { ...(schema.properties ?? {}) };
  const mergedRequired = new Set<string>(schema.required ?? []);
  let mergedDescription = schema.description;

  for (const part of schema.allOf) {
    const resolved = resolveSchemaRef(part, schemas, visited);
    const target = resolved.schema;
    if (!target) continue;
    if (target.properties) {
      Object.assign(mergedProps, target.properties);
    }
    for (const r of target.required ?? []) mergedRequired.add(r);
    if (!mergedDescription && target.description) mergedDescription = target.description;
  }

  return {
    ...schema,
    type: "object",
    description: mergedDescription,
    properties: mergedProps,
    required: Array.from(mergedRequired),
  };
}

function EnumList({ values }: { values: unknown[] }) {
  const [showAll, setShowAll] = useState(false);
  const limit = 8;
  const visible = showAll ? values : values.slice(0, limit);
  const remaining = values.length - visible.length;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="mr-0.5 text-[11px] text-faint">Enum:</span>
      {visible.map((val, idx) => (
        <code
          key={idx}
          className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink"
        >
          {typeof val === "string" ? `"${val}"` : String(val)}
        </code>
      ))}
      {remaining > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="px-1 text-[11px] font-medium text-muted transition hover:text-ink"
        >
          +{remaining} more
        </button>
      ) : values.length > limit ? (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="px-1 text-[11px] font-medium text-muted transition hover:text-ink"
        >
          Show less
        </button>
      ) : null}
    </div>
  );
}

/** Apidog-style clean bordered parameter card for Path, Query, and Header params. */
export function ParameterListCard({
  title,
  params,
}: {
  title: string;
  params: ResolvedParameter[];
}) {
  if (params.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-line/70 px-4 py-2.5">
        <span className="text-[13px] font-semibold text-ink">{title}</span>
      </div>
      <div className="divide-y divide-line/60">
        {params.map((param) => {
          const { primaryType, nullable } = normalizeSchemaTypes(param.schema);
          const constraints = collectConstraints(param.schema);
          const enumValues = param.schema.enum;
          return (
            <div key={`${param.in}:${param.name}`} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code className="font-mono text-[13px] font-medium text-sky-600 dark:text-sky-400">
                    {param.name}
                  </code>
                  <span className="font-mono text-xs text-muted">{primaryType}</span>
                  {param.schema.format ? (
                    <span className="font-mono text-[11px] text-faint">
                      {param.schema.format}
                    </span>
                  ) : null}
                  {nullable ? (
                    <span className="font-mono text-[11px] text-faint">nullable</span>
                  ) : null}
                  {param.deprecated ? (
                    <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      deprecated
                    </span>
                  ) : null}
                </div>
                {param.required ? (
                  <span className="shrink-0 text-xs font-medium text-orange-600 dark:text-orange-400">
                    required
                  </span>
                ) : null}
              </div>

              {param.description ? (
                <p className="mt-1 text-[13px] leading-relaxed text-muted">
                  <InlineCodeText text={param.description} />
                </p>
              ) : null}

              {constraints.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {constraints.map((c) => (
                    <span
                      key={c}
                      className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-faint"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              ) : null}

              {enumValues && enumValues.length > 0 ? <EnumList values={enumValues} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface SchemaPropertyNodeProps {
  name?: string;
  rawSchema: OpenApiSchema;
  required?: boolean;
  schemas: Record<string, OpenApiSchema>;
  depth: number;
  defaultOpenDepth: number;
  visited: Set<string>;
  expandSignal: ExpandSignal;
}

function SchemaPropertyNode({
  name,
  rawSchema,
  required = false,
  schemas,
  depth,
  defaultOpenDepth,
  visited,
  expandSignal,
}: SchemaPropertyNodeProps) {
  const resolved = useMemo(
    () => resolveSchemaRef(rawSchema, schemas, visited),
    [rawSchema, schemas, visited],
  );

  const nextVisited = useMemo(() => {
    const s = new Set(visited);
    if (resolved.refName) s.add(resolved.refName);
    return s;
  }, [visited, resolved.refName]);

  const effectiveSchema = useMemo(() => {
    if (!resolved.schema) return null;
    return mergeAllOf(resolved.schema, schemas, nextVisited);
  }, [resolved.schema, schemas, nextVisited]);

  const { primaryType, nullable } = useMemo(
    () =>
      effectiveSchema
        ? normalizeSchemaTypes(effectiveSchema)
        : { primaryType: "any", nullable: false },
    [effectiveSchema],
  );

  const arrayItemResolved = useMemo(() => {
    if (primaryType !== "array" || !effectiveSchema?.items) return null;
    return resolveSchemaRef(effectiveSchema.items, schemas, nextVisited);
  }, [primaryType, effectiveSchema, schemas, nextVisited]);

  const arrayItemEffective = useMemo(() => {
    if (!arrayItemResolved?.schema) return null;
    return mergeAllOf(arrayItemResolved.schema, schemas, nextVisited);
  }, [arrayItemResolved, schemas, nextVisited]);

  const arrayItemTypeLabel = useMemo(() => {
    if (primaryType !== "array") return null;
    if (arrayItemResolved?.refName) return `array<${arrayItemResolved.refName}>`;
    if (arrayItemEffective) {
      const { primaryType: itemType } = normalizeSchemaTypes(arrayItemEffective);
      return `array<${itemType}>`;
    }
    return "array";
  }, [primaryType, arrayItemResolved, arrayItemEffective]);

  const objectProps = useMemo(() => {
    if (resolved.isCircular || !effectiveSchema) return null;
    if (primaryType === "object" && effectiveSchema.properties) {
      const entries = Object.entries(effectiveSchema.properties);
      if (entries.length > 0) {
        return {
          entries,
          requiredSet: new Set(effectiveSchema.required ?? []),
          childVisited: nextVisited,
        };
      }
    }
    if (
      primaryType === "array" &&
      arrayItemEffective &&
      !arrayItemResolved?.isCircular &&
      arrayItemEffective.properties
    ) {
      const entries = Object.entries(arrayItemEffective.properties);
      if (entries.length > 0) {
        const itemVisited = new Set(nextVisited);
        if (arrayItemResolved?.refName) itemVisited.add(arrayItemResolved.refName);
        return {
          entries,
          requiredSet: new Set(arrayItemEffective.required ?? []),
          childVisited: itemVisited,
        };
      }
    }
    return null;
  }, [
    resolved.isCircular,
    effectiveSchema,
    primaryType,
    nextVisited,
    arrayItemEffective,
    arrayItemResolved,
  ]);

  const unionVariants = useMemo(() => {
    if (!effectiveSchema) return null;
    if (Array.isArray(effectiveSchema.oneOf) && effectiveSchema.oneOf.length > 0) {
      return { kind: "oneOf", options: effectiveSchema.oneOf };
    }
    if (Array.isArray(effectiveSchema.anyOf) && effectiveSchema.anyOf.length > 0) {
      return { kind: "anyOf", options: effectiveSchema.anyOf };
    }
    return null;
  }, [effectiveSchema]);

  const hasAdditionalSchema =
    primaryType === "object" &&
    !objectProps &&
    effectiveSchema?.additionalProperties &&
    typeof effectiveSchema.additionalProperties === "object";

  const isExpandable = Boolean(objectProps || unionVariants || hasAdditionalSchema);
  const [expanded, setExpanded] = useState<boolean>(depth < defaultOpenDepth);

  useEffect(() => {
    if (expandSignal.version === 0) return;
    if (expandSignal.mode === "expand") {
      setExpanded(true);
    } else if (expandSignal.mode === "collapse") {
      setExpanded(false);
    } else {
      setExpanded(depth < defaultOpenDepth);
    }
  }, [expandSignal, depth, defaultOpenDepth]);

  const constraints = useMemo(
    () => (effectiveSchema ? collectConstraints(effectiveSchema) : []),
    [effectiveSchema],
  );

  const description = rawSchema.description || effectiveSchema?.description || "";
  const format = effectiveSchema?.format;
  const displayType = arrayItemTypeLabel ?? primaryType;
  const directRefName =
    resolved.refName ||
    (primaryType === "array" ? (arrayItemResolved?.refName ?? null) : null);

  const enumValues =
    effectiveSchema?.enum ??
    (primaryType === "array" ? arrayItemEffective?.enum : undefined);

  return (
    <div className={depth === 0 ? "px-4 py-3" : "py-2.5"}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {isExpandable ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? `Collapse ${name || "object"}` : `Expand ${name || "object"}`}
              className="-ml-1 inline-flex h-4 w-4 shrink-0 translate-y-[2px] items-center justify-center rounded text-faint transition hover:bg-surface-muted hover:text-ink"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}

          {name ? (
            isExpandable ? (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="font-mono text-[13px] font-medium text-sky-600 transition hover:underline dark:text-sky-400"
              >
                {name}
              </button>
            ) : (
              <code className="font-mono text-[13px] font-medium text-sky-600 dark:text-sky-400">
                {name}
              </code>
            )
          ) : null}

          <span className="font-mono text-xs text-muted">{displayType}</span>

          {directRefName && !displayType.includes(directRefName) ? (
            <span className="font-mono text-[11px] text-faint">{directRefName}</span>
          ) : null}

          {format ? (
            <span className="font-mono text-[11px] text-faint">{format}</span>
          ) : null}

          {nullable ? (
            <span className="font-mono text-[11px] text-faint">nullable</span>
          ) : null}

          {effectiveSchema?.deprecated ? (
            <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              deprecated
            </span>
          ) : null}

          {resolved.isCircular ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-faint">
              <RotateCcw className="h-3 w-3" />
              {resolved.refName}
            </span>
          ) : null}

          {objectProps && !expanded ? (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="text-[11px] text-faint transition hover:text-ink"
            >
              {objectProps.entries.length}{" "}
              {objectProps.entries.length === 1 ? "field" : "fields"}
            </button>
          ) : null}
        </div>

        {required ? (
          <span className="shrink-0 text-xs font-medium text-orange-600 dark:text-orange-400">
            required
          </span>
        ) : null}
      </div>

      {description ||
      constraints.length > 0 ||
      (enumValues && enumValues.length > 0) ||
      (primaryType === "object" &&
        !objectProps &&
        effectiveSchema?.additionalProperties === true) ? (
        <div className={isExpandable ? "mt-1 pl-5 space-y-1" : "mt-1 space-y-1"}>
          {description ? (
            <p className="text-[13px] leading-relaxed text-muted">
              <InlineCodeText text={description} />
            </p>
          ) : null}

          {primaryType === "object" &&
          !objectProps &&
          effectiveSchema?.additionalProperties === true ? (
            <p className="font-mono text-[11.5px] text-faint">
              Key-value object (Record&lt;string, any&gt;)
            </p>
          ) : null}

          {constraints.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {constraints.map((c) => (
                <span
                  key={c}
                  className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-faint"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : null}

          {enumValues && enumValues.length > 0 ? <EnumList values={enumValues} /> : null}
        </div>
      ) : null}

      {isExpandable && expanded ? (
        <div className="mt-2.5 ml-1.5 border-l border-line/80 pl-4">
          {objectProps ? (
            <div className="divide-y divide-line/50">
              {objectProps.entries.map(([propName, propSchema]) => (
                <SchemaPropertyNode
                  key={propName}
                  name={propName}
                  rawSchema={propSchema}
                  required={objectProps.requiredSet.has(propName)}
                  schemas={schemas}
                  depth={depth + 1}
                  defaultOpenDepth={defaultOpenDepth}
                  visited={objectProps.childVisited}
                  expandSignal={expandSignal}
                />
              ))}
            </div>
          ) : null}

          {hasAdditionalSchema &&
          effectiveSchema?.additionalProperties &&
          typeof effectiveSchema.additionalProperties === "object" ? (
            <SchemaPropertyNode
              name="[key: string]"
              rawSchema={effectiveSchema.additionalProperties}
              schemas={schemas}
              depth={depth + 1}
              defaultOpenDepth={defaultOpenDepth}
              visited={nextVisited}
              expandSignal={expandSignal}
            />
          ) : null}

          {unionVariants ? (
            <div className="space-y-2 py-1">
              {unionVariants.options.map((variant, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-line/80 bg-bg/40 px-3 py-1.5"
                >
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-faint">
                    {unionVariants.kind} · Option {idx + 1}
                  </div>
                  <SchemaPropertyNode
                    rawSchema={variant}
                    schemas={schemas}
                    depth={depth + 1}
                    defaultOpenDepth={defaultOpenDepth}
                    visited={nextVisited}
                    expandSignal={expandSignal}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SchemaExplorer({
  schema,
  schemas,
  title,
  contentType,
  emptyMessage = "No schema properties defined.",
  defaultOpenDepth = 1,
}: SchemaExplorerProps) {
  const [expandSignal, setExpandSignal] = useState<ExpandSignal>({
    mode: "default",
    version: 0,
  });

  const rootResolved = useMemo(
    () => resolveSchemaRef(schema, schemas),
    [schema, schemas],
  );

  const rootEffective = useMemo(() => {
    if (!rootResolved.schema) return null;
    const initVisited = new Set<string>();
    if (rootResolved.refName) initVisited.add(rootResolved.refName);
    return mergeAllOf(rootResolved.schema, schemas, initVisited);
  }, [rootResolved, schemas]);

  const rootVisited = useMemo(() => {
    const s = new Set<string>();
    if (rootResolved.refName) s.add(rootResolved.refName);
    return s;
  }, [rootResolved.refName]);

  const { primaryType, nullable } = useMemo(
    () =>
      rootEffective
        ? normalizeSchemaTypes(rootEffective)
        : { primaryType: "any", nullable: false },
    [rootEffective],
  );

  const rootProps = useMemo(
    () =>
      rootEffective && primaryType === "object" && rootEffective.properties
        ? Object.entries(rootEffective.properties)
        : null,
    [rootEffective, primaryType],
  );

  // Show expand/collapse controls only when nested object/array structures exist
  const hasNestedChildren = useMemo(() => {
    if (!rootEffective) return false;
    if (primaryType === "array") return true;
    if (!rootProps) return false;
    return rootProps.some(([, propSchema]) => {
      const r = resolveSchemaRef(propSchema, schemas, rootVisited).schema;
      if (!r) return false;
      const t = normalizeSchemaTypes(r).primaryType;
      return Boolean(
        (t === "object" && r.properties && Object.keys(r.properties).length > 0) ||
          (t === "array" && r.items) ||
          r.oneOf?.length ||
          r.anyOf?.length,
      );
    });
  }, [rootEffective, primaryType, rootProps, schemas, rootVisited]);

  if (!schema || !rootEffective) {
    return (
      <div className="rounded-xl border border-line bg-surface px-4 py-3.5 text-xs text-muted">
        {emptyMessage}
      </div>
    );
  }

  const directRefName = rootResolved.refName ?? extractRefName(schema.$ref);
  const rootRequired = new Set(rootEffective.required ?? []);

  const showHeader = Boolean(title || contentType || directRefName || hasNestedChildren);

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      {showHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {title ? (
              <span className="text-[13px] font-semibold text-ink">{title}</span>
            ) : null}
            {contentType ? (
              <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-muted">
                {contentType}
              </span>
            ) : null}
            {directRefName ? (
              <span className="truncate font-mono text-[11px] text-faint">
                {directRefName}
              </span>
            ) : !title && !contentType ? (
              <span className="font-mono text-xs text-muted">{primaryType}</span>
            ) : null}
            {nullable ? (
              <span className="font-mono text-[11px] text-faint">nullable</span>
            ) : null}
          </div>

          {hasNestedChildren ? (
            <div className="flex items-center gap-2.5 text-[11px] text-faint">
              <button
                type="button"
                onClick={() =>
                  setExpandSignal((prev) => ({
                    mode: "expand",
                    version: prev.version + 1,
                  }))
                }
                className="transition hover:text-ink"
              >
                Expand all
              </button>
              <button
                type="button"
                onClick={() =>
                  setExpandSignal((prev) => ({
                    mode: "collapse",
                    version: prev.version + 1,
                  }))
                }
                className="transition hover:text-ink"
              >
                Collapse
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {rootEffective.description ? (
        <p className="border-b border-line/60 px-4 py-2.5 text-[12.5px] leading-relaxed text-muted">
          <InlineCodeText text={rootEffective.description} />
        </p>
      ) : null}

      {rootProps && rootProps.length > 0 ? (
        <div className="divide-y divide-line/60">
          {rootProps.map(([propName, propSchema]) => (
            <SchemaPropertyNode
              key={propName}
              name={propName}
              rawSchema={propSchema}
              required={rootRequired.has(propName)}
              schemas={schemas}
              depth={0}
              defaultOpenDepth={defaultOpenDepth}
              visited={rootVisited}
              expandSignal={expandSignal}
            />
          ))}
        </div>
      ) : (
        <SchemaPropertyNode
          rawSchema={schema}
          schemas={schemas}
          depth={0}
          defaultOpenDepth={defaultOpenDepth}
          visited={new Set()}
          expandSignal={expandSignal}
        />
      )}
    </div>
  );
}
