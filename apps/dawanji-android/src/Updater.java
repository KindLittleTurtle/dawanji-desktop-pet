package com.dsh.pet.dawanji;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.TextView;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class Updater {
    final MainActivity activity;
    final Pets app;
    final String repo;
    final PackageInfo installed;
    final TextView status;
    boolean busy;
    Updater(MainActivity activity,TextView status) {
        this.activity=activity;
        this.app=activity.app;
        this.status=status;
        repo=app.getString(R.string.update_repo);
        try { installed=app.getPackageManager().getPackageInfo(app.getPackageName(),signingFlags()); }
        catch(PackageManager.NameNotFoundException e) { throw new IllegalStateException(e); }
        status.setText("当前版本  "+installed.versionName);
    }
    static int signingFlags() {
        return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
    }
    static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT>=28?info.signingInfo.getApkContentsSigners():info.signatures;
    }
    boolean active() { return !activity.isFinishing() && !activity.isDestroyed(); }
    void check(boolean manual) {
        if(busy) return;
        if(!manual && (!app.prefs.getBoolean("checkUpdates",false) ||
            System.currentTimeMillis()-app.prefs.getLong("lastUpdateCheck",0)<24*60*60*1000L)) return;
        busy=true;
        if(!manual) app.prefs.edit().putLong("lastUpdateCheck",System.currentTimeMillis()).apply();
        status.setOnClickListener(null);
        status.setClickable(false);
        status.setText("正在检查 GitHub 发布记录…");
        app.requests.execute(()->{
            Release latest=null;
            try {
                latest=fetch();
                app.prefs.edit().putLong("lastUpdateCheck",System.currentTimeMillis()).apply();
            } catch(Exception e) {
                app.ui.post(()->{
                    busy=false;
                    if(active()) status.setText("检查失败，请稍后重试或查看发布页");
                });
                return;
            }
            Release found=latest;
            app.ui.post(()->{
                busy=false;
                if(!active()) return;
                if(found==null) status.setText("当前 "+installed.versionName+" · 暂无已发布的安卓包");
                else if(found.code<=installed.versionCode) status.setText("当前 "+installed.versionName+" · 暂无更新");
                else {
                    status.setText("可更新至 "+found.version);
                    if(app.panel==activity) new AlertDialog.Builder(activity).setTitle("发现新版 "+found.version)
                        .setMessage("从 GitHub 下载安卓安装包（约 "+Math.ceil(found.size/100000.0)/10+
                            " MB），校验文件和应用签名后，由系统询问是否安装。")
                        .setNegativeButton("稍后",null).setNeutralButton("发布页",(d,i)->openReleases())
                        .setPositiveButton("下载更新",(d,i)->download(found)).show();
                }
            });
        });
    }
    void openReleases() {
        try { activity.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://github.com/"+repo+"/releases"))); }
        catch(ActivityNotFoundException e) { activity.toast("没有可用的浏览器"); }
    }
    HttpsURLConnection connect(URL url) throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent","Dawanji-Android/"+installed.versionName);
        return c;
    }
    Release fetch() throws Exception {
        HttpsURLConnection c=connect(new URL("https://api.github.com/repos/"+repo+"/releases?per_page=30"));
        try {
            c.setRequestProperty("Accept","application/vnd.github+json");
            if(c.getResponseCode()!=200) throw new IOException();
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()) {
                byte[] buf=new byte[8192];
                for(int n;(n=in.read(buf))!=-1;) {
                    if(data.size()+n>4194304) throw new IOException();
                    data.write(buf,0,n);
                }
            }
            JSONArray list=new JSONArray(data.toString("UTF-8"));
            Release best=null;
            for(int i=0;i<list.length();i++) {
                JSONObject release=list.getJSONObject(i);
                if(release.optBoolean("draft") || release.optBoolean("prerelease")) continue;
                JSONArray assets=release.getJSONArray("assets");
                for(int j=0;j<assets.length();j++) {
                    JSONObject a=assets.getJSONObject(j);
                    if(!"uploaded".equals(a.optString("state"))) continue;
                    Release candidate=Release.parse(repo,release.optString("tag_name"),a.optString("name"),
                        a.optString("browser_download_url"),a.optString("digest"),a.optLong("size"));
                    if(candidate!=null && (best==null || candidate.code>best.code)) best=candidate;
                }
            }
            return best;
        } finally { c.disconnect(); }
    }
    void download(Release release) {
        if(busy || release.code<=installed.versionCode) return;
        busy=true;
        status.setText("正在下载 "+release.version+"…");
        app.requests.execute(()->{
            try {
                retrieve(release);
                app.ui.post(()->{
                    busy=false;
                    if(!active()) return;
                    status.setText("已验证 "+release.version+"，点此安装");
                    status.setOnClickListener(v->install());
                    if(app.panel==activity) install();
                });
            } catch(Exception e) {
                app.ui.post(()->{
                    busy=false;
                    if(active()) status.setText("下载或校验失败，已取消安装");
                });
            }
        });
    }
    synchronized void retrieve(Release r) throws Exception {
        URL url=new URL(r.url);
        for(int redirect=0;redirect<5 && Release.allows(url);redirect++) {
            HttpsURLConnection c=connect(url);
            try {
                int code=c.getResponseCode();
                if(code==301 || code==302 || code==303 || code==307 || code==308) {
                    url=new URL(url,c.getHeaderField("Location"));
                    continue;
                }
                if(code!=200) throw new IOException();
                File tmp=File.createTempFile("pending-", ".apk",app.getCacheDir());
                try {
                    MessageDigest hash=MessageDigest.getInstance("SHA-256");
                    long bytes=0;
                    try(InputStream in=c.getInputStream(); OutputStream out=new FileOutputStream(tmp)) {
                        byte[] buf=new byte[32768];
                        for(int n;(n=in.read(buf))!=-1;) {
                            bytes+=n;
                            if(bytes>r.size) throw new IOException();
                            hash.update(buf,0,n);
                            out.write(buf,0,n);
                        }
                    }
                    StringBuilder hex=new StringBuilder();
                    for(byte b:hash.digest()) hex.append(Integer.toHexString(256+(b&255)).substring(1));
                    if(bytes!=r.size || !r.sha256.equalsIgnoreCase(hex.toString())) throw new IOException();
                    PackageInfo downloaded=app.getPackageManager().getPackageArchiveInfo(tmp.getAbsolutePath(),signingFlags());
                    if(downloaded==null || !installed.packageName.equals(downloaded.packageName)
                            || !r.version.equals(downloaded.versionName) || r.code!=downloaded.versionCode
                            || signers(installed)==null || signers(installed).length==0
                            || !Arrays.equals(signers(installed),signers(downloaded))) throw new IOException();
                    if(!tmp.renameTo(UpdateFile.apk(app))) throw new IOException();
                    return;
                } finally { tmp.delete(); }
            } finally { c.disconnect(); }
        }
        throw new IOException();
    }
    void install() {
        if(!UpdateFile.apk(app).isFile()) { status.setText("安装包已清除，请重新检查"); return; }
        if(!app.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(activity).setTitle("安装已验证的更新")
                .setMessage("请在系统设置中允许大湾鸡桌宠安装应用。回来后点「已验证」再次发起安装。")
                .setNegativeButton("取消",null).setPositiveButton("去设置",(d,i)->{
                    try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:"+app.getPackageName()))); }
                    catch(ActivityNotFoundException e) { activity.toast("请在系统设置中查看安装权限"); }
                }).show();
            return;
        }
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateFile.URI,UpdateFile.TYPE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch(ActivityNotFoundException | SecurityException e) { activity.toast("无法打开系统安装器"); }
    }
}
