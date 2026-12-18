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
  method: string;
  path: string;
  full_url: string;
  operation_id: string;
  tag: string;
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
  icon: string;
  auth_scheme: string;
  auth_header: string;
  auth_notes: string;
  required_headers: DeveloperGuideHeader[];
  steps: DeveloperGuideStep[];
  related_groups: DeveloperGuideRelatedGroup[];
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
  name: string;
  header: string;
  audience: string;
  notes: string;
}

export interface DeveloperConventionHeader {
  name: string;
  required: string;
  description: string;
}

export interface DeveloperRateLimit {
  scope: string;
  limit: string;
}

export interface DeveloperPaginationParam {
  param: string;
  description: string;
}

export interface DeveloperConventions {
  auth_schemes: DeveloperAuthScheme[];
  headers: DeveloperConventionHeader[];
  response_envelope: {
    success_example: string;
    error_example: string;
  };
  rate_limits: DeveloperRateLimit[];
  pagination_and_sync?: DeveloperPaginationParam[];
  webhooks: {
    signature_header: string;
    algorithm: string;
    notes: string;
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
