// The caller chooses the edition, never the pet. Standalone windows need no flag.
if (new URLSearchParams(window.location.search).get('edition') === 'desktop') {
  document.documentElement.dataset.palette = 'desktop';
}
