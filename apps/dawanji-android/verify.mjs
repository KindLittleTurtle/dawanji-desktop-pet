// Run after packing. Compare every mobile strip with the actual desktop catalog.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const catalog=require('../dawanji-desktop/catalog').loadCatalog();
const draw=require('../dawanji-desktop/pose');
const {touchContext,dragContext,touchLines,dragLines}=require('../dawanji-desktop/group');
const root=process.argv[2] || 'build/packed/assets';
const updater=require('../dawanji-desktop/program-updater');
const repo=updater.updateRepo(updater.migrateUpdateRepo());
assert(repo && fs.readFileSync(root+'/../res/values/updates.xml','utf8').includes('>'+repo+'</string>'));
const {width,height,pat,pets}=JSON.parse(fs.readFileSync(root+'/pets.json','utf8'));
assert.equal(pat,draw.PAT_MS);
assert.deepEqual(pets.map(p=>p.id),Object.keys(catalog));
for (const pet of pets) {
  const source=catalog[pet.id];
  assert.match(pet.rules.chat.prompt,/一对一单聊/);
  assert.doesNotMatch(pet.rules.chat.prompt,/加入群聊/);
  assert.match(pet.rules.group.prompt,/加入群聊/);
  assert.deepEqual(pet.rules.chat.actions,Object.keys(source.actions));
  assert.deepEqual(pet.gestures,JSON.parse(JSON.stringify([touchContext(false),touchContext(true),dragContext()])));
  assert.deepEqual(pet.lines.slice(0,3),[touchLines(pet.id,false),touchLines(pet.id,true),dragLines(pet.id)]);
  assert.equal(pet.lines.length,4);
  assert(pet.profile.essentials.length && pet.profile.topics.length);
  if (pet.id==='tiaotiao') {
    assert.doesNotMatch(pet.profile.essentials.join(''), /哦卖噶使/);
    assert.match(pet.profile.topics.find(t=>t.keys.includes('口头禅')).notes.join(''), /哦卖噶使.*偶尔/);
  }
  assert.deepEqual(Object.keys(pet.clips),Object.keys(source.actions));
  assert(pet.steps.length);
  let count=0;
  for (const [id,clip] of Object.entries(pet.clips)) {
    const desktop=source.actions[id];
    const {timeline}=draw.frameTimeline(pet.id,id,desktop);
    assert.deepEqual(clip.timeline,timeline.map(t=>[t.frame,Math.round(t.end)]));
    assert.equal(clip.label,desktop.label);
    assert.equal(clip.slices.length,desktop.fitSidePose?2:1);
    if(clip.slices.length===2) assert.equal(clip.slices[0][5],clip.slices[1][3]);
    const {data,info}=await sharp(root+'/'+pet.id+'/'+id+'.webp').extractChannel('alpha').raw().toBuffer({resolveWithObject:true});
    assert.equal(info.width,width*desktop.frames);
    assert.equal(info.height,height);
    for(let i=0;i<desktop.frames;i++) {
      let visible=0;
      for(let y=0;y<height;y++) {
        const offset=y*info.width+i*width;
        for(let x=0;x<width;x++) if(data[offset+x]>127) visible++;
      }
      assert(visible>width*height*.03,pet.id+'/'+id+' empty frame '+i);
      count++;
    }
  }
  console.log(pet.name, Object.keys(pet.clips).length,'clips,',count,'frames ok');
}
