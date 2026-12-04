// Small themed tooltips in place of the browser's native ones: use:tip={'Label'} or use:tip={{ label, keys }}.
let el;
let timer;
let owner = null;
let warmUntil = 0;

function ensure() {
  if (el) return el;
  el = document.createElement('div');
  el.className = 'tip';
  el.setAttribute('role', 'tooltip');
  document.body.append(el);
  return el;
}

// A tooltip can outlive its button (the button is removed, hidden or covered without a pointerleave), so
// while one shows it checks its button is still there and under the pointer.
let watch = 0;
function guard() {
  clearInterval(watch);
  watch = setInterval(() => {
    if (!owner || !owner.isConnected || !owner.matches(':hover') || owner.closest('[inert]')) hide();
  }, 200);
}
const away = () => (owner || el?.classList.contains('on')) && hide();
for (const ev of ['pointerdown', 'wheel', 'keydown', 'blur']) addEventListener(ev, away, { capture: true, passive: true });
document.addEventListener('visibilitychange', away);
// The pointer leaving the window (or into a page's frame) doesn't always reach the button.
document.documentElement.addEventListener('pointerleave', away);
addEventListener('pointerout', (e) => !e.relatedTarget && away(), true);

function show(node, opts) {
  if (!node.isConnected || !node.matches(':hover')) return;
  const t = ensure();
  guard();
  t.replaceChildren();
  const label = document.createElement('span');
  label.textContent = opts.label;
  t.append(label);
  if (opts.keys) {
    const k = document.createElement('span');
    k.className = 'tip-keys';
    k.textContent = opts.keys;
    t.append(k);
  }
  t.style.left = '0px';
  t.style.top = '0px';
  t.classList.remove('on');
  const r = node.getBoundingClientRect();
  const tr = t.getBoundingClientRect();
  if (opts.side === 'left' || opts.side === 'right') {
    t.style.left = `${Math.round(opts.side === 'left' ? r.left - tr.width - 10 : r.right + 10)}px`;
    t.style.top = `${Math.round(r.top + r.height / 2 - tr.height / 2)}px`;
    t.dataset.side = opts.side;
    reveal(node);
    return;
  }
  let x = r.left + r.width / 2 - tr.width / 2;
  x = Math.max(6, Math.min(x, innerWidth - tr.width - 6));
  const below = r.bottom + 8 + tr.height < innerHeight;
  const y = below ? r.bottom + 8 : r.top - tr.height - 8;
  t.style.left = `${Math.round(x)}px`;
  t.style.top = `${Math.round(y)}px`;
  t.dataset.side = below ? 'below' : 'above';
  reveal(node);
}

// Shown on the next frame, but only if it is still that button's: a hide in between (a click, the pointer leaving)
// would otherwise be undone and leave the tooltip up with nothing to take it down.
function reveal(node) {
  requestAnimationFrame(() => owner === node && node.matches(':hover') && el.classList.add('on'));
}

function hide() {
  clearTimeout(timer);
  clearInterval(watch);
  if (owner) warmUntil = performance.now() + 400;
  owner = null;
  el?.classList.remove('on');
}

export function tip(node, value) {
  let opts = typeof value === 'string' ? { label: value } : value;
  const enter = () => {
    if (!opts?.label) return;
    clearTimeout(timer);
    owner = node;
    // Once one tooltip has shown, moving to the next button shows its tooltip straight away.
    const delay = performance.now() < warmUntil ? 0 : (opts.delay ?? 550);
    timer = setTimeout(() => owner === node && show(node, opts), delay);
  };
  node.addEventListener('pointerenter', enter);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('pointerdown', hide);
  const ownLabel = !node.getAttribute('aria-label');
  if (ownLabel && opts?.label) node.setAttribute('aria-label', opts.label);
  return {
    update(v) {
      opts = typeof v === 'string' ? { label: v } : v;
      if (ownLabel && opts?.label) node.setAttribute('aria-label', opts.label);
      if (owner === node && el?.classList.contains('on')) show(node, opts);
    },
    destroy() {
      if (owner === node) hide();
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', hide);
      node.removeEventListener('pointerdown', hide);
    },
  };
}
