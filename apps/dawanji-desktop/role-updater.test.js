const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const { loadCatalog, discoverCharacters, seedCharacterLibrary } = require('./catalog');
const { source } = require('../../tools/role-source');
const { roleContext, walkLine } = require('./ai-runtime');
const { touchFallback, dragFallback } = require('./group');
const { createUpdater, validate, sha } = require('./role-updater');
const catalog = loadCatalog();
const local = {catalog,errors:[]};
function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dawanji-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function fixture() {
  const data=structuredClone(source(catalog));
  for(const r of data.roles) r.android=r.desktop={sha256:'0'.repeat(64),size:1};
  return data;
}
function feed(index, bytes = Buffer.from(JSON.stringify(index))) {
  const name='roles-'+index.revision+'.json';
  return async url => url.startsWith('https://api.github.com/')
    ? Response.json({tag_name:'characters-v1',assets:[{name,size:bytes.length,digest:'sha256:'+sha(bytes)}]})
    : new Response(JSON.stringify(index));
}

const releaseRoot = 'https://github.com/KindLittleTurtle/dawanji-desktop-pet/releases/';
const pageUrl = releaseRoot + 'expanded_assets/characters-v1';
const downloadRoot = releaseRoot + 'download/characters-v1/';
function pageRow(revision, digest) {
  const href = new URL(downloadRoot).pathname + 'roles-' + revision + '.json';
  return '<li class="asset"><a href="' + href + '">清单</a>' +
    (digest ? '<span>sha256:' + digest + '</span>' : '') + '</li>';
}
function limited() {
  return new Response(null, {status:403, headers:{
    'x-ratelimit-remaining':'0', 'x-ratelimit-reset':String(Math.ceil(Date.now()/1000)+1800)
  }});
}

test('role update: API throttling falls back to the official page and retries corrupt or unavailable mirrors',async t=>{
  const index=fixture(), calls=[];
  index.revision=12;
  const bytes=Buffer.from(JSON.stringify(index)), file=downloadRoot+'roles-12.json';
  const up=createUpdater(temp(t),async url=>{
    calls.push(url);
    if(url.startsWith('https://api.github.com/')) return limited();
    if(url===pageUrl) return new Response(pageRow(12,sha(bytes))+pageRow(9,'0'.repeat(64)));
    if(url.startsWith('https://ghfast.top/')) throw new TypeError('fetch failed');
    if(url.startsWith('https://gh-proxy.org/')) return new Response(Buffer.alloc(bytes.length));
    if(url.startsWith('https://ghproxy.net/')) throw new DOMException('timed out','TimeoutError');
    return new Response(bytes);
  });
  assert.equal((await up.latest('auto')).revision,12);
  assert.deepEqual(calls.slice(1),[pageUrl,'https://ghfast.top/'+file,'https://gh-proxy.org/'+file,'https://ghproxy.net/'+file,file]);
});

test('role update: direct and selected mirror settings do not change the official metadata source',async t=>{
  const index=fixture(), calls=[], respond=feed(index);
  const file=downloadRoot+'roles-'+index.revision+'.json';
  const up=createUpdater(temp(t),async url=>{calls.push(url);return respond(url);});
  for(const mode of ['direct','ghproxy','https://example.org/']) await up.latest(mode);
  const apiUrl='https://api.github.com/repos/KindLittleTurtle/dawanji-desktop-pet/releases/tags/characters-v1';
  assert.deepEqual(calls,[apiUrl,file,apiUrl,'https://gh-proxy.org/'+file,apiUrl,file]);
});

test('role update: never borrow a digest from another file or accept an unverified mirror',async t=>{
  const index=fixture(), dir=temp(t), bytes=Buffer.from(JSON.stringify(index));
  const up=createUpdater(dir,async url=>{
    if(url.startsWith('https://api.github.com/')) throw new TypeError('fetch failed');
    if(url===pageUrl) return new Response(pageRow(index.revision,sha(bytes))+pageRow(index.revision+1,null));
    throw Error('unexpected file download');
  });
  await assert.rejects(up.latest('auto'),/校验值/);
  const tampered=createUpdater(dir,async url=>{
    if(url.startsWith('https://api.github.com/')) return limited();
    if(url===pageUrl) return new Response(pageRow(index.revision,sha(bytes)));
    return new Response(Buffer.alloc(bytes.length));
  });
  await assert.rejects(tampered.latest('ghfast'),/ghfast\.top 校验失败.*github\.com 校验失败/);
  assert.equal(tampered.revision(),0);
});

