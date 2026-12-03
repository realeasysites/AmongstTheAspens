/* Shared: header shadow on scroll, mobile menu, guest steppers. */
(function () {
  const header = document.querySelector('.site-header');
  if (header) {
    const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Close' : 'Menu';
    });
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); toggle.textContent = 'Menu'; }
    });
  }
})();

/* Guest picker: adults / children / dogs with + and − buttons. */
window.GuestPicker = function (el, { maxGuests = 5, maxPets = 2, values = {}, onChange } = {}) {
  const v = { adults: values.adults ?? 2, children: values.children ?? 0, pets: values.pets ?? 0 };
  const rows = [
    ['adults', 'Adults', 'Ages 13 and up'],
    ['children', 'Children', 'Ages 2 to 12. Babies under 2 stay free and don’t count.'],
    ['pets', 'Dogs', `Up to ${maxPets}, pet fee applies`],
  ];
  el.innerHTML = rows.map(([k, label, hint]) => `
    <div class="stepper" data-k="${k}">
      <div class="lbl"><b id="lbl-${k}">${label}</b><span>${hint}</span></div>
      <div class="ctl" role="group" aria-labelledby="lbl-${k}">
        <button type="button" data-d="-1" aria-label="Fewer ${label.toLowerCase()}">−</button>
        <output aria-live="polite">${v[k]}</output>
        <button type="button" data-d="1" aria-label="More ${label.toLowerCase()}">+</button>
      </div>
    </div>`).join('');
  function sync() {
    el.querySelectorAll('.stepper').forEach((row) => {
      const k = row.dataset.k;
      row.querySelector('output').textContent = v[k];
      const [minus, plus] = row.querySelectorAll('button');
      minus.disabled = v[k] <= (k === 'adults' ? 1 : 0);
      plus.disabled = k === 'pets' ? v.pets >= maxPets : v.adults + v.children >= maxGuests;
    });
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]');
    if (!b || b.disabled) return;
    const k = b.closest('.stepper').dataset.k;
    v[k] += Number(b.dataset.d);
    sync();
    onChange && onChange({ ...v });
  });
  sync();
  return { get: () => ({ ...v }) };
};

window.guestLabel = function (v) {
  const g = v.adults + v.children;
  let s = `${g} guest${g === 1 ? '' : 's'}`;
  if (v.pets) s += `, ${v.pets} dog${v.pets === 1 ? '' : 's'}`;
  return s;
};

/* Instagram embeds: load Instagram's script only when the posts scroll near. */
(function () {
  const grids = document.querySelectorAll('[data-ig]');
  if (!grids.length) return;
  let loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
    const s = document.createElement('script');
    s.src = 'https://www.instagram.com/embed.js';
    s.async = true;
    document.body.appendChild(s);
  }
  if (!('IntersectionObserver' in window)) return load();
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { load(); io.disconnect(); }
  }, { rootMargin: '600px 0px' });
  grids.forEach((g) => io.observe(g));
})();

/* Motion loops: play only when on screen, never for people who prefer reduced motion. */
(function () {
  const vids = document.querySelectorAll('video[data-loop]');
  if (!vids.length) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  vids.forEach((v) => {
    const btn = v.parentElement.querySelector('[data-loop-toggle]');
    let userPaused = still;
    const setLabel = () => { if (btn) { btn.textContent = v.paused ? 'Play' : 'Pause'; btn.setAttribute('aria-label', (v.paused ? 'Play' : 'Pause') + ' the video'); } };
    if (btn) btn.addEventListener('click', () => { userPaused = !v.paused; if (v.paused) v.play().catch(() => {}); else v.pause(); setTimeout(setLabel, 50); });
    v.addEventListener('play', setLabel); v.addEventListener('pause', setLabel);
    if (still) { setLabel(); return; }
    if (!('IntersectionObserver' in window)) { v.play().catch(() => {}); return; }
    new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting && !userPaused) v.play().catch(() => {});
        else if (!e.isIntersecting) v.pause();
      });
    }, { threshold: 0.25 }).observe(v);
  });
})();
