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

export type FleetTripKind =
  | "customer_delivery"
  | "branch_replenishment"
  | "mixed"
  | "morning_subscription";

export type FleetTripStatus = "planned" | "in_transit" | "delayed" | "on_hold" | "completed" | "cancelled";

export type FleetStopType =
  | "hub_pickup"
  | "customer_order"
  | "branch_transfer"
  | "org_indent"
  | "subscription_drop";

export type FleetStopStatus = "pending" | "en_route" | "arrived" | "completed" | "delayed" | "skipped" | "on_hold";

export type FleetTelemetryPriority = "hardware_primary" | "driver_primary" | "latest_wins";

export type FleetTelemetrySource = "hardware_gps" | "driver_app" | "manual" | "none";

export type FleetGpsProvider =
  | "traccar"
  | "osmand"
  | "teltonika"
  | "concox_gt06"
  | "ais140"
  | "obd2"
  | "fleetx"
  | "loconav"
  | "generic_webhook"
  | "mqtt";

export type FleetGpsAuthMode = "device_token" | "hmac_sha256" | "tenant_webhook_imei";

export type FleetGpsDeviceStatus = "provisioned" | "online" | "offline" | "tampered" | "disabled";

export type FleetGeofenceZoneType =
  | "depot"
  | "warehouse"
  | "delivery_zone"
  | "restricted"
  | "customer_hub";

export type FleetGeofenceShape = "circle" | "polygon";

export type FleetAlertType =
  | "overspeed"
  | "geofence_enter"
  | "geofence_exit"
  | "temp_breach_high"
  | "temp_breach_low"
  | "door_open_breach"
  | "gps_offline"
  | "power_cut_tamper"
  | "sos_panic"
  | "harsh_braking"
  | "unauthorized_movement"
  | "eta_delayed";

export type FleetAlertSeverity = "info" | "warning" | "critical";

export type FleetAlertStatus = "open" | "acknowledged" | "resolved";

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
  // Live Hardware GPS Telematics & Cold-Chain fields
  is_cold_chain?: boolean;
  target_temp_min_c?: number | null;
  target_temp_max_c?: number | null;
  speed_limit_kmh?: number | null;
  telemetry_priority?: FleetTelemetryPriority;
  last_telemetry_source?: FleetTelemetrySource;
  last_hardware_gps_at?: string | null;
  last_driver_gps_at?: string | null;
  last_ignition_on?: boolean | null;
  last_temp_c?: number | null;
  last_door_open?: boolean | null;
  last_odometer_km?: number | null;
  last_battery_v?: number | null;
  insurance_expires_on: string | null;
  rc_number: string | null;
  notes: string | null;
  current_load_kg: number;
  free_capacity_kg: number;
  active_trip: FleetTripDto | null;
};

export type FleetVehicle = FleetVehicleDto;

export type FleetGpsDevice = {
  id: string;
  vehicle_id: string | null;
  vehicle_code?: string | null;
  vehicle_name?: string | null;
  imei: string;
  serial_number: string | null;
  device_model: string | null;
  sim_msisdn: string | null;
  sim_iccid: string | null;
  provider: FleetGpsProvider;
  auth_mode: FleetGpsAuthMode;
  has_ignition_sensor: boolean;
  has_temp_sensor: boolean;
  has_fuel_sensor: boolean;
  has_door_sensor: boolean;
  has_obd2: boolean;
  status: FleetGpsDeviceStatus;
  last_seen_at: string | null;
  last_ip: string | null;
  last_battery_v: number | null;
  last_ext_power_v: number | null;
  last_gsm_signal_pct: number | null;
  last_satellites: number | null;
  firmware_version: string | null;
  created_at: string | null;
  ingest_token?: string | null;
  webhook_secret?: string | null;
};

export type FleetGpsDevicesIndexPayload = {
  devices: FleetGpsDevice[];
  has_tenant_webhook_secret: boolean;
  ingest_endpoints: {
    traccar: string;
    osmand: string;
    webhook: string;
  };
};

export type FleetGpsDevicePingStatus = {
  id: string;
  imei: string;
  status: FleetGpsDeviceStatus;
  is_live: boolean;
  seconds_since_last_ping: number | null;
  last_seen_at: string | null;
  last_ip: string | null;
  last_battery_v: number | null;
  last_ext_power_v: number | null;
  last_gsm_signal_pct: number | null;
  last_satellites: number | null;
  vehicle_id: string | null;
  vehicle_code: string | null;
  last_raw_payload?: Record<string, unknown> | null;
};

export type DetectedTracker = {
  imei: string;
  provider: string;
  lat: number | null;
  lng: number | null;
  speed_kmh: number | null;
  last_ip: string | null;
  detected_at: string;
};

export type FleetGeofence = {
  id: string;
  store_id: string | null;
  name: string;
  zone_type: FleetGeofenceZoneType;
  shape: FleetGeofenceShape;
  center_lat: number | null;
  center_lng: number | null;
  radius_m: number | null;
  polygon_coords: Array<{ lat: number; lng: number } | [number, number]> | null;
  alert_on_enter: boolean;
  alert_on_exit: boolean;
  is_active: boolean;
  applies_to_vehicle_ids: string[] | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type FleetAlert = {
  id: string;
  vehicle_id: string;
  vehicle_code?: string | null;
  vehicle_name?: string | null;
  device_id: string | null;
  trip_id: string | null;
  driver_id: string | null;
  alert_type: FleetAlertType;
  severity: FleetAlertSeverity;
  title: string;
  message: string | null;
  lat: number | null;
  lng: number | null;
  metric_value: number | null;
  threshold_value: number | null;
  status: FleetAlertStatus;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string | null;
};

export type FleetAlertsPayload = {
  alerts: FleetAlert[];
  summary: {
    open: number;
    critical_open: number;
  };
};

export type TripPlaybackPoint = {
  id: string;
  lat: number;
  lng: number;
  speed_kmh: number;
  heading_deg: number | null;
  source: FleetTelemetrySource | string;
  device_id: string | null;
  ignition_on: boolean | null;
  temp_c: number | null;
  door_open: boolean | null;
  odometer_km: number | null;
  battery_v: number | null;
  satellites: number | null;
  gsm_signal_pct: number | null;
  event_code: string | null;
  recorded_at: string | null;
};

export type TripPlaybackStats = {
  point_count: number;
  distance_km: number;
  max_speed_kmh: number;
  avg_speed_kmh: number;
  min_temp_c: number | null;
  max_temp_c: number | null;
};

export type TripPlaybackPayload = {
  trip: {
    id: string;
    trip_number: string;
    status: FleetTripStatus;
    vehicle_id: string;
    vehicle_code?: string | null;
    started_at: string | null;
    completed_at: string | null;
  };
  stats: TripPlaybackStats;
  points: TripPlaybackPoint[];
  alerts: FleetAlert[];
};

export type VehicleHistoryPayload = {
  vehicle_id: string;
  vehicle_code: string;
  from: string;
  to: string;
  stats: TripPlaybackStats;
  points: TripPlaybackPoint[];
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
