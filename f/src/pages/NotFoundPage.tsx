export default function NotFoundPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f1419] px-4">
      <div className="w-full max-w-sm text-center">
        <p className="text-white text-xl font-bold tracking-tight mb-8">GetJob.AI</p>
        <p className="text-white/40 text-sm font-mono tracking-widest mb-2">404</p>
        <h1 className="text-white text-2xl font-semibold mb-2">Page not found</h1>
        <p className="text-white/50 text-sm mb-8">
          That link does not exist here. It may have been mistyped, or the page may have moved.
        </p>
        <a
          href="/"
          className="inline-block bg-white text-[#141d26] font-semibold py-2.5 px-6 rounded-lg text-sm hover:-translate-y-0.5 transition-transform"
        >
          Back to home
        </a>
        <p className="text-white/40 text-sm mt-6">
          Already have an account?{' '}
          <a href="/login" className="text-white/70 hover:text-white transition-colors">Sign in</a>
        </p>
      </div>
    </div>
  );
}
