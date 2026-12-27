// Runs only in the emulator test APK, never in the shipped app.
package com.dsh.pet.dawanji;
import org.json.*;
import java.io.*;
import java.util.*;
final class RolePackProbe {
    static byte[] asset(Pets app,String name) throws Exception {
        try(InputStream in=app.getAssets().open(name)) {
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            byte[] buf=new byte[16384];
            for(int n;(n=in.read(buf))!=-1;) out.write(buf,0,n);
            return out.toByteArray();
        }
    }
    static void run(Pets app) throws Exception {
        RolePacks packs=app.packs;
        JSONObject index=RolePacks.json(asset(app,"test-index.json"));
        JSONArray roles=index.getJSONArray("roles");
        JSONObject t=roles.getJSONObject(0),y=roles.getJSONObject(1);
        String daily=RolePrompt.build(t,index.getJSONObject("network"),new JSONObject());
        RolePacks.require(!daily.contains("哦卖噶使") && daily.contains("水花"));
        JSONObject msg=new JSONObject().put("role","user");
        JSONObject chat=new JSONObject().put("messages",new JSONArray().put(msg));
        JSONObject network=index.getJSONObject("network");
        msg.put("text","没想到我们居然选了同一首歌！");
        String surprise=RolePrompt.build(t,network,chat);
        RolePacks.require(surprise.contains("哦卖噶使") && surprise.contains("偶尔"));
        for(JSONObject role:new JSONObject[]{t,y}) {
            msg.put("text","王子有多高？");
            String prince=RolePrompt.build(role,network,chat);
            RolePacks.require(prince.contains("王子鸡") && !prince.contains("拼好鸡"));
            msg.put("text","王子鸡用不同的鸡的装饰装饰自己");
            RolePacks.require(RolePrompt.build(role,network,chat).contains("拼好鸡"));
        }
        JSONObject q=new JSONObject().put("messages",new JSONArray().put(new JSONObject().put("role","user").put("text","朵朵，毕业那天谁来送别？")));
        String cloud=RolePrompt.build(y,index.getJSONObject("network"),q);
        RolePacks.require(cloud.contains("水花") && cloud.contains("白纱裙") && cloud.contains("四眼") && !cloud.contains("哦卖噶使"));
        RolePacks.require(packs.prepare(index,false).size()==2);
        byte[] data=asset(app,"test-media.json");
        JSONObject third=new JSONObject(y.toString()).put("id","sample").put("name","预览角色");
        third.put("android",new JSONObject().put("size",data.length).put("sha256",RolePacks.sha(data)));
        roles.put(third);
        File dest=packs.media(third);
        try {packs.installMedia(third,dest,new byte[]{1,2});throw new AssertionError("digest");} catch(IOException expected) {}
        if(!dest.exists()) packs.installMedia(third,dest,data);
        List<Pets.Role> added=packs.prepare(index,false);
        RolePacks.require(added.size()==3 && new File(added.get(2).clips.get("idle").file).isFile());
        packs.save(index); packs.start();
        RolePacks.require(app.roles.size()==3 && app.roles.get(2).reply(3).length()>0);
        // A broken marker should fall back automatically, without a restore button.
        packs.save(new JSONObject()); packs.start();
        RolePacks.require(app.roles.size()==2 && packs.revision==0);
        packs.apply(index,added);
        android.util.Log.i("DawanjiProbe","PASS profiles, relationships, tamper rejection, new role, cache restart, rollback");
    }
}
