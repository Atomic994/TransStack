(() => {
  window.__transstackBeforeInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    window.__transstackBeforeInstallPrompt = event;
    window.dispatchEvent(new Event('transstack:beforeinstallprompt'));
  });
  window.addEventListener('appinstalled', () => {
    window.__transstackBeforeInstallPrompt = null;
  });
  const modes = { classic: 'light', system: 'system', lavender: 'light', dark: 'dark', sage: 'light', sand: 'light', midnight: 'dark', rose: 'light', ocean: 'light' };
  let palette = 'classic';
  try {
    if (/^\/(?:login|register|reset-password)\/?$/.test(location.pathname)) {
      const saved = localStorage.getItem('translator.appearance.guest');
      const legacy = localStorage.getItem('theme-mode');
      if (Object.hasOwn(modes, saved)) palette = saved;
      else if (legacy === 'light') palette = 'lavender';
      else if (legacy === 'dark') palette = 'dark';
      else if (legacy === 'system') palette = 'system';
    } else {
      const saved = sessionStorage.getItem('translator.appearance.session');
      if (Object.hasOwn(modes, saved)) palette = saved;
    }
  } catch { /* Use the route default when storage is unavailable. */ }
  const root = document.documentElement;
  const dark = modes[palette] === 'dark' || (modes[palette] === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.palette = palette;
  root.classList.toggle('dark', dark);
  const icon = palette === 'system' && dark ? 'dark' : palette;
  for (const link of document.querySelectorAll('link[data-palette-icon]')) {
    link.href = new URL(`favicon-${icon}.${link.dataset.paletteIcon}`, link.href).href;
  }
})();
