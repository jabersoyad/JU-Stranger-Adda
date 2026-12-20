// Theme: dark (warm, for night) by default; the header button switches to cream and the choice is kept on this device.
// Loaded in <head> so the page never flashes the wrong theme.
(function () {
  var root = document.documentElement, KEY = 'jusa_theme';
  function apply(t) {
    root.dataset.theme = t;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#1b1713' : '#f6f1e7');
    var b = document.getElementById('themeBtn');
    if (b) {
      b.textContent = t === 'dark' ? '☀' : '☾';
      b.title = t === 'dark' ? 'Switch to light (cream) theme' : 'Switch to dark theme';
      b.setAttribute('aria-label', b.title);
    }
  }
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  apply(saved === 'light' || saved === 'dark' ? saved : 'dark');
  document.addEventListener('DOMContentLoaded', function () {
    apply(root.dataset.theme);
    var b = document.getElementById('themeBtn');
    if (b) b.addEventListener('click', function () {
      var t = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, t); } catch (e) {}
      apply(t);
    });
  });
})();
