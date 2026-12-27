// Starts the real Express app in-process on an ephemeral port, backed by
// the in-memory fake Supabase (test/helpers/fake-supabase.mjs). Env
// defaults come from test/setup-env.mjs (loaded via node --import), which
// also sets VERCEL=1 so importing src/server.js registers no cron jobs
// and does not listen on the production port.
import { createFakeSupabase, createFakeAuth } from './fake-supabase.mjs';

export async function startTestServer({ seed = {}, usersByToken = {}, authClients = null } = {}) {
  const fake = createFakeSupabase(seed);
  const { setSupabaseClientForTests } = await import('../../src/db/client.js');
  const { setSupabaseAuthForTests } = await import('../../src/middleware/supabase-auth.js');
  setSupabaseClientForTests(fake);
  setSupabaseAuthForTests(createFakeAuth(usersByToken));
  const { setAuthClientsForTests } = await import('../../src/routes/auth.routes.js');
  setAuthClientsForTests(authClients);

  const { app } = await import('../../src/server.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    base,
    fake,
    async close() {
      setSupabaseClientForTests(null);
      setSupabaseAuthForTests(null);
      setAuthClientsForTests(null);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// Stubs the two external research sources the job-research route calls
// (Wikipedia REST + DuckDuckGo instant answers) with canned payloads.
// Requests to the local test server pass through untouched. Returns a
// restore function. The route's parsing, fact shaping, and notes
// persistence under test are the real code.
export function stubExternalResearch() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    if (target.includes('en.wikipedia.org')) {
      return Response.json({
        title: 'TestCorp',
        extract: 'TestCorp is a fictional company used in tests.',
        content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/TestCorp' } },
        thumbnail: null,
      });
    }
    if (target.includes('api.duckduckgo.com')) {
      return Response.json({
        Heading: 'TestCorp',
        AbstractText: 'TestCorp builds test software.',
        AbstractURL: 'https://example.com/testcorp',
        RelatedTopics: [],
      });
    }
    return realFetch(url, options);
  };
  return () => { globalThis.fetch = realFetch; };
}
