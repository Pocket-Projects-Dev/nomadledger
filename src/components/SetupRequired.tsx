export function SetupRequired({ missing }: { missing: string[] }) {
  return (
    <main className="mx-auto max-w-[520px] px-6 py-16">
      <h1 className="display text-[28px] font-extrabold">Almost there</h1>
      <p className="mt-3 text-muted">NomadLedger is deployed but not connected to Supabase yet. Add these environment variables in Vercel, then redeploy:</p>
      <ul className="mt-4 space-y-2">
        {missing.map((m) => <li key={m} className="card num p-3 text-[14px]">{m}</li>)}
      </ul>
      <p className="mt-4 text-[14px] text-muted">Vercel → your project → Settings → Environment Variables. Full steps are in SETUP_GUIDE.md in the repository.</p>
    </main>
  );
}
