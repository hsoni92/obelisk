export type InstanceBackupPolicyView = {
  schedule: string;
  replication_factor: number;
  retention_preset?: "light" | "standard" | "extended";
  data_retention_days: number;
  overridden: boolean;
};

export type InstanceBackupView = {
  supported: boolean;
  enabled: boolean;
  method?: string;
  object_prefix?: string;
  policy?: InstanceBackupPolicyView;
};

export type BackupLineageWitness = {
  schedule: string;
  replication_factor: number;
  data_retention_days: number;
};

export type BackupLineageNode = {
  id: string;
  parent_id?: string;
  created_at: string;
  trigger: string;
  object_key: string;
  manifest_key: string;
  size: number;
  witness: BackupLineageWitness;
  active: boolean;
};

export type InstanceBackupLineageResponse = {
  service_type: string;
  instance_id: string;
  lineage_id?: string;
  display_name?: string;
  orphan?: boolean;
  clone?: boolean;
  clone_source_key?: string;
  active_backup_id?: string;
  source_backup_id?: string;
  nodes: BackupLineageNode[];
};

export type CloneBackupResponse = {
  status: string;
  message?: string;
  scope?: string;
  source_key?: string;
  service_type?: string;
  instance_id?: string;
  lineage_id?: string;
  node_count?: number;
  uploaded_destinations?: number;
};

export type BackupCatalogRow = {
  service_type: string;
  instance_id: string;
  display_name?: string;
  instance_live: boolean;
  backup_enabled: boolean;
  orphan: boolean;
  state?: string;
  backup_count: number;
  active_backup_id?: string;
  active_backup_at?: string;
  active_backup_bytes?: number;
  last_upload_at?: string;
  lineage_id?: string;
  clone?: boolean;
  clone_source_key?: string;
  replication_factor?: number;
  replication_overridden?: boolean;
  replication_from_witness?: boolean;
};

export type BackupCatalogResponse = {
  generated_at: string;
  global_replication_factor: number;
  enabled_destination_count: number;
  ready_destination_count: number;
  replication_ready: boolean;
  rows: BackupCatalogRow[];
};

export type InstanceDeploymentView = {
  release: string;
  namespace: string;
  backup: InstanceBackupView;
};

export type InstanceAdminUIView = {
  available: boolean;
  edge_enabled: boolean;
  public_url?: string;
  in_cluster_url?: string;
};

export type InstanceInUseProject = {
  id: string;
  name: string;
};

export type ServiceInstance = {
  id: string;
  type:
    | "postgres"
    | "mysql"
    | "mongodb"
    | "redis"
    | "rustfs"
    | "qdrant"
    | "searxng"
    | "redpanda"
    | "unimeter"
    | "bunqueue"
    | "browserless"
    | "lightpanda"
    | "forgejo"
    | "silverbullet"
    | "victorialogs"
    | "mempalace";
  display_name?: string;
  enabled: boolean;
  /** Operator lock — blocks termination until unlocked. */
  locked?: boolean;
  /** True when one or more projects reference this instance. */
  project_locked?: boolean;
  in_use_projects?: InstanceInUseProject[];
  state?: string;
  reason?: string;
  origin?: "local" | "federated";
  peer_id?: string;
  peer_name?: string;
  admin_ui?: InstanceAdminUIView;
  deployment?: InstanceDeploymentView;
  backup?: {
    enabled?: boolean;
    policy_override?: {
      schedule?: string;
      replication_factor?: number;
      data_retention_days?: number;
    };
  };
  credentials: {
    username?: string;
    password?: string;
    database?: string;
    access_key?: string;
    secret_key?: string;
  };
  /** Extra logical DBs (postgres/mysql/mongodb). Bootstrap DB is always `default`. */
  databases?: string[];
  victorialogs?: {
    retention_period?: string;
    max_disk_space_usage_bytes?: string;
  };
  log_tenants?: {
    name: string;
    account_id: number;
    project_id: number;
  }[];
};

export type InstanceDatabasesResponse = {
  bootstrap_database: string;
  additional_databases: string[];
  connections: { name: string; url: string }[];
};

export type InstanceLogTenantsResponse = {
  bootstrap_tenant: string;
  additional_tenants: {
    name: string;
    account_id: number;
    project_id: number;
  }[];
  tenants: {
    name: string;
    account_id: number;
    project_id: number;
    insert_url?: string;
    select_url?: string;
  }[];
};

