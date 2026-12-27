import { createClient } from '@supabase/supabase-js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

// Ensure WebSocket constructor exists in Node <22 runtimes for Supabase client
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = class WebSocket {};
}

let supabaseInstance = null;

// Test seam: API tests inject an in-memory fake so routes run in-process
// without a live Supabase. Production code never calls this.
export function setSupabaseClientForTests(client) {
  supabaseInstance = client;
}

export function getSupabaseClient() {
  if (supabaseInstance) return supabaseInstance;

  if (!config.supabase.url || !config.supabase.serviceKey || config.supabase.url.includes('mock')) {
    logger.warn('Supabase URL/Key missing or set to mock. Using mock client placeholder.');
    return createMockSupabase();
  }

  supabaseInstance = createClient(config.supabase.url, config.supabase.serviceKey, {
    auth: { persistSession: false },
  });

  return supabaseInstance;
}

function createMockSupabase() {
  // Chainable, thenable query builder: every filter/modifier returns the
  // builder, terminal calls resolve to an empty result. Keeps unit tests
  // and local runs without Supabase credentials from crashing on shapes
  // like .select().eq().maybeSingle().
  const builder = () => {
    const query = {
      select: () => query,
      insert: () => query,
      update: () => query,
      upsert: () => query,
      delete: () => query,
      eq: () => query,
      neq: () => query,
      in: () => query,
      is: () => query,
      lte: () => query,
      gte: () => query,
      order: () => query,
      limit: () => query,
      single: async () => ({ data: null, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
    };
    return query;
  };
  return {
    from: () => builder(),
    rpc: async () => ({ data: [], error: null }),
  };
}
