// Applies the visitor's saved light/dark choice before the page paints (no flash of the wrong theme).
// Kept as a tiny external classic script because the CSP forbids inline scripts. The toggle lives in site.js.
try {
  var saved = localStorage.getItem('elasal-site-theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.setAttribute('data-theme', saved);
} catch (e) { /* storage blocked: keep the default dark theme */ }
// Browsers without the Popover API (iOS Safari < 17, older Android browsers) get the same mobile menu,
// opened by site.js; the class is set here so the menu never flashes open while the page loads.
if (!HTMLElement.prototype.hasOwnProperty('popover')) document.documentElement.classList.add('no-popover');
