package com.dsh.pet.dawanji;

import android.app.AlertDialog;
import android.graphics.BitmapFactory;
import android.util.AtomicFile;
import android.util.Base64;
import android.widget.TextView;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class RolePacks {
    final Pets app;
    final JSONObject bundled;
    final File root;
    final AtomicFile marker;
    final String api,base;
    final Map<String,JSONObject> originals=new LinkedHashMap<>();
    int revision;
    boolean busy;
    RolePacks(Pets app,JSONObject bundled) throws Exception {
        this.app=app;
        this.bundled=bundled;
        root=new File(app.getFilesDir(),"characters");
        root.mkdirs();
        marker=new AtomicFile(new File(root,"active.json"));
        String repo=app.getString(R.string.update_repo);
        api="https://api.github.com/repos/"+repo+"/releases/tags/characters-v1";
        base="https://github.com/"+repo+"/releases/download/characters-v1/";
        JSONArray roles=bundled.getJSONArray("pets");
        for(int i=0;i<roles.length();i++) {
            JSONObject role=roles.getJSONObject(i);
            originals.put(role.getString("id"),role);
        }
    }
    static void require(boolean ok) throws IOException { if(!ok) throw new IOException("Invalid character data"); }
    static JSONObject json(byte[] bytes) throws Exception { return new JSONObject(new String(bytes,"UTF-8")); }
    static String sha(byte[] data) throws Exception {
        StringBuilder hex=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(data)) hex.append(Integer.toHexString(256+(b&255)).substring(1));
        return hex.toString();
    }
    byte[] get(String link,int limit,String hash) throws Exception {
        URL url=new URL(link);
        long start=android.os.SystemClock.elapsedRealtime();
        for(int n=0;n<5;n++) {
            require(Release.allows(url) || url.toString().equals(api));
            HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
            try {
                c.setConnectTimeout(12000); c.setReadTimeout(20000);
                c.setInstanceFollowRedirects(false);
                c.setRequestProperty("User-Agent","Dawanji-Characters");
                int status=c.getResponseCode();
                if(status==301 || status==302 || status==303 || status==307 || status==308) {
                    url=new URL(url,c.getHeaderField("Location")); continue;
                }
                require(status==200 && c.getContentLengthLong()<=limit);
                try(InputStream in=c.getInputStream()) {
                    ByteArrayOutputStream out=new ByteArrayOutputStream();
                    byte[] buf=new byte[32768];
                    for(int count;(count=in.read(buf))!=-1;) {
                        require(out.size()+count<=limit && android.os.SystemClock.elapsedRealtime()-start<120000);
                        out.write(buf,0,count);
                    }
                    byte[] data=out.toByteArray();
                    if(hash!=null) require(data.length==limit && hash.equals(sha(data)));
                    return data;
                }
            } finally { c.disconnect(); }
        }
        throw new IOException();
    }
    JSONObject latest() throws Exception {
        JSONObject release=json(get(api,4194304,null));
        require(!release.getBoolean("draft") && "characters-v1".equals(release.getString("tag_name")));
        JSONArray assets=release.getJSONArray("assets");
        JSONObject item=null;
        int best=0;
        for(int i=0;i<assets.length();i++) {
            JSONObject asset=assets.getJSONObject(i);
            String name=asset.getString("name");
            if(!name.matches("roles-[1-9][0-9]{0,8}\\.json")) continue;
            int v=Integer.parseInt(name.substring(6,name.length()-5));
            if(v>best) { best=v; item=asset; }
        }
        require(item!=null && item.getInt("size")>0 && item.getInt("size")<=1048576);
        String digest=item.getString("digest");
        require(digest.matches("sha256:[a-f0-9]{64}"));
        JSONObject index=json(get(base+item.getString("name"),item.getInt("size"),digest.substring(7)));
        require(index.getInt("revision")==best);
        validate(index);
        return index;
    }
    void validate(JSONObject index) throws Exception {
        require(index.getInt("schema")==1 && index.getInt("revision")>=bundled.getInt("revision"));
        JSONArray roles=index.getJSONArray("roles");
        require(roles.length()>=2 && roles.length()<=12);
        HashSet<String> ids=new HashSet<>();
        for(int i=0;i<roles.length();i++) {
            JSONObject r=roles.getJSONObject(i), info=r.getJSONObject("android");
            String id=r.getString("id");
            require(id.matches("[a-z][a-z0-9_-]{0,39}") && ids.add(id));
            require(info.getString("sha256").matches("[0-9a-f]{64}") && info.getInt("size")>0 && info.getInt("size")<=16777216);
            require(r.getInt("mediaVersion")>0 && !r.getString("name").trim().isEmpty());
            for(int j=0;j<4;j++) {
                JSONArray group=r.getJSONArray("lines").getJSONArray(j);
                require(group.length()>=2);
                for(int k=0;k<group.length();k++) require(group.getString(k).length()<=90 && !group.getString(k).trim().isEmpty());
            }
            RolePrompt.build(r,index.getJSONObject("network"),new JSONObject().put("messages",
                new JSONArray().put(new JSONObject().put("role","user").put("text","关系网"))));
        }
        require(ids.contains("tiaotiao") && ids.contains("yunduo"));
    }
    File media(JSONObject role) throws Exception {
        JSONObject existing=originals.get(role.getString("id"));
        if(existing!=null && existing.getJSONObject("profile").getInt("mediaVersion")>=role.getInt("mediaVersion")) return null;
        return new File(root,role.getJSONObject("android").getString("sha256"));
    }
    static void clear(File dir) {
        File[] files=dir.listFiles();
        if(files!=null) for(File f:files) f.delete();
        dir.delete();
    }
    void installMedia(JSONObject role,File dest,byte[] bytes) throws Exception {
        require(sha(bytes).equals(dest.getName()));
        JSONObject data=json(bytes);
        String id=role.getString("id");
        require(id.equals(data.getString("id")));
        JSONObject clips=data.getJSONObject("clips"),images=(JSONObject)data.remove("images");
        require(clips.length()<=128 && clips.has("idle") && clips.has("run") && clips.has("pat") && clips.has("wave"));
        File stage=new File(root,"stage-"+UUID.randomUUID());
        require(stage.mkdir());
        try {
            for(Iterator<String> keys=clips.keys();keys.hasNext();) {
                String key=keys.next();
                require(key.matches("[a-z][a-z0-9_-]{0,39}"));
                byte[] art=Base64.decode(images.getString(key),Base64.DEFAULT);
                BitmapFactory.Options bounds=new BitmapFactory.Options();
                bounds.inJustDecodeBounds=true;
                BitmapFactory.decodeByteArray(art,0,art.length,bounds);
                require("image/webp".equals(bounds.outMimeType) && bounds.outHeight==app.height &&
                    bounds.outWidth>0 && bounds.outWidth<=4096 && bounds.outWidth%app.width==0);
                JSONObject clip=clips.getJSONObject(key);
                JSONArray timeline=clip.getJSONArray("timeline");
                int last=0;
                for(int j=0;j<timeline.length();j++) {
                    JSONArray frame=timeline.getJSONArray(j);
                    require(frame.getInt(0)>=0 && frame.getInt(0)<bounds.outWidth/app.width && frame.getInt(1)>last);
                    last=frame.getInt(1);
                }
                require(last>0 && clip.getInt("weight")<=100 && clip.getInt("weight")>0 && clip.getInt("ms")>0 && clip.getInt("ms")<=60000);
                try(FileOutputStream file=new FileOutputStream(new File(stage,key+".webp"))) {file.write(art);}
            }
            for(String kind:new String[]{"touch","drag","chat","group"}) {
                JSONObject rule=data.getJSONObject("rules").getJSONObject(kind);
                require(!rule.getString("prompt").isEmpty());
                JSONArray actions=rule.getJSONArray("actions");
                for(int i=0;i<actions.length();i++) require(clips.has(actions.getString(i)));
            }
            require(data.getJSONArray("gestures").length()==3);
            for(String key:new String[]{"steps","auto"}) {
                JSONArray pool=data.getJSONArray(key);
                for(int i=0;i<pool.length();i++) require(clips.has(pool.getString(i)));
            }
            app.new Role(data,stage);
            try(FileOutputStream file=new FileOutputStream(new File(stage,"pet.json"))) {file.write(data.toString().getBytes("UTF-8"));}
            require(stage.renameTo(dest));
        } finally { clear(stage); }
    }
    List<Pets.Role> prepare(JSONObject index,boolean download) throws Exception {
        List<Pets.Role> list=new ArrayList<>();
        if(index==null) {
            for(JSONObject role:originals.values()) list.add(app.new Role(role,null));
            return list;
        }
        validate(index);
        JSONArray roles=index.getJSONArray("roles");
        for(int i=0;i<roles.length();i++) {
            JSONObject profile=roles.getJSONObject(i);
            String id=profile.getString("id");
            File dest=media(profile);
            JSONObject data;
            if(dest==null) data=new JSONObject(originals.get(id).toString());
            else {
                if(!dest.isDirectory() && download) {
                    JSONObject meta=profile.getJSONObject("android");
                    byte[] bytes=get(base+"android-"+dest.getName()+".json",meta.getInt("size"),dest.getName());
                    installMedia(profile,dest,bytes);
                }
                data=json(java.nio.file.Files.readAllBytes(new File(dest,"pet.json").toPath()));
                require(id.equals(data.getString("id")));
                for(Iterator<String> it=data.getJSONObject("clips").keys();it.hasNext();)
                    require(new File(dest,it.next()+".webp").isFile());
            }
            JSONObject rules=data.getJSONObject("rules");
            for(Iterator<String> it=rules.keys();it.hasNext();) {
                JSONObject rule=rules.getJSONObject(it.next());
                String prompt=rule.getString("prompt");
                int cut=prompt.indexOf('\n');
                require(cut>=0);
                rule.put("prompt","你是"+profile.getString("name")+"，自称"+profile.getString("selfReference")+"。"+prompt.substring(cut));
            }
            data.put("lines",profile.getJSONArray("lines")).put("profile",profile).put("name",profile.getString("name"));
            list.add(app.new Role(data,dest));
        }
        return list;
    }
    void start() throws Exception {
        try {
            JSONObject saved=json(marker.readFully());
            apply(saved,prepare(saved,false));
        } catch(Exception missing) { apply(null,prepare(null,false)); }
    }
    void apply(JSONObject index,List<Pets.Role> roles) throws Exception {
        revision=index==null?0:index.getInt("revision");
        app.network=(index==null?bundled:index).getJSONObject("network");
        app.roles=roles;
        app.cache.evictAll();
        boolean any=false;
        for(Pets.Role r:roles) if(app.selected(r.id)) any=true;
        if(!any) app.prefs.edit().putBoolean("tiaotiao",true).apply();
        if(app.service!=null) app.service.reloadRoles();
    }
    void save(JSONObject index) throws Exception {
        if(index==null) {marker.delete();return;}
        FileOutputStream stream=marker.startWrite();
        try {stream.write(index.toString().getBytes("UTF-8")); marker.finishWrite(stream);}
        catch(Exception e) {marker.failWrite(stream); throw e;}
    }
    void change(MainActivity panel,TextView status,JSONObject index) {
        if(busy) return;
        busy=true;
        status.setText("正在校验角色内容…");
        app.requests.execute(()->{
            try {
                List<Pets.Role> roles=prepare(index,true);
                app.ui.post(()->{
                    busy=false;
                    if(app.panel!=panel || panel.isFinishing()) {
                        status.setText("已取消切换，请回到控制台重试"); return;
                    }
                    try {
                        save(index);
                        apply(index,roles);
                        panel.toast(index==null?"已恢复内置角色":"角色包 R"+revision+" 已生效");
                        panel.recreate();
                    } catch(Exception e) {status.setText("保存失败，请稍后重试");}
                });
            } catch(Exception e) {app.ui.post(()->{busy=false;status.setText("下载或校验失败，已保留原角色");});}
        });
    }
    void check(MainActivity panel,TextView status) {
        if(busy) return;
        busy=true;
        status.setText("正在检查官方角色包…");
        app.requests.execute(()->{
            try {
                JSONObject index=latest();
                JSONArray roles=index.getJSONArray("roles");
                List<String> names=new ArrayList<>();
                int bytes=0;
                for(int i=0;i<roles.length();i++) {
                    JSONObject r=roles.getJSONObject(i);
                    names.add(r.getString("name"));
                    File dest=media(r);
                    if(dest!=null && !dest.isDirectory()) bytes+=r.getJSONObject("android").getInt("size");
                }
                String label="角色包 R"+index.getInt("revision")+" · "+String.join("、",names);
                String extra=bytes==0?"设定、关系网和气泡，沿用本机动作。":"还需下载约 "+(int)Math.ceil(bytes/1048576.0)+" MB 的动作素材。";
                app.ui.post(()->{
                    busy=false;
                    if(app.panel!=panel) return;
                    if(index.optInt("revision")<=revision) {status.setText(label+" · 已是最新版");return;}
                    status.setText(label);
                    new AlertDialog.Builder(panel).setTitle(label).setMessage(extra+"更新后立即生效，保留本机设置。")
                        .setNegativeButton("稍后",null).setPositiveButton("应用角色包",(d,i)->change(panel,status,index)).show();
                });
            } catch(Exception e) {app.ui.post(()->{busy=false;status.setText("暂时无法获取角色包，已保留原角色");});}
        });
    }
}
