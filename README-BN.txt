ZYROX ARENA — Referral URL Fix (Bangla)

এই প্যাকেজে:
1) docs/index.html — পুরোনো RIFAT-TOURNAMENT-APP URL বাদ দিয়ে বর্তমান zyrox-arena.com GitHub Pages URL বসানো হয়েছে। ?ref=CODE এলে কোড দেখায়, কপি করা যায় এবং zyroxarena://register?ref=CODE দিয়ে অ্যাপ খোলার চেষ্টা করে।
2) expo-app/App.js.referral-share.patch — App.js-এর দুইটি Referral Share URL পরিবর্তনের ছোট patch।

যেভাবে বসাবেন:
A. GitHub Repository: https://github.com/whatappbusiness46-eng/zyrox-arena.com
B. docs/index.html ফাইলটি এই ZIP-এর docs/index.html দিয়ে পুরো replace করুন।
C. expo-app/App.js খুলে PUBLIC_SITE_URL constant যোগ করুন (API constant-এর পর), তারপর COPY REFERRAL LINK এবং SHARE WITH FRIENDS অংশে `${API}/join?ref=`-এর জায়গায় `${PUBLIC_SITE_URL}?ref=` ব্যবহার করুন। সঠিক পরিবর্তন patch ফাইলে দেওয়া আছে।
D. Commit/push করার পর GitHub Pages deploy শেষ হওয়া পর্যন্ত অপেক্ষা করুন।
E. Expo Android app-এর কোড বদলানোর পর নতুন APK build করতে হবে; শুধু docs deploy করলে আগে ইনস্টল করা APK-এর Share button বদলাবে না।

গুরুত্বপূর্ণ:
- API constant আগের মতোই Render backend-এর জন্য থাকবে; সেটি পরিবর্তন করবেন না।
- docs পেজের APK button এখন নতুন repository-এর Releases পেজে যায়। নতুন repository-তে APK release asset না থাকলে Release তৈরি/আপলোড করতে হবে।
- Referral deep link অ্যাপে কাজ করার জন্য app config-এ scheme "zyroxarena" থাকতে হবে। বর্তমান App.js এই scheme-ই ব্যবহার করছে; app config-এ না থাকলে scheme যোগ করে নতুন APK build করুন।
- আমি আপনার GitHub account-এ commit/push করিনি; এই ফাইলগুলো নিজে upload/replace করতে হবে।
