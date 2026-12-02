/* Stay calendar: live availability + nightly prices, range selection.
   new StayCalendar(el, { months, onChange({checkin, checkout, nights}), checkin, checkout }) */
(function () {
  const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let dataPromise = null;

  function addDays(s, n) { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function diff(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }
  function monthKey(s) { return s.slice(0, 7); }
  function shiftMonth(ym, n) { const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); }
  function money(c) { return '$' + Math.round(c / 100).toLocaleString('en-US'); }
  function pretty(s) { return new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); }

  // One shared fetch of ~13 months for every calendar on the page.
  function load(force) {
    if (!dataPromise || force) {
      dataPromise = fetch('/api/calendar?months=13', { headers: { Accept: 'application/json' } })
        .then((r) => { if (!r.ok) throw new Error('calendar'); return r.json(); });
    }
    return dataPromise;
  }

  class StayCalendar {
    constructor(el, opts = {}) {
      this.el = el;
      this.opts = opts;
      this.months = Number(opts.months || el.dataset.months || 2);
      this.checkin = opts.checkin || null;
      this.checkout = opts.checkout || null;
      this.hover = null;
      this.el.innerHTML = '<div class="cal-loading">Loading open dates…</div>';
      this.el.addEventListener('click', (e) => this.onClick(e));
      this.el.addEventListener('mouseover', (e) => this.onHover(e));
      this.el.addEventListener('mouseleave', () => { if (this.hover) { this.hover = null; this.paint(); } });
      this.mq = window.matchMedia('(max-width: 700px)');
      this.mq.addEventListener && this.mq.addEventListener('change', () => this.render());
      load().then((data) => {
        this.data = data;
        this.cfg = data.settings;
        const firstOpen = Object.keys(data.days).find((d) => data.days[d].s === 'open');
        this.view = monthKey(this.checkin || firstOpen || data.today);
        this.render();
        if (this.checkin) this.emit();
      }).catch(() => {
        this.el.innerHTML = '<p class="cal-status warn">We couldn’t load the calendar. Refresh the page, or call us to book.</p>';
      });
    }

    get shown() { return this.mq.matches ? 1 : this.months; }
    day(d) { return (this.data && this.data.days[d]) || { s: 'past' }; }

    // Can a stay run from checkin to d (all nights in between open)?
    rangeOK(a, b) {
      for (let x = a; x < b; x = addDays(x, 1)) if (this.day(x).s !== 'open') return false;
      return true;
    }
    minFor(d) { return this.day(d).m || this.cfg.minNights; }
    // First night after `a` that's not open: the latest possible check-out.
    maxCheckout(a) {
      let x = addDays(a, 1);
      for (let i = 0; i < this.cfg.maxNights; i++, x = addDays(x, 1)) if (this.day(x).s !== 'open') return x;
      return addDays(a, this.cfg.maxNights);
    }

    set(checkin, checkout, silent) {
      this.checkin = checkin; this.checkout = checkout;
      if (checkin && this.data) this.view = monthKey(checkin);
      if (this.data) this.render();
      if (!silent) this.emit();
    }

    emit() {
      const nights = this.checkin && this.checkout ? diff(this.checkin, this.checkout) : 0;
      this.opts.onChange && this.opts.onChange({ checkin: this.checkin, checkout: this.checkout, nights });
      this.status();
    }

    status() {
      const st = this.el.querySelector('.cal-status');
      if (!st) return;
      st.classList.remove('warn');
      if (!this.checkin) st.textContent = 'Select a check-in date.';
      else if (!this.checkout) st.textContent = `Check-in ${pretty(this.checkin)}. Now select check-out (${this.minFor(this.checkin)}-night minimum).`;
      else st.textContent = `${pretty(this.checkin)} to ${pretty(this.checkout)}, ${diff(this.checkin, this.checkout)} nights.`;
    }

    onClick(e) {
      const nav = e.target.closest('[data-nav]');
      if (nav) { this.view = shiftMonth(this.view, Number(nav.dataset.nav)); this.render(); return; }
      const btn = e.target.closest('.cal-day');
      if (!btn || btn.disabled) return;
      const d = btn.dataset.date;
      if (this.checkin && !this.checkout && d > this.checkin) {
        const n = diff(this.checkin, d);
        const min = this.minFor(this.checkin);
        if (this.rangeOK(this.checkin, d) && n >= min && n <= this.cfg.maxNights) {
          this.checkout = d; this.paint(); this.emit(); return;
        }
        if (this.rangeOK(this.checkin, d) && n < min) {
          const st = this.el.querySelector('.cal-status');
          st.textContent = `Those dates need at least ${min} nights.`; st.classList.add('warn');
          return;
        }
      }
      if (this.day(d).s === 'open') { this.checkin = d; this.checkout = null; this.paint(); this.emit(); }
    }

    onHover(e) {
      const btn = e.target.closest('.cal-day');
      const d = btn && !btn.disabled ? btn.dataset.date : null;
      if (this.checkin && !this.checkout && d !== this.hover) { this.hover = d; this.paint(); }
    }

    render() {
      if (!this.data) return;
      const n = this.shown;
      const firstMonth = monthKey(this.data.from);
      const lastMonth = shiftMonth(monthKey(this.data.to), -1);
      if (this.view < firstMonth) this.view = firstMonth;
      if (shiftMonth(this.view, n - 1) > lastMonth) this.view = shiftMonth(lastMonth, -(n - 1));
      let html = `<div class="cal-head">
        <button type="button" class="cal-nav" data-nav="-1" aria-label="Previous month" ${this.view <= firstMonth ? 'disabled' : ''}>‹</button>
        <span class="visually-hidden" aria-live="polite">${MONTHS[+this.view.slice(5) - 1]} ${this.view.slice(0, 4)}</span>
        <button type="button" class="cal-nav" data-nav="1" aria-label="Next month" ${shiftMonth(this.view, n - 1) >= lastMonth ? 'disabled' : ''}>›</button>
      </div><div class="cal-months" style="--months:${n}">`;
      for (let m = 0; m < n; m++) {
        const ym = shiftMonth(this.view, m);
        const first = ym + '-01';
        const startDow = new Date(first + 'T00:00:00Z').getUTCDay();
        html += `<div class="cal-month"><h3>${MONTHS[+ym.slice(5) - 1]} ${ym.slice(0, 4)}</h3><div class="cal-grid" role="grid">`;
        html += DOW.map((d) => `<div class="cal-dow" aria-hidden="true">${d}</div>`).join('');
        for (let i = 0; i < startDow; i++) html += '<div></div>';
        for (let d = first; d.slice(0, 7) === ym; d = addDays(d, 1)) {
          const info = this.day(d);
          const label = new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
          const note = info.s === 'booked' ? ', booked' : info.s === 'closed' ? ', closed for the season' : info.s === 'past' ? ', not available' : `, ${money(info.p)} a night`;
          html += `<button type="button" class="cal-day ${info.s}" data-date="${d}" aria-label="${label}${note}"><span class="n">${+d.slice(8)}</span><span class="p">${info.p ? money(info.p) : '&nbsp;'}</span></button>`;
        }
        html += '</div></div>';
      }
      html += '</div><div class="cal-legend"><span class="lg-sel">Your stay</span><span class="lg-booked">Booked</span><span>Prices are per night</span></div><p class="cal-status" aria-live="polite"></p>';
      this.el.innerHTML = html;
      this.paint();
      this.status();
    }

    // Update selection classes and disabled states without rebuilding.
    paint() {
      const a = this.checkin, b = this.checkout;
      const picking = a && !b;
      const maxOut = picking ? this.maxCheckout(a) : null;
      const end = b || (picking && this.hover && this.hover > a && this.hover <= maxOut ? this.hover : null);
      this.el.querySelectorAll('.cal-day').forEach((btn) => {
        const d = btn.dataset.date;
        const st = this.day(d).s;
        let disabled = st !== 'open';
        btn.classList.remove('start', 'end', 'in-range', 'hover-range', 'checkout-ok', 'end-pending');
        if (picking && d > a) {
          // While choosing check-out: nights up to the next booked night are selectable,
          // including that booked day itself (you can leave the morning someone arrives).
          disabled = d > maxOut || diff(a, d) > this.cfg.maxNights;
          if (!disabled && st !== 'open') btn.classList.add('checkout-ok');
        }
        if (d === a) { btn.classList.add('start'); if (!end) btn.classList.add('end-pending'); }
        if (end && d === end) btn.classList.add('end');
        if (a && end && d > a && d < end) btn.classList.add(b ? 'in-range' : 'hover-range');
        btn.disabled = disabled && d !== a;
        btn.setAttribute('aria-pressed', d === a || d === b ? 'true' : 'false');
      });
    }
  }

  StayCalendar.load = load;
  StayCalendar.pretty = pretty;
  StayCalendar.money = money;
  window.StayCalendar = StayCalendar;
})();
