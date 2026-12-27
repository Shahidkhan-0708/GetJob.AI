import winston from 'winston';
import { config } from '../config/env.js';

const isServerless = Boolean(process.env.VERCEL || process.env.VERCEL_SERVERLESS || process.env.AWS_LAMBDA_FUNCTION_NAME);
const isProduction = config.env === 'production';

// Production: one JSON object per line on stdout so platform log
// collectors (Docker, Heroku, Vercel) can parse level/message/meta.
// Development: human-readable, colourised.
const consoleFormat = isProduction
  ? winston.format.json()
  : winston.format.combine(
      winston.format.colorize(),
      winston.format.printf(({ timestamp, level, message, ...meta }) => {
        const { service, ...restMeta } = meta;
        const metaStr = Object.keys(restMeta).length > 0 ? JSON.stringify(restMeta) : '';
        return `[${timestamp}] [${level}]: ${message} ${metaStr}`.trimEnd();
      })
    );

const transports = [new winston.transports.Console({ format: consoleFormat })];

// File logs only outside production/serverless: container and PaaS
// filesystems are ephemeral, stdout is the durable channel there.
if (!isServerless && !isProduction) {
  transports.push(
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' })
  );
}

export const logger = winston.createLogger({
  level: config.env === 'development' ? 'debug' : 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'outreach-backend' },
  transports,
});
