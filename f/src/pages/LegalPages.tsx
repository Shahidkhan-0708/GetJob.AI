import type { ReactNode } from 'react';

function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#0f1419] px-4 py-12">
      <div className="w-full max-w-2xl mx-auto">
        <a href="/" className="text-white/60 hover:text-white text-sm transition-colors">
          ← Back to home
        </a>
        <p className="text-white text-xl font-bold tracking-tight mt-8">GetJob.AI</p>
        <h1 className="text-white text-3xl font-semibold mt-2 mb-8">{title}</h1>
        <div className="space-y-6 text-white/70 text-sm leading-relaxed [&_h2]:text-white [&_h2]:text-base [&_h2]:font-semibold [&_h2]:mb-2 [&_a]:text-white [&_a]:underline">
          {children}
        </div>
        <p className="text-white/40 text-sm mt-12">
          Questions about this page? Open an issue on the{' '}
          <a href="https://github.com/Shahidkhan-0708/GetJob.AI" target="_blank" rel="noopener" className="text-white/70 hover:text-white underline">
            GetJob.AI GitHub repository
          </a>
          .
        </p>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy">
      <section>
        <h2>What GetJob.AI stores</h2>
        <p>
          When you create an account, GetJob.AI stores your name, email address, and authentication
          data through Supabase. When you use the product, it stores the leads and contacts you
          import, the research gathered about them, AI-generated email drafts, your review
          decisions, campaigns, sent-email records, and replies detected in a connected mailbox.
        </p>
      </section>
      <section>
        <h2>Connected Gmail</h2>
        <p>
          If you connect Gmail, GetJob.AI uses that access to send the outreach emails you approve
          and to detect replies to them. Emails are sent only after a human approves the exact
          draft; there is no template-fallback or unapproved sending path.
        </p>
      </section>
      <section>
        <h2>AI processing</h2>
        <p>
          Lead and research data you import is sent to AI providers (such as OpenAI) to generate
          and classify drafts and replies, and enrichment lookups may query public sources such as
          OpenAlex, Wikipedia, and DuckDuckGo. Do not import data you do not have the right to use
          for outreach.
        </p>
      </section>
      <section>
        <h2>What we do not do</h2>
        <p>
          GetJob.AI does not sell your account data or your imported lead lists. Operational data
          is stored with the infrastructure providers the product runs on, including Supabase for
          the database and authentication, and Vercel for hosting.
        </p>
      </section>
      <section>
        <h2>Your control</h2>
        <p>
          You control what you import, what you connect, and what gets approved for sending. To ask
          about access to, correction of, or deletion of your data, contact the site owner through
          the GitHub repository linked below.
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms">
      <section>
        <h2>The service</h2>
        <p>
          GetJob.AI is a tool for importing leads, researching them, drafting outreach emails with
          AI assistance, reviewing those drafts, sending approved emails, and tracking replies. It
          is provided as-is, without a guarantee of deliverability, reply rates, or uninterrupted
          availability.
        </p>
      </section>
      <section>
        <h2>Your responsibilities</h2>
        <p>
          You are responsible for the leads you import, the lawfulness of contacting them, and the
          content of every email you approve. Every send requires your approval of the exact draft,
          and that approval is your decision. Do not use GetJob.AI to send spam, deceptive
          messages, or outreach you do not have a lawful basis to send.
        </p>
      </section>
      <section>
        <h2>Your account</h2>
        <p>
          Keep your account credentials secure and use a mailbox you are authorized to send from.
          Access may be suspended for abuse, unlawful use, or attempts to bypass the human-review
          step.
        </p>
      </section>
      <section>
        <h2>AI-generated drafts</h2>
        <p>
          AI drafts can contain mistakes. The review step exists so you can check facts, tone, and
          recipients before anything is sent. GetJob.AI is not responsible for claims in drafts you
          approve without checking them.
        </p>
      </section>
      <section>
        <h2>Changes</h2>
        <p>
          These terms may be updated as the product changes. Continuing to use GetJob.AI after an
          update means you accept the updated terms.
        </p>
      </section>
    </LegalShell>
  );
}
