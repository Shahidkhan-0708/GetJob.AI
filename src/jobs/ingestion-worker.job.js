import cron from 'node-cron';
import { processIngestionQueue } from '../services/ingestion-queue.service.js';
import { logger } from '../utils/logger.js';

let running = false;
let missingTableWarned = false;

/**
 * Every minute, drain due ingestion jobs from Postgres. Overlap-safe:
 * a slow drain skips the next tick, and claim_ingestion_job's
 * SKIP LOCKED makes multiple instances safe anyway.
 */
export function scheduleIngestionWorker() {
  cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;
    try {
      const summary = await processIngestionQueue({ maxJobs: 5 });
      if (summary.processed > 0) {
        logger.info(`[Ingestion Worker] processed=${summary.processed} completed=${summary.completed} failed=${summary.failed} dead_letter=${summary.deadLetter}`);
      }
    } catch (err) {
      const text = `${err.code || ''} ${err.message || ''}`;
      if (text.includes('ingestion_jobs') || text.includes('claim_ingestion_job')) {
        if (!missingTableWarned) {
          missingTableWarned = true;
          logger.warn('[Ingestion Worker] ingestion_jobs table/function missing — apply db/migrations/20240101001300_ingestion_jobs.sql. Worker idle until then.');
        }
      } else {
        logger.error(`[Ingestion Worker] drain failed: ${err.message}`);
      }
    } finally {
      running = false;
    }
  });
  logger.info('Scheduled job: Ingestion Worker (every minute)');
}
