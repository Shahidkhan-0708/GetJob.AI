import crypto from 'crypto';
import '../config/env.js';
import { logger } from '../utils/logger.js';

const INSECURE_PLACEHOLDER_KEYS = new Set([
  'dev_admin_key_123',
  'your_secure_admin_api_key',
  'your_real_mode_api_key',
]);

function firstNonEmpty(...values) {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

/**
 * Constant-time string comparison using SHA-256 digests + crypto.timingSafeEqual
 * so differing key lengths never throw and do not leak key length via timing.
 */
export function timingSafeEqualKey(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (provided.length === 0 || expected.length === 0) return false;

  const providedHash = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

/**
 * Resolve the server API key for Real Mode.
 * Returns null if unset or left at an insecure placeholder value.
 */
function resolveExpectedApiKey(overrideKey) {
  const candidate = firstNonEmpty(
    overrideKey,
    process.env.API_KEY,
    process.env.ADMIN_API_KEY,
  );

  if (!candidate || INSECURE_PLACEHOLDER_KEYS.has(candidate)) {
    return null;
  }
  return candidate;
}

/**
 * Create Express middleware validating the `x-api-key` request header
 * using `crypto.timingSafeEqual`. Fails closed when no real API key is set.
 */
export function createApiKeyMiddleware(options = {}) {
  return function apiKeyMiddleware(req, res, next) {
    const expectedKey = resolveExpectedApiKey(options.expectedKey);
    if (!expectedKey) {
      logger.error('API key middleware rejected request: API_KEY / ADMIN_API_KEY is not configured for Real Mode.');
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'Server API key is not configured for Real Mode.',
      });
    }

    const headerValue = req.headers?.['x-api-key'];
    const providedKey = typeof headerValue === 'string' ? headerValue.trim() : '';

    if (!timingSafeEqualKey(providedKey, expectedKey)) {
      logger.warn('Unauthorized API request rejected by apiKey middleware', { ip: req.ip });
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid or missing x-api-key header.',
      });
    }

    req.apiKeyAuthenticated = true;
    return next();
  };
}

export const requireApiKey = createApiKeyMiddleware();
export const apiKeyMiddleware = requireApiKey;
export default requireApiKey;
