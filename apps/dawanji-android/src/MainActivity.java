package com.dsh.pet.dawanji;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

public final class MainActivity extends Activity {
    static final int INK=0xff183937, SUB=0xff55706f, TEAL=0xff12685f, MINT=0xffdef2e9, WHITE=Color.WHITE;
    Pets app;
    LinearLayout page,choices;
    TextView run,state,online;
    Meadow scene;
    boolean waiting;
    final List<Pets.Sprite> previews=new ArrayList<>();
    int dp(float n) { return app.dp(n); }
    LinearLayout box(boolean row) {
        LinearLayout v=new LinearLayout(this);
        v.setOrientation(row?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        v.setGravity(row?Gravity.CENTER_VERTICAL:Gravity.START);
        return v;
    }
    void add(LinearLayout parent,View v,int h,int top,boolean flex) {
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(flex?0:-1,h<0?h:dp(h),flex?1:0);
        p.topMargin=dp(top);
        parent.addView(v,p);
    }
    TextView label(String text,int size,int color,boolean bold) {
        TextView v=new TextView(this);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(color);
        if(bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setGravity(Gravity.CENTER_VERTICAL);
        v.setIncludeFontPadding(false);
        return v;
    }
    GradientDrawable round(int color,int radius) {
        GradientDrawable d=new GradientDrawable();
        d.setColor(color); d.setCornerRadius(dp(radius));
        return d;
    }
    TextView button(String text,int bg,int fg,Runnable callback) {
        TextView b=label(text,15,fg,true);
        b.setGravity(Gravity.CENTER);
        b.setBackground(new RippleDrawable(android.content.res.ColorStateList.valueOf(0x25006055),round(bg,16),null));
        b.setOnClickListener(v->callback.run());
        b.setFocusable(true);
        b.setMinHeight(dp(46));
        b.setMinimumWidth(dp(86));
        return b;
    }
    void toast(String t) { Toast.makeText(this,t,Toast.LENGTH_SHORT).show(); }
    void roleRow(LinearLayout parent,LinearLayout row,int top) {
        if(app.roles.size()<3) {add(parent,row,-2,top,false);return;}
        HorizontalScrollView scroll=new HorizontalScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(row);
        add(parent,scroll,-2,top,false);
    }
    void roleButton(LinearLayout row,TextView button) {
        button.setSingleLine();
        button.setMinHeight(dp(48));
        button.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        button.setPadding(dp(8),0,dp(8),0);
        if(app.roles.size()<3) add(row,button,-2,0,true);
        else {
            button.setMaxWidth(dp(176));
            row.addView(button,new LinearLayout.LayoutParams(-2,-2,1));
        }
    }
    void card(LinearLayout v) {
        v.setBackground(round(WHITE,22));
        v.setPadding(dp(17),dp(14),dp(17),dp(14));
        add(page,v,-2,14,false);
    }
    void toggle(LinearLayout group,String title,String key) {
        Switch sw=new Switch(this);
        sw.setText(title);
        sw.setTextColor(INK);
        sw.setTextSize(15);
        sw.setChecked(app.enabled(key));
        sw.setOnCheckedChangeListener((v,on)->app.prefs.edit().putBoolean(key,on).apply());
        add(group,sw,46,0,false);
    }
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        app=(Pets)getApplication();
        waiting=saved!=null && saved.getBoolean("waiting");
        if(Build.VERSION.SDK_INT>=30) getWindow().setDecorFitsSystemWindows(false);
        ScrollView scroll=new ScrollView(this);
        if(Build.VERSION.SDK_INT>=30) scroll.setOnApplyWindowInsetsListener((v,in)->{
            Insets safe=in.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return in;
        });
        page=box(false);
        int side=Math.max(dp(18),(getResources().getDisplayMetrics().widthPixels-dp(540))/2);
        page.setPadding(side,dp(16),side,dp(24));
        scroll.addView(page);
        LinearLayout title=box(true);
        add(title,label("大湾鸡桌宠",26,INK,true),-2,0,true);
        state=label("",12,TEAL,true);
        state.setPadding(dp(12),dp(7),dp(12),dp(7));
        title.addView(state);
        add(page,title,-2,2,false);
        scene=new Meadow();
        scene.setBackground(round(0xffcdebea,26));
        scene.setClipToOutline(true);
        add(page,scene,194,17,false);
        for(Pets.Role role:app.roles) {
            Pets.Sprite s=app.new Sprite(role);
            previews.add(s);
            s.setOnClickListener(v->s.play("pat",false,1,false));
            s.setOnLongClickListener(v->{gallery(role);return true;});
            scene.addView(s);
        }
        choices=box(true);
        roleRow(page,choices,12);
        for(int i=0;i<app.roles.size();i++) {
            Pets.Role role=app.roles.get(i);
            if(i>0) choices.addView(new Space(this),dp(10),1);
            TextView item=button("",WHITE,INK,()->{
                if(app.selected(role.id) && selected().size()==1) { toast("请至少留一位伙伴"); return; }
                app.prefs.edit().putBoolean(app.selection(role.id),!app.selected(role.id)).apply();
                status();
            });
            roleButton(choices,item);
        }
        run=button("",TEAL,WHITE,this::startOrStop);
        run.setTextSize(17);
        add(page,run,54,12,false);
        TextView hint=label("轻点摸头，连点摸两下，拖动换位置，长按打开控制台",12,SUB,false);
        hint.setGravity(Gravity.CENTER);
        hint.setLineSpacing(dp(2),1);
        add(page,hint,-2,11,false);
        LinearLayout chats=box(true);
        roleRow(page,chats,14);
        for(Pets.Role role:app.roles) {
            String name=role.name.equals("跳跳公主")?"跳跳":role.name;
            roleButton(chats,button(name+"单聊",WHITE,TEAL,()->chat(Collections.singletonList(role))));
            if(app.roles.size()<=2 || role!=app.roles.get(app.roles.size()-1)) chats.addView(new Space(this),dp(7),1);
        }
        boolean separateGroup=app.roles.size()>2;
        add(separateGroup?page:chats,button("一起聊",MINT,TEAL,()->chat(app.roles)),-2,separateGroup?8:0,!separateGroup);
        LinearLayout panel=box(false);
        card(panel);
        LinearLayout line=box(true);
        add(line,label("桌宠大小",16,INK,true),-2,0,true);
        TextView val=label(app.size()+" dp",14,TEAL,true);
        line.addView(val);
        add(panel,line,-2,2,false);
        SeekBar bar=new SeekBar(this);
        bar.setMin(60); bar.setMax(156); bar.setProgress(app.size());
        bar.setContentDescription("桌宠大小");
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar v,int p,boolean user) {
                val.setText(p+" dp");
                app.prefs.edit().putInt("size",p).apply();
                scene.requestLayout();
            }
            public void onStartTrackingTouch(SeekBar v) {}
            public void onStopTrackingTouch(SeekBar v) {}
        });
        add(panel,bar,42,4,false);
        add(panel,new View(this){{setBackgroundColor(0xffedf2ef);}},1,0,false);
        toggle(panel,"随机漫游","walk");
        toggle(panel,"自主动作","auto");
        toggle(panel,"互动气泡","bubbles");
        LinearLayout features=box(true);
        add(page,features,-2,14,false);
        add(features,button("动作图鉴",WHITE,TEAL,()->gallery(selected().get(0))),-2,0,true);
        features.addView(new Space(this),dp(10),1);
        online=button("",WHITE,TEAL,this::aiSettings);
        add(features,online,-2,0,true);
        TextView desc=label("默认离线。开启 AI 后，互动和聊天内容会发给你配置的服务。悬浮窗仅用于显示和操作桌宠。",12,SUB,false);
        desc.setLineSpacing(dp(3),1);
        add(page,desc,-2,14,false);
        LinearLayout updates=box(false);
        card(updates);
        TextView version=label("",14,SUB,false);
        Updater updater=new Updater(this,version);
        add(updates,version,-2,2,false);
        LinearLayout releaseActions=box(true);
        add(releaseActions,button("检查更新",MINT,TEAL,()->updater.check(true)),-2,0,true);
        releaseActions.addView(new Space(this),dp(8),1);
        add(releaseActions,button("发布页",WHITE,TEAL,updater::openReleases),-2,0,true);
        add(updates,releaseActions,-2,10,false);
        Switch automatic=new Switch(this);
        automatic.setText("启动时检查更新");
        automatic.setTextSize(15);
        automatic.setTextColor(INK);
        automatic.setChecked(app.prefs.getBoolean("checkUpdates",false));
        automatic.setOnCheckedChangeListener((v,on)->app.prefs.edit().putBoolean("checkUpdates",on).apply());
        add(updates,automatic,48,2,false);
        add(updates,label("通过 GitHub 检查安卓版本，自动检查每天最多一次。",12,SUB,false),-2,0,false);
        TextView packStatus=label(app.packs.revision>0?"角色包 R"+app.packs.revision:"角色内容 · 内置版",14,SUB,false);
        add(updates,packStatus,-2,14,false);
        add(updates,button("检查角色更新",MINT,TEAL,()->app.packs.check(this,packStatus)),-2,8,false);
        add(updates,label("手动从官方 GitHub 更新设定、关系网、气泡、动作和新角色，无需重装。",12,SUB,false),-2,6,false);
        LinearLayout more=box(true);
        add(more,button("重置位置",Color.TRANSPARENT,SUB,()->{
            SharedPreferences.Editor e=app.prefs.edit();
            for(Pets.Role r:app.roles) e.remove(r.id+"X").remove(r.id+"Y");
            e.apply();
            toast("已重置桌宠位置");
        }),-2,0,true);
        add(more,button("悬浮窗权限",Color.TRANSPARENT,SUB,this::permission),-2,0,true);
        add(page,more,-2,5,false);
        setContentView(scroll);
        status();
        if(saved==null && "com.dsh.pet.dawanji.SETUP_FLASH".equals(getIntent().getAction())) flashSettings();
        else if(saved==null) updater.check(false);
    }
    protected void onSaveInstanceState(Bundle bundle) {
        bundle.putBoolean("waiting",waiting);
        super.onSaveInstanceState(bundle);
    }
    List<Pets.Role> selected() {
        List<Pets.Role> result=new ArrayList<>();
        for(Pets.Role r:app.roles) if(app.selected(r.id)) result.add(r);
        return result;
    }
    void status() {
        boolean active=app.service!=null;
        state.setText(active?"●  运行中":"●  未启动");
        state.setBackground(round(active?MINT:0xffe6ebe7,18));
        run.setText(active?"收起桌宠":"启动桌宠");
        online.setText(Ai.hasDeepSeekKey(app) && Ai.FLASH.equals(app.prefs.getString("model",""))
            ?"AI · DeepSeek Flash":Ai.enabled(app)?"AI 接口  ·  已开启":"AI 接口  ·  离线模式");
        for(int i=0;i<previews.size();i++) {
            Pets.Role r=app.roles.get(i);
            boolean checked=app.selected(r.id);
            previews.get(i).setVisibility(checked?View.VISIBLE:View.GONE);
            TextView b=(TextView)choices.getChildAt(i*2);
            b.setText((checked?"✓  ":"＋  ")+r.name);
            b.setSelected(checked);
            b.setTextColor(checked?TEAL:SUB);
            GradientDrawable bg=round(checked?MINT:WHITE,15);
            if(checked) bg.setStroke(dp(1),0xff76b6a7);
            b.setBackground(bg);
        }
        scene.requestLayout();
    }
    protected void onResume() {
        super.onResume();
        app.panel=this;
        app.update();
        if(waiting) {
            waiting=false;
            if(Settings.canDrawOverlays(this)) runWithNotification();
            else toast("尚未允许悬浮窗，仍可在上方预览");
        }
    }
    protected void onPause() {
        if(app.panel==this) { app.panel=null; app.update(); }
        super.onPause();
    }
    void permission() {
        try {
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())));
        } catch(ActivityNotFoundException e) {
            waiting=false;
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
        }
    }
    void startOrStop() {
        if(app.service!=null) { stopService(new Intent(this,PetService.class)); return; }
        if(Settings.canDrawOverlays(this)) runWithNotification();
        else new AlertDialog.Builder(this).setTitle("允许桌宠浮在其他应用上方")
            .setMessage("请在系统设置中找到「大湾鸡桌宠」，允许显示悬浮窗，再返回这里。桌宠无需读取屏幕内容，随时可以在控制台或通知栏收起。")
            .setNegativeButton("暂不",null).setPositiveButton("去设置",(d,i)->{waiting=true;permission();}).show();
    }
    void runWithNotification() {
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED &&
            !app.prefs.getBoolean("asked",false)) {
            app.prefs.edit().putBoolean("asked",true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},33);
        } else launch();
    }
    public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==33) launch();
    }
    void launch() {
        if(!Settings.canDrawOverlays(this)) return;
        try {
            startForegroundService(new Intent(this,PetService.class));
            moveTaskToBack(true);
        } catch(IllegalStateException | SecurityException e) { toast("未能启动，请返回应用重试"); }
    }
    void gallery(Pets.Role initial) {
        LinearLayout pane=box(false);
        pane.setPadding(dp(16),dp(14),dp(16),dp(10));
        LinearLayout tabs=box(true);
        roleRow(pane,tabs,0);
        FrameLayout stage=new FrameLayout(this);
        add(pane,stage,155,4,false);
        ScrollView scroll=new ScrollView(this);
        GridLayout grid=new GridLayout(this);
        grid.setColumnCount(3);
        scroll.addView(grid);
        add(pane,scroll,224,0,false);
        for(Pets.Role r:app.roles) roleButton(tabs,button(r.name,MINT,TEAL,()->{
            grid.removeAllViews(); stage.removeAllViews();
            Pets.Sprite s=app.new Sprite(r);
            stage.addView(s,new FrameLayout.LayoutParams(dp(137),dp(148),Gravity.CENTER));
            for(Map.Entry<String,Pets.Clip> e:r.clips.entrySet()) {
                TextView b=button(e.getValue().label,WHITE,INK,()->s.play(e.getKey()));
                GridLayout.LayoutParams p=new GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED),GridLayout.spec(GridLayout.UNDEFINED,1f));
                p.width=0;
                grid.addView(b,p);
            }
        }));
        View initialTab=tabs.getChildAt(app.roles.indexOf(initial));
        initialTab.performClick();
        initialTab.post(()->initialTab.requestRectangleOnScreen(new Rect(0,0,initialTab.getWidth(),initialTab.getHeight()),true));
        new AlertDialog.Builder(this).setView(pane).setPositiveButton("完成",null).show();
    }
    EditText field(LinearLayout parent,String hint,String value) {
        EditText e=new EditText(this);
        e.setSingleLine(); e.setTextSize(15); e.setHint(hint); e.setText(value);
        add(parent,e,52,4,false);
        return e;
    }
    void flashSettings() {
        LinearLayout form=box(false);
        form.setPadding(dp(22),dp(12),dp(22),dp(8));
        add(form,label(Ai.DEEPSEEK+"\n"+Ai.FLASH,16,TEAL,true),-2,0,false);
        add(form,label("测试只发一条简短消息。连接成功后启用，聊天、摸头和拖动会发送角色设定和相关内容给 DeepSeek，可能产生费用。密钥在本机加密保存。",14,SUB,false),-2,14,false);
        boolean reuse=Ai.hasDeepSeekKey(app);
        EditText key=field(form,reuse?"留空使用已保存的 DeepSeek 密钥":"输入 DeepSeek API Key","");
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        key.setSaveEnabled(false);
        TextView feedback=label("",14,TEAL,false);
        add(form,feedback,-2,6,false);
        ScrollView wrap=new ScrollView(this);
        wrap.addView(form);
        AlertDialog d=new AlertDialog.Builder(this).setTitle("连接 DeepSeek Flash").setView(wrap)
            .setNegativeButton("取消",null).setPositiveButton("测试并启用",null).create();
        d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        d.show();
        Button go=d.getButton(-1);
        go.setOnClickListener(v->{
            String input=key.getText().toString().trim();
            if(!reuse && input.isEmpty()) { feedback.setText("请先填写密钥"); return; }
            go.setEnabled(false); d.getButton(-2).setEnabled(false); d.setCancelable(false);
            key.setEnabled(false);
            feedback.setText("正在测试流式连接…");
            app.requests.execute(()->{
                String error=null;
                try { Ai.connectFlash(app,input); }
                catch(Ai.HttpFailure e) {
                    error=e.status==401?"密钥无效，请重新填写":e.status==402?"DeepSeek 账户余额不足":
                        e.status==429?"请求过于频繁，请稍后再试":"接口返回 HTTP "+e.status;
                } catch(Exception e) { error="未收到有效回复，请检查网络与密钥后重试。"; }
                String reason=error;
                app.ui.post(()->{
                    if(isFinishing() || isDestroyed()) return;
                    if(reason==null) {
                        key.setText(""); d.dismiss(); status();
                        toast("DeepSeek Flash 已连接");
                    } else {
                        feedback.setText(reason);
                        go.setEnabled(true); d.getButton(-2).setEnabled(true); d.setCancelable(true); key.setEnabled(true);
                    }
                });
            });
        });
    }
    void aiSettings() {
        LinearLayout form=box(false);
        form.setPadding(dp(22),dp(12),dp(22),dp(8));
        add(form,label("使用兼容 Chat Completions 的 HTTPS 服务。启用后，聊天、摸头和拖动会发送角色设定、对应消息或互动描述，不发送屏幕和坐标。服务可能收费。",14,SUB,false),-2,0,false);
        EditText url=field(form,"接口地址，如 https://example.com/v1",app.prefs.getString("url",""));
        EditText model=field(form,"模型名称",app.prefs.getString("model",""));
        EditText key=field(form,Ai.enabled(app)?"已保存，更新配置请重新输入密钥":"API Key","");
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        ScrollView wrap=new ScrollView(this);
        wrap.addView(form);
        AlertDialog d=new AlertDialog.Builder(this).setTitle("AI 接口").setView(wrap)
            .setNegativeButton("取消",null).setPositiveButton("保存并启用",null)
            .setNeutralButton("关闭并清除",(dialog,i)->{Ai.clear(app);status();}).show();
        TextView preset=button("快速连接 DeepSeek Flash",MINT,TEAL,()->{d.dismiss();flashSettings();});
        form.addView(preset,0,new LinearLayout.LayoutParams(-1,-2));
        d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        d.getButton(-1).setOnClickListener(v->{
            try {
                Ai.save(app,url.getText().toString().trim(),model.getText().toString().trim(),key.getText().toString().trim());
                status(); d.dismiss();
            } catch(Exception e) { toast("请检查 HTTPS 地址、模型名和密钥"); }
        });
    }
    void chat(List<Pets.Role> roles) {
        if(!Ai.enabled(app)) { aiSettings(); return; }
        boolean solo=roles.size()==1;
        String title=solo?"与"+roles.get(0).name+"单聊":"一起聊";
        LinearLayout body=box(false);
        body.setPadding(dp(18),dp(8),dp(18),0);
        LinearLayout header=box(true);
        Map<Pets.Role,Pets.Sprite> speakers=new LinkedHashMap<>();
        if(roles.size()<=4) for(Pets.Role r:roles) {
            Pets.Sprite sprite=app.new Sprite(r);
            speakers.put(r,sprite);
            header.addView(sprite,dp(46),dp(50));
        }
        TextView heading=label(title,18,INK,true);
        heading.setMaxLines(2);
        heading.setEllipsize(TextUtils.TruncateAt.END);
        heading.setPadding(dp(8),0,0,0);
        add(header,heading,-2,0,true);
        add(body,header,-2,0,false);
        TextView lines=label("关闭后本次聊天记录会清空。",15,SUB,false);
        lines.setTextIsSelectable(true);
        ScrollView scroll=new ScrollView(this);
        scroll.addView(lines);
        add(body,scroll,220,8,false);
        EditText input=field(body,solo?"和"+roles.get(0).name+"说点什么？":"想和它们说点什么？","");
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1000)});
        JSONArray history=new JSONArray();
        AlertDialog dialog=new AlertDialog.Builder(this)
            .setView(body).setNegativeButton("关闭",null).setPositiveButton("发送",null).show();
        java.util.concurrent.atomic.AtomicBoolean closed=new java.util.concurrent.atomic.AtomicBoolean();
        dialog.setOnDismissListener(d->closed.set(true));
        Button send=dialog.getButton(-1);
        send.setOnClickListener(v->{
            String question=input.getText().toString().trim();
            if(question.isEmpty() || !send.isEnabled()) return;
            input.setText(""); send.setEnabled(false); send.setText("回复中");
            lines.append("\n\n我  ·  "+question);
            scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));
            app.requests.execute(()->{
                try {
                    history.put(new JSONObject().put("role","user").put("text",question));
                    String kind=solo?"chat":"group";
                    ChatTurns.<Pets.Role,Runnable>run(roles,app.rng,app.chatReplies,closed::get,()->{
                        while(history.length()>12) history.remove(0);
                        String snapshot=history.toString();
                        return r->{
                            long started=SystemClock.elapsedRealtime();
                            Ai.Reply answer=Ai.reply(app,r,kind,new JSONObject().put("speaker",r.name).put("messages",new JSONArray(snapshot)));
                            JSONObject message=new JSONObject().put("role","pet").put("name",r.name).put("text",answer.text);
                            return ()->{
                                history.put(message);
                                app.ui.post(()->{
                                    if(!dialog.isShowing()) return;
                                    lines.append("\n\n"+r.name+"  ·  "+answer.text);
                                    Ai.delivered(r,kind,answer,started);
                                    // A large group shows the two most recent speakers, leaving room for the title.
                                    if(roles.size()>4) {
                                        Pets.Sprite active=speakers.remove(r);
                                        if(active!=null) header.removeView(active);
                                        else active=app.new Sprite(r);
                                        if(speakers.size()==2) header.removeView(speakers.remove(speakers.keySet().iterator().next()));
                                        speakers.put(r,active);
                                        header.addView(active,header.getChildCount()-1,new LinearLayout.LayoutParams(dp(46),dp(50)));
                                    }
                                    if(answer.action!=null) speakers.get(r).play(answer.action);
                                    scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));
                                });
                            };
                        };
                    },Runnable::run);
                } catch(Exception e) {
                    android.util.Log.d("Dawanji","chat failed "+e.getClass().getSimpleName());
                    app.ui.post(()->lines.append("\n\n暂时没有收到有效回复，请检查接口、模型和密钥。"));
                } finally { app.ui.post(()->{send.setEnabled(true);send.setText("发送");}); }
            });
        });
    }

    final class Meadow extends FrameLayout {
        final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        Meadow() { super(MainActivity.this); setWillNotDraw(false); }
        protected void onMeasure(int w,int h) {
            super.onMeasure(w,h);
            int count=selected().size();
            int columns=count<=4?count:(count+1)/2;
            int size=Math.min(Math.min(count<=4?dp(148):dp(75),getMeasuredWidth()/(columns+1)),dp(app.size()+20));
            for(Pets.Sprite s:previews) s.measure(MeasureSpec.makeMeasureSpec(size,MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(size*13/12,MeasureSpec.EXACTLY));
        }
        protected void onLayout(boolean changed,int l,int t,int r,int b) {
            int count=selected().size(),i=0;
            int columns=count<=4?count:(count+1)/2;
            for(Pets.Sprite s:previews) if(s.getVisibility()==VISIBLE) {
                int row=i/columns, inRow=Math.min(columns,count-row*columns);
                int x=(r-l)*(i%columns+1)/(inRow+1)-s.getMeasuredWidth()/2;
                int y=b-t-dp(19)-(count>4 && row==0?dp(84):0);
                i++;
                s.layout(x,y-s.getMeasuredHeight(),x+s.getMeasuredWidth(),y);
            }
            invalidate();
        }
        void cloud(Canvas c,float x,float y,float k) {
            p.setColor(0xeafffff8);
            c.drawRoundRect(x,y,x+k*4,y+k,k,k,p);
            c.drawCircle(x+k*1.5f,y,k,p);
            c.drawCircle(x+k*2.55f,y,k*.73f,p);
        }
        protected void onDraw(Canvas c) {
            float w=getWidth(),h=getHeight();
            p.setColor(0xffffdb85); c.drawCircle(w*.84f,h*.24f,dp(23),p);
            cloud(c,w*.08f,h*.22f,dp(11)); cloud(c,w*.73f,h*.31f,dp(9));
            p.setColor(0xff9dd6bb); c.drawOval(-w*.28f,h*.56f,w*.9f,h*1.25f,p);
            p.setColor(0xffb6e2bf); c.drawOval(w*.28f,h*.53f,w*1.35f,h*1.32f,p);
            p.setColor(0xffd7ecb7); c.drawOval(-w*.55f,h*.71f,w*1.68f,h*1.42f,p);
            p.setColor(0x23246645);
            for(Pets.Sprite s:previews) if(s.getVisibility()==VISIBLE) {
                float x=s.getLeft()+s.getWidth()/2f,span=s.getWidth()*.32f;
                c.drawOval(x-span,s.getBottom()-dp(9),x+span,s.getBottom()+dp(1),p);
            }
            for(int i=0;i<5;i++) {
                float x=w*new float[]{.07f,.14f,.52f,.87f,.93f}[i], y=h*new float[]{.83f,.91f,.8f,.88f,.74f}[i];
                p.setColor(0xff7eb480); c.drawRoundRect(x-dp(1),y,x+dp(1),y+dp(10),3,3,p);
                p.setColor(WHITE);
                for(int j=0;j<5;j++) c.drawCircle(x+dp(3)*(float)Math.cos(j*1.257),y+dp(3)*(float)Math.sin(j*1.257),dp(2.6f),p);
                p.setColor(0xffffbd58); c.drawCircle(x,y,dp(2.1f),p);
            }
        }
    }
}