export type ProjectView = {
  id: string;
  name: string;
  instance_ids?: string[];
  /** Logical databases to expose per instance ref (type/id); omitted means all DBs. */
  instance_databases?: Record<string, string[]>;
  instance_log_tenants?: Record<string, string[]>;
  discovery_enabled: boolean;
  discovery_configured: boolean;
  /** Path on the admin/Kong HTTP edge (remote clients). */
  discovery_url?: string;
  /** Same path with `?audience=in_cluster` (append to your public or Kong base). */
  discovery_url_in_cluster?: string;
  /** Full URL for pods: Kong Service + in-cluster audience. */
  discovery_kong_in_cluster_url?: string;
};

export type TailscaleLiveStatus = {
  installed?: boolean;
  connected?: boolean;
  backend_ok?: boolean;
  backend_state?: string;
  auth_url?: string;
  tailnet?: string;
  dns_name?: string;
  ips?: string[];
  socket_path?: string;
  error?: string;
};

export type TailscaleStatusResponse = {
  status: TailscaleLiveStatus;
  desired_enabled?: boolean;
  deployment_role?: string;
  deployment_profile?: string;
  /** Present when deployment_role is gateway — locals POST catalog here. */
  gateway_advertise_endpoint?: string;
  /** Same path on the gateway Tailscale IP/DNS (use if public URL fails). */
  gateway_advertise_endpoint_tailnet?: string;
  error?: string;
};

export type FederationPeerRecord = {
  id: string;
  machine_id?: string;
  machine_name?: string;
  tailnet_host?: string;
  tunnel_connected?: boolean;
  admitted: boolean;
  last_seen?: string;
  reachable?: boolean;
  instances?: Record<
    string,
    { type: string; id: string; enabled: boolean }
  >;
};

/** What an appliance reports about itself when it asks to pair with a gateway. */
export type PeerIdentity = {
  machine_name?: string;
  instance_id?: string;
  hostname?: string;
  os?: string;
  kernel?: string;
  platform?: string;
  cpus?: number;
  memory_mb?: number;
  disk_total_mb?: number;
  disk_free_mb?: number;
  installed_build?: number;
  latest_build?: number;
  update_available?: boolean;
  update_phase?: "running" | "succeeded" | "failed" | "";
  update_target_build?: number;
  update_error?: string;
  profile?: string;
  ips?: string[];
  public_host?: string;
  started_at?: string;
};

export type PairingRequest = {
  id: string;
  machine_id?: string;
  tailnet_host?: string;
  remote_addr?: string;
  requested_at?: string;
  last_seen?: string;
  denied: boolean;
  identity?: PeerIdentity;
};

export type FederationAdvertiseStatus = {
  ok: boolean;
  pairing?: "pending" | "approved" | "denied";
  pairing_message?: string;
  last_ok_at?: string;
  last_attempt_at?: string;
  last_error?: string;
};

export type FederationResponse = {
  role: string;
  profile: string;
  tailscale_enabled: boolean;
  is_gateway: boolean;
  advertise_url?: string;
  tailnet_host?: string;
  tunnel_connected?: boolean;
  auto_admit?: boolean;
  gateway_advertise_endpoint?: string;
  gateway_advertise_endpoint_tailnet?: string;
  peers?: FederationPeerRecord[];
  advertise_status?: FederationAdvertiseStatus;
  advertise_configured?: boolean;
  /** This appliance's identity as the gateway sees it (local role). */
  identity?: PeerIdentity;
};

export type StatusResponse = {
  profile?: string;
  role?: string;
  deployment_role?: string;
  gateway_advertise_endpoint?: string;
  tailscale?: boolean;
  reconcileMode?: "off" | "cluster";
  serviceStates?: Record<string, string>;
  instances?: ServiceInstance[];
  messages?: string[];
  error?: string;
  machineId?: string;
  backup?: {
    ready?: boolean;
    credentials_configured?: boolean;
    remote_metadata_ready?: boolean;
    implementation_status?: string;
    bucket?: string;
    config_prefix?: string;
    data_prefix?: string;
  };
};

