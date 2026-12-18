"use client";

import {
  Braces,
  ChevronDown,
  ChevronRight,
  Maximize2,
  Minimize2,
  RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  extractRefName,
  normalizeSchemaTypes,
  resolveSchemaRef,
  type OpenApiSchema,
} from "./reference-types";

interface ExpandSignal {
  mode: "default" | "expand" | "collapse";
  version: number;
}

export interface SchemaExplorerProps {
  schema: OpenApiSchema | null;
  schemas: Record<string, OpenApiSchema>;
  title?: string;
  emptyMessage?: string;
  defaultOpenDepth?: number;
}

function typePillClasses(primaryType: string): string {
  switch (primaryType) {
    case "string":
      return "bg-sky-500/10 text-sky-700 border-sky-500/20 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/25";
    case "integer":
    case "number":
      return "bg-violet-500/10 text-violet-700 border-violet-500/20 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/25";
    case "boolean":
      return "bg-amber-500/10 text-amber-700 border-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/25";
    case "array":
      return "bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25";
    case "object":
      return "bg-orange-500/10 text-orange-700 border-orange-500/20 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/25";
    default:
      return "bg-surface-2 text-muted border-line";
  }
}

/** Renders backtick-delimited spans inside schema descriptions as inline code pills. */
export function InlineCodeText({ text, className = "" }: { text: string; className?: string }) {
  const parts = useMemo(() => text.split(/(`[^`]+`)/g), [text]);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return (
            <code
              key={i}
              className="mx-0.5 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-ink"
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

function EnumPills({ values }: { values: unknown[] }) {
  const [showAll, setShowAll] = useState(false);
  const limit = 10;
  const visible = showAll ? values : values.slice(0, limit);
  const remaining = values.length - visible.length;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="mr-0.5 text-[11px] font-medium text-faint">Allowed:</span>
      {visible.map((val, idx) => (
        <code
          key={idx}
          className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink"
        >
          {typeof val === "string" ? `"${val}"` : String(val)}
        </code>
      ))}
      {remaining > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-orange-600 transition hover:bg-surface-2 dark:text-orange-400"
        >
          +{remaining} more
        </button>
      ) : values.length > limit ? (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted transition hover:bg-surface-2"
        >
          Show less
        </button>
      ) : null}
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

  // Inspect array items if array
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

  // Determine expandable children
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
  }, [resolved.isCircular, effectiveSchema, primaryType, nextVisited, arrayItemEffective, arrayItemResolved]);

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

  const isExpandable = Boolean(
    objectProps || unionVariants || hasAdditionalSchema,
  );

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
  const directRefBadge =
    resolved.refName ||
    (primaryType === "array" ? arrayItemResolved?.refName ?? null : null);

  const enumValues =
    effectiveSchema?.enum ??
    (primaryType === "array" ? arrayItemEffective?.enum : undefined);

  return (
    <div className={depth > 0 ? "relative pl-4" : ""}>
      {depth > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1.5 top-0 w-px bg-line/80"
        />
      ) : null}

      <div className="group py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {isExpandable ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-transparent text-muted transition hover:border-line hover:bg-surface-2 hover:text-ink"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-line ml-1.5 mr-2" />
          )}

          {name ? (
            isExpandable ? (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="font-mono text-[13px] font-semibold text-ink transition hover:text-orange-600 dark:hover:text-orange-400"
              >
                {name}
              </button>
            ) : (
              <span className="font-mono text-[13px] font-semibold text-ink">
                {name}
              </span>
            )
          ) : null}

          <span
            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium ${typePillClasses(primaryType)}`}
          >
            {displayType}
          </span>

          {directRefBadge && !displayType.includes(directRefBadge) ? (
            <span className="inline-flex items-center rounded-md border border-orange-500/20 bg-orange-500/8 px-1.5 py-0.5 font-mono text-[11px] font-medium text-orange-700 dark:text-orange-300">
              {directRefBadge}
            </span>
          ) : null}

          {format ? (
            <span className="inline-flex items-center rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
              {format}
            </span>
          ) : null}

          {required ? (
            <span className="inline-flex items-center rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
              required
            </span>
          ) : null}

          {nullable ? (
            <span className="inline-flex items-center rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-faint">
              nullable
            </span>
          ) : null}

          {effectiveSchema?.deprecated ? (
            <span className="inline-flex items-center rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
              deprecated
            </span>
          ) : null}

          {resolved.isCircular ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">
              <RotateCcw className="h-3 w-3" />
              Circular → {resolved.refName}
            </span>
          ) : null}

          {objectProps && !expanded ? (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="text-[11px] text-faint transition hover:text-orange-600 dark:hover:text-orange-400"
            >
              {objectProps.entries.length}{" "}
              {objectProps.entries.length === 1 ? "field" : "fields"}
            </button>
          ) : null}
        </div>

        {(description || constraints.length > 0 || (enumValues && enumValues.length > 0) || (primaryType === "object" && !objectProps && effectiveSchema?.additionalProperties === true)) ? (
          <div className="mt-1 pl-7 space-y-1">
            {description ? (
              <p className="text-[12.5px] leading-relaxed text-muted">
                <InlineCodeText text={description} />
              </p>
            ) : null}

            {primaryType === "object" &&
            !objectProps &&
            effectiveSchema?.additionalProperties === true ? (
              <p className="font-mono text-[11px] text-faint">
                Dynamic key-value map (Record&lt;string, any&gt;)
              </p>
            ) : null}

            {constraints.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {constraints.map((c) => (
                  <span
                    key={c}
                    className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-muted"
                  >
                    {c}
                  </span>
                ))}
              </div>
            ) : null}

            {enumValues && enumValues.length > 0 ? (
              <EnumPills values={enumValues} />
            ) : null}
          </div>
        ) : null}

        {isExpandable && expanded ? (
          <div className="mt-1.5 pl-3">
            {objectProps ? (
              <div className="divide-y divide-line/60">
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
              <div className="space-y-2 pt-1">
                {unionVariants.options.map((variant, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-line bg-bg/60 px-3 py-1"
                  >
                    <div className="pt-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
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
    </div>
  );
}

export function SchemaExplorer({
  schema,
  schemas,
  title,
  emptyMessage = "No schema properties defined.",
  defaultOpenDepth = 2,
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

  if (!schema || !rootEffective) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-5 text-xs text-muted">
        {emptyMessage}
      </div>
    );
  }

  const { primaryType, nullable } = normalizeSchemaTypes(rootEffective);
  const directRefName = rootResolved.refName ?? extractRefName(schema.$ref);
  const rootProps =
    primaryType === "object" && rootEffective.properties
      ? Object.entries(rootEffective.properties)
      : null;
  const rootRequired = new Set(rootEffective.required ?? []);
  const hasNested = Boolean(
    rootProps && rootProps.length > 0,
  ) || primaryType === "array";

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      {/* Schema Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg/60 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Braces className="h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />
          {title ? (
            <span className="text-xs font-semibold text-ink">{title}</span>
          ) : null}
          {directRefName ? (
            <span className="truncate rounded-md border border-orange-500/20 bg-orange-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-orange-700 dark:text-orange-300">
              {directRefName}
            </span>
          ) : (
            <span
              className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium ${typePillClasses(primaryType)}`}
            >
              {primaryType}
            </span>
          )}
          {nullable ? (
            <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-faint">
              nullable
            </span>
          ) : null}
          {rootProps ? (
            <span className="text-[11px] text-faint">
              {rootProps.length} {rootProps.length === 1 ? "property" : "properties"}
            </span>
          ) : null}
        </div>

        {hasNested ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setExpandSignal((prev) => ({
                  mode: "expand",
                  version: prev.version + 1,
                }))
              }
              className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-[11px] font-medium text-muted transition hover:border-line hover:bg-surface hover:text-ink"
            >
              <Maximize2 className="h-3 w-3" />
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
              className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-[11px] font-medium text-muted transition hover:border-line hover:bg-surface hover:text-ink"
            >
              <Minimize2 className="h-3 w-3" />
              Collapse all
            </button>
          </div>
        ) : null}
      </div>

      {/* Schema Body */}
      <div className="px-3.5 py-1.5">
        {rootEffective.description ? (
          <p className="border-b border-line/60 py-2 text-[12.5px] leading-relaxed text-muted">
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
    </div>
  );
}
