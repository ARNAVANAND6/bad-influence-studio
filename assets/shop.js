/* Bag and link wiring for the static store. The bag lives in localStorage and answers the same
   /cart/*.js calls the theme (global.js) already makes. Until the payment and shipping keys are set
   on the server (/api/config says open:false) the store keeps saying "opening soon". */
(function () {
  const KEY = 'bis-bag', MAX = 5;
  const MSG = 'Orders open soon. The store is not taking payments yet.';
  const real = window.fetch.bind(window);
  const cat = () => window.BIS_CATALOG || {};
  const money = (p) => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

  const read = () => {
    try {
      const a = JSON.parse(localStorage.getItem(KEY)) || [];
      return a.filter((l) => cat()[l.id] && cat()[l.id].available && l.qty > 0);
    } catch (e) { return []; }
  };
  const write = (a) => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {} };
  const count = (a) => a.reduce((s, l) => s + l.qty, 0);
  const subtotal = (a) => a.reduce((s, l) => s + cat()[l.id].price * l.qty, 0);

  const config = real('/api/config', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { open: false })).catch(() => ({ open: false }));
  window.BISShop = { read, write, count, subtotal, money, config, clear: () => write([]) };

  const X = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 5 14 14M19 5 5 19" stroke="currentColor" stroke-width="2"/></svg>';
  function drawer(a) {
    const lines = a.map((l, i) => {
      const v = cat()[l.id], n = i + 1;
      return `<li class="cart-line" style="grid-template-columns:1fr" data-line="${n}"><div class="cart-line__body">
        <a class="cart-line__title" href="product-${v.handle}.html">${v.title}</a>
        <div class="cart-line__opts mono"><span>${v.variant}</span></div>
        <div class="cart-line__row"><label class="visually-hidden" for="Line${n}">Quantity</label>
          <div class="qty qty--sm" data-qty><button type="button" class="qty__btn" data-qty-minus aria-label="Decrease quantity">−</button>
          <input id="Line${n}" class="qty__input" type="number" min="0" max="${MAX}" value="${l.qty}" inputmode="numeric" data-cart-qty data-line="${n}">
          <button type="button" class="qty__btn" data-qty-plus aria-label="Increase quantity">+</button></div>
          <button type="button" class="cart-line__remove--icon" data-cart-remove data-line="${n}" aria-label="Remove ${v.title}">${X}</button>
          <span class="cart-line__price">${money(v.price * l.qty)}</span></div></div></li>`;
    }).join('');
    const body = a.length
      ? `<ul class="cart-lines" role="list" style="padding:0 var(--gutter)">${lines}</ul><div class="drawer__foot"><div class="drawer__row"><span class="drawer__subtotal">Subtotal</span><span class="drawer__subtotal">${money(subtotal(a))}</span></div>
         <p class="drawer__fine mono">Inclusive of taxes. Shipping shown at checkout.</p><div class="drawer__checkout"><a class="btn btn--acid" style="width:100%" href="checkout.html">Checkout</a></div></div>`
      : '<div class="drawer__empty"><p class="display">Nothing here.<br>Yet.</p><a href="shop.html" class="btn btn--dark">Shop the drop</a></div>';
    return `<div data-cart-drawer-inner><div class="drawer__head"><h2 id="CartDrawerTitle" class="drawer__title display">Your cart <sup class="mono">(${count(a)})</sup></h2>
      <button type="button" class="icon-btn" data-dialog-close aria-label="Close cart">${X}</button></div><div class="drawer__error mono" role="alert" data-cart-error hidden></div>${body}</div>`;
  }
  const res = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  const no = (m) => res({ status: 422, message: m, description: m }, 422);
  const done = (a) => { write(a); return res({ item_count: count(a), sections: { 'cart-drawer': drawer(a) } }); };

  window.fetch = async function (url, opts) {
    const u = String(url);
    if (/\/cart\/add\.js/.test(u)) {
      if (!(await config).open) return no(MSG);
      const id = String(opts.body.get('id')), qty = Math.max(1, parseInt(opts.body.get('quantity'), 10) || 1), v = cat()[id];
      if (!v || !v.available) return no('Sold out.');
      const a = read(), l = a.find((x) => x.id === id);
      if ((l ? l.qty : 0) + qty > MAX) return no('Max ' + MAX + ' of one size per order.');
      if (l) l.qty += qty; else a.push({ id, qty });
      return done(a);
    }
    if (/\/cart\/change\.js/.test(u)) {
      const b = JSON.parse(opts.body), a = read(), l = a[b.line - 1];
      if (l) l.qty = Math.min(MAX, Math.max(0, b.quantity | 0));
      return done(a.filter((x) => x.qty > 0));
    }
    if (/\/cart\.js/.test(u)) { const a = read(); return res({ item_count: count(a), items: a }); }
    if (/recommendations\/products|\?section_id=|view=card/.test(u)) return new Response('', { status: 200 });
    return real(url, opts);
  };

  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelectorAll('a[href]').forEach((a) => {
      const h = a.getAttribute('href');
      if (h === '/') a.setAttribute('href', 'index.html');
      else if (/^\/collections\//.test(h) || /^\/search/.test(h)) a.setAttribute('href', 'shop.html');
      else {
        const m = h.match(/^\/products\/([\w-]+)/);
        if (m) a.setAttribute('href', 'product-' + m[1] + '.html');
        else if (/^\/(pages|policies|account|cart)/.test(h)) a.setAttribute('href', 'index.html');
      }
    });
    const paint = () => {
      const a = read(), inner = document.querySelector('[data-cart-drawer-inner]');
      if (inner) inner.innerHTML = new DOMParser().parseFromString(drawer(a), 'text/html').querySelector('[data-cart-drawer-inner]').innerHTML;
      document.querySelectorAll('[data-cart-count]').forEach((el) => { el.textContent = count(a); });
    };
    paint();
    window.addEventListener('pageshow', (e) => { if (e.persisted) paint(); });
    window.addEventListener('storage', (e) => { if (e.key === KEY) paint(); });

    const c = await config;
    if (c.open && !c.test) return;
    const b = document.createElement('div');
    b.setAttribute('style', 'position:fixed;left:12px;bottom:12px;z-index:9999;font:500 10px/1.4 "IBM Plex Mono",monospace;letter-spacing:.12em;text-transform:uppercase;background:#FF3038;color:#090909;padding:6px 10px;pointer-events:none');
    b.textContent = c.open ? 'Test mode · no real payments' : 'Store opening soon · orders not live yet';
    document.body.appendChild(b);
  });
})();