export type BackupDestinationView = {
  id: string;
  is_primary?: boolean;
  label: string;
  provider?: string;
  endpoint: string;
  bucket: string;
  enabled: boolean;
  credentials_configured: boolean;
  ready: boolean;
  status: string;
  last_test_at?: string;
  last_test_ok?: boolean;
  last_test_message?: string;
  last_upload_at?: string;
  last_inventory_at?: string;
  bytes?: number;
  objects?: number;
  last_error?: string;
  schedule_lag?: string;
};

export type BackupConfigResponse = {
  machine_id: string;
  layout: BackupTargetResponse["layout"];
  scope?: {
    data_service_types: string[];
  };
  policy: {
    schedule: string;
    replication_factor: number;
    retention_preset?: "light" | "standard" | "extended";
    retention_slots?: {
      recent: number;
      daily: number;
      weekly: number;
      monthly: number;
    };
    data_retention_days: number;
    config_keep_count: number;
    include_config: boolean;
  };
  destinations: BackupDestinationView[];
  backup_ready: boolean;
  replication_ready: boolean;
  ready_destination_count: number;
  enabled_destination_count: number;
  implementation_status: string;
  last_run_at?: string;
  /** "<type>/<id>" → ISO time of that instance's last data upload. */
  last_backup_by_instance?: Record<string, string>;
  credentials_secret: string;
};

export type BackupTargetResponse = {
  machine_id: string;
  layout: {
    bucket: string;
    config_prefix: string;
    data_prefix: string;
    preflight_key: string;
  };
  remote: {
    endpoint: string;
  };
  credentials_secret: string;
  credentials_configured: boolean;
  remote_metadata_ready: boolean;
  backup_ready: boolean;
  last_test_at?: string;
  last_test_ok?: boolean;
  last_test_message?: string;
  implementation_status: string;
};

export type DiagnosticCheck = {
  name: string;
  ok: boolean;
  detail?: string;
};

export type DiagnosticInstanceResult = {
  type: string;
  id: string;
  display_name?: string;
  cluster_state: string;
  ok: boolean;
  skipped?: boolean;
  skipped_reason?: string;
  duration_ms: number;
  summary: string;
  public_host?: string;
  checks?: DiagnosticCheck[];
};

export type DiagnosticsRunResponse = {
  started_at: string;
  results: DiagnosticInstanceResult[];
};

export type ConnectionBlock = {
  use?: string;
  host?: string;
  postgres?: string;
  mysql?: string;
  mongodb?: string;
  redis?: string;
  s3_http?: string;
  qdrant_http?: string;
  qdrant_grpc?: string;
  searxng_http?: string;
  kafka_bootstrap?: string;
  schema_registry_http?: string;
  unimeter_api?: string;
  unimeter_health_http?: string;
  bunqueue_tcp?: string;
  bunqueue_health_http?: string;
  browserless_http?: string;
  browserless_ws?: string;
  lightpanda_http?: string;
  lightpanda_ws?: string;
  lightpanda_mcp_http?: string;
  forgejo_http?: string;
  silverbullet_http?: string;
  admin_ui_http?: string;
  databases?: { name: string; url: string }[];
  victorialogs_http?: string;
  mempalace_mcp_http?: string;
  mempalace_health_http?: string;
  mcp_servers_config?: string;
  mcp_claude_code?: string;
  log_tenants?: {
    name: string;
    account_id: number;
    project_id: number;
    insert_url?: string;
    select_url?: string;
  }[];
};

export type ConnectionAudience = "edge" | "in_cluster";

export type ConnectionsResponse = {
  instances?: {
    id: string;
    type: string;
    display_name?: string;
    route_id?: string;
    public_path?: string;
    /** Single copy-paste credential block for this service (includes secrets). */
    use?: string;
    postgres?: string;
    mysql?: string;
    mongodb?: string;
    redis?: string;
    s3_http?: string;
    qdrant_http?: string;
    qdrant_grpc?: string;
    searxng_http?: string;
    kafka_bootstrap?: string;
    schema_registry_http?: string;
    unimeter_api?: string;
    unimeter_health_http?: string;
  bunqueue_tcp?: string;
  bunqueue_health_http?: string;
    browserless_http?: string;
    browserless_ws?: string;
    lightpanda_http?: string;
    lightpanda_ws?: string;
    lightpanda_mcp_http?: string;
    forgejo_http?: string;
    silverbullet_http?: string;
    victorialogs_http?: string;
    mempalace_mcp_http?: string;
    mempalace_health_http?: string;
    mcp_servers_config?: string;
    mcp_claude_code?: string;
    log_tenants?: ConnectionBlock["log_tenants"];
    admin_ui_http?: string;
    in_cluster?: ConnectionBlock;
  }[];
  notes?: string;
  in_cluster_notes?: string;
};

