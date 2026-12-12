try {
  var t = localStorage.getItem('commons-theme') || 'system';
  var d = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.documentElement.dataset.themeChoice = t;
} catch (e) {}
