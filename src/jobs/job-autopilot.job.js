import cron from 'node-cron';
import { getSupabaseClient } from '../db/client.js';
import { processIncomingReplies } from '../services/reply.service.js';
import { logger } from '../utils/logger.js';
import { discoverJobsFromSource, saveDiscoveredJobs } from '../services/job-discovery.service.js';

/**
 * Runs one complete autonomous job search & application cycle:
 * 1. Discovers live openings across Greenhouse, Lever, and Ashby.
 * 2. Saves them idempotently (content-hash dedupe) for human review.
 * 3. Checks connected Gmail for company replies & interview invites.
 *
 * Auto-apply is intentionally NOT done here: there is no real match
 * scoring wired into this cycle yet, and applying on a fabricated score
 * would submit applications the candidate never approved.
 */
export async function runAutopilotCycle(userId = null) {
  logger.info(`[Job Autopilot] Starting autonomous cycle for user: ${userId || 'all enabled'}`);
  const supabase = getSupabaseClient();
  const summary = {
    discovered: 0,
    matched: 0,
    applied: 0,
    failedSources: 0,
    repliesChecked: 0,
  };

  try {
    // 1. Fetch target candidates
    let candidateQuery = supabase
      .from('candidate_profiles')
      .select('*')
      .eq('autopilot_enabled', true);

    if (userId) {
      candidateQuery = supabase
        .from('candidate_profiles')
        .select('*')
        .eq('id', userId);
    }

    const { data: candidates, error: cErr } = await candidateQuery;
    
    // If no candidate_profiles found or table pending migration, discover for existing users in jobs
    let targetUsers = candidates || [];
    if (targetUsers.length === 0) {
      const { data: recentJobs } = await supabase
        .from('jobs')
        .select('user_id')
        .limit(10);

      const uniqueUserIds = Array.from(new Set((recentJobs || []).map(j => j.user_id).filter(Boolean)));
      targetUsers = uniqueUserIds.map(id => ({
        id,
        target_roles: ['Backend', 'Full Stack', 'Software Engineer'],
        auto_apply_score_threshold: 85,
        autopilot_enabled: true,
      }));
    }

    for (const candidate of targetUsers) {
      const roles = (candidate.target_roles || []).length > 0
        ? candidate.target_roles
        : ['Backend', 'Full Stack', 'Software Engineer'];

      for (const role of roles.slice(0, 3)) {
        try {
          // 2. Discover live openings across boards
          const defaultSources = [
            { type: 'greenhouse', token: 'stripe', company: 'Stripe' },
            { type: 'greenhouse', token: 'vercel', company: 'Vercel' },
            { type: 'greenhouse', token: 'figma', company: 'Figma' },
            { type: 'greenhouse', token: 'postman', company: 'Postman' },
            { type: 'lever', token: 'spotify', company: 'Spotify' },
            { type: 'lever', token: 'datadog', company: 'Datadog' },
            { type: 'ashby', token: 'ramp', company: 'Ramp' },
            { type: 'ashby', token: 'linear', company: 'Linear' },
          ];

          const roleKeywords = role.toLowerCase().split(/\s+/).filter(Boolean);

          for (const src of defaultSources) {
            try {
              const jobsFound = await discoverJobsFromSource(src, { role });
              const { saved } = await saveDiscoveredJobs(
                supabase, candidate.id, jobsFound, { limit: 5 },
              );
              summary.discovered += saved.length;
            } catch (srcErr) {
              // Retries already happened inside discoverJobsFromSource;
              // count and log the dead-lettered source, keep cycling.
              summary.failedSources += 1;
              logger.error(`[Job Autopilot] Discovery failed for ${src.company} (${src.type}) after retries: ${srcErr.message}`);
            }
          }
        } catch (roleErr) {
          logger.warn(`[Job Autopilot] Error processing role ${role}: ${roleErr.message}`);
        }
      }
    }

    // 4. Run Gmail reply detection
    try {
      const replyStats = await processIncomingReplies();
      summary.repliesChecked = replyStats.processed || 0;
    } catch (replyErr) {
      logger.warn(`[Job Autopilot] Gmail reply check failed: ${replyErr.message}`);
    }

    logger.info(`[Job Autopilot] Cycle complete: Discovered=${summary.discovered}, FailedSources=${summary.failedSources}, Replies=${summary.repliesChecked}`);
  } catch (err) {
    logger.error(`[Job Autopilot] Unhandled error in cycle: ${err.message}`);
  }

  return summary;
}

/**
 * Schedules the recurring 30-minute background Autopilot job
 */
export function scheduleJobAutopilot() {
  cron.schedule('*/30 * * * *', async () => {
    logger.info('[Job Autopilot] Cron triggered: Running 30-min autonomous cycle...');
    await runAutopilotCycle();
  }, {
    scheduled: true,
    timezone: 'Asia/Kolkata',
  });
  logger.info('Scheduled job: Job Search Autopilot (Every 30 min)');
}
