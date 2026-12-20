const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const { loadCatalog } = require('../apps/dawanji-desktop/catalog');
const { validate, sha, createUpdater } = require('../apps/dawanji-desktop/role-updater');
const { source } = require('./role-source');
const catalog = loadCatalog();
const index = source(catalog);
const output = path.resolve(__dirname, '../dist/characters-v1', String(index.revision));
const mobile = path.resolve(__dirname, '../apps/dawanji-android/build/packed/assets');
const packed = JSON.parse(fs.readFileSync(path.join(mobile,'pets.json')));
fs.mkdirSync(output, {recursive:true});
function asset(platform, data) {
  const bytes = Buffer.from(JSON.stringify(data));
  const digest = sha(bytes);
  fs.writeFileSync(path.join(output, platform + '-' + digest + '.json'), bytes);
  return {sha256:digest, size:bytes.length};
}
for (const role of index.roles) {
  const pet = catalog[role.id];
  const {name, selfReference, auto, demo, cell} = pet;
  const art = Object.create(null);
  function image(url) {
    if (!url) return undefined;
    const file = fileURLToPath(url);
    const key = path.basename(file);
    const bytes = fs.readFileSync(file,'base64');
    if (art[key] && art[key] !== bytes) throw Error('Image name collision: ' + key);
    art[key] = bytes;
    return 'assets/' + key;
  }
  const actions = Object.entries(pet.actions).map(([id,{strip,...clip}]) => ({id,...clip,asset:image(strip)}));
  role.desktop = asset('desktop', {config:{ version:1,name,selfReference,auto,demo,avatar:image(pet.avatar) }, actions:{cell,actions}, art});
  const {id,clips,steps,rules,gestures} = packed.pets.find(r=>r.id===role.id);
  const images = Object.fromEntries(Object.keys(clips).map(key => [key,fs.readFileSync(path.join(mobile,id,key+'.webp'),'base64')]));
  role.android = asset('android', { id,name,clips,steps,rules,gestures,auto,images });
  console.log(name,actions.length,'actions',role.desktop.size,role.android.size);
}
async function verify() {
  validate(index);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dawanji-verify-'));
  try {
    const updater = createUpdater(dir, async url => new Response(fs.readFileSync(path.join(output,path.basename(url)))));
    const test = structuredClone(index);
    for (const role of test.roles) role.mediaVersion++;
    await updater.prepare(test);
    updater.activate(test, {catalog,errors:[]}, ()=>{});
    const result = updater.load({catalog,errors:[]});
    if (result.errors.length) throw Error(JSON.stringify(result.errors));
    for (const role of test.roles) {
      if(!result.catalog[role.id]?.actions.idle.strip.includes(role.desktop.sha256)) throw Error(role.id);
    }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  fs.writeFileSync(path.join(output,'roles-'+index.revision+'.json'),JSON.stringify(index));
}
verify().catch(error => {console.error(error); process.exitCode=1;});
