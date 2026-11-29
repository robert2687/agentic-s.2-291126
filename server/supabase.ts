import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedAdminClient: SupabaseClient | null = null;
let cachedSignature = '';

function resolveSupabaseCredentials(): { url: string; secretKey: string } | null {
  const url = process.env.SUPABASE_URL?.trim();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !secretKey) {
    return null;
  }
  return { url, secretKey };
}

export function hasSupabaseConfig(): boolean {
  return resolveSupabaseCredentials() !== null;
}

/**
 * Returns a server-only Supabase admin client configured with SUPABASE_URL and SUPABASE_SECRET_KEY.
 * Returns null when credentials are not configured so local-file persistence stays functional.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const creds = resolveSupabaseCredentials();
  if (!creds) {
    cachedAdminClient = null;
    cachedSignature = '';
    return null;
  }

  const signature = `${creds.url}::${creds.secretKey}`;
  if (!cachedAdminClient || cachedSignature !== signature) {
    cachedAdminClient = createClient(creds.url, creds.secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedSignature = signature;
  }

  return cachedAdminClient;
}