test('role update: report quota, timeout and network failure separately when both sources fail',async t=>{
  const dir=temp(t);
  const up=createUpdater(dir,async url=>{
    if(url===pageUrl) throw new DOMException('timed out','TimeoutError');
    return limited();
  });
  await assert.rejects(up.latest('auto'),/限流.*本地时间.*官方发布页.*连接超时/);
  const offline=createUpdater(dir,async()=>{throw new TypeError('fetch failed');});
  await assert.rejects(offline.latest('auto'),/网络连接失败.*官方发布页.*网络连接失败/);
});

test('short gestures, everyday chat and group keep each voice distinct',()=>{
  for(const budget of [560,1500,3600]) {
    const a=roleContext(catalog.tiaotiao.profile,'选歌好纠结',budget,[],budget===560);
    const b=roleContext(catalog.yunduo.profile,'选歌好纠结',budget,[],budget===560);
    assert.match(a,/最近几轮用过的口头禅就先歇一歇/);
    assert.doesNotMatch(a,/哦[卖买][嘎噶]使/);
    assert.match(b,/朵朵.*大小姐/);
    for (const voice of [a,b]) assert.match(voice,/头顶是.*水花/);
    assert.doesNotMatch(b,/哦卖噶使/);
  }
  assert.match(roleContext(catalog.yunduo.profile,'我请你吃冰淇淋'),/脆筒/);
  assert.match(roleContext(catalog.tiaotiao.profile,'你和大盘呢'),/轮到它/);
});

test('跳跳只在相关话题提示口头禅，日常互动和离线台词减少重复', t => {
  const updater = createUpdater(temp(t));
  updater.activate(fixture(), local, () => {});
  for (const pets of [catalog, updater.load(local).catalog]) {
    const { profile } = pets.tiaotiao;
    for (const question of ['', '你好', '摸摸头', '拖动', '我有点难过', '今天听什么歌？']) {
      assert.doesNotMatch(roleContext(profile, question), /哦[卖买][嘎噶]使/);
    }
    for (const question of ['猜猜今天发生了什么', '居然是我中奖了！', '好好笑', '你的口头禅是什么？']) {
      const context = roleContext(profile, question, 1200);
      assert.equal(context.split('哦卖噶使').length - 1, 1);
      assert.match(context, /小惊喜.*接梗.*偶尔.*最近几轮说过就先不用/);
    }
  }
  const { lines } = source(catalog).roles.find(role => role.id === 'tiaotiao');
  assert.doesNotMatch(lines.slice(0, 3).flat().join(''), /哦卖噶使/);
  assert.ok(lines[3].filter(line => line.includes('哦卖噶使')).length <= lines[3].length / 8);
});

test('王子鸡是日常称呼，拼好鸡只随混搭装饰的话题出现', t => {
  const updater = createUpdater(temp(t));
  updater.activate(fixture(), local, () => {});
  for (const pets of [catalog, updater.load(local).catalog]) {
    for (const { profile } of [pets.tiaotiao, pets.yunduo]) {
      for (const question of ['你们平时怎么叫王子？', '王子鸡有多高？', '王子穿过粉鸡吗？']) {
        const context = roleContext(profile, question, 1200);
        assert.match(context, /王子鸡/);
        assert.doesNotMatch(context, /拼好鸡/);
      }
      for (const question of ['王子用不同的鸡的装饰装饰自己', '拼好鸡是谁？']) {
        assert.match(roleContext(profile, question, 1200), /王子鸡.*不同小鸡的装饰.*拼好鸡/);
      }
      assert.doesNotMatch(roleContext(profile, '云朵的裙子怎么混搭？', 1200), /拼好鸡/);
    }
  }
});

