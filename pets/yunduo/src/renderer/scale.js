const slider = document.getElementById('slider');
const valueEl = document.getElementById('value');
const presets = Array.from(document.querySelectorAll('[data-scale]'));

function percent(scale) {
  return Math.round(Number(scale) * 100);
}

function paint(pct) {
  valueEl.textContent = `${pct}%`;
  slider.value = String(pct);
  slider.setAttribute('aria-valuetext', `${pct}%`);
  for (const button of presets) button.setAttribute('aria-pressed', String(Number(button.dataset.scale) === pct));
  const ratio = (pct - 50) / (250 - 50) * 100;
  slider.style.setProperty('--pct', `${ratio}%`);
}

paint(100);

function chooseScale(pct) {
  paint(pct);
  if (window.petApp && window.petApp.setScale) window.petApp.setScale(pct / 100);
}

slider.addEventListener('input', () => chooseScale(Number(slider.value)));
presets.forEach((button) => {
  button.addEventListener('click', () => chooseScale(Number(button.dataset.scale)));
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.petApp?.closeScalePanel?.();
});

if (window.petApp && window.petApp.onScaleChanged) {
  window.petApp.onScaleChanged((scale) => paint(percent(scale)));
}
