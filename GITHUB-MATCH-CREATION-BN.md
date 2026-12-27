# GitHub Actions দিয়ে ZYROX ARENA ম্যাচ তৈরি

## কীভাবে কাজ করবে
- GitHub repository-এর **Actions** tab খুলুন।
- **Create ZYROX ARENA matches** workflow নির্বাচন করে **Run workflow** চাপুন।
- `batch_id`: প্রতিবার নতুন ইউনিক নাম দিন, যেমন `dec28-morning-01`।
- `match_date`: `2026-12-28` (বাংলাদেশের তারিখ, YYYY-MM-DD)।
- `first_match_time`: `08:00` (২৪ ঘণ্টার HH:MM ফরম্যাট)।
- `template_match_ids`: যে existing match-এর settings কপি করতে চান তার ID দিন। ক্রমানুসারে ID লিখুন। একই ধরনের দুইটি ম্যাচ পাশাপাশি চাইলে ID দুবার দিন, যেমন `12,12,15,15`।
- `match_count`: মোট ম্যাচ সংখ্যা; template ID-র সংখ্যার সঙ্গে মিলতে হবে। ৮টি ম্যাচের জন্য ৮টি ID দিন।
- `interval_minutes`: `30`।
- প্রথমবার `dry_run=true` রাখুন। Log-এ তৈরি হতে যাওয়া ম্যাচের preview দেখুন। সব ঠিক থাকলে নতুন workflow run করে `dry_run=false` দিন।

উদাহরণ: `12,12,15,15` ও `match_count=4` দিলে চারটি ম্যাচের সময় হবে 08:00, 08:30, 09:00, 09:30। একই entry fee-র ম্যাচগুলো fee-র ঊর্ধ্বক্রমে এবং একই game/mode-র মধ্যে একসঙ্গে সাজানো হবে। ৫ টাকার ম্যাচ ১০ টাকার ম্যাচের আগে থাকবে। কোনো দুই ম্যাচ একই সময়ে শুরু হবে না।

Workflow dispatch করার জন্য GitHub repository-তে write access দরকার; repository admin ও অনুমোদিত maintainer-রা এটি চালাতে পারবেন। Dry-run কেবল বিদ্যমান template ও schedule পড়ে; schema initialization বা match insert করে না। Apply run-এ একই batch ID এবং আগে থেকেই ব্যবহৃত start time প্রত্যাখ্যান করা হয়। তৈরি হওয়া প্রতিটি ID ও সময় database থেকে যাচাই করে output-এ দেখানো হয়।

Apply run PostgreSQL transaction, advisory lock ও `matches` table lock ব্যবহার করে; batch-এর কোনো insert ব্যর্থ হলে পুরো transaction rollback হয়। Match তৈরির workflow-তে `match_count` অবশ্যই template ID-র সংখ্যার সমান হতে হবে।

## আবশ্যক GitHub Secret
Repository → Settings → Secrets and variables → Actions → New repository secret:
- `DATABASE_URL`: production PostgreSQL/Supabase connection string

`DATABASE_URL` ছাড়া workflow ডেটাবেসে যুক্ত হতে পারবে না। Secret কখনো source code বা chat-এ প্রকাশ করবেন না।

## নিরাপত্তা ও সীমাবদ্ধতা
- Workflow existing template match-এর game, mode, entry fee, prize, player limit ও rules কপি করে নতুন upcoming match তৈরি করে।
- নতুন match-এ পুরোনো players, joins, room credentials বা results কপি হয় না।
- Completed matches পরিবর্তন করে না; existing records মুছে না।
- একই `batch_id` দ্বিতীয়বার চালালে এবং আগে থেকে নির্ধারিত কোনো start time থাকলে duplicate batch ঠেকাতে run বন্ধ হবে।
- Production database-এ প্রয়োগের আগে backup নিন এবং dry-run preview যাচাই করুন।
- এই ZIP থেকে live database access নেই, তাই কোনো production match এখনো তৈরি করা হয়নি।

## Test database-এ যাচাই
- Automated unit ও disposable PostgreSQL integration tests GitHub Actions-এ আলাদা **Match creation tests** workflow-তে চলে।
- Local integration test চালাতে কেবল disposable database-এর জন্য `TEST_DATABASE_URL` এবং `ALLOW_TEST_DATABASE_MUTATION=1` দিন; production URL ব্যবহার করবেন না।
- `npm test` সব unit, PostgreSQL integration ও API smoke test চালায়।
