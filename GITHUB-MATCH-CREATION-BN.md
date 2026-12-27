# GitHub Actions দিয়ে ZYROX ARENA ম্যাচ তৈরি

## কীভাবে কাজ করবে
- GitHub repository-এর **Actions** tab খুলুন।
- **Create ZYROX ARENA matches** workflow নির্বাচন করে **Run workflow** চাপুন।
- `batch_id`: প্রতিবার নতুন ইউনিক নাম দিন, যেমন `dec28-morning-01`।
- `match_date`: `2026-12-28` (বাংলাদেশের তারিখ, YYYY-MM-DD)।
- `first_match_time`: `08:00` (২৪ ঘণ্টার HH:MM ফরম্যাট)।
- `template_match_ids`: যে existing match-এর settings কপি করতে চান তার ID দিন। ক্রমানুসারে ID লিখুন। একই ধরনের দুইটি ম্যাচ পাশাপাশি চাইলে ID দুবার দিন, যেমন `12,12,15,15`।
- `interval_minutes`: `30`।
- প্রথমবার `dry_run=true` রাখুন। Log-এ তৈরি হতে যাওয়া ম্যাচের preview দেখুন। সব ঠিক থাকলে নতুন workflow run করে `dry_run=false` দিন।

উদাহরণ: `12,12,15,15` দিলে Match 1 ও 2 template 12 থেকে, Match 3 ও 4 template 15 থেকে হবে। সময় হবে 08:00, 08:30, 09:00, 09:30। কোনো দুই ম্যাচ একই সময়ে শুরু হবে না।

## আবশ্যক GitHub Secret
Repository → Settings → Secrets and variables → Actions → New repository secret:
- `DATABASE_URL`: production PostgreSQL/Supabase connection string

`DATABASE_URL` ছাড়া workflow ডেটাবেসে যুক্ত হতে পারবে না। Secret কখনো source code বা chat-এ প্রকাশ করবেন না।

## নিরাপত্তা ও সীমাবদ্ধতা
- Workflow existing template match-এর game, mode, entry fee, prize, player limit ও rules কপি করে নতুন upcoming match তৈরি করে।
- নতুন match-এ পুরোনো players, joins, room credentials বা results কপি হয় না।
- Completed matches পরিবর্তন করে না; existing records মুছে না।
- একই `batch_id` দ্বিতীয়বার চালালে duplicate batch ঠেকাতে run বন্ধ হবে।
- Production database-এ প্রয়োগের আগে backup নিন এবং dry-run preview যাচাই করুন।
- এই ZIP থেকে live database access নেই, তাই কোনো production match এখনো তৈরি করা হয়নি।
