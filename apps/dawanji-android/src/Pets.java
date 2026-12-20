package com.dsh.pet.dawanji;

import android.app.Application;
import android.content.SharedPreferences;
import android.graphics.*;
import android.os.*;
import android.util.LruCache;
import android.view.View;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class Pets extends Application {
    final Handler ui = new Handler(Looper.getMainLooper());
    final ExecutorService decoder = Executors.newSingleThreadExecutor();
    final ExecutorService requests = Executors.newFixedThreadPool(2);
    final ExecutorService chatReplies = Executors.newFixedThreadPool(2);
    final LruCache<String,Bitmap> cache = new LruCache<>(4);
    List<Role> roles = new ArrayList<>();
    RolePacks packs;
    JSONObject network;
    final Random rng = new Random();
    SharedPreferences prefs;
    PetService service;
    MainActivity panel;
    int width, height, pat;
    JSONObject walk;

    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("pets",MODE_PRIVATE);
        try (InputStream stream = getAssets().open("pets.json")) {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = stream.read(buf)) > 0;) data.write(buf,0,n);
            JSONObject manifest = new JSONObject(data.toString("UTF-8"));
            width=manifest.getInt("width");
            height=manifest.getInt("height");
            pat=manifest.getInt("pat");
            walk=manifest.getJSONObject("walkRules");
            packs=new RolePacks(this,manifest);
            packs.start();
        } catch (Exception e) { throw new IllegalStateException("角色清单损坏",e); }
    }
    int dp(float d) { return Math.round(d * getResources().getDisplayMetrics().density); }
    int size() { return prefs.getInt("size",96); }
    String selection(String id) { return id.equals("tiaotiao") || id.equals("yunduo") ? id : "role-"+id; }
    boolean enabled(String id) { return prefs.getBoolean(id,true); }
    boolean selected(String id) { return prefs.getBoolean(selection(id),true); }
    void update() {
        if (service!=null) service.sync();
        if (panel!=null) panel.status();
    }
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if(level>=TRIM_MEMORY_UI_HIDDEN) cache.evictAll();
    }
    final class Role {
        final String id,name;
        final JSONObject data;
        final Map<String,Clip> clips=new LinkedHashMap<>();
        final List<String> auto=new ArrayList<>();
        final List<String> steps=new ArrayList<>();
        final String[] previous=new String[4];
        Role(JSONObject pet,File dir) throws JSONException {
            data=pet;
            id=pet.getString("id");
            name=pet.getString("name");
            JSONObject list=pet.getJSONObject("clips");
            for (Iterator<String> it=list.keys();it.hasNext();) {
                String key=it.next();
                clips.put(key,new Clip(dir==null?id+"/"+key+".webp":new File(dir,key+".webp").getAbsolutePath(),list.getJSONObject(key)));
            }
            JSONArray all=pet.getJSONArray("auto");
            for(int i=0;i<all.length();i++) {
                String key=all.getString(i);
                for(int j=0;j<clips.get(key).weight;j++) auto.add(key);
            }
            JSONArray motion=pet.getJSONArray("steps");
            for(int i=0;i<motion.length();i++) steps.add(motion.getString(i));
        }
        String reply(int event) {
            JSONArray options=data.optJSONArray("lines").optJSONArray(event);
            int index=rng.nextInt(options.length());
            if(options.optString(index).equals(previous[event])) index=(index+1)%options.length();
            return previous[event]=options.optString(index);
        }
    }

    static final class Clip {
        final String file,label;
        final int ms,weight;
        final boolean loop,mirror;
        final int[] frames,ends;
        final Rect[] from;
        final RectF[] to;
        Clip(String file,JSONObject clip) throws JSONException {
            this.file=file;
            label=clip.getString("label");
            ms=clip.getInt("ms");
            loop=clip.getBoolean("loop");
            mirror=clip.getBoolean("mirror");
            weight=clip.getInt("weight");
            JSONArray timeline=clip.getJSONArray("timeline");
            frames=new int[timeline.length()];
            ends=new int[frames.length];
            for(int i=0;i<frames.length;i++) {
                frames[i]=timeline.getJSONArray(i).getInt(0);
                ends[i]=timeline.getJSONArray(i).getInt(1);
            }
            JSONArray slices=clip.getJSONArray("slices");
            from=new Rect[slices.length()];
            to=new RectF[slices.length()];
            for(int i=0;i<from.length;i++) {
                JSONArray a=slices.getJSONArray(i);
                from[i]=new Rect(0,a.getInt(0),0,a.getInt(1));
                to[i]=new RectF((float)a.getDouble(2),(float)a.getDouble(3),(float)a.getDouble(4),(float)a.getDouble(5));
            }
        }
    }

    final class Sprite extends View {
        final Role role;
        final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
        final Runnable tick=this::invalidate;
        Bitmap bitmap;
        Clip clip;
        long start;
        int generation,cycles;
        boolean flip,hold,idle;
        Sprite(Role role) {
            super(Pets.this);
            this.role=role;
            setContentDescription(role.name);
            play("idle");
        }
        void play(String name) { play(name,false,0,false); }
        void play(String action,boolean reverse,int pats,boolean held) {
            Clip c=role.clips.get(action);
            if(c==null) return;
            int token=++generation;
            Runnable begin=()->{
                if(token!=generation) return;
                Bitmap b=cache.get(c.file);
                if (b==null) { play("idle"); return; }
                bitmap=b;
                clip=c;
                start=SystemClock.uptimeMillis();
                cycles=pats;
                flip=c.mirror!=reverse;
                hold=held;
                idle=action.equals("idle");
                invalidate();
            };
            if(cache.get(c.file)!=null) begin.run();
            else decoder.execute(()->{
                try(InputStream f=c.file.startsWith("/")?new FileInputStream(c.file):getAssets().open(c.file)) {
                    Bitmap b=BitmapFactory.decodeStream(f);
                    if(b!=null) { cache.put(c.file,b); ui.post(begin); }
                } catch(IOException bad) { android.util.Log.e("Dawanji","无法读取动作",bad); }
            });
        }
        protected void onDraw(Canvas canvas) {
            if(bitmap==null || !isShown()) return;
            long elapsed=SystemClock.uptimeMillis()-start;
            Clip c=clip;
            int duration=cycles>0?cycles*pat:c.ms;
            if(!hold && !idle && elapsed>=duration) { play("idle"); return; }
            int period=c.ends[c.ends.length-1];
            long phase=cycles>0 ? elapsed%pat*period/pat :
                (idle || hold || c.loop ? elapsed%period : Math.min(period-1,elapsed));
            int i=0;
            while(i<c.ends.length-1 && c.ends[i]<=phase) i++;
            canvas.save();
            canvas.scale(getWidth()/(float)width,getHeight()/(float)height);
            if(flip) { canvas.translate(width,0); canvas.scale(-1,1); }
            for(int j=0;j<c.from.length;j++) {
                Rect src=c.from[j];
                src.left=c.frames[i]*width;
                src.right=src.left+width;
                canvas.drawBitmap(bitmap,src,c.to[j],paint);
            }
            canvas.restore();
            long delay=cycles>0?(c.ends[i]-phase)*pat/period:c.ends[i]-phase;
            if(!idle && !hold && !c.loop && cycles==0 && elapsed>=period) delay=duration-elapsed;
            removeCallbacks(tick);
            postDelayed(tick,Math.max(16,delay));
        }
        protected void onDetachedFromWindow() { removeCallbacks(tick); super.onDetachedFromWindow(); }
        public void onVisibilityAggregated(boolean visible) {
            super.onVisibilityAggregated(visible);
            if(visible) invalidate(); else removeCallbacks(tick);
        }
    }
}
