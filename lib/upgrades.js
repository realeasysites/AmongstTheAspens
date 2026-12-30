// One-time changes to saved data. Each runs once, then is remembered in the settings table,
// so anything you change or delete later in admin is never put back.
const { db } = require('./db');

const OLD_CANCELLATION = 'All payments are non-refundable. If your plans change, call or text us as soon as you can.';

const UPGRADES = {
  // The site charged $165/$260 while Airbnb and VRBO charge $240/$300 through Lodgify. Bring direct
  // prices up but keep them below the channels. Only replaces the old defaults, never a price the host set.
  'direct-rates-215-280': () => {
    db.prepare("DELETE FROM settings WHERE key = 'base_weekday_cents' AND value = '16500'").run();
    db.prepare("DELETE FROM settings WHERE key = 'base_weekend_cents' AND value = '26000'").run();
  },
  // Saving "Rates & rules" stores the policy, so replace a stored copy of the old default only.
  // A policy the host wrote is left alone.
  'cancellation-30-day': () => {
    db.prepare("DELETE FROM settings WHERE key = 'cancellation_policy' AND value = ?").run(JSON.stringify(OLD_CANCELLATION));
  },
};

function run() {
  for (const [name, fn] of Object.entries(UPGRADES)) {
    const key = `upgrade:${name}`;
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key)) return;
      fn();
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, 'true');
    })();
  }
}

module.exports = { run };
