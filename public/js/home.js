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

})();
