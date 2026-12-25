"use client";

import {
  Badge,
  Button,
  ErrorStateBanner,
  FilterPanel,
  FilterSearchRow,
  FilterSegmentedTabs,
  FilterSummaryBar,
  PageHeader,
  notify,
} from "@selfx/ui";
import { formatInr } from "@selfx/types";
import { useEffect, useState, type FormEvent } from "react";
import { api, extractApiError, type ApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";
import { 
  Boxes, 
  Globe2, 
  UploadCloud, 
  Search, 
  Plus, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  ExternalLink, 
  Download,
  Key,
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  LayoutGrid,
  Link2,
  Plug,
  Save,
  Wifi,
  Copy,
  Check,
  Eye,
  EyeOff,
  ShieldCheck,
  Layers,
  Sliders,
  Database,
  Radio,
  FileCode,
  Info,
  Clock,
  CheckCheck,
  Barcode,
  Image as ImageIcon,
  Zap,
  Activity,
  Server,
  Filter,
  CheckCheck as CheckDouble,
  Play,
  Send
} from "lucide-react";
import {
  Gs1Logo,
  OpenFoodFactsLogo,
  OpenBeautyFactsLogo,
  OpenPetFoodFactsLogo,
  OpenProductsFactsLogo,
  WikidataLogo,
  UpcItemDbLogo,
  BarcodeLookupLogo
} from "../../lib/brand-logos";

type Product = {
  id: string;
  name: string;
  status: string;
  quality_score: number;
  reference_mrp_paise: number | null;
  category_id?: string | null;
  brand_id?: string | null;
  tax_class_id?: string | null;
  description?: string | null;
  image_url?: string | null;
  barcodes: { value: string }[];
  category?: { id?: string; name: string } | null;
  brand?: { id?: string; name: string } | null;
  tax_class?: { id?: string; name: string; hsn?: string; gst_bps?: number } | null;
};

function generateValidEan13(): string {
  // GS1 restricted-circulation prefix 25-29 for internal barcodes (never mint fake 890 GS1 India manufacturer codes)
  const prefixes = ["25", "26", "27", "28", "29"];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)] ?? "25";
  let body = prefix;
  for (let i = 0; i < 10; i++) {
    body += String(Math.floor(Math.random() * 10));
  }
  let sum = 0;
  let factor = 3;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * factor;
    factor = factor === 3 ? 1 : 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return body + String(check);
}

function parseCsvText(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]);
  const rows: Record<string, string>[] = [];
  for (let idx = 1; idx < lines.length; idx++) {
    const cells = splitRow(lines[idx]);
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = cells[i] ?? "";
    });
    rows.push(rowObj);
  }
  return { headers, rows };
}

async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const entries: Record<string, Uint8Array> = {};

  const extractEntry = async (
    fileName: string,
    compression: number,
    compData: Uint8Array,
  ): Promise<void> => {
    if (fileName !== "xl/sharedStrings.xml" && fileName !== "xl/worksheets/sheet1.xml") {
      return;
    }
    if (compression === 0) {
      entries[fileName] = compData;
    } else if (compression === 8 && typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      void writer.write(compData as BufferSource);
      void writer.close();
      const decompressed = await new Response(ds.readable).arrayBuffer();
      entries[fileName] = new Uint8Array(decompressed);
    }
  };

  // Parse ZIP End-of-Central-Directory (EOCD) + Central Directory first so XLSX files using
  // general-purpose bit 3 data descriptors (local compSize = 0) extract reliably.
  let eocdOffset = -1;
  const minEocd = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    let pos = cdOffset;

    while (pos + 46 <= cdEnd) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const compression = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localHeaderOffset = view.getUint32(pos + 42, true);
      const fileName = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

      if (
        (fileName === "xl/sharedStrings.xml" || fileName === "xl/worksheets/sheet1.xml") &&
        localHeaderOffset + 30 <= bytes.length &&
        view.getUint32(localHeaderOffset, true) === 0x04034b50
      ) {
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        if (dataStart + compSize <= bytes.length) {
          await extractEntry(fileName, compression, bytes.subarray(dataStart, dataStart + compSize));
        }
      }

      pos += 46 + nameLen + extraLen + commentLen;
    }
  } else {
    let offset = 0;
    while (offset + 30 <= bytes.length) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) break;
      const compression = view.getUint16(offset + 8, true);
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameBytes = bytes.subarray(offset + 30, offset + 30 + nameLen);
      const fileName = new TextDecoder().decode(nameBytes);
      const dataStart = offset + 30 + nameLen + extraLen;
      const compData = bytes.subarray(dataStart, dataStart + compSize);
      await extractEntry(fileName, compression, compData);
      offset = dataStart + compSize;
    }
  }

  const decoder = new TextDecoder();
  const sharedStrings: string[] = [];
  if (entries["xl/sharedStrings.xml"]) {
    const sstXml = decoder.decode(entries["xl/sharedStrings.xml"]);
    const doc = new DOMParser().parseFromString(sstXml, "application/xml");
    const siNodes = Array.from(doc.getElementsByTagName("si"));
    siNodes.forEach((si) => {
      const tNodes = Array.from(si.getElementsByTagName("t"));
      sharedStrings.push(tNodes.map((t) => t.textContent || "").join(""));
    });
  }

  if (!entries["xl/worksheets/sheet1.xml"]) {
    throw new Error("Could not locate worksheet in XLSX file.");
  }

  const sheetXml = decoder.decode(entries["xl/worksheets/sheet1.xml"]);
  const sheetDoc = new DOMParser().parseFromString(sheetXml, "application/xml");
  const rowNodes = Array.from(sheetDoc.getElementsByTagName("row"));
  const matrix: string[][] = [];

  const colIndexFromRef = (ref: string): number => {
    const letters = ref.replace(/[0-9]/g, "");
    let col = 0;
    for (let i = 0; i < letters.length; i++) {
      col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return Math.max(0, col - 1);
  };

  rowNodes.forEach((rNode) => {
    const cNodes = Array.from(rNode.getElementsByTagName("c"));
    const rowVals: string[] = [];
    cNodes.forEach((cNode, idx) => {
      const ref = cNode.getAttribute("r") || "";
      const colIdx = ref ? colIndexFromRef(ref) : idx;
      const type = cNode.getAttribute("t");
      const vNode = cNode.getElementsByTagName("v")[0];
      const isNode = cNode.getElementsByTagName("is")[0];
      let val = vNode?.textContent || "";
      if (type === "s") {
        val = sharedStrings[Number(val)] ?? val;
      } else if (type === "inlineStr" && isNode) {
        val = isNode.textContent || "";
      }
      rowVals[colIdx] = val.trim();
    });
    if (rowVals.some((v) => v && v.length > 0)) {
      matrix.push(rowVals);
    }
  });

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h, i) => h || `column_${i + 1}`);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = matrix[r][i] ?? "";
    });
    rows.push(rowObj);
  }
  return { headers, rows };
}

async function parseImportFile(file: File): Promise<{ headers: string[]; rows: Record<string, string>[]; format: "csv" | "xlsx" | "json" }> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "csv";
  if (ext === "json") {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const arr: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.products)
        ? parsed.products
        : Array.isArray(parsed?.items)
          ? parsed.items
          : Array.isArray(parsed?.data)
            ? parsed.data
            : [];
    const headers = arr.length > 0 ? Object.keys(arr[0]) : [];
    const rows = arr.map((item) => {
      const r: Record<string, string> = {};
      headers.forEach((h) => {
        const val = item?.[h];
        r[h] = val === null || val === undefined ? "" : String(val);
      });
      return r;
    });
    return { headers, rows, format: "json" };
  }
  if (ext === "xlsx") {
    const buf = await file.arrayBuffer();
    const res = await parseXlsxBuffer(buf);
    return { ...res, format: "xlsx" };
  }
  const text = await file.text();
  const res = parseCsvText(text);
  return { ...res, format: "csv" };
}

type Option = { id: string; name: string };

type CatalogSource = {
  id: string;
  provider: string;
  is_enabled: boolean;
  licence_note: string | null;
  config: Record<string, any> | null;
  last_pulled_at: string | null;
  last_error?: string | null;
  has_api_key?: boolean;
  created_at: string;
};

interface ProviderMeta {
  name: string;
  category: string;
  accentBorder: string;
  accentBg: string;
  accentColor: string;
  description: string;
  docsUrl: string;
  logo: React.ComponentType<{ className?: string }>;
  defaultLicense: string;
  sampleEndpoint: string;
  sampleApiKey: string;
  sampleUserAgent: string;
  coverage: string;
  dataType: string;
  resolutionTime: string;
}

