'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const marketplace = require('../services/marketplace.cjs');

test('catalog exposes fixed one-time products with USD prices', () => {
  assert.equal(marketplace.PRODUCTS.length, 5);
  assert.equal(marketplace.getProduct('community-server-setup').price, '19.99');
  assert.equal(marketplace.getProduct('not-a-product'), null);
});

test('pending order cannot be created for an unknown product', () => {
  assert.throws(() => marketplace.createPendingOrder({}, {
    orderId: 'ORDER-1', buyerId: '123', productId: 'invalid'
  }), /valid marketplace order/);
});

test('paid order is recorded once and buyer orders are isolated', () => {
  const config = {};
  marketplace.createPendingOrder(config, {
    orderId: 'ORDER-2', buyerId: 'buyer-a', buyerName: 'Buyer A',
    productId: 'starter-server-setup', targetGuildId: 'guild-1',
    details: 'Please use blue and purple.', expectedAmount: '9.99', currency: 'USD'
  });
  const payment = { amount: '9.99', currency: 'USD', captureId: 'CAPTURE-2', paidAt: '2026-12-15T00:00:00.000Z' };
  const first = marketplace.completeOrder(config, 'ORDER-2', payment);
  const second = marketplace.completeOrder(config, 'ORDER-2', payment);
  assert.equal(first.alreadyProcessed, false);
  assert.equal(second.alreadyProcessed, true);
  assert.equal(marketplace.listBuyerOrders(config, 'buyer-a').length, 1);
  assert.equal(marketplace.listBuyerOrders(config, 'buyer-b').length, 0);
  assert.equal(first.order.fulfillmentStatus, 'new');
});

test('owner fulfilment updates are validated and persisted', () => {
  const config = {};
  marketplace.createPendingOrder(config, {
    orderId: 'ORDER-3', buyerId: 'buyer-a', productId: 'welcome-design-pack'
  });
  marketplace.completeOrder(config, 'ORDER-3', { amount: '4.99', currency: 'USD' });
  const updated = marketplace.updateFulfillment(config, 'ORDER-3', 'in_progress', 'Preparing the files.');
  assert.equal(updated.fulfillmentStatus, 'in_progress');
  assert.equal(updated.fulfillmentNote, 'Preparing the files.');
  assert.throws(() => marketplace.updateFulfillment(config, 'ORDER-3', 'invalid', ''), /Invalid fulfillment status/);
  assert.equal(marketplace.updateFulfillment(config, 'missing', 'delivered', ''), null);
});
