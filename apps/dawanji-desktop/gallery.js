const categories = {
  daily: ['日常', /idle|wave|pat|sleep|bored|think|doze|drag/],
  emotion: ['情绪', /angry|sad|cry|burst|shy|laugh|surprised|cheer/],
  action: ['表演', /./],
};

async function boot() {
  const pet = await window.pets.toolManifest();
  document.getElementById('title').textContent = `${pet.name}动作画廊`;
  const container = document.getElementById('gallery');
  document.getElementById('random').addEventListener('click', () => {
    const options = [...container.querySelectorAll('button:not([hidden]) canvas')].filter(canvas => canvas.dataset.action !== 'idle');
    if (options.length) window.pets.toolPlay(options[Math.floor(Math.random() * options.length)].dataset.action);
  });
  const filters = document.getElementById('filters');
  const inFlight = new Map();
  const observer = new IntersectionObserver(async (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const canvas = entry.target;
      observer.unobserve(canvas);
      const clip = pet.actions[canvas.dataset.action];
      try {
        if (!inFlight.has(clip.strip)) {
          const image = new Image(); image.src = clip.strip;
          inFlight.set(clip.strip, image.decode().then(() => image));
        }
        const source = await inFlight.get(clip.strip);
        drawPetFrame(canvas.getContext('2d'), source, pet, canvas.dataset.action, clip,
          Math.floor(clip.frames / 2), canvas.width, canvas.height);
      } catch { canvas.hidden = true; }
      finally { inFlight.delete(clip.strip); }
    }
  });
  for (const [id, clip] of Object.entries(pet.actions)) {
    const button = document.createElement('button'); button.type = 'button';
    button.dataset.category = Object.keys(categories).find((category) => categories[category][1].test(id));
    const canvas = document.createElement('canvas'); canvas.dataset.action = id;
    canvas.height = 66; canvas.width = Math.round(66 * pet.cell.w / pet.cell.h);
    button.append(canvas, clip.label);
    button.addEventListener('click', () => window.pets.toolPlay(id));
    container.append(button);
    observer.observe(canvas);
  }
  for (const [key, label] of [['all', '全部'], ...Object.entries(categories).map(([id, data]) => [id, data[0]])]) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.setAttribute('aria-pressed', String(key === 'all'));
    button.addEventListener('click', () => {
      for (const candidate of filters.children) candidate.setAttribute('aria-pressed', String(candidate === button));
      for (const card of container.children) card.hidden = key !== 'all' && card.dataset.category !== key;
    });
    filters.append(button);
  }
}

boot().catch((error) => { document.getElementById('gallery').textContent = error.message; });
