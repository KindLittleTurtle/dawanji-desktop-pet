import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { loadCatalog } = require('../dawanji-desktop/catalog');
const { touchContext, dragContext, touchLines, dragLines, replyRules } = require('../dawanji-desktop/group');
const draw = require('../dawanji-desktop/pose');
const { walkRules } = require('../dawanji-desktop/walk');
const { roleContext } = require('../dawanji-desktop/ai-runtime');
const { migrateUpdateRepo, updateRepo } = require('../dawanji-desktop/program-updater');
const repo=updateRepo(migrateUpdateRepo());
assert(repo,'Missing default update repository');

const out = process.argv[2];
const assets = path.join(out, 'assets');
const res = path.join(out, 'res');
fs.mkdirSync(assets, {recursive:true});
fs.cpSync('res',res,{recursive:true});
fs.writeFileSync(path.join(res,'values','updates.xml'),
  '<resources><string name="update_repo" translatable="false">'+repo+'</string></resources>');
fs.copyFileSync('../dawanji-desktop/tray.png',path.join(res,'drawable','mascot.png'));
for (const f of ['NOTICE','LICENSE','LICENSE-ASSETS.md']) fs.copyFileSync('../../'+f,path.join(assets,f));

const width = 168, height = 182;
const pets = [];
const catalog = loadCatalog();
for (const id of ['tiaotiao','yunduo']) {
  const pet = catalog[id];
  const dir = path.join(assets,id);
  fs.mkdirSync(dir,{recursive:true});
  const {w,h} = pet.cell;
  const clips = {};
  for (const [action,clip] of Object.entries(pet.actions)) {
    const {frames,label,loop,mirror,autoWeight,transientMs} = clip;
    const {timeline,period} = draw.frameTimeline(id,action,clip);
    // Capture the desktop canvas source and destination rectangles, including side-pose corrections.
    const slices = [];
    draw({drawImage(_,sx,sy,sw,sh,x,y,dw,dh) {
      slices.push([Math.round((sy-clip.row*h)*height/h),Math.round((sy+sh-clip.row*h)*height/h),x,y,x+dw,y+dh]);
    }},null,pet,action,clip,0,width,height);
    const dest = path.join(dir,action+'.webp');
    const src = fileURLToPath(clip.strip);
    assert(frames*width <= 4096);
    // Only repack known sprite assets. Never copy a user's installed library or settings.
    const output = await sharp(src).extract({left:0,top:clip.row*h,width:w*frames,height:h})
      .resize(width*frames,height,{fit:'fill'}).webp({quality:91,alphaQuality:94,effort:3}).toFile(dest);
    assert.equal(output.width,frames*width);
    assert.equal(output.height,height);
    assert.equal(output.channels,4);
    clips[action]={label,loop,mirror,weight:autoWeight||1,ms:transientMs||Math.round(period),
      slices,timeline:timeline.map(t=>[t.frame,Math.round(t.end)])};
  }
  for(const a of ['idle','pat','wave','run',...pet.auto]) assert(clips[a]);
  const steps=walkRules.steps.filter(a=>clips[a]);
  const profile=roleContext(pet.profile,'',1500,[],false);
  const rules = Object.fromEntries(['touch','drag','chat','group'].map(purpose=>{
    const {rules,actions}=replyRules(pet,{userName:'你'},purpose);
    return [purpose,{prompt:rules+'\n'+profile,actions}];
  }));
  pets.push({id,name:pet.name,clips,auto:pet.auto,steps,rules,
    lines:[touchLines(id,false),touchLines(id,true),dragLines(id)],
    gestures:[touchContext(false),touchContext(true),dragContext()]});
  console.log(pet.name,Object.keys(clips).length,'actions');
}
fs.writeFileSync(path.join(assets,'pets.json'),JSON.stringify({width,height,pat:draw.PAT_MS,walkRules,pets}));
