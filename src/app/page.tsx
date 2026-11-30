import ClientRoot from "@/components/ClientRoot";
import { SetupRequired } from "@/components/SetupRequired";
import { missingPublicEnv } from "@/lib/supabase/env";

export default function Home() {
  const missing = missingPublicEnv();
  if (missing.length > 0) return <SetupRequired missing={missing} />;
  return <ClientRoot />;
}
