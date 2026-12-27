ZYROX ARENA - ONLY REQUIRED MATCH CREATION FILES

Files included:
1. .github/workflows/auto-create-matches.yml (replaced invalid JavaScript content with valid safe manual-only workflow)
2. .github/workflows/create-matches.yml (new manual GitHub Actions workflow for match batch creation)
3. server/create-matches-batch.js (new dry-run-first batch creator; copies match configuration from selected template matches, not player joins/results/room credentials)
4. package.json (adds only the matches:create npm script; existing dependencies and other scripts retained)

No game rules, entry fees, prize settings, wallet logic, player records, result logic, or existing match data are modified by these patch files. The new creator copies the selected template's game, mode, entry fee, prize pool, player limit, rules, prize mode, platform fee, kill reward, prize split and refund setting to new upcoming matches. It does not copy joined players, room IDs/passwords, or results.

IMPORTANT: This patch has not been run against the production database. Add DATABASE_URL as a GitHub Actions repository secret. Run the workflow with dry_run=true first; inspect the preview, then run a new workflow with a new batch_id and dry_run=false to create matches. Template IDs must be valid existing match IDs. Match times are assigned consecutively at the requested interval in Asia/Dhaka.
