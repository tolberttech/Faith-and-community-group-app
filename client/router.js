import { useEffect, useState } from 'preact/hooks';

let depth = 0;
const subs = new Set();
const changed = () => { subs.forEach((f) => f(location.pathname + location.search)); window.scrollTo(0, 0); };

export function go(to, replace) {
  if (replace) history.replaceState({ depth }, '', to);
  else history.pushState({ depth: ++depth }, '', to);
  changed();
}
/** Back to the last screen, or to a sensible parent when the app was opened from a link. */
export function back(parent = '/') { if (depth > 0) history.back(); else go(parent, true); }

window.addEventListener('popstate', (e) => { depth = e.state?.depth ?? 0; changed(); });
depth = history.state?.depth ?? 0;

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || a.target || a.hasAttribute('download') || a.origin !== location.origin || a.pathname.startsWith('/api/')) return;
  e.preventDefault();
  go(a.pathname + a.search);
});

export function useLocation() {
  const [url, set] = useState(location.pathname + location.search);
  useEffect(() => { subs.add(set); return () => subs.delete(set); }, []);
  return url;
}
export function match(pattern, path) {
  const a = pattern.split('/'), b = path.replace(/(.)\/$/, '$1').split('/');
  if (a.length !== b.length) return null;
  const out = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] === ':') out[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return out;
}
