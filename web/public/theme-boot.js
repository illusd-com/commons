try {
  var t = localStorage.getItem('commons-theme') || 'system';
  var d = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.documentElement.dataset.themeChoice = t;
  var g = localStorage.getItem('commons-glass');
  document.documentElement.dataset.glass = g === 'ultra' || g === 'save' ? g : 'balanced';
  document.documentElement.dataset.space = localStorage.getItem('commons-space') === 'community' ? 'community' : 'daily';
} catch (e) {}
