package com.dsh.pet.dawanji;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;
import static android.view.WindowManager.LayoutParams.*;

public final class PetService extends Service {
    static final String STOP="stop";
    Pets app;
    WindowManager wm;
    final Map<String,Floating> windows=new LinkedHashMap<>();
    final Handler timer=new Handler(Looper.getMainLooper());
    boolean paused;
    public IBinder onBind(Intent intent) { return null; }
    public void onCreate() {
        super.onCreate();
        app=(Pets)getApplication();
        wm=getSystemService(WindowManager.class);
        app.service=this;
    }
    public int onStartCommand(Intent cmd,int flags,int id) {
        if(cmd==null || STOP.equals(cmd.getAction()) || !Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String channel="companions";
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(channel,"桌宠运行状态",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,PetService.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(this,channel)
            .setContentTitle("大湾鸡桌宠正在陪你").setContentText("长按角色打开控制台，点这里调整桌宠")
            .setSmallIcon(R.drawable.status).setContentIntent(open).setOngoing(true).setShowWhen(false)
            .addAction(new Notification.Action.Builder(null,"收起桌宠",stop).build()).build();
        startForeground(18,n);
        app.update();
        return START_NOT_STICKY;
    }
    public void onDestroy() {
        app.service=null;
        for(Floating f:windows.values()) f.close();
        windows.clear();
        timer.removeCallbacksAndMessages(null);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
        app.update();
    }
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        timer.postDelayed(this::sync,250);
    }
    void reloadRoles() {
        for(Floating f:windows.values()) f.close();
        windows.clear();
        sync();
    }
    void sync() {
        if(!Settings.canDrawOverlays(this)) { stopSelf(); return; }
        paused=app.panel!=null;
        List<Floating> visible=new ArrayList<>();
        boolean overlap=false;
        for(Pets.Role role:app.roles) {
            Floating f=windows.get(role.id);
            if(app.selected(role.id)) {
                if(f==null) {
                    f=new Floating(role);
                    windows.put(role.id,f);
                }
                f.layout();
                if(!paused) {
                    for(Floating other:visible) {
                        if(Math.abs(f.pos.x-other.pos.x)<f.pos.width && Math.abs(f.pos.y-other.pos.y)<f.pos.height)
                            overlap=true;
                    }
                    visible.add(f);
                }
            } else if(f!=null) {
                windows.remove(role.id);
                f.close();
            }
        }
        // Saved positions may collide with newly added roles. Keep preferences intact.
        for(Floating f:visible) f.show(overlap && visible.size()>2);
    }
    void showReply(Pets.Role role,String message,String action) {
        Floating f=windows.get(role.id);
        if(f==null || paused) return;
        f.sprite.play(action);
        f.bubble(message);
    }
    WindowManager.LayoutParams params(int w,int h) {
        WindowManager.LayoutParams p=new WindowManager.LayoutParams(w,h,TYPE_APPLICATION_OVERLAY,
            FLAG_NOT_FOCUSABLE|FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        p.gravity=Gravity.TOP|Gravity.LEFT;
        return p;
    }
    boolean place(View v,WindowManager.LayoutParams p) {
        try {
            if(v.getParent()==null) wm.addView(v,p); else wm.updateViewLayout(v,p);
            return true;
        } catch(WindowManager.BadTokenException | SecurityException | IllegalArgumentException e) {
            Toast.makeText(this,"无法显示桌宠，请检查悬浮窗权限",Toast.LENGTH_LONG).show();
            stopSelf();
            return false;
        }
    }
    void remove(View v) {
        if(v!=null && v.getParent()!=null) wm.removeViewImmediate(v);
    }
    final class Floating implements View.OnTouchListener {
        final Pets.Role role;
        final Pets.Sprite sprite;
        final WindowManager.LayoutParams pos=params(0,0);
        final Runnable single=()->react(0);
        final Runnable auto=this::wander;
        final Runnable hide=this::hideBubble;
        final Runnable step=this::step;
        final Runnable controls=this::open;
        TextView speech;
        int maxX,maxY,baseX,baseY,dx,dy,ms,version,gridX,gridY;
        long started,previousTime;
        float downX,downY;
        boolean dragging,pressed,second,held,pending;
        String previousText,previousGesture,lastDirection="",beforeLast="";
        Floating(Pets.Role r) {
            role=r;
            sprite=app.new Sprite(r);
            sprite.setOnTouchListener(this);
            sprite.setOnClickListener(v->react(0));
            sprite.setOnLongClickListener(v->{open();return true;});
        }
        void layout() {
            cancel();
            remove(sprite);
            if(paused) return;
            Point area=new Point();
            wm.getDefaultDisplay().getSize(area);
            int count=0,index=0;
            for(Pets.Role item:app.roles) if(app.selected(item.id)) {
                if(item==role) index=count;
                count++;
            }
            int columns=area.x>area.y?Math.max(2,(count+1)/2):2;
            int rows=(count+columns-1)/columns;
            int usableHeight=Math.max(1,area.y-app.dp(34));
            pos.width=Math.min(app.dp(app.size()),Math.min(area.x/columns,usableHeight/rows*app.width/app.height));
            pos.height=pos.width*app.height/app.width;
            maxX=Math.max(0,area.x-pos.width);
            maxY=Math.max(0,area.y-pos.height-app.dp(34));
            boolean first=index%2==0;
            float x=count<=2?(first?.08f:.92f):(float)(index%columns)/(columns-1);
            float y=count<=2?(first?.65f:.78f):1f-(float)(index/columns)/(rows-1);
            gridX=Math.round(x*maxX);
            gridY=Math.round(y*maxY);
            clamp(Math.round(app.prefs.getFloat(role.id+"X",x)*maxX),
                Math.round(app.prefs.getFloat(role.id+"Y",y)*maxY));
        }
        void show(boolean useGrid) {
            if(useGrid) clamp(gridX,gridY);
            if(place(sprite,pos)) {
                sprite.play("idle");
                schedule();
            }
        }
        void clamp(int x,int y) {
            pos.x=Math.max(0,Math.min(maxX,x));
            pos.y=Math.max(0,Math.min(maxY,y));
        }
        void remember() {
            app.prefs.edit().putFloat(role.id+"X",(float)pos.x/Math.max(1,maxX))
                .putFloat(role.id+"Y",(float)pos.y/Math.max(1,maxY)).apply();
        }
        void cancel() {
            version++;
            timer.removeCallbacks(auto);
            timer.removeCallbacks(step);
            timer.removeCallbacks(controls);
            timer.removeCallbacks(single);
            pending=pressed=dragging=held=false;
            hideBubble();
        }
        void close() { cancel(); remove(sprite); }
        void schedule() {
            timer.removeCallbacks(auto);
            timer.postDelayed(auto,14000+app.rng.nextInt(18000));
        }
        void open() {
            held=true;
            try { startActivity(new Intent(PetService.this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP)); }
            catch(SecurityException e) { Toast.makeText(app,"请从通知栏打开大湾鸡桌宠",Toast.LENGTH_SHORT).show(); }
        }
        public boolean onTouch(View v,MotionEvent e) {
            float x=e.getRawX(),y=e.getRawY();
            switch(e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    second=pending;
                    cancel();
                    pressed=true;
                    downX=x; downY=y; baseX=pos.x; baseY=pos.y;
                    timer.postDelayed(controls,ViewConfiguration.getLongPressTimeout());
                    break;
                case MotionEvent.ACTION_MOVE:
                    if(!pressed || held) break;
                    if(!dragging && Math.hypot(x-downX,y-downY)>ViewConfiguration.get(app).getScaledTouchSlop()) {
                        dragging=true;
                        timer.removeCallbacks(controls);
                        sprite.play(role.clips.containsKey("drag")?"drag":"drag-right",x<downX,0,true);
                    }
                    if(dragging) {
                        clamp(baseX+Math.round(x-downX),baseY+Math.round(y-downY));
                        place(sprite,pos);
                    }
                    break;
                case MotionEvent.ACTION_CANCEL:
                case MotionEvent.ACTION_UP:
                    timer.removeCallbacks(controls);
                    if(!pressed) break;
                    pressed=false;
                    schedule();
                    if(e.getActionMasked()==MotionEvent.ACTION_CANCEL || held) sprite.play("idle");
                    else if(dragging) {
                        if(pos.x!=baseX || pos.y!=baseY) { remember(); react(2); }
                        else sprite.play("idle");
                    } else if(second) react(1);
                    else { pending=true; timer.postDelayed(single,280); }
                    dragging=false;
                    break;
            }
            return true;
        }
        void react(int event) {
            pending=false;
            int token=++version;
            sprite.play(event==2?"wave":"pat",false,event==2?0:event+1,false);
            if(!app.enabled("bubbles")) return;
            String local=role.reply(event);
            if(!Ai.enabled(app)) { bubble(local); schedule(); return; }
            timer.removeCallbacks(auto);
            JSONObject context=role.data.optJSONArray("gestures").optJSONObject(event);
            long now=SystemClock.uptimeMillis();
            long startedAt=SystemClock.elapsedRealtime();
            String prev=event!=2 && now-previousTime<45000?previousText:null;
            String gesture=previousGesture;
            app.requests.execute(()->{
                Ai.Reply result=null;
                try {
                    JSONObject copy=new JSONObject(context.toString());
                    if(prev!=null) copy.put("previous",new JSONObject().put("gesture",gesture).put("text",prev));
                    result=Ai.reply(app,role,event==2?"drag":"touch",copy);
                } catch(Exception e) {
                    android.util.Log.d("Dawanji","interaction failed "+e.getClass().getSimpleName());
                }
                Ai.Reply answer=result;
                timer.post(()->{
                    if(token!=version) return;
                    schedule();
                    previousTime=SystemClock.uptimeMillis();
                    previousGesture=context.optString("gesture");
                    previousText=answer==null?local:answer.text;
                    bubble(previousText);
                    if(speech!=null && speech.getParent()!=null)
                        Ai.delivered(role,event==2?"drag":event==1?"pat2":"pat",answer,startedAt);
                    if(answer!=null && answer.action!=null) timer.postDelayed(()->{
                        if(token==version) sprite.play(answer.action);
                    },Math.max(0,now+(event==2?0:(event+1)*app.pat+100)-previousTime));
                });
            });
        }
        void hideBubble() {
            timer.removeCallbacks(hide);
            remove(speech);
            speech=null;
        }
        void bubble(String msg) {
            hideBubble();
            if(!app.enabled("bubbles") || paused || sprite.getParent()==null) return;
            speech=new TextView(PetService.this);
            speech.setText(msg);
            speech.setTextSize(14);
            speech.setTextColor(0xff193f40);
            speech.setMaxLines(4);
            speech.setEllipsize(android.text.TextUtils.TruncateAt.END);
            speech.setPadding(app.dp(13),app.dp(9),app.dp(13),app.dp(9));
            GradientDrawable bg=new GradientDrawable();
            bg.setColor(0xfffffef9);
            bg.setStroke(app.dp(1),0xffa1c7bf);
            bg.setCornerRadius(app.dp(16));
            speech.setBackground(bg);
            speech.setOnClickListener(v->hideBubble());
            int screen=maxX+pos.width;
            speech.setMaxWidth(Math.min(screen-app.dp(12),app.dp(224)));
            speech.measure(0,0);
            WindowManager.LayoutParams p=params(speech.getMeasuredWidth(),speech.getMeasuredHeight());
            p.x=Math.max(0,Math.min(screen-p.width,pos.x+(pos.width-p.width)/2));
            int above=pos.y-p.height-app.dp(4);
            int below=pos.y+pos.height+app.dp(4);
            int bottom=maxY+pos.height;
            p.y=above>=0?above:below;
            for(Floating other:windows.values()) {
                if(other==this || other.speech==null) continue;
                WindowManager.LayoutParams q=(WindowManager.LayoutParams)other.speech.getLayoutParams();
                if(q==null || !Rect.intersects(new Rect(q.x,q.y,q.x+q.width,q.y+q.height),
                        new Rect(p.x,p.y,p.x+p.width,p.y+p.height))) continue;
                int topOfOther=q.y-app.dp(4)-p.height;
                if(topOfOther>=0 && topOfOther<=above) p.y=topOfOther;
                else if(below+p.height<=bottom) p.y=Math.min(bottom-p.height,Math.max(below,q.y+q.height+app.dp(4)));
            }
            place(speech,p);
            timer.postDelayed(hide,4500);
        }
        void wander() {
            if(paused || pressed || sprite.getParent()==null) return;
            schedule();
            if(!getSystemService(PowerManager.class).isInteractive()) return;
            if(!Settings.canDrawOverlays(app)) { stopSelf(); return; }
            version++;
            if(app.enabled("walk") && (!app.enabled("auto") || app.rng.nextBoolean()) && walk()) return;
            if(app.enabled("auto") && !role.auto.isEmpty()) sprite.play(role.auto.get(app.rng.nextInt(role.auto.size())));
        }
        boolean walk() {
            JSONObject rules=app.walk, dirs=rules.optJSONObject("directions");
            ArrayList<String> choices=new ArrayList<>();
            for(Iterator<String> it=dirs.keys();it.hasNext();) {
                String d=it.next();
                JSONArray vector=dirs.optJSONArray(d);
                if(room(vector)>=app.dp(rules.optInt("min"))) choices.add(d);
            }
            if(choices.isEmpty() || role.steps.isEmpty()) return false;
            if(choices.size()>1 && lastDirection.equals(beforeLast)) choices.remove(lastDirection);
            beforeLast=lastDirection;
            lastDirection=choices.get(app.rng.nextInt(choices.size()));
            JSONArray vector=dirs.optJSONArray(lastDirection);
            int start=rules.optInt("start");
            int dist=Math.min(room(vector),app.dp(start+app.rng.nextInt(rules.optInt("max")-start)));
            baseX=pos.x; baseY=pos.y;
            dx=vector.optInt(0)*dist; dy=vector.optInt(1)*dist;
            // Keep the two controls independently reachable after a walk.
            for(Floating other:windows.values()) if(other!=this &&
                Math.abs(baseX+dx-other.pos.x)<pos.width*.8 && Math.abs(baseY+dy-other.pos.y)<pos.height*.8) return false;
            String action=role.steps.get(app.rng.nextInt(role.steps.size()));
            ms=role.clips.get(action).ms;
            sprite.play(action,dx<0,0,false);
            started=SystemClock.uptimeMillis();
            step();
            return true;
        }
        int room(JSONArray v) {
            int x=v.optInt(0),y=v.optInt(1);
            return x<0?pos.x:x>0?maxX-pos.x:y<0?pos.y:maxY-pos.y;
        }
        void step() {
            float t=Math.min(1f,(SystemClock.uptimeMillis()-started)/(float)ms);
            float fraction=t*t*(3-2*t);
            clamp(baseX+Math.round(dx*fraction),baseY+Math.round(dy*fraction));
            if(!place(sprite,pos)) return;
            if(t<1f) timer.postDelayed(step,33);
            else { remember(); if(app.rng.nextInt(3)==0) bubble(role.reply(3)); }
        }
    }
}
