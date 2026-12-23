--- a/expo-app/App.js
+++ b/expo-app/App.js
@@
 const API=String(Constants.expoConfig?.extra?.apiUrl||'https://zyrox-arena-com-1.onrender.com').replace(/\/$/,'');
+// Public GitHub Pages URL used for referral sharing (not the private API host).
+const PUBLIC_SITE_URL='https://whatappbusiness46-eng.github.io/zyrox-arena.com/';
@@
-{btn('COPY REFERRAL LINK',()=>run(async()=>{const link=`${API}/join?ref=${encodeURIComponent(referralData?.code||'')}`;await Clipboard.setStringAsync(link);Alert.alert('Copied','Referral link copied successfully')}),'secondary')}
+{btn('COPY REFERRAL LINK',()=>run(async()=>{const link=`${PUBLIC_SITE_URL}?ref=${encodeURIComponent(referralData?.code||'')}`;await Clipboard.setStringAsync(link);Alert.alert('Copied','Referral link copied successfully')}),'secondary')}
@@
-Referral link: ${API}/join?ref=${referralData?.code||''}
+Referral link: ${PUBLIC_SITE_URL}?ref=${encodeURIComponent(referralData?.code||'')}
