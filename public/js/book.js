/* Book page: dates + guests → live quote → details → Stripe (or request). */
(function () {
  const init = window.BOOK_INIT || {};
  const form = document.getElementById('book-form');
  const quoteEl = document.getElementById('quote');
  const btn = document.getElementById('book-btn');
  const errEl = document.getElementById('book-error');
  const instant = window.BOOK_MODE === 'instant';
  const state = { checkin: init.checkin || null, checkout: init.checkout || null, adults: init.adults || 2, children: init.children || 0, pets: init.pets || 0 };
  let current = null;
  let seq = 0;

  const fmt = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pretty = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function showError(msg) { errEl.textContent = msg; errEl.hidden = !msg; }

  function updateUrl() {
    const p = new URLSearchParams();
    if (state.checkin) p.set('checkin', state.checkin);
    if (state.checkout) p.set('checkout', state.checkout);
    p.set('adults', state.adults); p.set('children', state.children); p.set('pets', state.pets);
    history.replaceState(null, '', '/book?' + p.toString());
  }

  async function requote() {
    updateUrl();
    showError('');
    current = null;
    btn.disabled = true;
    const bar0 = document.getElementById('mobile-bar');
    if (bar0) bar0.hidden = true;
    if (!state.checkin || !state.checkout) {
      quoteEl.innerHTML = '<p class="small" style="margin-top:1rem">Pick your dates to see the total.</p>';
      return;
    }
    const my = ++seq;
    quoteEl.innerHTML = '<p class="small" style="margin-top:1rem">Working out your price…</p>';
    try {
      const r = await fetch('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
      const q = await r.json();
      if (my !== seq) return;
      if (!r.ok) throw new Error(q.error || 'quote');
      render(q);
    } catch (e) {
      if (my === seq) quoteEl.innerHTML = '<p class="alert alert-err" style="margin-top:1rem">We couldn’t price those dates. Try again, or call us.</p>';
    }
  }

  function render(q) {
    const weekend = q.nights.filter((n) => n.weekend);
    const weekday = q.nights.filter((n) => !n.weekend);
    const sameRate = new Set(q.nights.map((n) => n.cents)).size === 1;
    let rentLines = '';
    if (sameRate) rentLines = `<div><dt>${fmt(q.nights[0].cents)} × ${q.nightCount} nights</dt><dd>${fmt(q.rent)}</dd></div>`;
    else {
      for (const [list, label] of [[weekday, 'Sun–Thu'], [weekend, 'Fri & Sat']]) {
        if (!list.length) continue;
        const sum = list.reduce((a, n) => a + n.cents, 0);
        rentLines += `<div><dt>${list.length} ${label} night${list.length === 1 ? '' : 's'}</dt><dd>${fmt(sum)}</dd></div>`;
      }
    }
    const lines = [
      rentLines,
      q.discount ? `<div class="discount"><dt>Weekly discount (${q.discountPct}%)</dt><dd>−${fmt(q.discount)}</dd></div>` : '',
      q.cleaning ? `<div><dt>Cleaning fee</dt><dd>${fmt(q.cleaning)}</dd></div>` : '',
      q.petFee ? `<div><dt>Dog fee (${q.pets})</dt><dd>${fmt(q.petFee)}</dd></div>` : '',
      `<div><dt>${window.TAX_LABEL || 'Lodging tax'} (${+(q.taxRate * 100).toFixed(2)}%)</dt><dd>${fmt(q.tax)}</dd></div>`,
      `<div class="total"><dt>Total</dt><dd>${fmt(q.total)}</dd></div>`,
    ].join('');
    const schedule = q.payInFull
      ? `<p>${instant ? 'Due today' : 'Due once we approve'}: <b>${fmt(q.total)}</b> (paid in full).</p>`
      : `<p>${instant ? 'Due today' : 'Due once we approve'}: <b>${fmt(q.deposit)}</b>.<br>The remaining ${fmt(q.balance)} is charged to the same card on ${pretty(q.balanceDue)}.</p>`;
    const errors = q.errors && q.errors.length ? `<div class="alert alert-err">${esc(q.errors[0])}</div>` : '';
    quoteEl.innerHTML = `
      <p style="margin:1rem 0 0"><b>${pretty(q.checkin)}</b> to <b>${pretty(q.checkout)}</b><br><span class="small">${q.nightCount} nights, ${guestLabel(state)}</span></p>
      <dl class="lines">${lines}</dl>
      ${errors || `<div class="schedule">${schedule}</div>`}`;
    current = q.errors && q.errors.length ? null : q;
    const bar = document.getElementById('mobile-bar');
    if (bar) {
      bar.hidden = !current;
      if (current) {
        bar.querySelector('[data-mb-total]').textContent = `${fmt(q.total)} total`;
        bar.querySelector('[data-mb-sub]').textContent = `${q.nightCount} nights, taxes included`;
      }
    }
    btn.disabled = !current;
    btn.textContent = instant ? (current ? `Pay ${fmt(q.deposit)} and book` : 'Continue to payment') : 'Send booking request';
  }

  StayCalendar.load().then((d) => {
    const cfg = d.settings;
    state.adults = Math.min(state.adults, cfg.maxGuests);
    state.pets = Math.min(state.pets, cfg.maxPets);
    GuestPicker(document.querySelector('[data-guests]'), {
      maxGuests: cfg.maxGuests, maxPets: cfg.maxPets, values: state,
      onChange(v) { Object.assign(state, v); requote(); },
    });
    new StayCalendar(document.querySelector('[data-cal]'), {
      checkin: state.checkin, checkout: state.checkout,
      onChange({ checkin, checkout }) { state.checkin = checkin; state.checkout = checkout; requote(); },
    });
    if (!state.checkin) requote();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    if (!current) return showError('Pick dates that are open first.');
    const fd = new FormData(form);
    const body = { ...state, name: fd.get('name'), email: fd.get('email'), phone: fd.get('phone'), message: fd.get('message'), website: fd.get('website'), agree: fd.get('agree') === 'on' };
    if (!body.name || !body.email || !body.phone) {
      showError('Add your name, email and phone so we can reach you.');
      form.querySelector(':invalid')?.focus();
      return;
    }
    if (!body.agree) return showError('Please check the box to agree to the house rules.');
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.textContent = instant ? 'Holding your dates…' : 'Sending…';
    try {
      const r = await fetch('/api/book', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || 'Something went wrong.');
      window.location.href = out.redirect;
    } catch (err) {
      showError(err.message);
      btn.classList.remove('is-busy');
      StayCalendar.load(true); // dates may have just been taken
      requote();
    }
  });
})();
