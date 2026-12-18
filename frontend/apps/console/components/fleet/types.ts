export type FleetVehicleType =
  | "two_wheeler"
  | "ev_three_wheeler"
  | "cargo_van"
  | "mini_truck"
  | "box_truck"
  | "heavy_truck"
  | "reefer_truck";

export type FleetFuelType = "petrol" | "diesel" | "cng" | "electric";

export type FleetVehicleStatus = "idle" | "in_transit" | "delayed" | "maintenance" | "inactive";

export type FleetTripKind = "customer_delivery" | "branch_replenishment" | "mixed";

export type FleetTripStatus = "planned" | "in_transit" | "delayed" | "on_hold" | "completed" | "cancelled";

export type FleetStopType = "hub_pickup" | "customer_order" | "branch_transfer" | "org_indent";

export type FleetStopStatus = "pending" | "en_route" | "arrived" | "completed" | "delayed" | "skipped" | "on_hold";

export type FleetTripStopDto = {
  id: string;
  trip_id: string;
  sequence: number;
  stop_type: FleetStopType;
  order_id: string | null;
  order_number?: string | null;
  stock_transfer_id: string | null;
  transfer_number?: string | null;
  store_id: string | null;
  label: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  load_kg: number;
  status: FleetStopStatus;
  eta_at: string | null;
  arrived_at: string | null;
  completed_at: string | null;
  delay_reason: string | null;
  pod_photo_url: string | null;
};

export type FleetTripDto = {
  id: string;
  trip_number: string;
  origin_store_id: string | null;
  origin_store_name?: string | null;
  vehicle_id: string;
  vehicle_code?: string;
  vehicle_name?: string;
  vehicle_type?: FleetVehicleType;
  vehicle_color_hex?: string;
  driver_id: string | null;
  driver_name?: string | null;
  trip_kind: FleetTripKind;
  status: FleetTripStatus;
  total_load_kg: number;
  total_distance_km: number;
  remaining_distance_km: number;
  planned_start_at: string | null;
  started_at: string | null;
  eta_at: string | null;
  completed_at: string | null;
  route_polyline: string | null;
  notes: string | null;
  progress_pct: number;
  stops: FleetTripStopDto[];
};

export type FleetVehicleDto = {
  id: string;
  home_store_id: string | null;
  home_store_name?: string | null;
  home_store_city?: string | null;
  code: string;
  registration_number: string | null;
  name: string;
  vehicle_type: FleetVehicleType;
  color_hex: string;
  max_load_kg: number;
  fuel_type: FleetFuelType;
  fuel_level_pct?: number | null;
  assigned_driver_id: string | null;
  assigned_driver_name?: string | null;
  assigned_driver_phone?: string | null;
  status: FleetVehicleStatus;
  last_lat: number | null;
  last_lng: number | null;
  last_heading_deg: number | null;
  last_speed_kmh: number;
  last_telemetry_at: string | null;
  insurance_expires_on: string | null;
  rc_number: string | null;
  notes: string | null;
  current_load_kg: number;
  free_capacity_kg: number;
  active_trip: FleetTripDto | null;
};

export type FleetDriverRowDto = {
  driver_id: string;
  user_id: string | null;
  name: string;
  initials: string;
  phone: string | null;
  status: FleetVehicleStatus;
  assigned_vehicle: {
    id: string;
    code: string;
    name: string;
    vehicle_type: FleetVehicleType;
    color_hex: string;
    max_load_kg: number;
    fuel_type: FleetFuelType;
    fuel_level_pct?: number | null;
  } | null;
  speed_kmh: number;
  fuel_level_pct?: number | null;
  current_load_kg: number;
  free_capacity_kg: number;
  max_load_kg: number;
  active_trip_id: string | null;
  active_trip_number: string | null;
  next_stop_label: string | null;
  eta_at: string | null;
};

export type FleetDispatchSummary = {
  all: number;
  in_transit: number;
  delayed: number;
  idle: number;
  maintenance: number;
  unassigned_orders_count: number;
  pending_transfers_count: number;
};

export type FleetDispatchPayload = {
  region_label: string;
  center: { lat: number; lng: number };
  server_time_iso: string;
  timezone: string;
  google_maps_api_key: string | null;
  summary: FleetDispatchSummary;
  vehicles: FleetVehicleDto[];
};

export type FleetDispatchableItem = {
  id: string;
  kind: "customer_order" | "branch_transfer";
  number: string;
  label: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  load_kg: number;
  store_id: string | null;
  store_name: string | null;
  status: string;
  created_at: string | null;
};

export type FleetPerformancePayload = {
  kpis: {
    on_time_pct: number;
    active_utilization_pct: number;
    avg_trip_minutes: number;
    total_distance_km: number;
    delayed_stops_count: number;
    completed_trips_count: number;
    active_trips_count: number;
    avg_load_factor_pct: number;
  };
  daily_trend: Array<{
    date: string;
    on_time: number;
    delayed: number;
    completed: number;
    distance_km: number;
  }>;
  utilization_by_type: Array<{
    vehicle_type: FleetVehicleType;
    label: string;
    total: number;
    active: number;
    utilization_pct: number;
  }>;
  trip_kind_split: Array<{
    kind: FleetTripKind;
    label: string;
    count: number;
  }>;
  driver_leaderboard: Array<{
    driver_id: string;
    name: string;
    vehicle_code: string | null;
    trips_completed: number;
    stops_completed: number;
    on_time_pct: number;
    distance_km: number;
  }>;
};
