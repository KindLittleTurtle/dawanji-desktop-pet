// Run with the project's Electron executable. Only loads local chat pages with mock APIs.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const dir=fs.mkdtempSync(path.join(app.getPath('temp'),'dawanji-chat-'));
app.setPath('userData',dir);
const preload=path.join(dir,'chat-test.js');
fs.writeFileSync(preload,`
window.petApp={
 getChatHistory:async()=>[],onChatHistoryUpdated:f=>window.historyUpdated=f,
 getAiSettings:async()=>({}),onAiSettingsUpdated(){},onChatPreview:f=>window.preview=f,
 sendChatMessage:()=>new Promise((resolve,reject)=>{window.finish=resolve;window.fail=reject})
};
window.pets={onShowGroup(){},onShowConsole(){},onUpdateProgress(){},groupPage(){},
 onGroupPreview:f=>window.preview=f,onState:f=>window.paint=f,init:async()=>null};
`);
async function run(group,follow){
 const win=new BrowserWindow({show:false,width:440,height:490,webPreferences:{preload,contextIsolation:false,backgroundThrottling:false}});
 const wc=win.webContents;
 await win.loadFile(path.join(root,group?'apps/dawanji-desktop/index.html':'pets/yunduo/src/renderer/chat.html'),{query:{ui:'source'}});
 const info=await wc.executeJavaScript(`(async()=>{
 const group=${group},follow=${follow};
 const list=document.querySelector('#messages');
 const user={role:'user',text:'问题',attachments:[]};
 const preset={pets:['a','b'].map(id=>({id,name:id,actions:[],visible:true})),provider:{},characterErrors:[],messages:[user],busy:true,responding:['a','b']};
 const long=Array.from({length:120},(_,i)=>'段落'+i+' **正文**').join('\\n');
 const part={petId:'a',name:'a',text:long,reasoning:'**推理摘要**',progress:group?'':'先查一下。'};
 if(group){
   paint(preset); document.querySelector('#openGroup').click();
   const fields=document.getElementById('provider').elements;
   fields.apiStyle.value='chat';
   fields.supportsReasoning.checked=true;
   for(const host of ['api.deepseek.com','api.deepseek.com.example.test']){
     fields.baseUrl.value='https://'+host;
     fields.baseUrl.dispatchEvent(new Event('input',{bubbles:true}));
     const disabled=host!=='api.deepseek.com';
     if(fields.supportsReasoning.disabled!==disabled || fields.reasoningEffort.disabled!==disabled || !fields.webSearch.disabled)
       throw Error('Incorrect Chat Completions capabilities for '+host);
   }
 }else{
   document.querySelector('#input').value=user.text;
   document.querySelector('#send').click();
 }
 preview({...part,text:''});
 const row=list.querySelector('.streaming');
 const details=row.querySelector('details');
 if(details.open || !details.querySelector('strong')) throw Error('Reasoning should start folded with Markdown formatting');
 details.open=true;
 if(follow) list.scrollTop=list.scrollHeight;
 preview(part);
 if(group) preview({petId:'b',name:'b',text:'搭话'});
 if(!follow)list.scrollTop=470;
 const relative=row.getBoundingClientRect().top;
 const last={...part,role:group?'pet':'assistant',text:long+'，结束'};
 if(group){
   const second={petId:'b',name:'b',role:'pet',text:'搭话'};
   paint({...preset,messages:[user,second],responding:['a']});
   paint({...preset,messages:[user,second,last],responding:[],busy:false});
 }else{
   last.toolResults=[{message:'已读取日程',tool:{name:'list_schedules',arguments:{}}}];
   const history=[user,last];
   finish({history});
   await new Promise(resolve=>setTimeout(resolve,20));
   historyUpdated(history);
   if(!row.textContent.includes('先查一下。') || list.querySelectorAll('.tool details:not([open])').length!==1)
     throw Error('tool progress or collapsed arguments missing');
 }
 await new Promise(resolve=>setTimeout(resolve,90));
 return [list.contains(row),details.open && row.contains(details),row.textContent.includes('结束'),
 list.querySelectorAll('.streaming').length,list.scrollTop,
 follow?list.scrollHeight-list.clientHeight-list.scrollTop:row.getBoundingClientRect().top-relative];
 })()`);
 console.log({group,follow,info});
 assert.deepEqual(info.slice(0,4),[true,true,true,0]);
 assert.ok(info[4]>300 && Math.abs(info[5])<=2);
 if(group) assert.equal(await wc.executeJavaScript(`(()=>{
   const preset={pets:[],provider:{},characterErrors:[],messages:[],responding:['a','b'],busy:true};
   paint(preset);
   preview({petId:'a',name:'甲',text:'未完'});
   preview({petId:'b',name:'乙',text:'还在写'});
   paint({...preset,responding:[],busy:false});
   preview({petId:'a',name:'甲',text:'迟到'});
   return !document.querySelector('#messages .streaming') && !document.querySelector('#messages').textContent.includes('迟到');
 })()`),true);
 assert.equal(await wc.executeJavaScript(`(async()=>{
   const group=${group};
   const preset={pets:[],provider:{},characterErrors:[],messages:[],responding:['a'],busy:true};
   if(group) paint(preset);
   else {
     document.querySelector('#input').value='下一题';
     document.querySelector('#send').click();
   }
   preview({petId:'a',name:'甲',text:'',reasoning:'仅收到推理'});
   if(group) paint({...preset,responding:[],busy:false,messages:[{role:'error',petId:'a',name:'甲',text:'未完成'}]});
   else window.fail(new Error('未完成'));
   await new Promise(resolve=>setTimeout(resolve,15));
   const list=document.querySelector('#messages');
   return !list.querySelector('.streaming,.waiting') && list.textContent.includes('仅收到推理') && list.textContent.includes('未完成');
 })()`),true);
 win.destroy();
}
async function toolRounds(){
 const {PetServices}=require('../apps/dawanji-desktop/pet-services');
 const {modelSettings}=require('../apps/dawanji-desktop/ai-runtime');
 const previews=[];
 const pending=[{text:'先查一下。',tool:{name:'list_schedules',arguments:{}}},{text:'明天没有安排。'}];
 const pet={name:'测试',id:'demo',profile:{name:'测试'},actions:{},demo:{text:'离线'}};
 const service=new PetServices(pet,dir,{},{
   officeRoot:dir,chatPreview:p=>previews.push(p),chatChanged(){},playChatAction(){},
   globalProvider:()=>({enabled:true,apiKey:'fixture',baseUrl:'https://example.test',model:'fixture',
     limits:modelSettings({apiStyle:'responses'}),fetchImpl:async()=>{
       const data={type:'response.output_text.delta',delta:JSON.stringify(pending.shift())};
       return new Response('data: '+JSON.stringify(data)+'\n\ndata: [DONE]\n\n',
         {headers:{'Content-Type':'text/event-stream'}});
     }}),
 });
 service.context=()=>({role:pet});
 service.officeTool=async()=>({ok:true,message:'已读取日程'});
 const {message}=await service.chat('明天的日程');
 assert.equal(previews[0].text,'先查一下。');
 assert.equal(previews.at(-1).progress,previews[0].text);
 assert.equal(message.progress,previews[0].text);
 assert.equal(message.text,'明天没有安排。');
 console.log('OK streamed tool rounds');
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 await toolRounds();
 for(const group of [false,true])for(const follow of [false,true])await run(group,follow);
 app.quit();
}).catch(error=>{console.error(error);app.exit(1)});
