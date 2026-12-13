const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const images = new Map();
let info;
let current;
let animation;
let pointer;
let generation = 0;
let clickTimeout;

async function loadImage(src) {
  if (images.has(src)) return images.get(src);
  const image = new Image();
  image.src = src;
  await image.decode();
  images.set(src, image);
  const idleStrip = info.actions.idle.strip;
  if (images.size > 3) {
    const expired = Array.from(images.keys()).find((key) => key !== idleStrip && key !== src);
    images.delete(expired);
  }
  return image;
}

async function play(action, token, flip = false, touch) {
  const clip = info?.actions[action];
  if (!clip) return;
  const request = ++generation;
  try {
    const image = await loadImage(clip.strip);
    if (generation !== request) return;
    const sequence = Array.from({ length: clip.frames }, (_, index) => index);
    if (clip.pingpong || (action === 'idle' && info.id === 'tiaotiao')) sequence.push(...sequence.slice(1, -1).reverse());
    let period = 0;
    const timeline = sequence.map((frame) => ({ frame, end: period += clip.durations?.[frame] ?? clip.duration / clip.frames }));
    current = { clip, action, image, token, flip, timeline, period, touch, start: performance.now(), frame: -1 };
    refreshVisibility();
  } catch (error) { console.error(error.message); }
}

function step(now) {
  animation = null;
  if (!current || document.hidden) return;
  const { clip, action, image, start, period, timeline, touch } = current;
  const elapsed = Math.max(0, now - start);
  // Touch playback counts full cycles independently of the gallery clip's loop settings.
  const duration = touch ? touch.cycles * touch.cycleMs : (clip.transientMs || period);
  if (action !== 'idle' && !pointer?.dragging && elapsed >= duration) { play('idle'); return; }
  const phase = touch ? (elapsed % touch.cycleMs) * period / touch.cycleMs
    : action !== 'idle' && !clip.loop && !pointer?.dragging ? Math.min(elapsed, period) : elapsed % period;
  const frame = timeline.find(step => step.end > phase)?.frame ?? timeline.at(-1).frame;
  if (frame !== current.frame) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    if (Boolean(clip.mirror) !== current.flip) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
    drawPetFrame(ctx, image, info, action, clip, frame, canvas.width, canvas.height);
    ctx.restore();
    current.frame = frame;
    canvas.dataset.action = action;
    canvas.dataset.flipped = String(current.flip);
    if (current.token) {
      window.pets.painted(current.token);
      current.token = null;
    }
  }
  animation = requestAnimationFrame(step);
}

function refreshVisibility() {
  if (document.hidden) {
    if (animation) cancelAnimationFrame(animation);
    animation = null;
  } else if (!animation) {
    animation = requestAnimationFrame(step);
  }
}

function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width === width && canvas.height === height) return;
  canvas.width = width;
  canvas.height = height;
  if (current) current.frame = -1; // Changing the backing store clears its current frame.
  refreshVisibility();
}

function watchDevicePixelRatio() {
  window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => {
    fitCanvas();
    watchDevicePixelRatio();
  }, { once: true });
}

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || pointer) return;
  pointer = { id: event.pointerId, x: event.screenX, y: event.screenY, dragging: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const { screenX, screenY } = event;
  if (!pointer.dragging && Math.abs(pointer.x - screenX) + Math.abs(pointer.y - screenY) > 4) {
    pointer.dragging = true;
    clearTimeout(clickTimeout);
    clickTimeout = null;
    window.pets.drag('begin', pointer.x, pointer.y);
    const drag = info.actions.drag ? 'drag' : 'drag-right';
    if (info.actions[drag]) play(drag, null, screenX < pointer.x);
  }
  if (pointer.dragging) window.pets.drag('move', screenX, screenY);
});
function endPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  if (pointer.dragging) {
    window.pets.drag(event.type === 'pointerup' ? 'end' : 'cancel', event.screenX, event.screenY);
    play('idle');
  }
  else if (event.type === 'pointerup') {
    if (clickTimeout) {
      clearTimeout(clickTimeout);
      clickTimeout = null;
      window.pets.click(true);
    } else {
      clickTimeout = setTimeout(() => { clickTimeout = null; window.pets.click(false); }, 280);
    }
  }
  pointer = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
canvas.addEventListener('contextmenu', (event) => { event.preventDefault(); window.pets.openControls(); });
document.addEventListener('visibilitychange', refreshVisibility);

window.pets.onAction((payload) => play(payload.action, payload.token, payload.flip, payload.touch));
window.pets.init().then((state) => {
  info = state.pet;
  document.title = info.name;
  fitCanvas();
  window.addEventListener('resize', fitCanvas);
  watchDevicePixelRatio();
  return play('idle');
}).catch((error) => console.error(error.message));
