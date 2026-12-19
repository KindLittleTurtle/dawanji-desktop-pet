package com.dsh.pet.dawanji;

import java.net.URL;

public final class ReleaseTest {
    static final String repo="owner/project",digest="sha256:"+"f".repeat(64);
    static Release asset(String tag,String name,String hash,long size) {
        return Release.parse(repo,tag,name,"https://github.com/"+repo+"/releases/download/"+tag+"/"+name,hash,size);
    }
    public static void main(String[] args) throws Exception {
        String apk="Dawanji-1.1.6-android.apk";
        Release next=asset("v1.1.6",apk,digest,1024);
        assert next.code==1001006;
        assert next.version.equals("1.1.6");
        assert asset("v1.1.10","Dawanji-1.1.10-android.apk",digest,1024).code>next.code;
        assert asset("v1.1.5",apk,digest,1024)==null;
        assert asset("v1.1.6-beta",apk,digest,1024)==null;
        assert asset("v1.1.6","DawanjiDesktop-1.1.6-win-x64.exe",digest,1024)==null;
        assert asset("v1.1.6",apk,"",1024)==null;
        assert asset("v1.1.6",apk,digest,0)==null;
        assert asset("v1.1.6",apk,digest,200000000)==null;
        assert Release.parse(repo,"v1.1.6",apk,"https://github.com/other/repo/"+apk,digest,1024)==null;
        assert Release.allows(new URL(next.url));
        assert Release.allows(new URL("https://release-assets.githubusercontent.com/blob"));
        assert !Release.allows(new URL("http://github.com/path"));
        assert !Release.allows(new URL("https://github.com.fake.invalid/path"));
        System.out.println("Android update candidate checks passed");
    }
}
