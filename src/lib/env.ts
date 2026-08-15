import "dotenv/config";

/** Typed, lazy access to environment. Missing values are `undefined`, never a throw —
 *  the POC decides per-module whether to use a live client or fall back to fixtures. */
export const env = {
  anthropicKey: process.env.ANTHROPIC_API_KEY,
  anthropicModel: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5",

  rm: {
    baseUrl: process.env.RM_BASE_URL,
    user: process.env.RM_USER,
    password: process.env.RM_PASSWORD,
    locationId: process.env.RM_LOCATION_ID ? Number(process.env.RM_LOCATION_ID) : undefined,
  },

  graph: {
    tenantId: process.env.GRAPH_TENANT_ID,
    clientId: process.env.GRAPH_CLIENT_ID,
    clientSecret: process.env.GRAPH_CLIENT_SECRET,
    mailbox: process.env.GRAPH_MAILBOX,
  },

  supabase: {
    url: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },

  triageConfidenceThreshold: Number(process.env.TRIAGE_CONFIDENCE_THRESHOLD ?? "0.8"),
};

export const rmConfigured = () =>
  Boolean(env.rm.baseUrl && env.rm.user && env.rm.password && env.rm.locationId);

export const graphConfigured = () =>
  Boolean(env.graph.tenantId && env.graph.clientId && env.graph.clientSecret && env.graph.mailbox);

export const supabaseConfigured = () =>
  Boolean(env.supabase.url && env.supabase.serviceRoleKey);
