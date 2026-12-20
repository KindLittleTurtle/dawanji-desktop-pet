package com.dsh.pet.dawanji;

import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class Ai {
    static final String DEEPSEEK="https://api.deepseek.com";
    static final String FLASH="deepseek-flash";
    private static final String ALIAS="pet_api";
    static boolean enabled(Pets app) { return app.prefs.getBoolean("online",false); }
    static boolean official(String base) {
        return base.equals(DEEPSEEK) || base.equals(DEEPSEEK+"/") ||
            base.equals(DEEPSEEK+"/v1") || base.equals(DEEPSEEK+"/v1/");
    }
    static boolean hasDeepSeekKey(Pets app) {
        return enabled(app) && official(app.prefs.getString("url","")) && app.prefs.contains("secret");
    }

    private static SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private static URL endpoint(String base) throws Exception {
        URL u=new URL(base.replaceFirst("/+$","")+"/chat/completions");
        if(!u.getProtocol().equals("https") || u.getHost().isEmpty() || u.getUserInfo()!=null ||
            u.getQuery()!=null || u.getRef()!=null) throw new IOException();
        return u;
    }
    static void save(Pets app,String base,String model,String secret) throws Exception {
        endpoint(base);
        if(model.isEmpty() || secret.isEmpty() || secret.contains("\n") || secret.contains("\r")) throw new IOException();
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(base.getBytes(StandardCharsets.UTF_8));
        String encrypted=Base64.encodeToString(c.doFinal(secret.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        app.prefs.edit().putString("url",base).putString("model",model).putString("secret",encrypted)
            .putString("iv",Base64.encodeToString(c.getIV(),Base64.NO_WRAP)).putBoolean("online",true).apply();
    }
    static void clear(Pets app) {
        app.prefs.edit().remove("url").remove("model").remove("secret").remove("iv").remove("online").apply();
    }
    static final class Reply {
        final String text,action;
        Reply(String text,String action) {this.text=text;this.action=action;}
    }
    private static String readKey(Pets app,String base) throws Exception {
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(app.prefs.getString("iv",""),Base64.DEFAULT)));
        c.updateAAD(base.getBytes(StandardCharsets.UTF_8));
        return new String(c.doFinal(Base64.decode(app.prefs.getString("secret",""),Base64.DEFAULT)),StandardCharsets.UTF_8);
    }
    static final class HttpFailure extends IOException {
        final int status;
        HttpFailure(int status) { this.status=status; }
    }
    static void connectFlash(Pets app,String input) throws Exception {
        String secret=input;
        if(input.isEmpty() && hasDeepSeekKey(app)) {
            String saved=app.prefs.getString("url","");
            if(official(saved)) secret=readKey(app,saved);
        }
        if(secret.isEmpty() || secret.contains("\r") || secret.contains("\n")) throw new IOException();
        JSONArray messages=new JSONArray().put(new JSONObject().put("role","user")
            .put("content","请只输出以下 JSON 对象 {\"text\":\"ok\",\"action\":null}"));
        JSONObject result=request(DEEPSEEK,FLASH,secret,messages,false,true);
        if(!"ok".equalsIgnoreCase(result.optString("text").trim())) throw new IOException();
        save(app,DEEPSEEK,FLASH,secret);
        android.util.Log.i("Dawanji","Flash connection test passed");
    }
    static Reply reply(Pets app,Pets.Role role,String kind,JSONObject context) throws Exception {
        if(!enabled(app)) throw new IOException();
        String base=app.prefs.getString("url","");
        String model=app.prefs.getString("model","");
        String secret=readKey(app,base);
        JSONObject rules=role.data.getJSONObject("rules").getJSONObject(kind);
        JSONArray messages=new JSONArray()
            .put(new JSONObject().put("role","system").put("content",rules.getString("prompt")+RolePrompt.build(role.data.getJSONObject("profile"),app.network,context)))
            .put(new JSONObject().put("role","user").put("content",context.toString()));
        boolean chat=kind.equals("chat") || kind.equals("group");
        JSONObject answer=request(base,model,secret,messages,chat,false);
        if(!(answer.opt("text") instanceof String)) throw new IOException();
        String text=answer.getString("text").trim();
        if(text.isEmpty() || (!chat && text.matches("(?s).*(单击|双击|鼠标|拖动|拖拽|坐标|摸了.{0,6}两次).*"))) throw new IOException();
        String id=answer.optString("action");
        if(kind.equals("touch") && (role.id.equals("tiaotiao") || role.id.equals("yunduo"))
                && text.matches("(?s).*(羽毛|鸡毛|鸡冠|头毛|绒毛|翎毛).*")) throw new IOException();
        JSONArray allowed=rules.getJSONArray("actions");
        for(int i=0;i<allowed.length();i++) if(id.equals(allowed.getString(i))) return new Reply(text,id);
        return new Reply(text,null);
    }
    private static JSONObject request(String base,String model,String secret,JSONArray messages,boolean chat,boolean probe) throws Exception {
        JSONObject req=new JSONObject().put("messages",messages).put("model",model).put("stream",true);
        if(official(base) && FLASH.equals(model)) {
            if(!chat) req.put("thinking",new JSONObject().put("type","disabled"));
            if(probe) req.put("max_tokens",64);
            if(!probe) {
                JSONObject system=messages.getJSONObject(0);
                system.put("content",system.getString("content")+"\n回复格式为 JSON 对象。");
            }
            req.put("response_format",new JSONObject().put("type","json_object"));
        }
        HttpsURLConnection conn=(HttpsURLConnection)endpoint(base).openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(chat?120000:15000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type","application/json");
            conn.setRequestProperty("Authorization","Bearer "+secret);
            conn.setDoOutput(true);
            try(OutputStream out=conn.getOutputStream()) { out.write(req.toString().getBytes(StandardCharsets.UTF_8)); }
            int status=conn.getResponseCode();
            if(status!=200) throw new HttpFailure(status);
            StringBuilder response=new StringBuilder();
            long start=android.os.SystemClock.elapsedRealtime();
            try(BufferedReader reader=new BufferedReader(new InputStreamReader(conn.getInputStream(),StandardCharsets.UTF_8))) {
                String line;
                boolean stream=false;
                int size=0;
                while((line=reader.readLine())!=null) {
                    if((size+=line.length())>1048576 || android.os.SystemClock.elapsedRealtime()-start>(chat?300000:20000)) throw new IOException();
                    if(line.startsWith("data:")) {
                        stream=true;
                        String data=line.substring(5).trim();
                        if(data.equals("[DONE]")) break;
                        if(data.isEmpty()) continue;
                        JSONArray choices=new JSONObject(data).optJSONArray("choices");
                        if(choices==null || choices.length()==0) continue;
                        JSONObject delta=choices.getJSONObject(0).optJSONObject("delta");
                        if(delta!=null && !delta.isNull("content")) response.append(delta.optString("content"));
                    } else if(!stream && !line.startsWith(":") && !line.startsWith("event:")) response.append(line);
                }
                if(!stream) response=new StringBuilder(new JSONObject(response.toString()).getJSONArray("choices")
                    .getJSONObject(0).getJSONObject("message").getString("content"));
            }
            String raw=response.toString().trim().replaceFirst("^```(json)?\\s*","").replaceFirst("```$","").trim();
            return new JSONObject(raw);
        } finally { conn.disconnect(); }
    }
    // Only report delivery metadata. Never include chat text, credentials, URLs or screen positions.
    static void delivered(Pets.Role role,String event,Reply reply,long start) {
        android.util.Log.d("Dawanji","delivered "+role.id+" "+event+
            (reply==null?" fallback":" online action="+reply.action)+
            " "+(android.os.SystemClock.elapsedRealtime()-start)+"ms");
    }
}