export type CreateInstanceFromBackupResult = {
  source_type: string;
  source_instance_id: string;
  backup_id: string;
  /** True when restore continues in the background after create returns. */
  restore_pending?: boolean;
  restore_ok: boolean;
  restore_error?: string;
};

export type CreateInstanceResponse = {
  instance: ServiceInstance;
  credentials: ServiceInstance["credentials"];
  use?: string;
  from_backup?: CreateInstanceFromBackupResult;
};

export type OpenRouterAccountView = {
  id: string;
  /** Names the provider in "alias/model". */
  alias?: string;
  label: string;
  enabled: boolean;
  kind: "openrouter" | "openai_compat";
  base_url: string;
  notes?: string;
  has_api_key: boolean;
  upstream_label?: string;
  key_tail?: string;
  upstream_user_id?: string;
  key_fingerprint?: string;
  /** Detected upstream vendor, e.g. "Groq". */
  provider?: string;
  /** Today's (UTC) consumed Workers AI neurons for Cloudflare providers (cached). */
  neurons_used?: number;
};

export type GatewayAccessKeyView = {
  id: string;
  name: string;
  enabled: boolean;
  created_at?: string;
  expires_at?: string;
  last_used_at?: string;
  request_count: number;
  expired: boolean;
  key_tail?: string;
  /** OpenRouter only: model allowlist. Empty or absent means all models. */
  allowed_models?: string[];
  /** Kinds of calls the key may make; absent means all. */
  allowed_capabilities?: string[];
};

export type OpenRouterModelOption = {
  id: string;
  name: string;
};

export type MailAccountView = {
  id: string;
  label: string;
  enabled: boolean;
  address: string;
  provider?: string;
  has_secret: boolean;
  notes?: string;
};

export type MailConfigResponse = {
  enabled: boolean;
  gateway_token_configured: boolean;
  gateway_public_path: string;
  gateway_direct_path: string;
  gateway_local_base_url?: string;
  access_keys: GatewayAccessKeyView[];
  accounts: MailAccountView[];
  runtime: {
    enabled: boolean;
    configured: boolean;
    last_account_id?: string;
    enabled_account_count: number;
  };
};

export type MCPToolStatus = {
  name: string;
  description: string;
  enabled: boolean;
  ready: boolean;
  message?: string;
  destructive?: boolean;
};

export type MCPSendLogEntry = {
  time: string;
  to: string;
  subject: string;
  bytes: number;
  body_hash: string;
  outcome: "ok" | "deduped" | "error";
  account_id?: string;
  error?: string;
};

export type MCPConfigResponse = {
  enabled: boolean;
  token_configured: boolean;
  public_path: string;
  local_base_url?: string;
  access_keys: GatewayAccessKeyView[];
  runtime: {
    enabled: boolean;
    configured: boolean;
    tools: MCPToolStatus[];
    calls: number;
    last_call?: string;
    last_error?: string;
    auth_failures: number;
    last_auth_failure?: string;
    mail_limit_per_hour: number;
    mail_limit_per_day: number;
  };
  send_log: MCPSendLogEntry[];
};

export type LLMRouteTarget = {
  account_id: string;
  model: string;
  /** Speech routes: replaces the requested voice. */
  voice?: string;
};

export type LLMRouteTier = {
  strategy: "round_robin" | "priority";
  targets: LLMRouteTarget[];
};

/** A client-facing model name backed by ordered fallback tiers. */
export type LLMRoute = {
  name: string;
  /** What the route does; absent means chat. */
  capability?: string;
  tiers: LLMRouteTier[];
};

export type OpenRouterConfigResponse = {
  enabled: boolean;
  gateway_token_configured: boolean;
  gateway_public_path: string;
  gateway_direct_path: string;
  gateway_local_base_url?: string;
  access_keys: GatewayAccessKeyView[];
  accounts: OpenRouterAccountView[];
  routes: LLMRoute[];
  runtime: {
    enabled: boolean;
    configured: boolean;
    last_account_id?: string;
    enabled_account_count: number;
  };
};

