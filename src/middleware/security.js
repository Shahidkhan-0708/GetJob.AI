import { config } from '../config/env.js';

/**
 * Baseline security headers. A strict script-src CSP is intentionally not
 * set here: the landing page and SPA need their inline styles/scripts
 * audited first. frame-ancestors/base-uri/object-src are safe to lock down.
 */
export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/**
 * CORS allowlist. Same-origin requests need no CORS headers; cross-origin
 * browser calls are only reflected for origins in CORS_ORIGINS.
 */
export function corsAllowlist(req, res, next) {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
}

/**
 * Fixed-window per-IP rate limiter.
 *
 * Note: state is per-process. On serverless/multi-instance deploys each
 * instance counts separately, so this blunts abuse rather than enforcing a
 * hard global quota. Move the store to Redis/Postgres if that matters.
 */
export function rateLimit({ windowMs = 15 * 60 * 1000, max = 300, message = 'Too many requests, please retry later.' } = {}) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Opportunistic cleanup so the map cannot grow without bound.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(ip);
    }
  }, windowMs);
  sweep.unref?.();

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    res.setHeader('RateLimit-Reset', String(Math.ceil((entry.resetAt - now) / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: 'Too Many Requests', message });
    }
    return next();
  };
}

/**
 * Cache policy: API/auth/webhook/health responses are never stored
 * (they carry per-user data); hashed static assets are immutable for a
 * year; HTML entry points always revalidate so deploys take effect.
 */
export function cacheControl(req, res, next) {
  if (/^\/(api|auth|webhooks|health)(\/|$)/.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store');
  } else if (/[-.][a-zA-Z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|svg|webp)$/i.test(req.path)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (req.path.endsWith('.html') || req.path === '/') {
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
}
