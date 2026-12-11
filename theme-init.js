(() => {
  const key = 'flat3d:tema';
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const options = ['light', 'dark', 'system'];
  let stored;
  try { stored = localStorage.getItem(key); } catch { /* Browsing without storage is supported. */ }

  function apply(choice) {
    root.dataset.themeChoice = options.includes(choice) ? choice : 'light';
    const dark = root.dataset.themeChoice === 'dark' || (root.dataset.themeChoice === 'system' && media.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    document.dispatchEvent(new Event('flat3d:tema'));
  }

  document.addEventListener('flat3d:mudar-tema', ({ detail }) => {
    if (!options.includes(detail)) return;
    try { localStorage.setItem(key, detail); } catch { /* The selected theme still applies to this page. */ }
    apply(detail);
  });
  addEventListener('storage', (event) => {
    if (event.key === key) apply(event.newValue);
  });
  media.addEventListener('change', () => apply(root.dataset.themeChoice));
  apply(stored);
})();
