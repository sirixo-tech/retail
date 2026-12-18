/**
 * Strict allowlist HTML sanitizer for thermal/A4 receipt previews (`SEC-03`).
 * Uses the browser's DOMParser to strip all scriptable elements, event handlers,
 * unsafe URL schemes, and embedded SVG/iframe vectors while preserving safe receipt
 * typography, table layout, and base64 raster logos/QR images.
 */
const ALLOWED_TAGS = new Set([
  "div",
  "span",
  "p",
  "br",
  "hr",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "small",
  "sub",
  "sup",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "ul",
  "ol",
  "li",
  "pre",
  "code",
  "img",
  "section",
  "header",
  "footer",
  "center",
]);

const ALLOWED_ATTRS = new Set([
  "class",
  "style",
  "colspan",
  "rowspan",
  "align",
  "valign",
  "width",
  "height",
  "alt",
  "src",
]);

const SAFE_IMG_SRC =
  /^(https?:\/\/|\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$)/i;

const UNSAFE_STYLE = /(?:expression\s*\(|javascript:|vbscript:|url\s*\(\s*['"]?\s*(?!data:image\/(?:png|jpeg|jpg|webp)))/i;

function sanitizeNode(node: Node): void {
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType === Node.COMMENT_NODE) {
      node.removeChild(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }

    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (!ALLOWED_TAGS.has(tag)) {
      // Drop script/style/iframe/svg/object/embed trees completely
      if (
        tag === "script" ||
        tag === "style" ||
        tag === "iframe" ||
        tag === "object" ||
        tag === "embed" ||
        tag === "svg" ||
        tag === "math" ||
        tag === "link" ||
        tag === "meta"
      ) {
        node.removeChild(el);
        continue;
      }
      // For unknown non-executable wrapper tags, unwrap text/children safely
      sanitizeNode(el);
      while (el.firstChild) {
        node.insertBefore(el.firstChild, el);
      }
      node.removeChild(el);
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();

      if (name.startsWith("on") || !ALLOWED_ATTRS.has(name)) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === "src") {
        if (tag !== "img" || !SAFE_IMG_SRC.test(val)) {
          el.removeAttribute(attr.name);
        }
        continue;
      }

      if (name === "style" && UNSAFE_STYLE.test(val)) {
        el.removeAttribute(attr.name);
      }
    }

    sanitizeNode(el);
  }
}

export function sanitizeReceiptHtml(rawHtml: string): string {
  if (!rawHtml) return "";

  // SSR fallback: strip executable tags & event handlers defensively
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return rawHtml
      .replace(/<(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/javascript:/gi, "");
  }

  const doc = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const container = doc.body.firstElementChild;
  if (!container) return "";
  sanitizeNode(container);
  return container.innerHTML;
}
