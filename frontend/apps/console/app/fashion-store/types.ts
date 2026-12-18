export type FashionStoreProduct = {
  id: string;
  name: string;
  sku: string;
  selling_price_paise: number;
  mrp_paise: number;
  category: string;
  catalog_category?: string | null;
  brand?: string | null;
  image?: string | null;
  tryon_cutout_url?: string | null;
  on_hand: number;
  track_stock: boolean;
  is_available?: boolean;
  in_stock?: boolean;
  fashion_enabled: boolean;
  gender: string;
  fashion_category: string;
  tryon_category: string;
  sizes: string[];
  colors: string[];
  fabric: string;
  fit_type: string;
  note: string;
  featured: boolean;
};

export type FashionStoreSettings = {
  enabled: boolean;
  show_hero_banner?: boolean;
  brand_name: string;
  greeting: string;
  headline: string;
  hero_badge: string;
  hero_title_line1: string;
  hero_title_line2: string;
  hero_price_text: string;
  hero_image_url: string;
  accent_color: string;
  hero_bg_color: string;
  surface_bg_color: string;
  allow_camera_capture: boolean;
  allow_photo_upload: boolean;
  allow_avatar_presets: boolean;
  tryon_integration_mode: "catalog_bridge" | "direct_api";
  default_audience: "Women" | "Man" | "Kid";
};

export type FashionBootstrapPayload = {
  store: {
    id: string;
    tenant_id: string;
    name: string;
    slug: string;
    city?: string | null;
    address_line?: string | null;
    phone?: string | null;
  };
  fashion_store_settings: FashionStoreSettings;
  tryon_config: {
    status: string;
    integration_mode: string;
    allow_personal_photos: boolean;
    allow_avatar_presets: boolean;
  };
  categories: Array<{ id: string; name: string; image?: string | null }>;
  products: FashionStoreProduct[];
};

export type FashionCartLine = {
  product: FashionStoreProduct;
  size: string;
  qty: number;
};

export type AvatarPreset = {
  id: string;
  name: string;
  audience: "Women" | "Man";
  tag: string;
  imageUrl: string;
};

export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: "model_female_1",
    name: "Elena",
    audience: "Women",
    tag: "Editorial · 5'7\"",
    imageUrl: "https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_female_2",
    name: "Ananya",
    audience: "Women",
    tag: "Studio · 5'6\"",
    imageUrl: "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_male_1",
    name: "Aarav",
    audience: "Man",
    tag: "Tailored · 6'0\"",
    imageUrl: "https://images.unsplash.com/photo-1507679799987-c73779587ccf?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_male_2",
    name: "Vikram",
    audience: "Man",
    tag: "Street · 5'11\"",
    imageUrl: "https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=720&auto=format&fit=crop&q=85",
  },
];

export const FASHION_CATEGORIES = [
  "Dresses",
  "Blazers",
  "Knitwear",
  "Outerwear",
  "Trousers",
  "Casual",
  "Jackets",
  "Shoes",
  "Accessories",
] as const;

export const WARDROBE_FILTER_PILLS = [
  "All",
  "Casual",
  "Jackets",
  "Shoes",
  "Dresses",
  "Outerwear",
] as const;
