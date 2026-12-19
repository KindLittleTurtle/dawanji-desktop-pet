package com.dsh.pet.dawanji;

import java.net.URL;
import java.util.regex.*;

final class Release {
    private static final Pattern TAG=Pattern.compile("v?((?:[1-9][0-9]{0,3}|0)\\.(?:0|[1-9][0-9]{0,2})\\.(?:0|[1-9][0-9]{0,2}))");
    final String version,url,sha256;
    final long size;
    final int code;
    private Release(String version,int code,String url,String hash,long size) {
        this.version=version;
        this.code=code;
        this.url=url;
        this.sha256=hash;
        this.size=size;
    }
    static Release parse(String repo,String tag,String name,String url,String digest,long size) {
        Matcher m=TAG.matcher(tag);
        if(!m.matches() || size<1 || size>128L*1024*1024) return null;
        String version=m.group(1);
        String file="Dawanji-"+version+"-android.apk";
        if(!file.equals(name) || !url.equals("https://github.com/"+repo+"/releases/download/"+tag+"/"+file)
                || !digest.matches("sha256:[a-fA-F0-9]{64}")) return null;
        long code=0;
        for(String n:version.split("\\.")) code=code*1000+Long.parseLong(n);
        if(code<2 || code>2100000000) return null;
        return new Release(version,(int)code,url,digest.substring(7),size);
    }
    static boolean allows(URL location) {
        String host=location.getHost();
        return "https".equals(location.getProtocol()) && location.getUserInfo()==null &&
            (location.getPort()==-1 || location.getPort()==443) && (host.equals("github.com") ||
            host.equals("release-assets.githubusercontent.com") || host.equals("objects.githubusercontent.com"));
    }
}
