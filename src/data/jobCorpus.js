/**
 * Structured job listings corpus (120 jobs: 26 primary + 94 realistic multi-region/stack distractors)
 * for RAG retrieval, 300-token chunking, and MapReduce ingest.
 * Merged with live Supabase `jobs` rows when SUPABASE_URL is configured.
 */

function daysAgoIso(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

const CORE_JOBS = [
  {
    id: 'job-backend-01',
    title: 'Senior Backend Engineer (Node.js & PostgreSQL)',
    company: 'Razorpay',
    location: 'Bengaluru, India',
    salary: '₹32L - ₹45L',
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Kafka', 'Microservices'],
    description:
      'Build high-throughput payment settlement APIs in Node.js and TypeScript backed by PostgreSQL, Redis, and Kafka. Design idempotent ledger pipelines, distributed rate limiters, and write-ahead audit logs with 99.99% uptime.',
    url: 'https://boards.greenhouse.io/razorpay/jobs/backend-01',
    posted_at: daysAgoIso(4),
    category: 'backend',
  },
  {
    id: 'job-backend-02',
    title: 'Backend Engineer — Distributed Systems (Go / Rust)',
    company: 'Stripe',
    location: 'Remote (India / Global)',
    salary: '$145k - $185k',
    skills: ['Go', 'Rust', 'Distributed Systems', 'PostgreSQL', 'gRPC', 'Dynamo'],
    description:
      'Architect low-latency payment routing services using Go and gRPC. Implement consistent hashing rings, quorum replication, hinted handoff queues, and fault-tolerant background workers at global scale.',
    url: 'https://boards.greenhouse.io/stripe/jobs/backend-02',
    posted_at: daysAgoIso(7),
    category: 'backend',
  },
  {
    id: 'job-backend-03',
    title: 'Backend Software Engineer — Python & FastAPI',
    company: 'Postman',
    location: 'Bengaluru, India (Hybrid)',
    salary: '₹24L - ₹36L',
    skills: ['Python', 'FastAPI', 'PostgreSQL', 'Docker', 'AWS', 'REST APIs'],
    description:
      'Develop scalable API workspace services in Python and FastAPI. Optimize SQL queries in PostgreSQL, build asynchronous worker queues, and maintain CI/CD pipelines on AWS ECS and Docker.',
    url: 'https://boards.greenhouse.io/postman/jobs/backend-03',
    posted_at: daysAgoIso(12),
    category: 'backend',
  },
  {
    id: 'job-backend-04',
    title: 'Backend Intern (Node.js / Express)',
    company: 'Linear',
    location: 'Remote',
    salary: '₹60k / month ($3,000/mo global)',
    skills: ['Node.js', 'Express', 'TypeScript', 'PostgreSQL', 'SQL', 'GraphQL'],
    description:
      'Fresher and student backend engineering internship working on real-time issue sync APIs, GraphQL mutations, Express middleware, and PostgreSQL indexing. Ideal for entry-level builders.',
    url: 'https://jobs.ashbyhq.com/linear/backend-intern-04',
    posted_at: daysAgoIso(3),
    category: 'backend',
  },
  {
    id: 'job-backend-05',
    title: 'Platform & Infrastructure Backend Engineer',
    company: 'Vercel',
    location: 'Remote',
    salary: '$155k - $195k',
    skills: ['Go', 'TypeScript', 'Kubernetes', 'AWS', 'Terraform', 'Caching'],
    description:
      'Own edge routing, SHA-256 content-addressed build caches, serverless cold-start optimization, and multi-region Kubernetes clusters.',
    url: 'https://boards.greenhouse.io/vercel/jobs/backend-05',
    posted_at: daysAgoIso(9),
    category: 'backend',
  },
  {
    id: 'job-backend-06',
    title: 'Java Spring Boot Backend Developer',
    company: 'Flipkart',
    location: 'Bengaluru, India',
    salary: '₹22L - ₹34L',
    skills: ['Java', 'Spring Boot', 'MySQL', 'Kafka', 'Redis', 'Microservices'],
    description:
      'Design inventory and order fulfillment microservices using Java, Spring Boot, Kafka, and Redis caching for high-traffic e-commerce sale events.',
    url: 'https://careers.flipkart.com/jobs/backend-06',
    posted_at: daysAgoIso(42),
    category: 'backend',
  },
  {
    id: 'job-backend-07',
    title: 'Database Internals & Storage Engineer',
    company: 'Supabase',
    location: 'Remote',
    salary: '$130k - $170k',
    skills: ['PostgreSQL', 'pgvector', 'C', 'Rust', 'WAL', 'Indexing'],
    description:
      'Work on managed PostgreSQL performance, HNSW pgvector indexing, write-ahead log shipping, connection pooling, and query planner extensions.',
    url: 'https://boards.greenhouse.io/supabase/jobs/backend-07',
    posted_at: daysAgoIso(6),
    category: 'backend',
  },
  {
    id: 'job-backend-08',
    title: 'Backend Engineer — Data Pipelines & MapReduce',
    company: 'Datadog',
    location: 'Pune, India / Remote',
    salary: '₹28L - ₹40L',
    skills: ['Python', 'Go', 'Kafka', 'Spark', 'MapReduce', 'ClickHouse'],
    description:
      'Process petabytes of observability metrics using MapReduce-style batch workers, partitioned Kafka consumers, and fault-tolerant task reassignment.',
    url: 'https://api.lever.co/datadog/backend-08',
    posted_at: daysAgoIso(15),
    category: 'backend',
  },
  {
    id: 'job-backend-09',
    title: 'Junior Backend Developer (Fresher Friendly)',
    company: 'Swiggy',
    location: 'Hyderabad, India',
    salary: '₹12L - ₹18L',
    skills: ['Node.js', 'Python', 'SQL', 'REST APIs', 'Docker', 'Git'],
    description:
      'Entry-level backend engineer role for freshers and recent graduates. Build delivery tracking endpoints, write unit tests, and monitor PostgreSQL latency.',
    url: 'https://careers.swiggy.com/jobs/backend-09',
    posted_at: daysAgoIso(5),
    category: 'backend',
  },
  {
    id: 'job-backend-10',
    title: 'API Security & Auth Backend Engineer',
    company: 'Auth0 / Okta',
    location: 'Delhi NCR / Gurgaon, India',
    salary: '₹26L - ₹38L',
    skills: ['Node.js', 'OAuth2', 'JWT', 'Cryptography', 'Rate Limiting', 'PostgreSQL'],
    description:
      'Implement timing-safe API key verification, OAuth2 token rotation, sliding-window rate limiters, and HMAC webhook signature validation.',
    url: 'https://careers.okta.com/jobs/backend-10',
    posted_at: daysAgoIso(38),
    category: 'backend',
  },
  {
    id: 'job-ai-01',
    title: 'AI Engineer — Retrieval-Augmented Generation (RAG)',
    company: 'OpenAI',
    location: 'San Francisco / Remote',
    salary: '$190k - $250k',
    skills: ['RAG', 'Python', 'pgvector', 'BM25', 'Reranking', 'LLMs'],
    description:
      'Build hybrid RAG pipelines combining BM25 lexical search, dense bi-encoder vector retrieval, cross-encoder reranking, and citation-grounded LLM generation with strict hallucination evaluation.',
    url: 'https://boards.greenhouse.io/openai/jobs/ai-01',
    posted_at: daysAgoIso(2),
    category: 'ai',
  },
  {
    id: 'job-ai-02',
    title: 'Machine Learning Engineer — Search & Embeddings',
    company: 'Perplexity',
    location: 'Remote',
    salary: '$175k - $230k',
    skills: ['Embeddings', 'FAISS', 'pgvector', 'DPR', 'PyTorch', 'Evaluation'],
    description:
      'Train and deploy dense passage retrievers (DPR), tune FAISS and pgvector HNSW indexes, measure Recall@5 and Faithfulness across multi-hop QA benchmarks.',
    url: 'https://jobs.ashbyhq.com/perplexity/ai-02',
    posted_at: daysAgoIso(5),
    category: 'ai',
  },
  {
    id: 'job-ai-03',
    title: 'Generative AI Intern (LLM & Agents)',
    company: 'Cursor',
    location: 'Remote',
    salary: '$4,500 / month',
    skills: ['LLM', 'TypeScript', 'Python', 'Prompt Engineering', 'RAG', 'Evaluation'],
    description:
      'Internship building code-grounded retrieval pipelines, chunking strategies (300-token context windows), and automated faithfulness benchmarks for AI coding assistants.',
    url: 'https://jobs.ashbyhq.com/cursor/ai-intern-03',
    posted_at: daysAgoIso(4),
    category: 'ai',
  },
  {
    id: 'job-ai-04',
    title: 'Applied AI Engineer — Multilingual & Hindi NLP',
    company: 'Sarvam AI',
    location: 'Bengaluru, India',
    salary: '₹30L - ₹48L',
    skills: ['NLP', 'Hindi', 'Hinglish', 'Transformers', 'Python', 'RAG'],
    description:
      'Develop bilingual Hindi and Hinglish query understanding, transliteration, semantic retrieval, and grounded voice/text generation systems for Indian enterprises.',
    url: 'https://careers.sarvam.ai/jobs/ai-04',
    posted_at: daysAgoIso(6),
    category: 'ai',
  },
  {
    id: 'job-ai-05',
    title: 'LLM Evaluation & Safety Engineer',
    company: 'Anthropic Partner Lab',
    location: 'Remote',
    salary: '$165k - $215k',
    skills: ['Evals', 'Adversarial Testing', 'Faithfulness', 'Python', 'RAG', 'Red Teaming'],
    description:
      'Design 60+ question evaluation suites covering adversarial prompt injection, out-of-scope refusal, Exact Match, Recall@5, and citation grounding verification.',
    url: 'https://careers.anthropic-partner.example/jobs/ai-05',
    posted_at: daysAgoIso(11),
    category: 'ai',
  },
  {
    id: 'job-ai-06',
    title: 'Data Scientist — NLP & Recommendation Systems',
    company: 'Spotify',
    location: 'Mumbai / Remote',
    salary: '₹28L - ₹42L',
    skills: ['Python', 'PyTorch', 'NLP', 'Vector Search', 'SQL', 'A/B Testing'],
    description:
      'Build hybrid semantic + collaborative filtering rankers, cross-encoder rerankers, and offline Recall@K evaluation pipelines.',
    url: 'https://api.lever.co/spotify/ai-06',
    posted_at: daysAgoIso(19),
    category: 'ai',
  },
  {
    id: 'job-ai-07',
    title: 'Junior ML Engineer (Fresher / New Grad)',
    company: 'Krutrim',
    location: 'Bengaluru, India',
    salary: '₹15L - ₹22L',
    skills: ['Python', 'PyTorch', 'HuggingFace', 'BART', 'RAG', 'Vector DB'],
    description:
      'Entry-level ML engineer working on seq2seq generation, passage chunking, BGE embedding inference, and multilingual Indian language datasets.',
    url: 'https://careers.olakrutrim.com/jobs/ai-07',
    posted_at: daysAgoIso(8),
    category: 'ai',
  },
  {
    id: 'job-ai-08',
    title: 'AI Agents & Workflow Automation Engineer',
    company: 'Replit',
    location: 'Remote',
    salary: '$160k - $210k',
    skills: ['TypeScript', 'Node.js', 'OpenAI', 'Playwright', 'Tool Calling', 'Evals'],
    description:
      'Build autonomous browser and coding agents with human-in-the-loop approval gates, structured JSON outputs, and deterministic fallback queues.',
    url: 'https://jobs.ashbyhq.com/replit/ai-08',
    posted_at: daysAgoIso(35),
    category: 'ai',
  },
  {
    id: 'job-ai-09',
    title: 'Computer Vision & OCR Pipeline Engineer',
    company: 'Palantir',
    location: 'Hyderabad, India',
    salary: '₹30L - ₹44L',
    skills: ['Python', 'OCR', 'Tesseract', 'PDF Parsing', 'PyTorch', 'Chunking'],
    description:
      'Extract structured knowledge from scanned PDFs and documents using OCR, chunking, and dense embedding pipelines for enterprise search.',
    url: 'https://api.lever.co/palantir/ai-09',
    posted_at: daysAgoIso(52),
    category: 'ai',
  },
  {
    id: 'job-ai-10',
    title: 'Prompt & Grounded Generation Engineer',
    company: 'Notion',
    location: 'Remote',
    salary: '$155k - $195k',
    skills: ['RAG', 'Citations', 'LLM', 'TypeScript', 'Vector Search', 'Latency Optimization'],
    description:
      'Reduce p95 RAG latency with SHA-256 semantic query caching, enforce inline [0]/[1] citations per sentence, and prevent unsupported claims.',
    url: 'https://boards.greenhouse.io/notion/jobs/ai-10',
    posted_at: daysAgoIso(10),
    category: 'ai',
  },
  {
    id: 'job-mixed-01',
    title: 'Full Stack AI Engineer (React + Node + pgvector)',
    company: 'Figma',
    location: 'Bengaluru, India / Remote',
    salary: '₹34L - ₹50L',
    skills: ['React', 'TypeScript', 'Node.js', 'pgvector', 'OpenAI', 'PostgreSQL'],
    description:
      'Ship end-to-end AI search and outreach interfaces in React 19, Vite, and Express. Own hybrid retrieval APIs, pgvector storage, citation badges, and real-time latency telemetry.',
    url: 'https://boards.greenhouse.io/figma/jobs/mixed-01',
    posted_at: daysAgoIso(3),
    category: 'mixed',
  },
  {
    id: 'job-mixed-02',
    title: 'Backend + AI Infrastructure Engineer (RAG Platform)',
    company: 'Ramp',
    location: 'Remote',
    salary: '$170k - $220k',
    skills: ['Python', 'Node.js', 'pgvector', 'Redis', 'Caching', 'OpenAI'],
    description:
      'Scale production RAG inference backends with Dynamo-style TTL caching, rate limiting, WAL audit trails, and automated cost-per-request ($/req) observability.',
    url: 'https://jobs.ashbyhq.com/ramp/mixed-02',
    posted_at: daysAgoIso(7),
    category: 'mixed',
  },
  {
    id: 'job-mixed-03',
    title: 'Software Engineer Intern — Full Stack & AI Search',
    company: 'GitLab',
    location: 'Remote',
    salary: '$3,500 / month',
    skills: ['TypeScript', 'React', 'Node.js', 'BM25', 'PostgreSQL', 'Git'],
    description:
      'Remote internship building hybrid BM25 + vector code/job search UIs, backend chunking workers, and eval dashboards.',
    url: 'https://boards.greenhouse.io/gitlab/jobs/mixed-03',
    posted_at: daysAgoIso(14),
    category: 'mixed',
  },
  {
    id: 'job-mixed-04',
    title: 'Founding Engineer — AI Career & Outreach Automation',
    company: 'GetJob Labs',
    location: 'Delhi NCR / Remote (India)',
    salary: '₹20L - ₹35L',
    skills: ['Express', 'React', 'Supabase', 'pgvector', 'MapReduce', 'OpenAI'],
    description:
      'Build MapReduce job ingestion workers, hybrid RAG retrieval, grounded recruiter outreach with citations, and live observability metrics dashboards.',
    url: 'https://careers.getjoblabs.example/jobs/mixed-04',
    posted_at: daysAgoIso(1),
    category: 'mixed',
  },
  {
    id: 'job-mixed-05',
    title: 'Backend & MLOps Engineer (Kubernetes + LLM Serving)',
    company: 'HashiCorp',
    location: 'Pune, India',
    salary: '₹29L - ₹43L',
    skills: ['Go', 'Python', 'Kubernetes', 'Docker', 'vLLM', 'Observability'],
    description:
      'Deploy scalable LLM inference clusters and backend API gateways on Kubernetes with Prometheus latency p95 tracking and dead-letter recovery.',
    url: 'https://boards.greenhouse.io/hashicorp/jobs/mixed-05',
    posted_at: daysAgoIso(47),
    category: 'mixed',
  },
  {
    id: 'job-mixed-06',
    title: 'Frontend & AI Product Engineer (React 19 + Tailwind)',
    company: 'Vercel',
    location: 'Remote',
    salary: '$150k - $190k',
    skills: ['React', 'TypeScript', 'Tailwind', 'AI SDK', 'Streaming', 'UX'],
    description:
      'Craft streaming AI search experiences, citation tooltips, and evaluation tables in React 19 and TypeScript.',
    url: 'https://boards.greenhouse.io/vercel/jobs/mixed-06',
    posted_at: daysAgoIso(11),
    category: 'mixed',
  },
];

// 94 realistic distractor jobs across companies, roles, stacks & locations
// so the retrieval index has real competition (120 total jobs).
const DISTRACTOR_TEMPLATES = [
  { role: 'Site Reliability Engineer', cat: 'backend', skills: ['Kubernetes', 'Terraform', 'Go', 'Prometheus', 'Linux', 'AWS'], desc: 'Maintain multi-AZ Kubernetes clusters, SLO error budgets, incident automation, and observability pipelines.' },
  { role: 'Payments Backend Engineer', cat: 'backend', skills: ['Java', 'Kafka', 'PostgreSQL', 'Redis', 'gRPC', 'Microservices'], desc: 'Process real-time card settlements, idempotent webhooks, and reconciliation ledgers at scale.' },
  { role: 'GraphQL API Engineer', cat: 'backend', skills: ['Node.js', 'TypeScript', 'GraphQL', 'PostgreSQL', 'Redis', 'Docker'], desc: 'Design federated GraphQL schemas, dataloader caching, and low-latency resolver middleware.' },
  { role: 'Cloud Infrastructure Engineer', cat: 'backend', skills: ['AWS', 'Terraform', 'Python', 'Docker', 'IAM', 'Networking'], desc: 'Automate VPC peering, zero-trust service meshes, and serverless compute deployments.' },
  { role: 'Search Relevance Engineer', cat: 'ai', skills: ['BM25', 'Elasticsearch', 'Python', 'Ranking', 'Embeddings', 'A/B Testing'], desc: 'Tune multi-stage lexical and semantic ranking models, query rewriting, and click-through metrics.' },
  { role: 'Applied ML Engineer — Speech & Audio', cat: 'ai', skills: ['PyTorch', 'ASR', 'Transformers', 'Python', 'CUDA', 'Streaming'], desc: 'Optimize low-latency streaming speech recognition and multilingual acoustic models.' },
  { role: 'ML Platform Engineer', cat: 'ai', skills: ['Python', 'Kubeflow', 'Ray', 'PyTorch', 'Docker', 'Feature Store'], desc: 'Operate distributed GPU training clusters, model registries, and feature pipelines.' },
  { role: 'AI Product Engineer', cat: 'mixed', skills: ['React', 'TypeScript', 'Next.js', 'OpenAI', 'Postgres', 'Tailwind'], desc: 'Build collaborative AI workspace tools, streaming UIs, and prompt evaluation harnesses.' },
  { role: 'Full Stack Growth Engineer', cat: 'mixed', skills: ['React', 'Node.js', 'TypeScript', 'PostgreSQL', 'Analytics', 'Redis'], desc: 'Ship onboarding funnels, experimentation telemetry, and transactional email workflows.' },
  { role: 'Data Engineering Intern', cat: 'backend', skills: ['Python', 'SQL', 'Airflow', 'Spark', 'PostgreSQL', 'Git'], desc: 'Assist in building ETL DAGs, warehouse schema tests, and streaming ingestion monitors.' },
];

const DISTRACTOR_COMPANIES = [
  { company: 'Atlassian', location: 'Bengaluru, India', salary: '₹28L - ₹42L' },
  { company: 'Zomato', location: 'Gurugram, India', salary: '₹22L - ₹35L' },
  { company: 'CRED', location: 'Bengaluru, India', salary: '₹30L - ₹46L' },
  { company: 'PhonePe', location: 'Pune, India', salary: '₹25L - ₹38L' },
  { company: 'Meesho', location: 'Bengaluru, India', salary: '₹24L - ₹36L' },
  { company: 'Groww', location: 'Bengaluru, India', salary: '₹22L - ₹34L' },
  { company: 'Freshworks', location: 'Chennai, India', salary: '₹20L - ₹32L' },
  { company: 'Cloudflare', location: 'Remote', salary: '$150k - $190k' },
  { company: 'Databricks', location: 'Remote / Bengaluru', salary: '$165k - $220k' },
  { company: 'Cohere', location: 'Remote', salary: '$160k - $205k' },
];

const DISTRACTOR_JOBS = Array.from({ length: 94 }, (_, idx) => {
  const tmpl = DISTRACTOR_TEMPLATES[idx % DISTRACTOR_TEMPLATES.length];
  const comp = DISTRACTOR_COMPANIES[Math.floor(idx / DISTRACTOR_TEMPLATES.length) % DISTRACTOR_COMPANIES.length];
  const ageDays = (idx % 7 === 0) ? 34 + (idx % 20) : 2 + (idx % 25);
  const num = String(idx + 1).padStart(3, '0');
  return {
    id: `job-dist-${num}`,
    title: `${tmpl.role} (${comp.company} Team #${(idx % 5) + 1})`,
    company: comp.company,
    location: comp.location,
    salary: comp.salary,
    skills: tmpl.skills,
    description: `${tmpl.desc} Collaborates across ${comp.location} engineering squads on reliability and throughput.`,
    url: `https://careers.${comp.company.toLowerCase().replace(/[^a-z0-9]/g, '')}.example/jobs/dist-${num}`,
    posted_at: daysAgoIso(ageDays),
    category: tmpl.cat,
  };
});

export const JOB_CORPUS = [...CORE_JOBS, ...DISTRACTOR_JOBS];