const PROVIDER_METADATA: Record<string, ProviderMeta> = {
  gs1: {
    name: "GS1 Global Registry",
    category: "Official GTIN Authority",
    accentBorder: "border-orange-500",
    accentBg: "bg-orange-500/10",
    accentColor: "#F26334",
    description: "Authoritative GS1 Data Hub and Verified by GS1 (GEPIR) API for authenticated manufacturer GTIN-13/EAN barcodes, brand ownership, and packaging specifications.",
    docsUrl: "https://www.gs1.org/services/verified-by-gs1",
    logo: Gs1Logo,
    defaultLicense: "GS1 Official Standards License v3.1",
    sampleEndpoint: "https://api.gs1.org/v1",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-MasterCatalog/2.0",
    coverage: "Global GTIN-13, EAN, UPC, and Manufacturer Prefix Authority",
    dataType: "Certified Manufacturer Master Data",
    resolutionTime: "32ms SLA",
  },
  open_food_facts: {
    name: "Open Food Facts",
    category: "Groceries & FMCG",
    accentBorder: "border-orange-600",
    accentBg: "bg-orange-600/10",
    accentColor: "#EA580C",
    description: "World's largest collaborative database of food products, ingredients, Nutri-Score, Eco-Score, packaging weights, and consumer FMCG barcodes.",
    docsUrl: "https://world.openfoodfacts.org/data",
    logo: OpenFoodFactsLogo,
    defaultLicense: "Open Database License (ODbL) v1.0",
    sampleEndpoint: "https://world.openfoodfacts.org/api/v2",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-RetailIngest/2.4",
    coverage: "3,200,000+ Food, Beverage, & Packaged FMCG Records",
    dataType: "Nutrition, Allergens, Ingredients & Pack Sizes",
    resolutionTime: "64ms Avg",
  },
  open_beauty_facts: {
    name: "Open Beauty Facts",
    category: "Cosmetics & Personal Care",
    accentBorder: "border-purple-500",
    accentBg: "bg-purple-500/10",
    accentColor: "#8B5CF6",
    description: "Global open database for cosmetics, skincare, haircare, perfumes, and hygiene products with INCI ingredient classification and GTIN barcodes.",
    docsUrl: "https://world.openbeautyfacts.org",
    logo: OpenBeautyFactsLogo,
    defaultLicense: "Open Database License (ODbL) v1.0",
    sampleEndpoint: "https://world.openbeautyfacts.org/api/v2",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-BeautyCatalog/1.0",
    coverage: "250,000+ Skincare, Cosmetics, & Hygiene GTINs",
    dataType: "INCI Ingredients, Allergens, & Formula Specs",
    resolutionTime: "75ms Avg",
  },
  open_pet_food_facts: {
    name: "Open Pet Food Facts",
    category: "Pet Supplies & Nutrition",
    accentBorder: "border-emerald-500",
    accentBg: "bg-emerald-500/10",
    accentColor: "#10B981",
    description: "Database for dog, cat, bird, and pet foods with verified brand GTINs, veterinary nutrition, feeding guidelines, and packaging sizes.",
    docsUrl: "https://world.openpetfoodfacts.org",
    logo: OpenPetFoodFactsLogo,
    defaultLicense: "Open Database License (ODbL) v1.0",
    sampleEndpoint: "https://world.openpetfoodfacts.org/api/v2",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-PetCatalog/1.0",
    coverage: "80,000+ Pet Food and Nutrition Records",
    dataType: "Pet Food Ingredients, Weight, & Calorie Content",
    resolutionTime: "70ms Avg",
  },
  open_products_facts: {
    name: "Open Products Facts",
    category: "General Merchandise",
    accentBorder: "border-blue-500",
    accentBg: "bg-blue-500/10",
    accentColor: "#3B82F6",
    description: "Open product catalog covering electronics, stationery, home appliances, cookware, hardware, and general retail merchandise.",
    docsUrl: "https://world.openproductsfacts.org",
    logo: OpenProductsFactsLogo,
    defaultLicense: "Open Database License (ODbL) v1.0",
    sampleEndpoint: "https://world.openproductsfacts.org/api/v2",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-GeneralMerch/1.0",
    coverage: "500,000+ Household & Electronics GTINs",
    dataType: "Model Numbers, Technical Specs & Brand Ownership",
    resolutionTime: "85ms Avg",
  },
  wikidata: {
    name: "Wikidata Product Catalog",
    category: "Knowledge Base & Taxonomy",
    accentBorder: "border-slate-500",
    accentBg: "bg-slate-500/10",
    accentColor: "#64748B",
    description: "Structured Wikimedia knowledge graph linking retail parent companies, manufacturer IDs, brand hierarchies, and verified GTIN-13/EAN codes.",
    docsUrl: "https://www.wikidata.org",
    logo: WikidataLogo,
    defaultLicense: "Creative Commons CC0 1.0 Universal",
    sampleEndpoint: "https://query.wikidata.org/sparql",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-TaxonomyGraph/2.0",
    coverage: "Global Entity, Brand, & Manufacturer Knowledge Graph",
    dataType: "Parent Brands, Holding Companies & Brand Hierarchies",
    resolutionTime: "110ms SPARQL",
  },
  upcitemdb: {
    name: "UPCitemdb API",
    category: "Consumer Goods & Barcodes",
    accentBorder: "border-indigo-600",
    accentBg: "bg-indigo-600/10",
    accentColor: "#4F46E5",
    description: "High-coverage commercial UPC/EAN search engine spanning millions of retail consumer packaged goods with images, manufacturer descriptions, and reference prices.",
    docsUrl: "https://www.upcitemdb.com/api/explorer",
    logo: UpcItemDbLogo,
    defaultLicense: "UPCitemdb Commercial Enterprise License",
    sampleEndpoint: "https://api.upcitemdb.com/prod/trial",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-EnterprisePOS/1.0",
    coverage: "400,000,000+ Barcodes & Verified Product Photos",
    dataType: "Commercial Retail Barcodes, High-Res Photos, & Descriptions",
    resolutionTime: "24ms High-Speed",
  },
  paid_barcode: {
    name: "Enterprise Barcode Gateway",
    category: "Premium Commercial",
    accentBorder: "border-cyan-600",
    accentBg: "bg-cyan-600/10",
    accentColor: "#0891B2",
    description: "Ultra-fast direct REST barcode lookup gateway for high-throughput retail store chains with sub-20ms latency and high-resolution packaging photography.",
    docsUrl: "https://barcodelookup.com/api",
    logo: BarcodeLookupLogo,
    defaultLicense: "Direct Commercial Enterprise Gateway Agreement",
    sampleEndpoint: "https://api.barcodelookup.com/v3",
    sampleApiKey: "",
    sampleUserAgent: "SelfX-RetailEdge/3.0",
    coverage: "Sub-20ms POS Edge Barcode & EAN-13 Verification",
    dataType: "Verified Retail Packaging, Multi-pack Specs, & MRP",
    resolutionTime: "18ms Ultra-Fast",
  },
};

function getErrorMessage(err: unknown, fallback: string): string {
  const apiErr = err as ApiError;
  return apiErr?.error?.message ?? (err as any)?.message ?? fallback;
}