export type LLMStats = {
  /** Upstream attempts. */
  calls: number;
  errors: number;
  retries: number;
  /** What clients saw: a failover that succeeded is one served request. */
  requests: number;
  served: number;
  error_rate: number;
  p50_ms: number;
  p95_ms: number;
  avg_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  /** As reported by providers; zero when they don't say. */
  cost_usd: number;
  error_kinds?: Record<string, number>;
};

export type LLMPoint = {
  /** Unix ms at the start of the step. */
  t: number;
  calls: number;
  errors: number;
  top_error?: string;
  prompt_tokens: number;
  completion_tokens: number;
  p50_ms: number;
  p95_ms: number;
};

export type LLMModelStats = LLMStats & {
  model: string;
};

export type LLMChild = LLMModelStats & {
  provider?: string;
  served?: LLMModelStats[];
};

export type LLMHealth = "healthy" | "degraded" | "unhealthy" | "idle";

/** One row of a pivot; key is a provider id, model id or route name ("" = no route). */
export type LLMGroup = LLMStats & {
  key: string;
  status: LLMHealth;
  series: LLMPoint[];
  children: LLMChild[];
};

export type LLMProviderMetrics = LLMStats & {
  id: string;
  label: string;
  kind: "openrouter" | "openai_compat";
  base_url: string;
  enabled: boolean;
  status: LLMHealth | "cooling" | "disabled";
  circuit_state?: "closed" | "open" | "half_open";
  failures?: number;
  cooldown_until_ms?: number;
  cooldown_reason?: string;
  cooling_models?: {
    model: string;
    reason: string;
    state?: "closed" | "open" | "half_open";
    failures?: number;
    until_ms: number;
  }[];
  series: LLMPoint[];
  children: LLMChild[];
};

export type LLMRecentCall = {
  ts: number;
  p: string;
  m?: string;
  rm?: string;
  s: number;
  e?: string;
  l: number;
  t?: number;
  st?: boolean;
  pt?: number;
  ct?: number;
  a?: number;
  /** Route the client asked for. */
  r?: string;
  /** Groups the attempts of one request. */
  q?: string;
};

export type LLMMetricsResponse = {
  window_hours: number;
  bucket_minutes: number;
  total: LLMStats;
  series: LLMPoint[];
  providers: LLMProviderMetrics[];
  models: LLMGroup[];
  routes: LLMGroup[];
  recent: LLMRecentCall[];
  /** Capabilities with traffic in the window, regardless of the filter. */
  capabilities: string[];
};

export type OverviewComponent = {
  key: string;
  kind: "platform" | "instance";
  name: string;
  type?: string;
  instance_id?: string;
  desired: boolean;
  state: string;
  helm_status?: string;
  revision?: number;
  reason?: string;
  pods_ready?: number;
  pods_total?: number;
  release: string;
};

export type VaultStatus = {
  revision: number;
  unlocked: boolean;
};

export type VaultProject = {
  id: string;
  name: string;
  created_at: string;
};

export type VaultEnvironment = {
  id: string;
  project_id: string;
  name: string;
  created_at: string;
};

export type VaultSecret = {
  name: string;
  value?: string;
  description?: string;
  updated_at?: string;
};

export type BlueprintStatus = {
  authenticated: boolean;
  login?: string;
  client_configured: boolean;
  repository?: string;
  branch?: string;
  default_upstream_branch?: string;
  generation: number;
  remote_generation?: number;
  last_sync_at?: string;
  last_commit_sha?: string;
  sync_status: string;
  crypto_unlocked: boolean;
  import_required: boolean;
  last_push_error?: string;
  machine_id?: string;
  remote_machine_id?: string;
  machine_id_mismatch: boolean;
  bundle_present: boolean;
  needs_onboarding: boolean;
  discovered_repository?: string;
  key_id?: string;
  /** Whether GitHub can be used right now; blocking states replace sign-in/onboarding. */
  github_api?: GitHubHealth;
  /** The blueprint repo could not be read, so bundle_present/needs_onboarding are unknown. */
  remote_check_failed?: boolean;
};

