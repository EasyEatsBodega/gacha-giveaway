-- Lock every table against Supabase's auto-generated Data API (anon / authenticated roles).
-- RLS is enabled with NO policies, so those roles can read and write nothing. The app connects
-- as the table owner, which bypasses RLS, so it is unaffected. Harmless on plain Postgres.
ALTER TABLE "Giveaway" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PackTier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Entry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WalletScan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Purchase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Draw" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Winner" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Deposit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Nonce" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimit" ENABLE ROW LEVEL SECURITY;