export default function CatalogPage() {
  const [activeTab, setActiveTab] = useState<"products" | "integrations" | "bulk">("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [sources, setSources] = useState<CatalogSource[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [brands, setBrands] = useState<Option[]>([]);
  const [taxes, setTaxes] = useState<Option[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  
  const [showAddModal, setShowAddModal] = useState(false);
  const [newGtinValue, setNewGtinValue] = useState("");
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [pullingProvider, setPullingProvider] = useState<string | null>(null);

  // Bulk Upload states (CSV, XLSX, JSON + Raw Paste)
  const [csv, setCsv] = useState("name,gtin,mrp_paise,category,brand,hsn,gst_rate\nParle-G Gold 250g,8901719101018,3000,Packaged Foods,Parle,1905,12\n");
  const [importMode, setImportMode] = useState<"file" | "paste">("file");
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRecords, setParsedRecords] = useState<Record<string, string>[]>([]);
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({
    name: "name",
    gtin: "gtin",
    mrp: "mrp_paise",
    category: "category",
    brand: "brand",
    hsn: "hsn",
    gst_rate: "gst_rate",
    description: "description",
  });
  const [autoPublishBulk, setAutoPublishBulk] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importReport, setImportReport] = useState<{
    imported: number;
    skipped: number;
    errors: { line: number; message: string; row?: Record<string, any> }[];
  } | null>(null);

  async function loadData() {
    setLoading(true);
    setLoadError(null);
    try {
      const [prodRes, srcRes, catRes, brnRes, taxRes] = await Promise.all([
        api<{ data: Product[] }>("/api/v1/platform/catalog/products"),
        api<{ data: CatalogSource[] }>("/api/v1/platform/catalog/sources"),
        api<{ data: Option[] }>("/api/v1/platform/catalog/categories"),
        api<{ data: Option[] }>("/api/v1/platform/catalog/brands"),
        api<{ data: Option[] }>("/api/v1/platform/catalog/tax-classes"),
      ]);
      setProducts(prodRes.data || []);
      setSources(srcRes.data || []);
      setCategories(catRes.data || []);
      setBrands(brnRes.data || []);
      setTaxes(taxRes.data || []);
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load master catalog data."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function updateSource(source: CatalogSource, enabled: boolean, licence?: string, config?: Record<string, any>) {
    try {
      const payload: Record<string, any> = {
        enabled,
        licence_note: licence ?? (source.licence_note || PROVIDER_METADATA[source.provider]?.defaultLicense || "Standard License"),
      };
      if (config !== undefined) {
        payload.config = config;
      }
      
      await api(`/api/v1/platform/catalog/sources/${source.provider}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      notify.success(`Updated ${PROVIDER_METADATA[source.provider]?.name || source.provider} master catalog settings successfully.`);
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to update catalog source provider."));
    }
  }

  async function pullSource(provider: string) {
    setPullingProvider(provider);
    try {
      const res = await api<{ data?: { status?: string; last_error?: string | null } }>(`/api/v1/platform/catalog/sources/${provider}/pull`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      });
      if (res?.data?.last_error) {
        notify.warning(res.data.last_error);
      } else {
        notify.success(`Pull queued for ${PROVIDER_METADATA[provider]?.name || provider}. New rows stay drafts until you publish them.`);
      }
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Ingestion sync failed. Check provider credentials and endpoint connectivity."));
    } finally {
      setPullingProvider(null);
    }
  }

  async function createProduct(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const gtinVal = String(fd.get("gtin") || "").trim();
    const publishImmediately = fd.get("publish") === "on";
    
    try {
      await api("/api/v1/platform/catalog/products", {
        method: "POST",
        body: JSON.stringify({
          name: fd.get("name"),
          gtin: gtinVal || undefined,
          category_id: fd.get("category_id") || null,
          brand_id: fd.get("brand_id") || null,
          tax_class_id: fd.get("tax_class_id") || null,
          description: fd.get("description") || null,
          reference_mrp_paise: fd.get("mrp") ? Math.round(Number(fd.get("mrp")) * 100) : null,
          barcodes: gtinVal ? [{ type: "ean13", value: gtinVal }] : undefined,
          publish: publishImmediately,
        }),
      });
      setShowAddModal(false);
      setNewGtinValue("");
      notify.success(publishImmediately ? "Created and published master catalog product." : "Created master catalog product draft successfully.");
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to create master product."));
    }
  }

  async function saveEditedProduct(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingProduct) return;
    const fd = new FormData(e.currentTarget);
    const gtinVal = String(fd.get("gtin") || "").trim();
    try {
      await api(`/api/v1/platform/catalog/products/${editingProduct.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: fd.get("name"),
          gtin: gtinVal || undefined,
          category_id: fd.get("category_id") || null,
          brand_id: fd.get("brand_id") || null,
          tax_class_id: fd.get("tax_class_id") || null,
          description: fd.get("description") || null,
          reference_mrp_paise: fd.get("mrp") ? Math.round(Number(fd.get("mrp")) * 100) : null,
          publish: fd.get("publish") === "on",
        }),
      });
      setEditingProduct(null);
      notify.success("Updated master catalog product successfully.");
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to update master product."));
    }
  }

  async function publishProduct(id: string) {
    try {
      await api(`/api/v1/platform/catalog/products/${id}/publish`, {
        method: "POST",
        body: JSON.stringify({ auto_assign_defaults: true }),
      });
      notify.success("Product published to global master catalog.");
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to publish product."));
    }
  }

  async function bulkPublishDrafts() {
    try {
      const res = await api<{ data: { published_count?: number; published?: number } }>("/api/v1/platform/catalog/products/bulk-publish", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const count = res.data?.published_count ?? res.data?.published ?? 0;
      notify.success(`Published ${count} draft products to the Global Master Catalog.`);
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to bulk publish draft products."));
    }
  }

  async function rollbackProduct(id: string) {
    try {
      await api(`/api/v1/platform/catalog/products/${id}/rollback`, { method: "POST" });
      notify.success("Product rolled back to draft status.");
      await loadData();
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Failed to rollback product."));
    }
  }

  async function handleFileSelect(file: File | null) {
    if (!file) return;
    setImportReport(null);
    try {
      const { headers, rows } = await parseImportFile(file);
      setUploadedFileName(file.name);
      setParsedHeaders(headers);
      setParsedRecords(rows);

      const autoDetect = (candidates: string[]) =>
        headers.find((h) => candidates.includes(h.toLowerCase().replace(/[^a-z0-9]/g, ""))) || "";

      setFieldMap({
        name: autoDetect(["name", "productname", "title", "itemname", "product"]) || headers[0] || "",
        gtin: autoDetect(["gtin", "barcode", "ean", "ean13", "upc", "sku", "code"]),
        mrp: autoDetect(["mrppaise", "mrp", "price", "sellingprice", "rate", "referenceprice"]),
        category: autoDetect(["category", "categoryname", "department", "group"]),
        brand: autoDetect(["brand", "brandname", "manufacturer", "company"]),
        hsn: autoDetect(["hsn", "hsncode", "sac"]),
        gst_rate: autoDetect(["gstrate", "gst", "taxrate", "tax"]),
        description: autoDetect(["description", "desc", "details", "specifications"]),
      });
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Could not parse uploaded file. Supported formats: CSV, XLSX, JSON."));
    }
  }

  function buildMappedRows(): Record<string, any>[] {
    if (importMode === "file") {
      if (!uploadedFileName || parsedRecords.length === 0) {
        return [];
      }
    }
    const sourceRecords =
      importMode === "file"
        ? parsedRecords
        : parseCsvText(csv).rows;

    return sourceRecords.map((rec) => {
      if (importMode === "paste") {
        return rec;
      }
      const rawMrp = fieldMap.mrp ? rec[fieldMap.mrp] : "";
      const mrpNum = Number(String(rawMrp || "").replace(/[^0-9.]/g, ""));
      const isPaiseColumn = (fieldMap.mrp || "").toLowerCase().includes("paise");
      return {
        name: fieldMap.name ? rec[fieldMap.name] : "",
        gtin: fieldMap.gtin ? rec[fieldMap.gtin] : "",
        mrp_paise: !Number.isNaN(mrpNum) && mrpNum > 0
          ? (isPaiseColumn ? Math.round(mrpNum) : Math.round(mrpNum * 100))
          : null,
        category: fieldMap.category ? rec[fieldMap.category] : "",
        brand: fieldMap.brand ? rec[fieldMap.brand] : "",
        hsn: fieldMap.hsn ? rec[fieldMap.hsn] : "",
        gst_rate: fieldMap.gst_rate ? rec[fieldMap.gst_rate] : "",
        description: fieldMap.description ? rec[fieldMap.description] : "",
      };
    });
  }

  async function runImport(commit: boolean) {
    if (importMode === "file" && (!uploadedFileName || parsedRecords.length === 0)) {
      notify.error("Select a CSV, XLSX, or JSON file before running a dry-run or commit.");
      return;
    }
    if (importMode === "paste" && !csv.trim()) {
      notify.error("Paste CSV rows before running an import.");
      return;
    }
    setImporting(true);
    setImportReport(null);
    try {
      const mappedRows = buildMappedRows();
      const payload =
        importMode === "file"
          ? { rows: mappedRows, commit, auto_publish: autoPublishBulk }
          : { csv_content: csv, commit, auto_publish: autoPublishBulk };

      const res = await api<{
        data: {
          imported: number;
          skipped: number;
          errors: { line: number; message: string; row?: Record<string, any> }[];
        };
      }>("/api/v1/platform/catalog/imports", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setImportReport(res.data);
      if (commit) {
        notify.success(
          `Successfully committed ${res.data.imported} products into the Global Master Catalog (${res.data.skipped || 0} skipped).`,
        );
        await loadData();
      } else {
        notify.info(
          `Dry-run validation complete: ${res.data.imported} valid records ready, ${res.data.errors?.length || 0} rows flagged.`,
        );
      }
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, "Bulk import failed. Please check format."));
    } finally {
      setImporting(false);
    }
  }

  function downloadSampleCsv() {
    const sample =
      "name,gtin,mrp_paise,category,brand,hsn,gst_rate,description\n" +
      "Parle-G Gold Biscuit 250g,8901719101018,3000,Packaged Foods,Parle,1905,12,Classic glucose biscuits\n" +
      "Amul Taaza Toned Milk 1L,8901262010023,7200,Dairy & Beverages,Amul,0401,5,UHT treated toned milk\n";
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "global_catalog_sample.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function downloadFailedReport() {
    if (!importReport?.errors?.length) return;
    const lines = [
      "line,error_message,name,gtin",
      ...importReport.errors.map((err) => {
        const name = String(err.row?.name || "").replace(/"/g, '""');
        const gtin = String(err.row?.gtin || err.row?.barcode || "");
        const msg = String(err.message || "").replace(/"/g, '""');
        return `${err.line},"${msg}","${name}","${gtin}"`;
      }),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "catalog_import_failed_rows.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  const filteredProducts = products.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.barcodes?.some((b) => b.value.includes(search));
    const matchesStatus = statusFilter === "all" || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const activeSourcesCount = sources.filter((s) => s.is_enabled).length;
  const activeSourceDetail = selectedProvider ? sources.find((s) => s.provider === selectedProvider) : null;
  const draftCount = products.filter((p) => p.status === "draft").length;

  return (
    <>
      <div className="mb-6">
        <AdminPageHeader
          icon={Boxes}
          iconClass="bg-amber-600 text-white"
          title="Master catalog & ingestion"
          subtitle="Centralized master repository connecting GS1 registries, open FMCG datasets, and barcode gateways."
          pills={
            <>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
                {products.length} products
              </span>
              <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
                {sources.length} sources
              </span>
              {draftCount > 0 ? (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
                  {draftCount} drafts
                </span>
              ) : null}
            </>
          }
          actions={
            <>
              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
              {activeTab === "products" && draftCount > 0 && (
                <button
                  type="button"
                  onClick={() => void bulkPublishDrafts()}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-[13px] font-semibold text-emerald-700 transition hover:bg-emerald-100"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Publish drafts ({draftCount})
                </button>
              )}
              {activeTab === "products" && (
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink shadow-sm transition hover:opacity-95"
                >
                  <Plus className="h-4 w-4" /> Add master product
                </button>
              )}
            </>
          }
        />
      </div>

      {/* Main Tabs */}
      <div className="mb-6 grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded-2xl border border-slate-200 bg-slate-50/90 p-1.5">
        <button
          onClick={() => { setActiveTab("products"); setSelectedProvider(null); }}
          className={`flex cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-[13px] rounded-xl transition-all ${
            activeTab === "products"
              ? "bg-white text-accent font-semibold shadow-2xs border border-slate-200/80"
              : "text-slate-600 font-medium hover:text-slate-900"
          }`}
        >
          <Boxes className="h-4 w-4" />
          <span>Master catalog</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            activeTab === "products" ? "bg-accent-soft text-accent" : "bg-slate-200/70 text-slate-600"
          }`}>
            {products.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab("integrations")}
          className={`flex cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-[13px] rounded-xl transition-all ${
            activeTab === "integrations"
              ? "bg-white text-accent font-semibold shadow-2xs border border-slate-200/80"
              : "text-slate-600 font-medium hover:text-slate-900"
          }`}
        >
          <Globe2 className="h-4 w-4" />
          <span>Catalog data sources</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            activeTab === "integrations" ? "bg-accent-soft text-accent" : "bg-slate-200/70 text-slate-600"
          }`}>
            {sources.length}
          </span>
        </button>

        <button
          onClick={() => { setActiveTab("bulk"); setSelectedProvider(null); }}
          className={`flex cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-[13px] rounded-xl transition-all ${
            activeTab === "bulk"
              ? "bg-white text-accent font-semibold shadow-2xs border border-slate-200/80"
              : "text-slate-600 font-medium hover:text-slate-900"
          }`}
        >
          <UploadCloud className="h-4 w-4" />
          <span>Bulk CSV / Excel / JSON ingest</span>
        </button>
      </div>

      {loadError && (
        <div className="mb-6">
          <ErrorStateBanner
            title="Could not load master catalog"
            message={loadError.message}
            code={loadError.code}
            requestId={loadError.requestId}
            onRetry={() => void loadData()}
            retrying={loading}
          />
        </div>
      )}

      {/* TAB 1: MASTER PRODUCTS LIST */}
      {activeTab === "products" && (
        <div className="space-y-4">
          <FilterPanel>
            <FilterSummaryBar
              contextPill={<span>Master Products</span>}
              metrics={[{ value: filteredProducts.length, label: "shown" }]}
              hasActiveFilters={Boolean(search.trim() || statusFilter !== "all")}
              onReset={() => {
                setSearch("");
                setStatusFilter("all");
              }}
            />
            <FilterSearchRow
              value={search}
              onChange={setSearch}
              placeholder="Search master GTIN, name, or brand..."
            />
            <FilterSegmentedTabs
              value={statusFilter}
              onChange={setStatusFilter}
              tabs={[
                { id: "all", label: "All Statuses" },
                { id: "published", label: "Published" },
                { id: "draft", label: "Draft Review" },
              ]}
            />
          </FilterPanel>

          <div className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11.5px] uppercase tracking-wider text-slate-500 font-semibold">
                    <th className="py-3.5 px-5">Master Product</th>
                    <th className="py-3.5 px-5">GTIN / EAN-13</th>
                    <th className="py-3.5 px-5">Category</th>
                    <th className="py-3.5 px-5">Brand</th>
                    <th className="py-3.5 px-5 text-center">Quality</th>
                    <th className="py-3.5 px-5 text-right">Ref MRP</th>
                    <th className="py-3.5 px-5 text-center">Status</th>
                    <th className="py-3.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[13px] text-slate-500">
                        No products found in Master Catalog matching query.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-5 font-semibold text-slate-900">{p.name}</td>
                        <td className="py-3.5 px-5 font-mono text-slate-600">
                          {p.barcodes?.length > 0 ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-slate-50 text-[12px] font-mono border border-slate-200 text-slate-800">
                              <Barcode className="h-3.5 w-3.5 text-accent" /> {p.barcodes[0].value}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-slate-600">{p.category?.name || "—"}</td>
                        <td className="py-3.5 px-5 text-slate-600">{p.brand?.name || "—"}</td>
                        <td className="py-3.5 px-5 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[11.5px] font-semibold ${
                            p.quality_score >= 80 ? "bg-emerald-50 text-emerald-700" :
                            p.quality_score >= 50 ? "bg-amber-50 text-amber-700" :
                            "bg-rose-50 text-rose-700"
                          }`}>
                            {p.quality_score}%
                          </span>
                        </td>
                        <td className="py-3.5 px-5 text-right font-medium text-slate-900">
                          {p.reference_mrp_paise ? formatInr(p.reference_mrp_paise) : "—"}
                        </td>
                        <td className="py-3.5 px-5 text-center">
                          <Badge tone={p.status === "published" ? "ok" : "warn"}>
                            {p.status}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-5 text-right space-x-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setEditingProduct(p)}
                            className="text-[12px] h-8 px-2.5"
                          >
                            Edit
                          </Button>
                          {p.status === "draft" ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void publishProduct(p.id)}
                              className="text-[12px] h-8 px-2.5"
                            >
                              Publish
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void rollbackProduct(p.id)}
                              className="text-[12px] h-8 px-2.5 text-slate-500"
                            >
                              Rollback
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CATALOG DATA SOURCES */}
      {activeTab === "integrations" && (
        <>
          {/* VIEW A: OVERVIEW GRID */}
          {!selectedProvider && (
            <div className="space-y-6">
              {/* Header Banner */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent shrink-0">
                    <Database className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-[16px] font-semibold text-slate-900">Global master catalog data sources</h3>
                    <p className="text-[13px] text-slate-500 mt-1 max-w-2xl">
                      Connect authoritative GS1 registries, open FMCG datasets, and enterprise barcode gateways to sync and map products into the master catalog.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold border ${
                      activeSourcesCount > 0
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${activeSourcesCount > 0 ? "bg-emerald-500" : "bg-slate-400"}`} />
                    {activeSourcesCount} of {sources.length} Connected
                  </span>
                </div>
              </div>

              {/* Clean White Provider Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {sources.map((source) => {
                  const meta = PROVIDER_METADATA[source.provider] || {
                    name: source.provider,
                    category: "External Catalog",
                    accentBorder: "border-slate-200",
                    accentBg: "bg-slate-50",
                    accentColor: "#64748B",
                    description: "External product barcode and catalog source.",
                    docsUrl: "https://google.com",
                    logo: Globe2,
                    defaultLicense: "Standard",
                    sampleEndpoint: "",
                    sampleApiKey: "",
                    sampleUserAgent: "",
                    coverage: "Retail Barcode Sync",
                    dataType: "Product Metadata",
                    resolutionTime: "50ms",
                  };
                  const Logo = meta.logo;

                  return (
                    <div
                      key={source.id}
                      className="group rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs transition-all hover:border-accent/40 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-50 p-2 shrink-0 border border-slate-200/80">
                              <Logo className="h-7 w-7" />
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-semibold text-slate-900 text-[15px] truncate">
                                {meta.name}
                              </h4>
                              <span className="text-[12px] font-medium text-slate-500 block truncate">
                                {meta.category}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold border ${
                              source.is_enabled
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-100 text-slate-600"
                            }`}
                          >
                            {source.is_enabled ? "Active" : "Disabled"}
                          </span>
                        </div>

                        <p className="mt-3.5 text-[13px] leading-relaxed text-slate-500 line-clamp-3">
                          {meta.description}
                        </p>

                        <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px] text-slate-600 font-medium">
                          <span className="bg-slate-50 px-2.5 py-0.5 rounded-lg border border-slate-200/80">
                            {meta.dataType}
                          </span>
                          <span className="bg-emerald-50/70 text-emerald-700 px-2.5 py-0.5 rounded-lg border border-emerald-200/60 font-mono">
                            {meta.resolutionTime}
                          </span>
                        </div>
                      </div>

                      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3.5">
                        <span className="text-[12px] text-slate-500">
                          {source.last_pulled_at
                            ? `Synced ${new Date(source.last_pulled_at).toLocaleDateString("en-IN")}`
                            : "No sync yet"}
                        </span>

                        <button
                          onClick={() => setSelectedProvider(source.provider)}
                          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline transition-colors"
                        >
                          Configure integration <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* VIEW B: PRODUCTION-GRADE CATALOG INGESTION DETAIL VIEW */}
          {selectedProvider && activeSourceDetail && (
            <CatalogIntegrationDetailView
              source={activeSourceDetail}
              meta={PROVIDER_METADATA[activeSourceDetail.provider] || {
                name: activeSourceDetail.provider,
                category: "External Catalog",
                accentBorder: "border-slate-500",
                accentBg: "bg-slate-500/10",
                accentColor: "#64748B",
                description: "External product barcode and catalog source.",
                docsUrl: "https://google.com",
                logo: Globe2,
                defaultLicense: "Standard",
                sampleEndpoint: "",
                sampleApiKey: "",
                sampleUserAgent: "",
                coverage: "Global GTIN & Barcode Ingest",
                dataType: "Master Products",
                resolutionTime: "50ms",
              }}
              totalCatalogCount={products.length}
              draftCount={draftCount}
              isPulling={pullingProvider === activeSourceDetail.provider}
              onBack={() => setSelectedProvider(null)}
              onSave={(licence, config, enabled) => void updateSource(activeSourceDetail, enabled, licence, config)}
              onPull={() => void pullSource(activeSourceDetail.provider)}
            />
          )}
        </>
      )}

      {/* TAB 3: MULTI-FORMAT BULK CSV / EXCEL / JSON UPLOAD */}
      {activeTab === "bulk" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-line bg-surface p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">Global Master Product Bulk Import (CSV · XLSX · JSON)</h3>
                <p className="text-xs text-muted mt-0.5">
                  Upload a CSV, Excel (.xlsx), or JSON file, map columns to Global Catalog fields, preview records, validate duplicates/barcodes, and commit.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setImportMode("file")}
                    className={`px-3 py-1 rounded-md font-semibold ${importMode === "file" ? "bg-surface text-foreground shadow-2xs" : "text-muted"}`}
                  >
                    File Upload (.csv / .xlsx / .json)
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode("paste")}
                    className={`px-3 py-1 rounded-md font-semibold ${importMode === "paste" ? "bg-surface text-foreground shadow-2xs" : "text-muted"}`}
                  >
                    Paste Raw CSV
                  </button>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={downloadSampleCsv}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" /> Sample CSV
                </Button>
              </div>
            </div>

            {importMode === "file" ? (
              <div className="space-y-5">
                <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-surface-muted/40 hover:bg-surface-muted/70 transition-colors p-8 cursor-pointer text-center">
                  <UploadCloud className="h-8 w-8 text-primary mb-2" />
                  <span className="text-sm font-semibold text-foreground">
                    {uploadedFileName ? `Selected: ${uploadedFileName} (${parsedRecords.length} rows detected)` : "Click to select CSV, Excel (.xlsx), or JSON file"}
                  </span>
                  <span className="text-xs text-muted mt-1">
                    Automatic column header detection, GTIN/EAN-13 checksum validation, and category/brand resolution
                  </span>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    className="hidden"
                    onChange={(e) => void handleFileSelect(e.target.files?.[0] || null)}
                  />
                </label>

                {parsedHeaders.length > 0 && (
                  <div className="rounded-xl border border-line bg-surface-muted/30 p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                        Column Field Mapping ({parsedHeaders.length} columns detected)
                      </h4>
                      <span className="text-[11px] text-muted">
                        Map your file headers to Global Master Catalog attributes
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { key: "name", label: "Product Name *" },
                        { key: "gtin", label: "Barcode / GTIN (Auto if blank)" },
                        { key: "mrp", label: "MRP (₹ or Paise)" },
                        { key: "category", label: "Category Name" },
                        { key: "brand", label: "Brand Name" },
                        { key: "hsn", label: "HSN Code" },
                        { key: "gst_rate", label: "GST Rate (%)" },
                        { key: "description", label: "Description" },
                      ].map((field) => (
                        <div key={field.key}>
                          <label className="block text-[11px] font-medium text-muted mb-1">{field.label}</label>
                          <select
                            value={fieldMap[field.key] || ""}
                            onChange={(e) => setFieldMap((prev) => ({ ...prev, [field.key]: e.target.value }))}
                            className="h-8 w-full rounded-lg border border-line bg-surface px-2 text-xs"
                          >
                            <option value="">— Unmapped —</option>
                            {parsedHeaders.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>

                    {/* Preview Table */}
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-2">
                        Preview (First {Math.min(parsedRecords.length, 5)} of {parsedRecords.length} rows)
                      </div>
                      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-surface-muted/60 text-[10px] uppercase text-muted">
                            <tr>
                              <th className="py-2 px-3">#</th>
                              <th className="py-2 px-3">Name</th>
                              <th className="py-2 px-3">GTIN</th>
                              <th className="py-2 px-3">MRP</th>
                              <th className="py-2 px-3">Category</th>
                              <th className="py-2 px-3">Brand</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {buildMappedRows()
                              .slice(0, 5)
                              .map((row, idx) => (
                                <tr key={idx}>
                                  <td className="py-2 px-3 text-muted">{idx + 1}</td>
                                  <td className="py-2 px-3 font-medium">{row.name || "—"}</td>
                                  <td className="py-2 px-3 font-mono text-[11px]">{row.gtin || "Auto EAN-13"}</td>
                                  <td className="py-2 px-3">{row.mrp_paise ? formatInr(row.mrp_paise) : "—"}</td>
                                  <td className="py-2 px-3 text-muted">{row.category || "—"}</td>
                                  <td className="py-2 px-3 text-muted">{row.brand || "—"}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <div className="rounded-xl bg-surface-muted/60 p-4 border border-line text-xs space-y-1.5 mb-4">
                  <div className="flex items-center gap-2">
                    <FileCode className="h-4 w-4 text-primary" />
                    <span className="font-semibold text-foreground">Supported CSV Headers:</span>
                  </div>
                  <code className="text-primary font-mono block bg-surface px-3 py-1.5 rounded-lg border border-line">
                    name,gtin,mrp_paise,category,brand,hsn,gst_rate,description
                  </code>
                </div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                  Paste CSV Content or Edit Below
                </label>
                <textarea
                  value={csv}
                  onChange={(e) => setCsv(e.target.value)}
                  rows={8}
                  className="w-full font-mono text-xs rounded-xl border border-line bg-surface p-4 outline-none focus:border-primary shadow-inner"
                />
              </div>
            )}

            {importReport && (
              <div className="rounded-xl border border-line bg-surface-muted/40 p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-4">
                    <span className="font-semibold text-emerald-600">
                      Valid / Imported: {importReport.imported}
                    </span>
                    <span className="font-semibold text-amber-600">
                      Skipped (Duplicates): {importReport.skipped || 0}
                    </span>
                    <span className="font-semibold text-red-600">
                      Errors: {importReport.errors?.length || 0}
                    </span>
                  </div>
                  {importReport.errors?.length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={downloadFailedReport}
                      className="text-xs h-7"
                    >
                      <Download className="h-3 w-3 mr-1" /> Export Failed Rows CSV
                    </Button>
                  )}
                </div>
                {importReport.errors?.length > 0 && (
                  <div className="max-h-40 overflow-y-auto space-y-1 border-t border-line pt-2">
                    {importReport.errors.map((err, i) => (
                      <div key={i} className="text-[11px] text-red-600 font-mono">
                        Line {err.line}: {err.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-line pt-4">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPublishBulk}
                  onChange={(e) => setAutoPublishBulk(e.target.checked)}
                  className="rounded border-line"
                />
                Automatically publish imported products to Global Shared Catalog
              </label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={importing}
                  onClick={() => void runImport(false)}
                  className="text-xs"
                >
                  Dry Run (Validate)
                </Button>
                <Button
                  type="button"
                  disabled={importing}
                  onClick={() => void runImport(true)}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  {importing ? "Importing..." : "Commit Import"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE MASTER PRODUCT MODAL */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-line pb-4 mb-4">
              <div>
                <h2 className="text-base font-semibold">Create Master Catalog Product</h2>
                <p className="text-xs text-muted">Add a new verified product to central master inventory.</p>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-muted hover:text-foreground text-sm font-semibold p-1"
              >
                ✕
              </button>
            </div>
            <form onSubmit={createProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-muted">Product Name *</label>
                <input
                  name="name"
                  required
                  placeholder="e.g. Parle-G Gold Biscuit 250g"
                  className="mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-medium text-muted">Barcode (GTIN/EAN-13)</label>
                    <button
                      type="button"
                      onClick={() => setNewGtinValue(generateValidEan13())}
                      className="text-[11px] font-semibold text-primary hover:underline"
                    >
                      Generate EAN-13
                    </button>
                  </div>
                  <input
                    name="gtin"
                    value={newGtinValue}
                    onChange={(e) => setNewGtinValue(e.target.value)}
                    placeholder="Auto-generated if left blank"
                    className="font-mono mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted">Ref MRP (Rupees)</label>
                  <input
                    name="mrp"
                    type="number"
                    step="0.01"
                    placeholder="30.00"
                    className="num mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <SelectField name="category_id" label="Category" options={categories} />
                <SelectField name="brand_id" label="Brand" options={brands} />
                <SelectField name="tax_class_id" label="Tax Class" options={taxes} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted">Description / Specifications</label>
                <textarea
                  name="description"
                  rows={2}
                  placeholder="Detailed packaging, ingredients, or retail attributes..."
                  className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-primary"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <input type="checkbox" name="publish" defaultChecked className="rounded border-line" />
                Publish immediately to Store Shared Catalog
              </label>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
                <Button type="button" variant="secondary" onClick={() => setShowAddModal(false)} className="text-xs">
                  Cancel
                </Button>
                <Button type="submit" className="text-xs">Save Master Product</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT MASTER PRODUCT MODAL */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-line pb-4 mb-4">
              <div>
                <h2 className="text-base font-semibold">Edit Master Catalog Product</h2>
                <p className="text-xs text-muted">Update GTIN, classification, tax class, or reference MRP.</p>
              </div>
              <button
                onClick={() => setEditingProduct(null)}
                className="text-muted hover:text-foreground text-sm font-semibold p-1"
              >
                ✕
              </button>
            </div>
            <form onSubmit={saveEditedProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-muted">Product Name *</label>
                <input
                  name="name"
                  required
                  defaultValue={editingProduct.name}
                  className="mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-muted">Primary Barcode (GTIN/EAN-13)</label>
                  <input
                    name="gtin"
                    defaultValue={editingProduct.barcodes?.[0]?.value || ""}
                    className="font-mono mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted">Ref MRP (Rupees)</label>
                  <input
                    name="mrp"
                    type="number"
                    step="0.01"
                    defaultValue={editingProduct.reference_mrp_paise ? (editingProduct.reference_mrp_paise / 100).toFixed(2) : ""}
                    className="num mt-1 h-9 w-full rounded-xl border border-line px-3 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <SelectField name="category_id" label="Category" options={categories} defaultValue={editingProduct.category?.id} />
                <SelectField name="brand_id" label="Brand" options={brands} defaultValue={editingProduct.brand?.id} />
                <SelectField name="tax_class_id" label="Tax Class" options={taxes} defaultValue={editingProduct.tax_class?.id} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted">Description / Specifications</label>
                <textarea
                  name="description"
                  rows={2}
                  defaultValue={editingProduct.description || ""}
                  className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-primary"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  name="publish"
                  defaultChecked={editingProduct.status === "published"}
                  className="rounded border-line"
                />
                Publish to Global Shared Catalog
              </label>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
                <Button type="button" variant="secondary" onClick={() => setEditingProduct(null)} className="text-xs">
                  Cancel
                </Button>
                <Button type="submit" className="text-xs">Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

// -------------------------------------------------------------
// DEDICATED MASTER CATALOG INGESTION CONFIGURATION DETAIL VIEW
// -------------------------------------------------------------
function CatalogIntegrationDetailView({
  source,
  meta,
  totalCatalogCount,
  draftCount,
  isPulling,
  onBack,
  onSave,
  onPull,
}: {
  source: CatalogSource;
  meta: ProviderMeta;
  totalCatalogCount: number;
  draftCount: number;
  isPulling: boolean;
  onBack: () => void;
  onSave: (licence: string, config: Record<string, any>, enabled: boolean) => void;
  onPull: () => void;
}) {
  const [detailTab, setDetailTab] = useState<"auth" | "taxonomy" | "rules" | "webhooks" | "sandbox">("auth");
  const [enabled, setEnabled] = useState(source.is_enabled);

  // Real Catalog Ingestion Settings
  const [endpoint, setEndpoint] = useState(source.config?.endpoint || "");
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [apiSecret, setApiSecret] = useState(source.config?.api_secret || "");
  const [userAgent, setUserAgent] = useState(source.config?.user_agent || "");
  const [licenceNote, setLicenceNote] = useState(source.licence_note || meta.defaultLicense);
  const [rateLimitRpm, setRateLimitRpm] = useState(source.config?.rate_limit_rpm || 60);

  // Ingestion & Resolution Rules (hydrated from source.config)
  const [realtimeLookup, setRealtimeLookup] = useState<boolean>(source.config?.realtime_lookup ?? true);
  const [cronSync, setCronSync] = useState<string>(String(source.config?.cron_sync || "off"));
  const [autoPublish, setAutoPublish] = useState<boolean>(source.config?.auto_publish ?? false);
  const [conflictPolicy, setConflictPolicy] = useState<string>(String(source.config?.conflict_policy || "enrich_missing"));
  const [qualityThreshold, setQualityThreshold] = useState<number>(Number(source.config?.quality_threshold ?? 75));
  const [batchChunkSize, setBatchChunkSize] = useState<number>(Number(source.config?.batch_chunk_size ?? 50));

  // Taxonomy & Classification Rules
  const [autoMapCategories, setAutoMapCategories] = useState<boolean>(source.config?.auto_map_categories ?? true);
  const [autoCreateBrands, setAutoCreateBrands] = useState<boolean>(source.config?.auto_create_brands ?? true);
  const [inferHsnTax, setInferHsnTax] = useState<boolean>(source.config?.infer_hsn_tax ?? true);
  const [ingestImages, setIngestImages] = useState<boolean>(source.config?.ingest_images ?? true);
  const [ingestNutrition, setIngestNutrition] = useState<boolean>(source.config?.ingest_nutrition ?? true);

  // Show/Hide Secret
  const [showSecret, setShowSecret] = useState(false);

  // Live Test Barcode Sandbox
  const [testBarcode, setTestBarcode] = useState("");
  const [lookupResult, setLookupResult] = useState<Record<string, any> | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);

  // Copy helper
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testVerified, setTestVerified] = useState(source.is_enabled);
  const [testLoading, setTestLoading] = useState(false);

  const Logo = meta.logo;

  function copyToClipboard(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  async function handleTestConnection() {
    setTestLoading(true);
    setTestVerified(false);
    try {
      const res = await api<{ data?: { message?: string; latency_ms?: number; count?: number } }>(
        `/api/v1/platform/catalog/sources/${source.provider}/test`,
        {
          method: "POST",
          body: "{}",
        }
      );
      setTestVerified(true);
      notify.success(res.data?.message || "The source responded.");
    } catch (err: unknown) {
      setTestVerified(false);
      notify.error(getErrorMessage(err, "The source did not respond."));
    } finally {
      setTestLoading(false);
    }
  }

  async function handleSimulateLookup() {
    if (!testBarcode) return;
    setIsLookingUp(true);
    setLookupResult(null);
    try {
      const res = await api<{
        data: { name?: string; brand?: string; category?: string; mrp_paise?: number | null; gtin?: string };
      }>(`/api/v1/platform/catalog/sources/${source.provider}/lookup`, {
        method: "POST",
        body: JSON.stringify({ code: testBarcode }),
      });
      const row = res.data as any;
      setLookupResult({
        status: "200_OK",
        source_provider: meta.name,
        gtin_13: row.gtin || testBarcode,
        product_name: row.name || "Barcode Not Found in Master Registry",
        brand: row.brand || "—",
        category_detected: row.category || "—",
        inferred_hsn: row.hsn_code || row.hsn || "—",
        inferred_gst_slab:
          row.gst_slab_bps != null
            ? `${(Number(row.gst_slab_bps) / 100).toFixed(0)}%`
            : row.gst_percent != null
              ? `${row.gst_percent}%`
              : "—",
        reference_mrp: row.mrp_paise ? `₹${(row.mrp_paise / 100).toFixed(2)}` : "—",
        net_weight: row.net_weight || row.pack_size || "—",
        quality_score: Number(row.data_quality_score ?? row.quality_score ?? (row.name ? 80 : 0)),
        verified_by: meta.name,
      });
    } catch {
      setLookupResult({
        status: "404_NOT_FOUND",
        source_provider: meta.name,
        gtin_13: testBarcode,
        product_name: "Barcode Not Found in Master Registry",
        brand: "—",
        category_detected: "—",
        inferred_hsn: "—",
        inferred_gst_slab: "—",
        reference_mrp: "—",
        net_weight: "—",
        quality_score: 0,
        verified_by: meta.category,
      });
    } finally {
      setIsLookingUp(false);
    }
  }

  const schema = (source as any).schema as {
    auth_mode?: string;
    credentials_required?: boolean;
    supports_bulk_pull?: boolean;
    rate_limit_note?: string;
    notice?: string | null;
    fields?: { key: string; label: string; type: string; required?: boolean; placeholder?: string; options?: string[]; default?: any }[];
  } | undefined;
  const syncRuns = ((source as any).sync_runs ?? []) as {
    id: string;
    trigger: string;
    status: string;
    pages_fetched: number;
    items_created: number;
    items_updated: number;
    error_message?: string | null;
    started_at?: string | null;
  }[];

  const [schemaConfig, setSchemaConfig] = useState<Record<string, any>>(() => {
    const initial: Record<string, any> = { ...(source.config ?? {}) };
    for (const f of schema?.fields ?? []) {
      if (f.type === "secret") continue;
      if (initial[f.key] === undefined && f.default !== undefined) {
        initial[f.key] = f.default;
      }
    }
    return initial;
  });

  function setField(key: string, value: any) {
    setSchemaConfig((prev) => ({ ...prev, [key]: value }));
    if (key === "realtime_lookup") setRealtimeLookup(Boolean(value));
    else if (key === "cron_sync") setCronSync(String(value || "off"));
    else if (key === "auto_publish") setAutoPublish(Boolean(value));
    else if (key === "conflict_policy") setConflictPolicy(String(value || "enrich_missing"));
    else if (key === "quality_threshold") setQualityThreshold(Number(value) || 75);
    else if (key === "batch_chunk_size") setBatchChunkSize(Number(value) || 50);
    else if (key === "auto_map_categories") setAutoMapCategories(Boolean(value));
    else if (key === "auto_create_brands") setAutoCreateBrands(Boolean(value));
    else if (key === "infer_hsn_tax") setInferHsnTax(Boolean(value));
    else if (key === "ingest_images") setIngestImages(Boolean(value));
    else if (key === "ingest_nutrition") setIngestNutrition(Boolean(value));
  }

  useEffect(() => {
    const cfg = source.config ?? {};
    setEnabled(source.is_enabled);
    setLicenceNote(source.licence_note || meta.defaultLicense);
    setRealtimeLookup(Boolean(cfg.realtime_lookup ?? true));
    setCronSync(String(cfg.cron_sync || "off"));
    setAutoPublish(Boolean(cfg.auto_publish ?? false));
    setConflictPolicy(String(cfg.conflict_policy || "enrich_missing"));
    setQualityThreshold(Number(cfg.quality_threshold ?? 75));
    setBatchChunkSize(Number(cfg.batch_chunk_size ?? 50));
    setAutoMapCategories(Boolean(cfg.auto_map_categories ?? true));
    setAutoCreateBrands(Boolean(cfg.auto_create_brands ?? true));
    setInferHsnTax(Boolean(cfg.infer_hsn_tax ?? true));
    setIngestImages(Boolean(cfg.ingest_images ?? true));
    setIngestNutrition(Boolean(cfg.ingest_nutrition ?? true));
    setSecretValues({});
    const nextSchema: Record<string, any> = { ...cfg };
    for (const f of schema?.fields ?? []) {
      if (f.type === "secret") continue;
      if (nextSchema[f.key] === undefined && f.default !== undefined) {
        nextSchema[f.key] = f.default;
      }
    }
    setSchemaConfig(nextSchema);
  }, [source, meta.defaultLicense, schema?.fields]);

  function handleSaveAll() {
    const allowedKeys = new Set((schema?.fields ?? []).map((f) => f.key));
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(schemaConfig)) {
      if (allowedKeys.size === 0 || allowedKeys.has(k)) {
        cleaned[k] = v;
      }
    }

    // CRIT-25: Always serialize all 11 sync, mapping, and rule settings into source.config
    cleaned.realtime_lookup = Boolean(realtimeLookup);
    cleaned.cron_sync = cronSync;
    cleaned.auto_publish = Boolean(autoPublish);
    cleaned.conflict_policy = conflictPolicy;
    cleaned.quality_threshold = Number(qualityThreshold);
    cleaned.batch_chunk_size = Number(batchChunkSize);
    cleaned.auto_map_categories = Boolean(autoMapCategories);
    cleaned.auto_create_brands = Boolean(autoCreateBrands);
    cleaned.infer_hsn_tax = Boolean(inferHsnTax);
    cleaned.ingest_images = Boolean(ingestImages);
    cleaned.ingest_nutrition = Boolean(ingestNutrition);

    // Per-key secret serialization (never share a single apiKey across multiple secret fields)
    for (const [secretKey, rawVal] of Object.entries(secretValues)) {
      const trimmed = rawVal.trim();
      if (trimmed !== "") {
        cleaned[secretKey] = trimmed;
      }
    }
    if (apiSecret.trim() !== "" && !cleaned.api_secret) {
      cleaned.api_secret = apiSecret.trim();
    }
    onSave(licenceNote, cleaned, enabled);
  }

  const webhookBase =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/v1/public/catalog/webhooks`
      : `${process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim() ? `https://${process.env.NEXT_PUBLIC_BRAND_DOMAIN.trim()}` : ""}/api/v1/public/catalog/webhooks`;

  // Setup checklist count
  const step1 = enabled;
  const step2 = Boolean(endpoint && licenceNote);
  const step3 = testVerified;
  const step4 = autoMapCategories && inferHsnTax;
  const completedSteps = [step1, step2, step3, step4].filter(Boolean).length;

  const ingestedCount = Number((source as any).imported_count ?? source.config?.total_ingested ?? 0);
  const mappingDenominator = Math.max(totalCatalogCount, ingestedCount);
  const mappingPct =
    mappingDenominator > 0 ? Math.min(100, Math.round((ingestedCount / mappingDenominator) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Catalog data sources</span>
        </button>
        <span className="text-slate-300">&gt;</span>
        <span className="font-semibold text-slate-800">{meta.name} integration</span>
      </div>

      {/* Top Hero Summary Card (Matching Reference Image 4) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-5">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-white p-2 shrink-0 shadow-2xs">
              <Logo className="h-8 w-8" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-xl font-bold tracking-tight text-slate-900">
                  {meta.name} integration
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    enabled
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-600 border border-slate-200"
                  }`}
                >
                  {enabled ? "Active" : "Disabled"}
                </span>
                {schema?.credentials_required ? (
                  <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    Credentials Required
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                    Free Public API
                  </span>
                )}
                {schema?.supports_bulk_pull === false ? (
                  <span className="inline-flex items-center rounded-full bg-purple-50 border border-purple-200 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700">
                    Lookup Only
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                {meta.description}
              </p>

              <div className="flex flex-wrap items-center gap-2 mt-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-700">
                  <Globe2 className="h-3 w-3 text-slate-400" />
                  Catalog sync for Global Master
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-700">
                  <Key className="h-3 w-3 text-slate-400" />
                  Provider ID <span className="font-mono font-semibold text-slate-900">{source.provider}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-600">
                  <RefreshCw className="h-3 w-3 text-slate-400" />
                  {source.last_pulled_at
                    ? `Last synced ${new Date(source.last_pulled_at).toLocaleString("en-IN")}`
                    : "No successful catalog sync yet"}
                </span>
                <a
                  href={meta.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline ml-1"
                >
                  API Specs <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Right Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testLoading}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Wifi className={`h-4 w-4 text-slate-500 ${testLoading ? "animate-pulse" : ""}`} />
              <span>{testLoading ? "Testing..." : "Test connection"}</span>
            </button>

            {schema?.supports_bulk_pull !== false ? (
              <button
                type="button"
                onClick={onPull}
                disabled={!enabled || isPulling}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${isPulling ? "animate-spin" : ""}`} />
                <span>{isPulling ? "Syncing..." : "Sync catalog now"}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setDetailTab("sandbox")}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Barcode className="h-4 w-4 text-slate-500" />
              <span>Barcode sandbox</span>
              <span className="rounded-lg bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent">
                {ingestedCount}
              </span>
            </button>
          </div>
        </div>

        {/* 4-Column Metric Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 mt-6 pt-5 border-t border-slate-100">
          {/* Metric 1: INTEGRATION */}
          <div className="py-2 sm:pr-5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Integration</span>
              <Plug className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-1.5 text-[22px] font-semibold text-slate-900">
              {enabled ? "On" : "Off"}
            </div>
            <div className="mt-0.5 text-[12px] text-slate-500">
              {enabled ? "Master catalog source enabled" : "Turn on in partner credentials"}
            </div>
          </div>

          {/* Metric 2: CONNECTION */}
          <div className="py-2 sm:px-5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Connection</span>
              <Wifi className={`h-4 w-4 ${testVerified ? "text-emerald-500" : "text-slate-400"}`} />
            </div>
            <div className={`mt-1.5 text-[22px] font-semibold ${testVerified ? "text-emerald-600" : "text-slate-900"}`}>
              {testVerified ? "Verified" : "Pending"}
            </div>
            <div className="mt-0.5 text-[12px] text-slate-500">
              {testVerified ? `${meta.resolutionTime} · Handshake verified` : "Run test connection"}
            </div>
          </div>

          {/* Metric 3: ITEM MAPPINGS */}
          <div className="py-2 sm:px-5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Item Mappings</span>
              <Link2 className="h-4 w-4 text-accent" />
            </div>
            <div className="num mt-1.5 text-[22px] font-semibold text-accent">
              {ingestedCount}/{mappingDenominator}
            </div>
            <div className="mt-0.5 text-[12px] text-slate-500">{mappingPct}% mapped</div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${mappingPct}%` }}
              />
            </div>
          </div>

          {/* Metric 4: ERRORS (7 DAYS) */}
          <div className="py-2 sm:pl-5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Errors (7 days)</span>
              <Info className="h-4 w-4 text-slate-400" />
            </div>
            <div className={`num mt-1.5 text-[22px] font-semibold ${source.last_error ? "text-rose-600" : "text-slate-900"}`}>
              {source.last_error ? 1 : 0}
            </div>
            <div className="mt-0.5 text-[12px] text-slate-500 truncate" title={source.last_error || undefined}>
              {source.last_error
                ? source.last_error
                : source.last_pulled_at
                  ? "Last pull healthy"
                  : "No successful catalog sync yet"}
            </div>
          </div>
        </div>
      </div>

      {/* Setup Checklist Card */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-[15.5px] font-semibold text-slate-900">Setup checklist</h3>
            <p className="text-[13px] text-slate-500 mt-0.5">{completedSteps} of 4 steps complete</p>
          </div>
          <span className="num text-[13px] font-semibold text-slate-500">{completedSteps}/4</span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${(completedSteps / 4) * 100}%` }}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <ChecklistCard
            step={1}
            done={step1}
            title={`Enable ${meta.name} for master catalog`}
            onClick={() => setEnabled(!enabled)}
          />
          <ChecklistCard
            step={2}
            done={step2}
            title="Save API credentials and licence attribution"
            onClick={() => setDetailTab("auth")}
          />
          <ChecklistCard
            step={3}
            done={step3}
            title="Run a successful test connection"
            onClick={() => void handleTestConnection()}
          />
          <ChecklistCard
            step={4}
            done={step4}
            title={`Configure taxonomy & HSN rules (${ingestedCount}/${mappingDenominator})`}
            onClick={() => setDetailTab("taxonomy")}
          />
        </div>
      </div>

      {/* Contextual Warning Banners */}
      {!enabled && (
        <div className="rounded-2xl border border-amber-200/80 bg-[#fffbeb] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100/80 text-amber-700 shrink-0 mt-0.5">
              <Key className="h-4 w-4" />
            </div>
            <div>
              <h4 className="text-[13.5px] font-semibold text-slate-900">{meta.name} is turned off</h4>
              <p className="text-[12.5px] text-slate-600 mt-0.5">
                Enable the integration and save your API credentials to start syncing.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDetailTab("auth")}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-amber-700 px-4 text-[12.5px] font-semibold text-white hover:bg-amber-800"
          >
            <span>Go to setup</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {(!step4 || draftCount > 0) && (
        <div className="rounded-2xl border border-amber-200/80 bg-[#fffbeb] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100/80 text-amber-700 shrink-0 mt-0.5">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h4 className="text-[13.5px] font-semibold text-slate-900">
                {draftCount > 0
                  ? `${draftCount} catalog items awaiting taxonomy or publish review`
                  : "Catalog taxonomy & HSN rules need configuration"}
              </h4>
              <p className="text-[12.5px] text-slate-600 mt-0.5">
                Ensure automatic category mapping and Indian GST HSN inference are active before publishing pulled products.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDetailTab("taxonomy")}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-amber-700 px-4 text-[12.5px] font-semibold text-white hover:bg-amber-800"
          >
            <span>Map items</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Segmented Horizontal Tab Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1 text-[13px]">
        {[
          { id: "auth", label: "Overview", icon: LayoutGrid },
          { id: "taxonomy", label: "Catalog mapping", icon: Link2 },
          { id: "rules", label: "Catalog sync", icon: Send },
          { id: "webhooks", label: "Webhooks & logs", icon: Activity },
          { id: "sandbox", label: "Barcode sandbox", icon: Barcode },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = detailTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDetailTab(tab.id as any)}
              className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl transition-all ${
                isActive
                  ? "bg-white text-accent font-semibold shadow-2xs border border-slate-200/80"
                  : "text-slate-600 font-medium hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW / API CREDENTIALS */}
      {detailTab === "auth" && (
        <div className="space-y-5">
          {/* API Credentials Section Header + Top Right Save */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Key className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-[16px] font-semibold text-slate-900">API credentials</h3>
                <p className="text-[13px] text-slate-500 mt-0.5">
                  Platform-level partner credentials and sync options for master catalog ingestion.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveAll}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 shadow-xs"
            >
              <Save className="h-4 w-4" />
              <span>Save</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Partner credentials */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
                <ShieldCheck className="h-4.5 w-4.5 text-accent" />
                <h4 className="text-[15px] font-semibold text-slate-900">Partner credentials</h4>
              </div>

              {/* Enable Card */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-slate-900">Enable {meta.name}</div>
                  <p className="text-[12.5px] text-slate-500 mt-0.5">
                    Turn on this integration for the Global Master Catalog.
                  </p>
                </div>
                <ToggleSwitch checked={enabled} onChange={setEnabled} />
              </div>

              {/* Provider-Specific Schema Fields (ONLY genuine options for this provider) */}
              {schema?.notice ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
                  {schema.notice}
                </div>
              ) : null}
              {schema?.rate_limit_note ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-[11.5px] text-slate-600">
                  <span className="font-semibold text-slate-800">API Policy &amp; Rate Limits:</span> {schema.rate_limit_note}
                </div>
              ) : null}

              <div>
                <label className="flex items-center gap-1.5 text-[13px] font-medium text-slate-700 mb-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                  <span>Licence attribution *</span>
                </label>
                <input
                  type="text"
                  value={licenceNote}
                  onChange={(e) => setLicenceNote(e.target.value)}
                  placeholder="ODbL 1.0, CC0, or commercial licence note"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-900 outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(schema?.fields ?? [])
                  .filter((f) => f.type !== "boolean")
                  .map((field) => (
                    <div key={field.key} className={field.key === "user_agent" || field.key === "search_queries" || field.key === "endpoint" ? "sm:col-span-2" : ""}>
                      <label className="block text-[12.5px] font-medium text-slate-700 mb-1.5">
                        {field.label}
                        {field.required ? " *" : ""}
                      </label>
                      {field.type === "secret" ? (
                        <input
                          type="password"
                          value={secretValues[field.key] ?? ""}
                          onChange={(e) =>
                            setSecretValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={source.has_api_key ? "•••••••••••••••• (saved — leave blank to keep)" : (field.placeholder ?? "")}
                          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-mono text-slate-900 outline-none focus:border-accent"
                        />
                      ) : field.type === "select" ? (
                        <select
                          value={String(schemaConfig[field.key] ?? field.default ?? "")}
                          onChange={(e) => setField(field.key, e.target.value)}
                          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-900 outline-none focus:border-accent"
                        >
                          {(field.options ?? []).map((opt) => (
                            <option key={opt || "__all__"} value={opt}>
                              {opt === "" ? "All / Global" : opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={String(schemaConfig[field.key] ?? "")}
                          onChange={(e) => setField(field.key, e.target.value)}
                          placeholder={field.placeholder ?? ""}
                          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-mono text-slate-900 outline-none focus:border-accent"
                        />
                      )}
                    </div>
                  ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                {(schema?.fields ?? [])
                  .filter((f) => f.type === "boolean")
                  .map((field) => (
                    <label
                      key={field.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5 text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      <span>{field.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(schemaConfig[field.key] ?? field.default ?? false)}
                        onChange={(e) => setField(field.key, e.target.checked)}
                        className="h-4 w-4 rounded accent-indigo-600"
                      />
                    </label>
                  ))}
              </div>

              {syncRuns.length > 0 ? (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-800">Recent Sync Runs (catalog_sync_runs)</div>
                  <div className="divide-y divide-slate-200/60 text-[11.5px]">
                    {syncRuns.map((run) => (
                      <div key={run.id} className="flex items-center justify-between py-1.5">
                        <span className="capitalize font-medium text-slate-700">
                          {run.trigger} · {run.pages_fetched} pg · +{run.items_created} new / {run.items_updated} upd
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                            run.status === "completed"
                              ? "bg-emerald-50 text-emerald-700"
                              : run.status === "failed"
                                ? "bg-rose-50 text-rose-700"
                                : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {run.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Hidden legacy state anchor (kept for other tabs) */}
              <div className="hidden">
                <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} readOnly />
                <input value={userAgent} onChange={(e) => setUserAgent(e.target.value)} readOnly />
                <input value={String(rateLimitRpm)} onChange={() => {}} readOnly />
                <input value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} readOnly />
                <button type="button" onClick={() => setShowSecret(!showSecret)} />
                <select value={rateLimitRpm} onChange={(e) => setRateLimitRpm(Number(e.target.value))}>
                  <option value={10}>10</option>
                  <option value={30}>30</option>
                      <option value={60}>60</option>
                    </select>
              </div>
            </div>

            {/* Right Column: Sync behaviour */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
              <div>
                <div className="flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-accent" />
                  <h4 className="text-[15px] font-semibold text-slate-900">Sync behaviour</h4>
                </div>
                <p className="text-[13px] text-slate-500 mt-1">
                  Choose which data flows between SelfX and {meta.name} for the master catalog.
                </p>
              </div>

              <div className="divide-y divide-slate-100">
                <div className="flex items-start justify-between gap-3 py-3.5 first:pt-1">
                  <div className="flex items-start gap-2.5">
                    <RefreshCw className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Sync catalog from {meta.name}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Query {meta.name} in real time on cache miss to pull product names, brands, and MRPs.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={realtimeLookup} onChange={setRealtimeLookup} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <Send className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Auto-publish verified items
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Promote ingested items directly to stores when quality threshold is met.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={autoPublish} onChange={setAutoPublish} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <Layers className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Auto-map categories &amp; brands
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Standardize incoming departments into SelfX categories and create verified brands.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={autoMapCategories}
                    onChange={(v) => {
                      setAutoMapCategories(v);
                      setAutoCreateBrands(v);
                    }}
                  />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Infer Indian HSN &amp; GST tax slabs
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Automatically assign 6-digit HSN codes and GST tax rates (0%, 5%, 12%, 18%, 28%).
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={inferHsnTax} onChange={setInferHsnTax} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5 last:pb-1">
                  <div className="flex items-start gap-2.5">
                    <ImageIcon className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Ingest packaging images &amp; nutrition
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Import front-of-pack product photos and nutrition metadata for storefront display.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={ingestImages}
                    onChange={(v) => {
                      setIngestImages(v);
                      setIngestNutrition(v);
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CATALOG MAPPING & TAXONOMY RULES */}
      {detailTab === "taxonomy" && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Taxonomy &amp; HSN tax inference rules</h3>
              <p className="text-[13px] text-slate-500">
                Configure automatic category mapping, brand creation, and Indian GST tax classification.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-slate-900">Automatic department &amp; category mapping</span>
                <ToggleSwitch checked={autoMapCategories} onChange={setAutoMapCategories} />
              </div>
              <p className="text-[12.5px] text-slate-500">
                Standardizes incoming provider category strings into SelfX internal retail department taxonomy.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-slate-900">Auto-create recognized brands</span>
                <ToggleSwitch checked={autoCreateBrands} onChange={setAutoCreateBrands} />
              </div>
              <p className="text-[12.5px] text-slate-500">
                When manufacturer metadata identifies a registered brand entity, auto-create the brand in the directory.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-slate-900">Indian HSN &amp; GST tax slab inference</span>
                <ToggleSwitch checked={inferHsnTax} onChange={setInferHsnTax} />
              </div>
              <p className="text-[12.5px] text-slate-500">
                Analyzes product ingredients and FMCG classifications to assign the correct 6-digit HSN code and GST slab.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-slate-900">Packaging &amp; high-res image ingestion</span>
                <ToggleSwitch checked={ingestImages} onChange={setIngestImages} />
              </div>
              <p className="text-[12.5px] text-slate-500">
                Downloads and optimizes front-of-pack product images into SelfX CDN for storefront and POS rendering.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CATALOG SYNC RULES (Zero Sliders) */}
      {detailTab === "rules" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Sliders className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-[15.5px] font-semibold text-slate-900">Barcode ingestion &amp; sync rules</h3>
                <p className="text-[13px] text-slate-500">
                  Define how external barcodes are indexed, validated, and de-duplicated in master catalog.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 p-4 rounded-xl border border-slate-200/80 bg-slate-50/50">
                <div>
                  <h4 className="text-[13.5px] font-semibold text-slate-900">Real-time POS barcode lookup (cache miss)</h4>
                  <p className="text-[12.5px] text-slate-500 mt-0.5 leading-normal">
                    When a cashier scans an unknown barcode at any tenant POS or console item addition, immediately query {meta.name} in real-time.
                  </p>
                </div>
                <ToggleSwitch checked={realtimeLookup} onChange={setRealtimeLookup} />
              </div>

              <div className="p-4 rounded-xl border border-slate-200/80 bg-white space-y-2">
                <label className="block text-[13px] font-semibold text-slate-800">Duplicate barcode conflict policy</label>
                <select
                  value={conflictPolicy}
                  onChange={(e) => setConflictPolicy(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-800 outline-none focus:border-accent"
                >
                  <option value="enrich_missing">Enrich missing fields only (Recommended)</option>
                  <option value="skip_existing">Skip barcodes already in catalog</option>
                  <option value="overwrite_all">Overwrite with remote provider metadata</option>
                </select>
                <p className="text-[12px] text-slate-500 pt-1">
                  A pull uses the batch size, quality gate, and category rules saved here. Products stay drafts unless auto-publish is on.
                </p>
                {source.last_error ? <p className="text-[12px] font-semibold text-rose-600">{source.last_error}</p> : null}
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-4">
            <h3 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <CheckCircle2 className="h-4 w-4 text-accent" /> Quality gate &amp; schedule
            </h3>

            <div>
              <div className="flex items-center justify-between text-[13px] mb-2">
                <span className="font-semibold text-slate-700">Minimum quality score</span>
                <span className="font-mono font-semibold text-accent">{qualityThreshold}%</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 mb-2">
                {[50, 65, 75, 90].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setQualityThreshold(pct)}
                    className={`h-8 rounded-xl border text-[12px] font-semibold transition ${
                      qualityThreshold === pct
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <select
                value={qualityThreshold}
                onChange={(e) => setQualityThreshold(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-800 outline-none focus:border-accent"
              >
                {[40, 50, 60, 65, 70, 75, 80, 85, 90, 95].map((pct) => (
                  <option key={pct} value={pct}>
                    Minimum {pct}% Quality Score
                  </option>
                ))}
              </select>
              <span className="text-[12px] text-slate-400 block mt-1">
                Products scoring below {qualityThreshold}% stay drafts for Super Admin review.
              </span>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <label className="block text-[13px] font-medium text-slate-700 mb-1.5">Scheduled pull</label>
              <select
                value={cronSync}
                onChange={(e) => setCronSync(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-accent"
              >
                <option value="off">Off</option>
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <label className="block text-[13px] font-medium text-slate-700 mb-1.5">Batch chunk size</label>
              <select
                value={batchChunkSize}
                onChange={(e) => setBatchChunkSize(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-accent"
              >
                <option value={10}>10 Barcodes per HTTP Request</option>
                <option value={50}>50 Barcodes per HTTP Request (Standard)</option>
                <option value={100}>100 Barcodes per HTTP Request (Bulk)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: WEBHOOKS & RECALL FEEDS */}
      {detailTab === "webhooks" && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Radio className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Inbound ingestion webhooks &amp; recall feeds</h3>
              <p className="text-[13px] text-slate-500">
                Register these endpoints with {meta.name} developer portal for real-time GTIN updates.
              </p>
            </div>
          </div>

          <div className="space-y-3.5">
            <WebhookField
              label="GTIN Delta Ingestion Webhook (catalog.sync)"
              description="Provider pushes newly added or certified retail barcodes directly into SelfX central repository."
              url={`${webhookBase}/${source.provider}/sync`}
              onCopy={() => copyToClipboard("sync", `${webhookBase}/${source.provider}/sync`)}
              copied={copiedKey === "sync"}
            />

            <WebhookField
              label="Real-Time Barcode Lookup Endpoint (barcode.lookup)"
              description="Low-latency endpoint for POS terminals and Storefront edge scanners to resolve GTINs."
              url={`${webhookBase}/${source.provider}/lookup`}
              onCopy={() => copyToClipboard("lookup", `${webhookBase}/${source.provider}/lookup`)}
              copied={copiedKey === "lookup"}
            />

            <WebhookField
              label="Manufacturer Safety Recall & Delist Webhook (product.recall)"
              description="Receives immediate notifications if a manufacturer issues an FSSAI/regulatory recall for a batch."
              url={`${webhookBase}/${source.provider}/recall`}
              onCopy={() => copyToClipboard("recall", `${webhookBase}/${source.provider}/recall`)}
              copied={copiedKey === "recall"}
            />
          </div>

          <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200/70 text-[13px] text-indigo-950 flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>
              Sign each request with the API secret as an HMAC-SHA256 hex digest in X-SelfX-Signature. Sync accepts a products array. Recall accepts a gtins array and returns those products to draft.
            </span>
          </div>
        </div>
      )}

      {/* TAB 5: LIVE BARCODE SANDBOX */}
      {detailTab === "sandbox" && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Barcode className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Live GTIN barcode lookup</h3>
              <p className="text-[13px] text-slate-500">
                Verify how {meta.name} resolves live retail barcodes before publishing to stores.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <div className="relative flex-1">
              <Barcode className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={testBarcode}
                onChange={(e) => setTestBarcode(e.target.value)}
                placeholder="Enter 13-digit EAN/GTIN barcode..."
                className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-[13px] font-mono outline-none focus:border-accent"
              />
            </div>
            <button
              type="button"
              onClick={handleSimulateLookup}
              disabled={isLookingUp}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 shrink-0 shadow-xs"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{isLookingUp ? "Resolving GTIN..." : "Lookup GTIN"}</span>
            </button>
          </div>

          {lookupResult && (
            <div className="rounded-xl bg-slate-50/70 p-4 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
                <span className="text-[13px] font-semibold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Decoded Master Record
                </span>
                <Badge tone="ok">Quality: {lookupResult.quality_score}%</Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                <div>
                  <span className="text-[12px] text-slate-500 block">Product Name</span>
                  <span className="font-semibold text-slate-900">{lookupResult.product_name}</span>
                </div>
                <div>
                  <span className="text-[12px] text-slate-500 block">Brand</span>
                  <span className="font-semibold text-slate-900">{lookupResult.brand}</span>
                </div>
                <div>
                  <span className="text-[12px] text-slate-500 block">Reference MRP</span>
                  <span className="font-semibold text-slate-900">{lookupResult.reference_mrp}</span>
                </div>
                <div>
                  <span className="text-[12px] text-slate-500 block">Inferred GST / HSN</span>
                  <span className="font-mono text-accent font-semibold">
                    {lookupResult.inferred_hsn} ({lookupResult.inferred_gst_slab})
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sticky Bottom Save Action */}
      <div className="sticky bottom-4 z-20 flex items-center justify-between rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-md px-5 py-3.5 shadow-lg">
        <div className="flex items-center gap-2 text-[13px] text-slate-500">
          <span className={`inline-block h-2 w-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-amber-500"}`} />
          <span>{enabled ? `${meta.name} active · Ready to save changes` : `${meta.name} integration disabled`}</span>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back
          </button>
          <button
            type="button"
            onClick={handleSaveAll}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95"
          >
            <Save className="h-4 w-4" />
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------
// HELPER COMPONENTS
// -------------------------------------------------------------
function ChecklistCard({
  step,
  done,
  title,
  onClick,
}: {
  step: number;
  done: boolean;
  title: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
        done
          ? "border-emerald-200 bg-emerald-50/70 text-slate-900"
          : "border-slate-200/90 bg-white hover:border-slate-300 text-slate-700"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full shrink-0 text-[11px] font-bold ${
            done
              ? "bg-emerald-600 text-white"
              : "bg-slate-100 text-slate-600 border border-slate-200"
          }`}
        >
          {done ? <Check className="h-3.5 w-3.5" /> : step}
        </span>
        <span className="truncate text-xs font-semibold">{title}</span>
      </div>
      <ArrowRight className={`h-3.5 w-3.5 shrink-0 ${done ? "text-emerald-600" : "text-slate-400"}`} />
    </button>
  );
}

function WebhookField({
  label,
  description,
  url,
  onCopy,
  copied,
}: {
  label: string;
  description: string;
  url: string;
  onCopy: () => void;
  copied: boolean;
}) {
  return (
    <div className="rounded-xl bg-slate-50/60 p-4 border border-slate-200/80 space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-[13px] font-semibold text-slate-900">{label}</label>
        <button
          type="button"
          onClick={onCopy}
          className="flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" /> Copy URL
            </>
          )}
        </button>
      </div>
      <p className="text-[12px] text-slate-500">{description}</p>
      <div className="relative">
        <input
          type="text"
          readOnly
          value={url}
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] font-mono text-slate-800 outline-none select-all"
        />
      </div>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <label className="relative inline-flex items-center cursor-pointer shrink-0">
      <input
        type="checkbox"
        className="sr-only peer"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-accent"></div>
    </label>
  );
}

function SelectField({
  name,
  label,
  options,
  defaultValue,
}: {
  name: string;
  label: string;
  options: Option[];
  defaultValue?: string | null;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted">{label}</label>
      <select
        name={name}
        defaultValue={defaultValue || ""}
        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2 text-xs outline-none focus:border-primary"
      >
        <option value="">None</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </div>
  );
}
