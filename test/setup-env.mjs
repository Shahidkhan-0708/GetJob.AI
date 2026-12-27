// Test environment defaults, loaded via `node --import` before any test
// file (and therefore before src/config/env.js reads process.env).
// Production config refuses to start without secrets; tests get explicit
// dummy values instead of weakening that check. Real values in the
// environment always win.
process.env.NODE_ENV ??= 'development';
process.env.ALLOW_DEV_AUTH_BYPASS ??= 'true';
// Importing src/server.js in tests must not start cron jobs or listen.
process.env.VERCEL ??= '1';
process.env.ADMIN_API_KEY ??= 'test-admin-key-0123456789abcdefghij';
process.env.UNSUBSCRIBE_JWT_SECRET ??= 'test-unsubscribe-secret-0123456789ab';
process.env.WEBHOOK_SECRET ??= 'test-webhook-secret-0123456789abcdef';
