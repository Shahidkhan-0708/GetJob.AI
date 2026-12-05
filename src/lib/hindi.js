/**
 * Hindi / Hinglish query normalization and bilingual term expansion
 * (Modification 4 in PDF Part E).
 */

const HINDI_HINGLISH_MAP = {
  // Job / work intent
  'नौकरी': ['job', 'role', 'hiring'],
  'काम': ['job', 'work', 'role'],
  'naukri': ['job', 'role', 'hiring'],
  'kaam': ['job', 'work', 'role'],
  'bharti': ['hiring', 'job'],
  'vacancy': ['job', 'opening'],

  // Engineering roles & domains
  'बैकएंड': ['backend', 'api', 'server', 'node', 'python', 'go'],
  'फ्रंटएंड': ['frontend', 'react', 'typescript', 'ui'],
  'फुलस्टैक': ['fullstack', 'full-stack', 'backend', 'frontend'],
  'एआई': ['ai', 'ml', 'llm', 'rag', 'machine', 'learning'],
  'डेटा': ['data', 'analytics', 'pipeline', 'sql'],
  'इंटर्न': ['intern', 'internship'],
  'इंटर्नशिप': ['intern', 'internship'],
  'फ्रेशर': ['fresher', 'junior', 'entry', 'graduate'],
  'सीनियर': ['senior', 'staff', 'lead'],
  'क्लाउड': ['cloud', 'aws', 'kubernetes', 'docker', 'devops'],
  'डेटाबेस': ['database', 'postgres', 'postgresql', 'pgvector', 'sql'],
  'पाइथन': ['python', 'fastapi', 'django'],
  'जावा': ['java', 'spring'],
  'रिएक्ट': ['react', 'typescript', 'javascript'],
  'नोड': ['node', 'node.js', 'nodejs', 'express', 'typescript'],
  'nodejs': ['node.js', 'nodejs', 'node'],
  'node.js': ['node.js', 'nodejs', 'node'],
  'मशीन': ['machine', 'ml'],
  'लर्निंग': ['learning', 'ml'],
  'एलएलएम': ['llm', 'openai', 'rag', 'gpt'],
  'फुल': ['full'],
  'स्टैक': ['stack', 'fullstack'],

  // Hinglish domain terms
  'fresher': ['fresher', 'junior', 'entry'],
  'naye': ['fresher', 'junior'],
  'shuruat': ['entry', 'junior'],
  'anubhavi': ['senior', 'experienced'],
  'ghar': ['remote'],
  'gharse': ['remote', 'work-from-home'],
  'wfh': ['remote'],
  'रिमोट': ['remote'],
  'दूरस्थ': ['remote'],

  // Compensation
  'वेतन': ['salary', 'compensation', 'ctc'],
  'सैलरी': ['salary', 'compensation', 'ctc'],
  'पैकेज': ['salary', 'package', 'ctc'],
  'tankhwa': ['salary', 'compensation'],
  'vetan': ['salary', 'compensation'],
  'paisa': ['salary', 'compensation'],
  'ctc': ['salary', 'compensation', 'ctc'],

  // Locations
  'बेंगलुरु': ['bengaluru', 'bangalore'],
  'बैंगलोर': ['bengaluru', 'bangalore'],
  'bangalore': ['bengaluru', 'bangalore'],
  'bengaluru': ['bengaluru', 'bangalore'],
  'हैदराबाद': ['hyderabad'],
  'पुणे': ['pune'],
  'दिल्ली': ['delhi', 'ncr', 'gurgaon', 'noida'],
  'नोएडा': ['noida', 'delhi', 'ncr'],
  'गुड़गांव': ['gurgaon', 'gurugram', 'ncr'],
  'मुंबई': ['mumbai'],
  'चेन्नई': ['chennai'],
  'भारत': ['india'],
};

const HINGLISH_PHRASES = [
  ['ghar se', ['remote']],
  ['work from home', ['remote']],
  ['data science', ['data', 'science', 'ml', 'python']],
  ['machine learning', ['machine', 'learning', 'ml', 'ai']],
  ['full stack', ['fullstack', 'backend', 'frontend']],
  ['node js', ['node', 'nodejs', 'express']],
  ['gen ai', ['genai', 'llm', 'rag', 'ai']],
];

const STOPWORDS = new Set([
  'mujhe', 'humko', 'mere', 'liye', 'ke', 'ki', 'ka', 'ko', 'mein', 'me', 'se',
  'chahiye', 'chahie', 'batao', 'dikhao', 'dhundo', 'khojo', 'milegi', 'hai', 'hain',
  'wala', 'wali', 'wale', 'aur', 'ya', 'kya', 'kaise', 'kahan', 'koi', 'ek', 'karo',
  'aata', 'aati', 'hoon', 'hu', 'par', 'pe', 'bhi', 'jo', 'wo', 'is', 'in', 'for',
  'the', 'a', 'an', 'of', 'to', 'with', 'and', 'or', 'on', 'at', 'please', 'find',
  'show', 'need', 'looking', 'want', 'मुझे', 'के', 'लिए', 'में', 'चाहिए', 'बताओ',
  'दिखाओ', 'ढूंढो', 'खोजो', 'है', 'हैं', 'से', 'और', 'वाला', 'वाली', 'को', 'की', 'का',
]);

const DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Normalize a query string consistently for cache keys and retrieval.
 */
export function normalizeQuery(query = '') {
  return String(query)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s+#.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tokenize and expand English, Hindi (Devanagari), and Hinglish queries.
 */
export function expandBilingualQuery(query = '') {
  const normalized = normalizeQuery(query);
  const rawTokens = normalized ? normalized.split(' ') : [];
  const hasDevanagari = DEVANAGARI_RE.test(normalized);
  const hinglishCueHits = rawTokens.filter((t) => STOPWORDS.has(t) || Boolean(HINDI_HINGLISH_MAP[t])).length;
  const language = hasDevanagari
    ? 'hindi'
    : hinglishCueHits > 0 && rawTokens.some((t) => ['mujhe', 'naukri', 'kaam', 'chahiye', 'mein', 'batao', 'dikhao', 'ghar', 'tankhwa', 'vetan', 'fresher'].includes(t))
      ? 'hinglish'
      : 'english';

  const expanded = new Set();

  for (const [phrase, targets] of HINGLISH_PHRASES) {
    if (normalized.includes(phrase)) {
      for (const t of targets) expanded.add(t);
    }
  }

  for (const token of rawTokens) {
    if (!token) continue;
    const mapped = HINDI_HINGLISH_MAP[token];
    if (mapped) {
      for (const m of mapped) expanded.add(m);
    }
    if (!STOPWORDS.has(token) && !DEVANAGARI_RE.test(token)) {
      expanded.add(token);
    }
  }

  const terms = Array.from(expanded);
  return {
    original: query,
    normalized,
    rawTokens,
    terms: terms.length > 0 ? terms : rawTokens,
    language,
    isHindiOrHinglish: language !== 'english',
  };
}