export type GitHubHealthState =
  | "ok"
  | "rate_limited"
  | "forbidden"
  | "unauthorized"
  | "payment_required"
  | "unavailable"
  | "unreachable"
  | "error";

export type GitHubHealth = {
  state: GitHubHealthState;
  /** Sign-in, onboarding and blueprint sync cannot work while this is set. */
  blocking: boolean;
  http_status?: number;
  title: string;
  message?: string;
  hint?: string;
  steps?: string[];
  reset_at?: string;
  retry_after_seconds?: number;
  limit?: number;
  remaining?: number;
  sso_url?: string;
  request_id?: string;
  token_present: boolean;
  latency_ms?: number;
  checked_at: string;
};

export type SystemCheckState = "ok" | "warn" | "fail" | "off";

export type SystemCheck = {
  id: string;
  group: "github" | "platform";
  name: string;
  state: SystemCheckState;
  summary: string;
  detail?: string;
  hint?: string;
  latency_ms?: number;
  blocking?: boolean;
  github?: GitHubHealth;
};

export type SystemHealthReport = {
  checked_at: string;
  overall: SystemCheckState;
  checks: SystemCheck[];
};

export type BlueprintAuthorizeResponse = {
  flow: "code" | "device";
  authorize_url?: string;
  state?: string;
  user_code?: string;
  verification_uri?: string;
  device_code?: string;
  interval?: number;
  expires_in?: number;
};

export type RestoreChainState = {
  phase: string;
  settings_restored: boolean;
  data_restored: boolean;
  data_objects: number;
  error?: string;
  started_at?: string;
  finished_at?: string;
  phases?: string[];
  running: boolean;
};

export type OverviewHistoryEvent = {
  at: string;
  key: string;
  kind: string;
  state: string;
  detail?: string;
  helm_status?: string;
};

export type ActivityHistoryResponse = {
  history: OverviewHistoryEvent[];
  history_hours: number;
};

export type VitalsPoint = {
  at: string;
  percent: number;
};

export type VitalsMeter = {
  used_bytes?: number;
  total_bytes?: number;
  percent: number;
  known: boolean;
  observed_at?: string;
  not_running?: boolean;
  volume_labels?: string[];
  series?: VitalsPoint[];
};

export type VitalsRow = {
  key: string;
  name: string;
  kind: string;
  type?: string;
  running: boolean;
  rank_driver?: string;
  memory: VitalsMeter;
  cpu: VitalsMeter;
  disk: VitalsMeter;
  running_since?: string;
  pod_phase?: string;
  restart_count?: number;
  last_termination_reason?: string;
  pod_ready?: boolean;
  waiting_reason?: string;
};

export type VitalsSnapshot = {
  collected_at: string;
  stale: boolean;
  collecting: boolean;
  scarce_resource?: string;
  machine: {
    memory_used_bytes: number;
    memory_total_bytes: number;
    disk_used_bytes: number;
    disk_total_bytes: number;
    cpu_percent: number;
    memory_series?: VitalsPoint[];
    disk_series?: VitalsPoint[];
    cpu_series?: VitalsPoint[];
    pressure_memory?: boolean;
    pressure_disk?: boolean;
    pressure_pid?: boolean;
  };
  unaccounted?: {
    memory_bytes: number;
    disk_bytes: number;
    cpu_percent: number;
  };
  rows: VitalsRow[];
};

export type DiskUsageInfo = {
  total_bytes: number;
  used_bytes: number;
  avail_bytes: number;
};

export type DiskCleanupCategory = {
  id: string;
  label: string;
  description: string;
  risk: "safe" | "review" | "protected";
  default_selected: boolean;
  available: boolean;
  reason?: string;
  bytes: number;
  item_count?: number;
};

export type DiskScanResponse = {
  scanned_at: string;
  disk: DiskUsageInfo;
  categories: DiskCleanupCategory[];
};

export type DiskCleanupCategoryResult = {
  id: string;
  label: string;
  state: "pending" | "running" | "done" | "skipped" | "failed";
  reclaimed_bytes: number;
  message?: string;
  duration_ms?: number;
};

