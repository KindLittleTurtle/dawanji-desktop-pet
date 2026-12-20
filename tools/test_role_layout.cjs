// Run with the desktop project's Electron executable. No personal settings or network required.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const output = path.resolve(__dirname, '../dist');
fs.mkdirSync(output,{recursive:true});
const profile = fs.mkdtempSync(path.join(output, 'dawanji-layout-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); }
  catch (error) { console.warn('Profile cleanup:', error.message); }
});
const folder = path.resolve(__dirname, '../apps/dawanji-desktop');
const catalog = require(path.join(folder,'catalog')).loadCatalog();
const example = Array.from({length:12}, (_,i) => ({
  id: 'test'+i, name: i < 2 ? ['跳跳公主','云朵'][i] : i===2 ? 'VeryLongNameForLayoutCheck123456' : '测试角色'+(i+1),
  avatar: i===0 ? catalog.tiaotiao.avatar : catalog.yunduo.avatar, visible:true, actions:[{id:'run'}]
}));

async function test() {
  const win = new BrowserWindow({ show:false, frame:false, width:480, height:552,
    webPreferences:{backgroundThrottling:false} });
  const wc=win.webContents;
  const run=code=>wc.executeJavaScript(code);
  // Inject only the public panel API before the renderer module loads.
  const stub = `window.pets={
    onShowGroup(){}, onShowConsole(){}, onUpdateProgress(){}, groupPage(){},
    onGroupPreview(f){window.preview=f}, onState(f){window.paint=f}, async init(){return null}
  }`;
  const html=fs.readFileSync(path.join(folder,'index.html'),'utf8');
  const tmp=path.join(profile,'panel.html');
  const base=require('node:url').pathToFileURL(folder+path.sep).href;
  fs.writeFileSync(tmp,html.replace('<head>', '<head><base href="'+base+'"><script>'+stub+'</script>'));
  await win.loadFile(tmp,{query:{ui:'source'}});
  assert.equal(await run('typeof window.paint'),'function');
  const capture=async name=>{
    if(!process.env.DAWANJI_LAYOUT_SHOTS) return;
    await new Promise(resolve=>setTimeout(resolve,140));
    const image=await wc.capturePage();
    assert.ok(!image.isEmpty());
    fs.writeFileSync(path.join(process.env.DAWANJI_LAYOUT_SHOTS,name+'.png'),image.toPNG());
  };
  for(const [width,height] of [[480,552],[410,450]]) {
    win.setContentSize(width,height);
    for(const n of [2,3,6,12]) {
      const state={pets:example.slice(0,n),provider:{},messages:[],characterErrors:[],busy:false,roleRevision:2};
      await run('window.model='+JSON.stringify(state)+';openConsole.click();paint({...model,pets:[]});paint(model)');
      const layout=await run(`(async()=>{
        await Promise.all([...document.images].map(img=>img.decode()));
        let selected=0;
        for(const b of document.querySelectorAll('.role-select')) {
          b.scrollIntoView({block:'nearest'});
          const r=b.getBoundingClientRect();
          if(b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) {
            b.click();
            if(b.getAttribute('aria-pressed')==='true') selected++;
          }
        }
        return [selected,innerWidth,document.documentElement.scrollWidth,roster.scrollWidth<=roster.clientWidth,
          consolePage.scrollWidth<=consolePage.clientWidth,!document.getElementById('roleRestore')];
      })()`);
      assert.ok(Math.abs(layout[1]-width)<=2);
      assert.deepEqual(layout,[n,layout[1],layout[1],true,true,true],JSON.stringify(layout));
      await capture('console-'+width+'-'+n);
      const members=await run(`(()=>{
        openGroup.click();
        const list=[...document.querySelectorAll('.role-member')];
        const selected=()=>list.filter(b=>b.checked).length;
        const before=selected();
        if(list.length>8) {
          if(!list.at(-1).disabled) throw Error('ninth member');
          list[0].click();
          list.at(-1).parentElement.scrollIntoView({block:'nearest'});
          list.at(-1).click();
          if(!list.at(-1).checked || list[0].checked) throw Error('swap');
        }
        return [list.length,before,selected(),!send.disabled,!discuss.disabled,groupMembers.clientWidth>=groupMembers.scrollWidth,
          document.documentElement.scrollWidth<=innerWidth];
      })()`);
      assert.deepEqual(members,[n,Math.min(n,8),Math.min(n,8),true,true,true,true],JSON.stringify(members));
      await capture('members-'+width+'-'+n);
      assert.deepEqual(await run(`(()=>{
        paint({...model,busy:true,responding:['test0','test1']});
        preview({petId:'test0',name:'跳跳公主',text:'第一位'});
        preview({petId:'test1',name:'云朵',text:'第二位'});
        const first=[...document.querySelectorAll('.streaming')].map(el=>el.innerText.replace(/\\s/g,''));
        paint({...model,busy:true,responding:['test0'],messages:[{role:'pet',petId:'test1',name:'云朵',text:'已发出'}]});
        preview({petId:'test0',name:'跳跳公主',text:'还在写'});
        return [...first,...[...document.querySelectorAll('.message')].map(el=>el.innerText.replace(/\\s/g,''))];
      })()`),['跳跳公主第一位','云朵第二位','云朵已发出','跳跳公主还在写']);
      await run('paint(model);openConsole.click()');
      console.log('OK',width,height,n);
    }
  }
  win.destroy();
}
app.whenReady().then(test).then(()=>app.quit(),err=>{console.error(err);app.exit(1)});
