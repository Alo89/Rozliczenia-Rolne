package pl.ag.rozliczeniarolne;
import android.app.*;import android.content.*;import android.content.pm.*;import android.net.Uri;import android.os.*;import android.provider.Settings;import java.io.*;import java.net.*;import java.security.*;import java.util.*;import org.json.*;
class Updater {
 final MainActivity a; boolean busy=false; boolean waiting=false;
 static final String API="https://api.github.com/repos/Alo89/Rozliczenia-Rolne/releases/latest";
 Updater(MainActivity a){this.a=a;}
 void ui(Runnable r){a.runOnUiThread(()->{if(!a.isFinishing()&&!a.isDestroyed())r.run();});}
 void msg(String s){new AlertDialog.Builder(a).setTitle("Aktualizacje").setMessage(s).setPositiveButton("OK",null).show();}
 static int compare(String a,String b){String[] x=a.replaceFirst("^v","").split("\\."),y=b.replaceFirst("^v","").split("\\.");for(int i=0;i<Math.max(x.length,y.length);i++){int n=i<x.length?Integer.parseInt(x[i]):0,m=i<y.length?Integer.parseInt(y[i]):0;if(n!=m)return Integer.compare(n,m);}return 0;}
 HttpURLConnection connect(String url)throws Exception{URL u=new URL(url);String host=u.getHost().toLowerCase(Locale.ROOT);if(!"https".equals(u.getProtocol())||u.getUserInfo()!=null||!(host.equals("github.com")||host.equals("api.github.com")||host.endsWith(".githubusercontent.com")))throw new IOException("Nieprawidłowy adres aktualizacji");HttpURLConnection c=(HttpURLConnection)u.openConnection();c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestProperty("User-Agent","Rozliczenia-Rolne-Android");return c;}
 String read(InputStream in)throws Exception{try(InputStream s=in;ByteArrayOutputStream o=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=s.read(b))!=-1){if(o.size()+n>1000000)throw new IOException("Za duża odpowiedź");o.write(b,0,n);}return o.toString("UTF-8");}}
 void check(boolean manual){if(busy)return;busy=true;new Thread(()->{try{HttpURLConnection c=connect(API);int status=c.getResponseCode();if(status==404){c.disconnect();ui(()->{busy=false;if(manual)msg("Brak opublikowanej aktualizacji.");});return;}if(status!=200)throw new IOException("HTTP "+status);JSONObject j=new JSONObject(read(c.getInputStream()));c.disconnect();String v=j.getString("tag_name"),current=a.getPackageManager().getPackageInfo(a.getPackageName(),0).versionName;if(!v.matches("v?[0-9]+(\\.[0-9]+){1,3}"))throw new IOException("Nieznany format wersji");if(compare(v,current)<=0){ui(()->{busy=false;if(manual)msg("Masz aktualną wersję: "+current);});return;}String skipped=a.getSharedPreferences("updates",0).getString("skippedVersion","");if(!manual&&!skipped.isEmpty()&&compare(v,skipped)<=0){ui(()->busy=false);return;}JSONArray assets=j.getJSONArray("assets");JSONObject apk=null;for(int i=0;i<assets.length();i++){JSONObject x=assets.getJSONObject(i);if(x.optString("name").equals("Rozliczenia-Rolne-"+v.replaceFirst("^v","")+".apk")){apk=x;break;}}if(apk==null)throw new IOException("Brak APK w wydaniu");String url=apk.getString("browser_download_url"),digest=apk.optString("digest","");long size=apk.getLong("size");if(!url.equals("https://github.com/Alo89/Rozliczenia-Rolne/releases/download/"+v+"/Rozliczenia-Rolne-"+v.replaceFirst("^v","")+".apk")||size<=0||size>100000000)throw new IOException("Nieprawidłowy plik aktualizacji");ui(()->{busy=false;new AlertDialog.Builder(a).setTitle("Dostępna aktualizacja "+v).setMessage("Zainstalowana: "+current+"\nNowa: "+v+"\nDane pozostaną w aplikacji.").setNegativeButton("Pomiń tę wersję",(d,w)->skip(v)).setOnCancelListener(d->skip(v)).setPositiveButton("Aktualizuj",(d,w)->download(url,digest,size)).show();});}catch(Exception e){ui(()->{busy=false;if(manual)msg("Nie można sprawdzić aktualizacji: "+e.getMessage());});}}).start();}
 HttpURLConnection downloadConnection(String url)throws Exception{for(int i=0;i<6;i++){HttpURLConnection c=connect(url);c.setRequestProperty("Accept-Encoding","identity");c.setRequestProperty("Connection","close");int code=c.getResponseCode();if(code==200)return c;String loc=c.getHeaderField("Location");c.disconnect();if(!(code==301||code==302||code==303||code==307||code==308)||loc==null)throw new IOException("HTTP "+code);url=new URL(new URL(url),loc).toString();}throw new IOException("Zbyt wiele przekierowań");}
 static android.content.pm.Signature[] signers(PackageInfo p){return Build.VERSION.SDK_INT>=28?(p.signingInfo==null?null:p.signingInfo.getApkContentsSigners()):p.signatures;}
 void skip(String v){a.getSharedPreferences("updates",0).edit().putString("skippedVersion",v).apply();}
 void download(String url, String digest, long size) {
     if (busy) return;
     busy = true;
     ProgressDialog progress = new ProgressDialog(a);
     progress.setMessage("Pobieranie aktualizacji…");
     progress.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
     progress.setMax(100);
     progress.setCancelable(false);
     progress.show();

     new Thread(() -> {
         File apk = new File(a.getCacheDir(), "update.apk");
         try {
             downloadApk(url, apk, digest, size, progress);
             verifyApk(apk);
             ui(() -> {
                 progress.dismiss();
                 busy = false;
                 install();
             });
         } catch (Exception e) {
             apk.delete();
             ui(() -> {
                 progress.dismiss();
                 busy = false;
                 msg("Aktualizacja nieudana: " + e.getMessage());
             });
         }
     }).start();
 }

 private void downloadApk(String url, File apk, String digest, long size, ProgressDialog progress) throws Exception {
     HttpURLConnection connection = downloadConnection(url);
     MessageDigest checksum = MessageDigest.getInstance("SHA-256");
     try {
         long contentLength = connection.getHeaderFieldLong("Content-Length", -1);
         if (contentLength >= 0 && contentLength != size) throw new IOException("Nieprawidłowy rozmiar pliku.");
         try (InputStream input = connection.getInputStream();
              DigestOutputStream output = new DigestOutputStream(new FileOutputStream(apk), checksum)) {
             UpdateTransfer.copy(input, output, size, percent -> ui(() -> {
                 progress.setProgress(percent);
                 if (percent == 100) progress.setMessage("Sprawdzanie pliku i podpisu aktualizacji…");
             }));
         }
     } finally {
         connection.disconnect();
     }
     if (digest.startsWith("sha256:")) {
         StringBuilder hash = new StringBuilder();
         for (byte value : checksum.digest()) hash.append(String.format(Locale.US, "%02x", value & 255));
         if (!digest.substring(7).equalsIgnoreCase(hash.toString())) {
             throw new IOException("Błąd sumy kontrolnej");
         }
     }
 }

 private void verifyApk(File apk) throws Exception {
     PackageManager manager = a.getPackageManager();
     int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
     PackageInfo next = manager.getPackageArchiveInfo(apk.getPath(), flags);
     PackageInfo installed = manager.getPackageInfo(a.getPackageName(), flags);
     if (next == null || !a.getPackageName().equals(next.packageName) || next.versionCode <= installed.versionCode) {
         throw new IOException("APK ma niewłaściwy pakiet lub wersję.");
     }
     android.content.pm.Signature[] nextSigners = signers(next);
     android.content.pm.Signature[] installedSigners = signers(installed);
     if (nextSigners == null || installedSigners == null || nextSigners.length == 0
             || !new HashSet<>(Arrays.asList(installedSigners)).equals(new HashSet<>(Arrays.asList(nextSigners)))) {
         throw new IOException("APK ma inny podpis.");
     }
 }
 void install(){if(!a.getPackageManager().canRequestPackageInstalls()){waiting=true;new AlertDialog.Builder(a).setTitle("Zezwolenie na instalację").setMessage("Android wymaga zezwolenia na instalowanie aplikacji z tego źródła.").setNegativeButton("Anuluj",(d,w)->waiting=false).setPositiveButton("Ustawienia",(d,w)->a.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+a.getPackageName())),4)).show();return;}waiting=false;try{Uri u=Uri.parse("content://pl.ag.rozliczeniarolne.updates/update.apk");Intent i=new Intent(Intent.ACTION_VIEW).setDataAndType(u,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);a.startActivity(i);}catch(Exception e){msg(e.getMessage());}}
 void resumeInstall(){if(waiting&&a.getPackageManager().canRequestPackageInstalls())install();else waiting=false;}
}
