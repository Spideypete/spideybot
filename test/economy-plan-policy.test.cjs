const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PLAN_POLICY, getEconomyWorkCooldownMs } = require('../services/subscription.manager.js');

const handler = fs.readFileSync(path.join(__dirname, '..', 'src/features/spidey-suite/spidey-suite.handler.cjs'), 'utf8');
const dashboard = fs.readFileSync(path.join(__dirname, '..', 'public/dashboard-app.js'), 'utf8');

test('economy symbol limits match each subscription tier', () => {
  assert.equal(PLAN_POLICY.free.economyCurrencySymbols, 0);
  assert.equal(PLAN_POLICY.premium.economyCurrencySymbols, 5);
  assert.equal(PLAN_POLICY.pro.economyCurrencySymbols, 10);
});

test('work cooldown is 24 hours on Free and 12 hours on Premium', () => {
  assert.equal(getEconomyWorkCooldownMs('free'), 24 * 60 * 60 * 1000);
  assert.equal(getEconomyWorkCooldownMs('premium'), 12 * 60 * 60 * 1000);
});

test('Pro work cooldown uses its configured hours and remains bounded', () => {
  assert.equal(getEconomyWorkCooldownMs('pro', 6), 6 * 60 * 60 * 1000);
  assert.equal(getEconomyWorkCooldownMs('pro', 0), 24 * 60 * 60 * 1000);
  assert.equal(getEconomyWorkCooldownMs('pro', 500), 168 * 60 * 60 * 1000);
  assert.equal(getEconomyWorkCooldownMs('pro', 0.5), 1 * 60 * 60 * 1000);
});

test('/work uses the configured currency and enforces the per-user cooldown', () => {
  assert.match(handler, /if\(n==='work'\)/);
  assert.match(handler, /me\.work=now/);
  assert.match(handler, /currencyText\(i\.guild\.id,e,earned\)/);
  assert.match(handler, /workCooldownReply\(last,cooldown\)/);
});

test('the economy dashboard exposes tier-based symbol limits and Pro cooldown settings', () => {
  assert.match(dashboard, /symbolLimit=tier==='premium'\?5:tier==='pro'\?10:0/);
  assert.match(dashboard, /workCooldownHours/);
  assert.match(dashboard, /value="₵" disabled/);
});