test('R1+ changes text, gestures and relationships without fetching images; restart, rollback and failed activation',async t=>{
  const dir=temp(t), index=fixture();
  const role=index.roles.find(r=>r.id==='tiaotiao');
  role.essentials[0]='新的跳跳日常语气';
  role.lines=role.lines.map((_,i)=>['新回应'+i,'备用'+i]);
  index.network.groups['年鸡组']['大盘']='新关系标记';
  const updater=createUpdater(dir,feed(index));
  const valid=await updater.latest();
  assert.equal(updater.bytes(valid),0);
  await updater.prepare(valid);
  updater.activate(valid,local,()=>{});
  const pet=createUpdater(dir).load(local).catalog.tiaotiao;
  assert.match(roleContext(pet.profile,'大盘'),/新关系标记/);
  assert.match(roleContext(pet.profile,'问好',560),/新的跳跳/);
  assert.equal(touchFallback(pet.id,true,'备用1',pet.lines),'新回应1');
  assert.equal(dragFallback(pet.id,'备用2',pet.lines),'新回应2');
  assert.equal(walkLine(pet.id,'','备用3',pet.lines),'新回应3');
  await assert.rejects(updater.prepare(valid),/最新版/);
  assert.throws(()=>updater.activate({...valid,revision:valid.revision+1},local,()=>{throw Error('busy');}),/busy/);
  assert.equal(updater.revision(),valid.revision);
  assert.throws(()=>updater.activate(null,local,()=>{}));
  assert.equal(updater.revision(),valid.revision);
  const fresh=createUpdater(temp(t));
  assert.throws(()=>fresh.activate(valid,local,()=>{throw Error('busy');}),/busy/);
  assert.equal(fresh.revision(),0);
  assert.equal(fresh.load(local).catalog.tiaotiao,catalog.tiaotiao);
});
test('applying an update respects local changes, retired roles and appended notes',async t=>{
  const dir=temp(t), lib=path.join(dir,'characters');
  seedCharacterLibrary(lib);
  const file=path.join(lib,'tiaotiao','persona.json');
  const profile=JSON.parse(fs.readFileSync(file));
  profile.extra=['留着这句自定义内容。']; profile.essentials[0]='自己写的角色。';
  const bytes=JSON.stringify(profile);
  fs.writeFileSync(file,bytes);
  fs.renameSync(path.join(lib,'yunduo'),path.join(lib,'.hidden'));
  const current=discoverCharacters(lib);
  const updater=createUpdater(dir);
  updater.activate(fixture(),current,()=>{});
  const result=updater.load(current);
  assert.equal(result.catalog.yunduo,undefined);
  assert.match(roleContext(result.catalog.tiaotiao.profile),/自己写的角色.*留着这句/s);
  assert.equal(fs.readFileSync(file,'utf8'),bytes);
});
test('reject broken digests, non-GitHub redirects, unsafe IDs, incompatible or incomplete data',async t=>{
  const index=fixture(),dir=temp(t);
  await assert.rejects(createUpdater(dir,feed(index,Buffer.alloc(Buffer.byteLength(JSON.stringify(index))))).latest(),/校验/);
  await assert.rejects(createUpdater(dir,async()=>Response.redirect('https://example.org')).latest(),/地址/);
  for(const id of ['../x','constructor','__proto__','/foo','yunduo']) {
    const invalid=fixture();invalid.roles[0].id=id;
    assert.throws(()=>validate(invalid));
  }
  assert.throws(()=>validate({...index,schema:2}));
  index.roles[0].lines[0]=[];
  assert.throws(()=>validate(index));
});
test('add a new character, replace existing art, reuse validated media, reject tampering',async t=>{
  const index=fixture(),dir=temp(t);
  const cloud=index.roles.find(x=>x.id==='yunduo');
  const addition={...cloud,id:'sample',name:'新伙伴',selfReference:'新伙伴'};
  index.roles.push(addition);
  cloud.mediaVersion++;
  const image=fs.readFileSync(fileURLToPath(catalog.yunduo.avatar),'base64');
  const art={'test.png':image}, actions={cell:{w:1,h:1},actions:['idle','run','pat','wave'].map(id=>({id,frames:1,duration:500,asset:'assets/test.png'}))};
  const media=new Map();
  function set(role,files) {
    const bytes=Buffer.from(JSON.stringify({art:files,config:{name:role.name,version:1},actions}));
    role.desktop={sha256:sha(bytes),size:bytes.length};
    media.set('desktop-'+sha(bytes)+'.json',bytes);
  }
  set(cloud,art);set(addition,art);
  const hosts=[];
  const up=createUpdater(dir,async url=>{
    const host=new URL(url).hostname;
    hosts.push(host);
    if(host==='gh-proxy.org') return new Response('invalid media');
    return new Response(media.get(path.basename(url)));
  });
  await up.prepare(index,'ghproxy');
  assert.deepEqual(hosts,['gh-proxy.org','github.com','gh-proxy.org','github.com']);
  up.activate(index,local,()=>{});
  const result=up.load(local);
  assert.equal(result.catalog.sample.name,'新伙伴');
  assert.equal(result.catalog.yunduo.actions.idle.frames,1);
  assert.equal(up.bytes(index),0);
  fs.unlinkSync(path.join(dir,addition.desktop.sha256,addition.id,'character.json'));
  const fallback=up.load(local);
  assert.equal(fallback.catalog.sample,undefined);
  assert.match(fallback.errors.at(-1).message,/重新检查/);
  assert.equal(up.revision(),0);
  await up.prepare(index,'direct');
  up.activate(index,local,()=>{});
  assert.equal(up.load(local).catalog.sample.name,'新伙伴');
  index.revision++;
  set(addition,{'../escape.png':image});
  await assert.rejects(up.prepare(index));
  media.clear();
  await assert.rejects(up.prepare(index));
  assert.equal(up.load(local).catalog.sample.name,'新伙伴');
});
