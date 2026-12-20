package com.dsh.pet.dawanji;

import org.json.*;
import java.util.*;

// Match the current question before spending space on stage stories and the roster.
final class RolePrompt {
    static void add(Set<String> out,JSONArray values) throws JSONException {
        for(int i=0;i<values.length();i++) out.add(values.getString(i));
    }
    static String build(JSONObject role,JSONObject network,JSONObject context) throws JSONException {
        JSONArray messages=context.optJSONArray("messages");
        JSONArray voice=role.getJSONArray("essentials");
        LinkedHashSet<String> out=new LinkedHashSet<>();
        out.add(voice.getString(0)); out.add(voice.getString(1));
        if(messages==null) out.add(role.getString("proactiveBrief"));
        else {
            for(int i=messages.length()-1;i>=0 && i>=messages.length()-3;i--) {
                JSONObject msg=messages.getJSONObject(i);
                if(msg.optString("role").equals("user")) {
                    match(out,msg.optString("text"),role,network);
                    break;
                }
            }
            if(messages.length()>0 && messages.getJSONObject(messages.length()-1).optString("role").equals("pet"))
                match(out,messages.getJSONObject(messages.length()-1).optString("text"),role,network);
        }
        out.add("只说有依据的舞台互动。组合昵称按粉丝叫法表达，不推断私交、恋爱或未公布行程。");
        add(out,voice);
        StringBuilder result=new StringBuilder();
        for(String s:out) if(result.length()+s.length()<(messages==null?380:2000)) result.append('\n').append(s);
        return result.toString();
    }
    static void match(Set<String> out,String text,JSONObject role,JSONObject network) throws JSONException {
        String q=text.replaceFirst("^(跳跳公主|跳跳|朵朵|云朵)[，,！!～~\\s]+","")
            .replace("朵朵","云朵").replace("跳跳公主","跳跳").toUpperCase(Locale.ROOT);
        JSONArray topics=role.getJSONArray("topics");
        for(int i=0;i<topics.length();i++) {
            JSONObject t=topics.getJSONObject(i);
            JSONArray keys=t.getJSONArray("keys");
            for(int j=0;j<keys.length();j++) if(q.contains(keys.getString(j).toUpperCase(Locale.ROOT))) {
                add(out,t.getJSONArray("notes")); break;
            }
        }
        JSONObject groups=network.getJSONObject("groups");
        boolean all=q.matches("(?s).*(名册|名单|全团|成员|关系网|有哪些伙伴|都有谁|年星天团).*");
        if(all || q.contains("好朋鸡")) out.add(network.getString("overview"));
        List<String> names=new ArrayList<>();
        for(Iterator<String> it=groups.keys();it.hasNext();) {
            String group=it.next();
            JSONObject members=groups.getJSONObject(group);
            List<String> roster=new ArrayList<>();
            for(Iterator<String> m=members.keys();m.hasNext();) {
                String name=m.next(), note=members.getString(name);
                roster.add(name);
                if(name.equals("跳舞") && q.matches("(?s).*(喜欢|会|想|学|教我|一起|看你|你在|去|擅长)跳舞.*")) continue;
                String key=name.replace("跳跳公主","跳跳");
                boolean mentioned=q.contains(key);
                for(String alias:new String[]{"方总","玉米糕","糕主任","阿 SIR","鸡舞一","小班长","警长鸡","财神鸡","无语鸡","文传年鸡王子","骑士大盘"})
                    if(q.contains(alias) && note.toUpperCase(Locale.ROOT).contains(alias)) mentioned=true;
                if(mentioned) { names.add(key); out.add(group+"·"+name+"："+note); }
            }
            if(all) out.add(group+"："+String.join("、",roster));
        }
        for(String pair:new String[]{"GF","暖年","夕阳红","日不落","森林冰火人","紫定发财","跳盘","舞担","留灯","双胞胎","打架搭子"})
            if(q.contains(pair)) names.add(pair);
        JSONArray connections=network.getJSONArray("connections");
        for(int i=0;i<connections.length();i++) {
            String line=connections.getString(i);
            if(all || names.isEmpty() && (q.contains("组合") || q.contains("搭档"))) out.add(line);
            else for(String name:names) if(line.contains(name)) out.add(line);
        }
    }
}
