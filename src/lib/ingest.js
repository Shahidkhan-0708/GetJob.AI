/**
 * Simplified MapReduce-inspired batch worker reassignment (single-process),
 * NOT a distributed multi-node cluster.
 * Interactive 3-worker MapReduce + crash reassignment demo: /mapreduce-demo
 */
import crypto from 'crypto';
import { appendWal, recordMapReduceSummary, recordRequestMetric } from './wal.js';
import { chunkJob, setIndexedCorpus, getIndexedCorpus } from './retrieval.js';

/**
 * Split listings into fixed-size chunks (PDF Part B: 100 listings per chunk).
 */
export function split(listings = [], chunkSize = 100) {
  const chunks = [];
  for (let i = 0; i < listings.length; i += chunkSize) {
    chunks.push(listings.slice(i, i + chunkSize));
  }
  return chunks;
}

const KNOWN_SKILLS = [
  'Node.js', 'TypeScript', 'JavaScript', 'Python', 'Go', 'Rust', 'Java', 'React',
  'PostgreSQL', 'pgvector', 'Redis', 'Kafka', 'Docker', 'Kubernetes', 'AWS',
  'FastAPI', 'Express', 'RAG', 'LLM', 'BM25', 'PyTorch', 'OpenAI', 'SQL',
];

/**
 * Map phase: parse each job listing to extract skills, salary, location, and chunk.
 */
export function mapListing(job) {
  const text = `${job.title || ''} ${job.description || ''}`;
  const extractedSkills = Array.isArray(job.skills) && job.skills.length > 0
    ? job.skills
    : KNOWN_SKILLS.filter((skill) => text.toLowerCase().includes(skill.toLowerCase()));

  const salaryMatch = text.match(/([$₹]\s?\d[\d,.]*\s?[kKlL]?(?:\s?-\s?[$₹]?\s?\d[\d,.]*\s?[kKlL]?)?)/);
  const normalized = {
    id: job.id || `job-${crypto.createHash('sha1').update(`${job.company}:${job.title}:${job.url || ''}`).digest('hex').slice(0, 10)}`,
    title: job.title || 'Untitled Role',
    company: job.company || 'Unknown Company',
    location: job.location || 'Remote / Unspecified',
    salary: job.salary || job.salary_range || (salaryMatch ? salaryMatch[1] : null),
    skills: extractedSkills,
    description: job.description || '',
    url: job.url || '',
    posted_at: job.posted_at || new Date().toISOString(),
    category: job.category || 'general',
  };

  return {
    key: `${normalized.company.toLowerCase()}::${normalized.title.toLowerCase()}`,
    value: {
      ...normalized,
      chunk: chunkJob(normalized),
    },
  };
}

/**
 * Reduce phase: deduplicate mapped listings and rank by freshness + skill coverage.
 */
export function reduceListings(mappedItems = []) {
  const grouped = new Map();
  for (const entry of mappedItems) {
    const existing = grouped.get(entry.key);
    if (!existing || entry.value.skills.length > existing.skills.length) {
      grouped.set(entry.key, entry.value);
    }
  }

  return Array.from(grouped.values()).sort((a, b) => {
    const freshDiff = (a.chunk?.freshnessDays ?? 999) - (b.chunk?.freshnessDays ?? 999);
    if (freshDiff !== 0) return freshDiff;
    return b.skills.length - a.skills.length;
  });
}

const defaultPrimaryWorker = {
  name: 'worker-1',
  async process(chunk) {
    return chunk.map(mapListing);
  },
};

const defaultSecondaryWorker = {
  name: 'worker-2',
  async process(chunk) {
    return chunk.map(mapListing);
  },
};

/**
 * MapReduce Coordinator (Dean & Ghemawat 2004):
 * Splits listings into chunks of 100, dispatches to primary worker,
 * and reassigns failed chunks to secondary worker.
 */
export async function ingestListings(
  listings = [],
  {
    chunkSize = 100,
    primaryWorker = defaultPrimaryWorker,
    secondaryWorker = defaultSecondaryWorker,
    simulateCrashChunkIndex = null,
    updateCorpus = true,
  } = {}
) {
  const started = performance.now();
  const chunks = split(listings, chunkSize);

  const coordinatorState = {
    totalListings: listings.length,
    chunkSize,
    totalChunks: chunks.length,
    completedChunks: 0,
    reassignedChunks: 0,
    deadLetterChunks: 0,
    chunkLogs: [],
  };

  appendWal('MAPREDUCE_STARTED', {
    totalListings: listings.length,
    totalChunks: chunks.length,
    chunkSize,
  });

  const mappedResults = [];

  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx];
    try {
      if (simulateCrashChunkIndex === idx) {
        throw new Error(`Simulated crash in ${primaryWorker.name} on chunk ${idx}`);
      }
      const mapped = await primaryWorker.process(chunk, idx);
      mappedResults.push(...mapped);
      coordinatorState.completedChunks += 1;
      coordinatorState.chunkLogs.push({ chunkIndex: idx, size: chunk.length, worker: primaryWorker.name, status: 'completed' });
    } catch (primaryErr) {
      console.log('Worker crashed, reassigning');
      appendWal('WORKER_CRASH_REASSIGNED', { chunkIndex: idx, error: primaryErr.message });
      coordinatorState.reassignedChunks += 1;

      try {
        const mapped = await secondaryWorker.process(chunk, idx);
        mappedResults.push(...mapped);
        coordinatorState.completedChunks += 1;
        coordinatorState.chunkLogs.push({
          chunkIndex: idx,
          size: chunk.length,
          worker: secondaryWorker.name,
          status: 'reassigned_completed',
          reason: primaryErr.message,
        });
      } catch (secondaryErr) {
        coordinatorState.deadLetterChunks += 1;
        recordRequestMetric({ deadLetterDelta: 1, latencyMs: 0 });
        appendWal('MAPREDUCE_CHUNK_DEAD_LETTER', { chunkIndex: idx, error: secondaryErr.message });
        coordinatorState.chunkLogs.push({
          chunkIndex: idx,
          size: chunk.length,
          worker: secondaryWorker.name,
          status: 'dead_letter',
          error: secondaryErr.message,
        });
      }
    }
  }

  const reduced = reduceListings(mappedResults);
  if (updateCorpus && reduced.length > 0) {
    setIndexedCorpus([...getIndexedCorpus(), ...reduced]);
  }

  const latencyMs = Number((performance.now() - started).toFixed(2));
  const summary = {
    ...coordinatorState,
    deduplicatedCount: reduced.length,
    duplicatesRemoved: mappedResults.length - reduced.length,
    latencyMs,
    finishedAt: new Date().toISOString(),
  };

  recordMapReduceSummary(summary);
  return { summary, jobs: reduced };
}
