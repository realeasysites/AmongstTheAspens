/* Full-screen photo viewer. Any element with data-lightbox="<index into window.GALLERY>" opens it. */
(function () {
  const lb = document.getElementById('lightbox');
  if (!lb) return;
  const img = document.getElementById('lb-img');
  const cap = document.getElementById('lb-cap');
  const count = document.getElementById('lb-count');
  const photos = window.GALLERY || [];
  let idx = 0;
  let lastFocus = null;
  function show(i) {
    idx = (i + photos.length) % photos.length;
    img.src = photos[idx].src;
    img.alt = photos[idx].alt;
    cap.textContent = photos[idx].alt;
    count.textContent = `${idx + 1} of ${photos.length}`;
    new Image().src = photos[(idx + 1) % photos.length].src;
  }
  document.querySelectorAll('[data-lightbox]').forEach((b) => b.addEventListener('click', () => {
    lastFocus = b;
    show(Number(b.dataset.lightbox));
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
    lb.querySelector('[data-lb-close]').focus();
  }));
  function shut() { lb.hidden = true; document.body.style.overflow = ''; if (lastFocus) lastFocus.focus(); }
  lb.addEventListener('click', (e) => {
    if (e.target.closest('[data-lb-close]') || e.target === lb.querySelector('.lb-stage')) shut();
    if (e.target.closest('[data-lb-prev]')) show(idx - 1);
    if (e.target.closest('[data-lb-next]')) show(idx + 1);
  });
  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') shut();
    if (e.key === 'ArrowLeft') show(idx - 1);
    if (e.key === 'ArrowRight') show(idx + 1);
    if (e.key === 'Tab') {
      const f = [...lb.querySelectorAll('button')];
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  let touchX = null;
  lb.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
    touchX = null;
  });
})();