export type DiskCleanupJobSnapshot = {
  state: "idle" | "running" | "done" | "failed";
  percent: number;
  phase: string;
  message: string;
  current_category?: string;
  started_at?: string;
  finished_at?: string;
  before_disk: DiskUsageInfo;
  after_disk: DiskUsageInfo;
  total_reclaimed_bytes: number;
  results?: DiskCleanupCategoryResult[];
  error?: string;
};

export type OverviewResponse = {
  generated_at: string;
  reconcileMode: string;
  profile?: string;
  role?: string;
  tailscale?: boolean;
  machineId?: string;
  backup_ready?: boolean;
  components: OverviewComponent[];
  summary: {
    running: number;
    stopped: number;
    pending: number;
    degraded: number;
    other: number;
  };
  history: OverviewHistoryEvent[];
  history_hours: number;
  vitals?: VitalsSnapshot;
  warnings?: string[];
};
export type ConnectivityState =
  | "connected"
  | "degraded"
  | "offline"
  | "never"
  | "no_data"
  | "unknown";

export type ConnectivityPeer = {
  id: string;
  machine_id?: string;
  tailnet_host?: string;
  tunnel_connected?: boolean;
  duplicate_machine_id: boolean;
  last_seen?: string;
  heartbeat_fresh: boolean;
  probe_known: boolean;
  probe_reachable: boolean;
  probe_checked_at?: string;
  probe_error?: string;
  state: ConnectivityState;
  state_since?: string;
  state_since_capped: boolean;
  observed_seconds: number;
  strip: ConnectivityState[];
  identity?: PeerIdentity;
  approved_at?: string;
  remote_addr?: string;
  pending_update_build?: number;
  pending_update_requested_at?: string;
};

export type ConnectivityResponse = {
  role: string;
  is_gateway: boolean;
  peer_view_enabled: boolean;
  window_start?: string;
  window_hours: number;
  bin_minutes: number;
  gateway_alive_at?: string;
  monitoring_since?: string;
  heartbeat_stale_seconds: number;
  probe_interval_seconds: number;
  counts: Partial<Record<ConnectivityState, number>>;
  peers: ConnectivityPeer[];
  pairing_requests: PairingRequest[];
};

export type UpdateStatus = {
  installed_build: number;
  latest_build?: number;
  source?: "release" | "dev";
  update_available: boolean;
  checkable: boolean;
  checked_at: string;
  error?: string;
  command: string;
  apply?: UpdateApply;
};

export type UpdateApply = {
  phase: "running" | "succeeded" | "failed";
  target_build?: number;
  started_at?: string;
  log_tail?: string;
};

/** Result of dry-running a provider (URL, key, model list) before adding it. */
export type ProviderValidation = {
  ok: boolean;
  error?: string;
  kind: string;
  base_url: string;
  host: string;
  /** Upstream recognised from the base URL host, key prefix or local port. */
  provider?: { id: string; name: string; source: "host" | "key_prefix" | "port" | "domain" };
  checks: {
    name: string;
    status: "ok" | "warn" | "fail" | "skipped";
    message?: string;
    latency_ms?: number;
  }[];
  key?: {
    label?: string;
    tail?: string;
    provisioning?: boolean;
    management?: boolean;
    limit?: number | null;
    usage?: number | null;
  };
  models?: {
    count: number;
    sample?: string[];
    vendors?: { name: string; count: number }[];
  };
  duplicate?: { id: string; label: string };
};

/** One model as listed by a specific configured provider. */
export type CatalogModel = {
  id: string;
  name: string;
  owned_by?: string;
  context_length?: number;
  max_output?: number;
  /** USD per million tokens. */
  input_price?: number;
  output_price?: number;
  free?: boolean;
  /** The provider's own tier name, e.g. "plan". */
  access?: string;
  vision?: boolean;
  /** What the model does; absent when the provider gives no clue. */
  capability?: string;
  tools?: boolean;
  quota?: {
    weekly_usd: number;
    remaining_usd: number;
    tokens_left?: number;
    resets_at?: string;
  };
};

/** A configured provider and the models its own key can list. */
export type CatalogProvider = {
  account_id: string;
  alias: string;
  /** The provider is usable but its model list couldn't be read. */
  failed?: boolean;
  label: string;
  kind: "openrouter" | "openai_compat";
  host: string;
  /** Detected vendor name, e.g. "Groq". */
  provider?: string;
  models: CatalogModel[];
  error?: string;
};
