export interface DeveloperHubStats {
  applications: number;
  api_groups: number;
  documented_endpoints: number;
  named_schemas: number;
}

export interface DeveloperGuideCategory {
  id: string;
  label: string;
}

export interface DeveloperGuideHeader {
  name: string;
  example: string;
  required: boolean;
  description: string;
}

export interface DeveloperGuideStep {
  step: number;
  title: string;
  description: string;
  notes?: string;
  method: string;
  path: string;
  full_url: string;
  operation_id: string | null;
  tag: string | null;
  verified: boolean;
}

export interface DeveloperGuideRelatedGroup {
  tag: string;
  prefix: string;
  endpoint_count: number;
}

export interface DeveloperGuide {
  id: string;
  category: string;
  name: string;
  short_description: string;
  summary?: string;
  icon: string;
  auth_scheme: string;
  auth_mode?: string;
  auth_header: string;
  auth_notes: string;
  required_headers: DeveloperGuideHeader[];
  steps: DeveloperGuideStep[];
  related_groups: DeveloperGuideRelatedGroup[];
  best_practices?: string[];
}

export interface DeveloperApiGroup {
  tag: string;
  prefix: string;
  endpoint_count: number;
  public_count: number;
  protected_count: number;
  methods: Record<string, number>;
}

export interface DeveloperAuthScheme {
  id?: string;
  name: string;
  header: string;
  audience: string;
  used_by?: string[];
  notes: string;
}

export interface DeveloperConventionHeader {
  name: string;
  required: string;
  description: string;
}

export interface DeveloperRateLimit {
  bucket?: string;
  scope: string;
  limit: string;
}

export interface DeveloperPaginationParam {
  param: string;
  description: string;
}

export interface DeveloperPaginationConfig {
  page_param?: string;
  per_page_param?: string;
  updated_since_param?: string;
  delta_sync_endpoint?: string;
  delta_meta_fields?: string[];
  notes?: string;
  params?: DeveloperPaginationParam[];
}

export interface DeveloperConventions {
  auth_schemes: DeveloperAuthScheme[];
  headers: DeveloperConventionHeader[];
  response_envelope: {
    description?: string;
    success_example: string | Record<string, unknown>;
    error_example: string | Record<string, unknown>;
  };
  rate_limits: DeveloperRateLimit[];
  pagination_and_sync?: DeveloperPaginationParam[] | DeveloperPaginationConfig;
  webhooks: {
    signature_header: string;
    algorithm: string;
    registration_endpoint?: string;
    notes: string;
    verification_steps?: string[];
  };
}

export interface DeveloperGuidesPayload {
  base_url: string;
  openapi_url: string;
  stats: DeveloperHubStats;
  categories: DeveloperGuideCategory[];
  guides: DeveloperGuide[];
  api_groups: DeveloperApiGroup[];
  conventions: DeveloperConventions;
}

export type DeveloperGuidesApiResponse =
  | DeveloperGuidesPayload
  | { data?: DeveloperGuidesPayload };

export type DeveloperHubTab = "guides" | "catalog" | "conventions";

export interface OpenApiDocument {
  openapi?: string;
  info?: {
    title?: string;
    version?: string;
    description?: string;
  };
  [key: string]: unknown;
}
