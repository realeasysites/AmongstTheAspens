/* Home page: hero availability bar, inline rates calendar, photo lightbox. */
(function () {
  const form = document.getElementById('quick-search');
  const popDates = document.getElementById('pop-dates');
  const popGuests = document.getElementById('pop-guests');
  let guests = { adults: 2, children: 0, pets: 0 };

  function setOut(name, text, placeholder) {
    const el = form.querySelector(`[data-out="${name}"]`);
    el.textContent = text;
    el.classList.toggle('placeholder', Boolean(placeholder));
  }

  function close(pop) { pop.hidden = true; }
  function open(pop) {
    [popDates, popGuests].forEach((p) => { if (p !== pop) p.hidden = true; });
    pop.hidden = false;
  }

  const heroCal = new StayCalendar(popDates.querySelector('[data-cal]'), {
    onChange({ checkin, checkout }) {
      form.checkin.value = checkin || '';
      form.checkout.value = checkout || '';
      setOut('checkin', checkin ? StayCalendar.pretty(checkin) : 'Add date', !checkin);
      setOut('checkout', checkout ? StayCalendar.pretty(checkout) : 'Add date', !checkout);
      if (checkin && checkout) setTimeout(() => close(popDates), 250);
    },
  });

  StayCalendar.load().then((d) => {
    GuestPicker(popGuests.querySelector('[data-guests]'), {
      maxGuests: d.settings.maxGuests, maxPets: d.settings.maxPets, values: guests,
      onChange(v) {
        guests = v;
        form.adults.value = v.adults; form.children.value = v.children; form.pets.value = v.pets;
        setOut('guests', guestLabel(v));
      },
    });
  });

  form.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open]');
    if (t) { const pop = t.dataset.open === 'dates' ? popDates : popGuests; pop.hidden ? open(pop) : close(pop); return; }
    if (e.target.closest('[data-close]')) close(e.target.closest('.popover'));
    if (e.target.closest('[data-clear]')) heroCal.set(null, null);
  });
  document.addEventListener('click', (e) => { if (!e.composedPath().includes(form)) { close(popDates); close(popGuests); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(popDates); close(popGuests); } });
  form.addEventListener('submit', (e) => {
    if (!form.checkin.value || !form.checkout.value) { e.preventDefault(); open(popDates); }
  });

  // Inline calendar in "Dates and rates": once a stay is picked, offer to continue.
  const inline = document.querySelector('#rates [data-cal]');
  if (inline) {
    const go = document.createElement('a');
    go.className = 'btn';
    go.hidden = true;
    go.style.marginTop = '.25rem';
    new StayCalendar(inline, {
      onChange({ checkin, checkout, nights }) {
        if (!go.isConnected) inline.after(go);
        go.hidden = !(checkin && checkout);
        if (checkin && checkout) {
          go.href = `/book?checkin=${checkin}&checkout=${checkout}&adults=${guests.adults}&children=${guests.children}&pets=${guests.pets}`;
          go.textContent = `Book these ${nights} nights`;
        }
      },
    });
  }

  // Lightbox
  const lb = document.getElementById('lightbox');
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
  function shut() { lb.hidden = true; document.body.style.overflow = ''; lastFocus && lastFocus.focus(); }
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
    if (e.key === 'Tab') { // keep focus inside the gallery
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
