// Layout in source pixels. Keep the neck and planted foot on the idle pose's guides.
// Use the same transform throughout the gait so the step's rise and fall survive.
const sidePoses = {
  run:      { width: 408, top: 14, collar: 234, chin: 263, sole: 401 },
  tiptoe:   { width: 410, top: 12, collar: 236, chin: 264, sole: 396 },
  sidestep: { width: 384, top:  3, collar: 243, chin: 265, sole: 391 },
};

function drawPetFrame(ctx, image, pet, action, clip, frame, width, height) {
  const { w, h } = pet.cell;
  const sx = frame * w, sy = clip.row * h;
  const fit = clip.fitSidePose && sidePoses[action];
  if (!fit) {
    ctx.drawImage(image, sx, sy, w, h, 0, 0, width, height);
    return;
  }
  const span = fit.width * width / w;
  const x = (width - span) / 2;
  const y = fit.top * height / h;
  const join = Math.round(fit.chin * height / h);
  const bottom = (fit.chin + (408 - fit.chin) * (h - fit.collar) / (fit.sole - fit.collar)) * height / h;
  // The integer join prevents a transparent seam at fractional display scales.
  ctx.drawImage(image, sx, sy, w, fit.collar, x, y, span, join - y);
  ctx.drawImage(image, sx, sy + fit.collar, w, h - fit.collar, x, join, span, bottom - join);
}

function frameTimeline(id, action, clip) {
  const sequence = Array.from({ length: clip.frames }, (_, index) => index);
  if (clip.pingpong || (action === 'idle' && id === 'tiaotiao')) sequence.push(...sequence.slice(1, -1).reverse());
  let period = 0;
  const timeline = sequence.map(frame => ({ frame, end: period += clip.durations?.[frame] ?? clip.duration / clip.frames }));
  return { timeline, period };
}

if (typeof module !== 'undefined') module.exports = Object.assign(drawPetFrame, { frameTimeline, PAT_MS: 1100 });
