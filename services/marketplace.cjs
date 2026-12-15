'use strict';

const PRODUCTS = Object.freeze([
  { id: 'starter-server-setup', name: 'Starter Server Setup', category: 'Server Setup', price: '9.99', currency: 'USD', delivery: 'Manual setup', description: 'A clean foundation for your community: channel and category structure, essential roles, permissions and a starter rules area.', includes: ['Channel and category layout', 'Essential roles and permissions', 'Rules and information structure'] },
  { id: 'community-server-setup', name: 'Community Server Setup', category: 'Server Setup', price: '19.99', currency: 'USD', delivery: 'Manual setup', featured: true, description: 'A more complete community setup with onboarding and engagement features configured around your server.', includes: ['Everything in Starter', 'Welcome and goodbye configuration', 'Reaction roles and onboarding', 'Basic moderation configuration'] },
  { id: 'complete-server-setup', name: 'Complete Server Setup', category: 'Server Setup', price: '39.99', currency: 'USD', delivery: 'Manual setup', description: 'A hands-on setup package for communities that want their core server experience configured end to end.', includes: ['Everything in Community', 'Ticket panel configuration', 'Moderation and AutoMod review', 'Custom embed and announcement setup'] },
  { id: 'welcome-design-pack', name: 'Welcome Design Pack', category: 'Design Packs', price: '4.99', currency: 'USD', delivery: 'Manual digital delivery', description: 'A curated set of welcome-card design concepts prepared for your community branding.', includes: ['Three coordinated design concepts', 'Colour and typography guidance', 'Setup instructions for the image builder'] },
  { id: 'embed-design-pack', name: 'Embed Design Pack', category: 'Design Packs', price: '4.99', currency: 'USD', delivery: 'Manual digital delivery', description: 'A reusable set of polished Discord embed layouts for common community announcements.', includes: ['Rules and information layouts', 'Announcement and update layouts', 'Ticket panel layout guidance'] }
]);

function getProduct(productId) {
  return PRODUCTS.find(product => product.id === String(productId || '')) || null;
}

function ensureMarketplace(config) {
  config.global_configs = config.global_configs || {};
  config.global_configs.marketplacePendingOrders = config.global_configs.marketplacePendingOrders || {};
  config.global_configs.marketplaceOrders = Array.isArray(config.global_configs.marketplaceOrders)
    ? config.global_configs.marketplaceOrders : [];
  return config.global_configs;
}

function createPendingOrder(config, order) {
  const store = ensureMarketplace(config);
  if (!order || !order.orderId || !order.buyerId || !getProduct(order.productId)) {
    throw new Error('A valid marketplace order, buyer and product are required.');
  }
  store.marketplacePendingOrders[String(order.orderId)] = { ...order, status: 'pending' };
  return store.marketplacePendingOrders[String(order.orderId)];
}

function completeOrder(config, orderId, payment) {
  const store = ensureMarketplace(config);
  const pending = store.marketplacePendingOrders[String(orderId)];
  if (!pending) throw new Error('Marketplace order was not found.');
  const existing = store.marketplaceOrders.find(order => order.orderId === String(orderId));
  if (existing) return { order: existing, alreadyProcessed: true };
  if (pending.status !== 'pending') throw new Error('Marketplace order is not available for capture.');
  const product = getProduct(pending.productId);
  if (!product) throw new Error('Marketplace product is no longer available.');
  const order = {
    orderId: String(orderId),
    productId: product.id,
    productName: product.name,
    buyerId: String(pending.buyerId),
    buyerName: String(pending.buyerName || ''),
    targetGuildId: String(pending.targetGuildId || ''),
    details: String(pending.details || ''),
    amount: String(payment.amount),
    currency: String(payment.currency),
    captureId: String(payment.captureId || ''),
    paidAt: String(payment.paidAt || new Date().toISOString()),
    fulfillmentStatus: 'new',
    fulfillmentNote: ''
  };
  store.marketplaceOrders.unshift(order);
  store.marketplaceOrders = store.marketplaceOrders.slice(0, 2000);
  pending.status = 'completed';
  pending.completedAt = order.paidAt;
  pending.captureId = order.captureId;
  return { order, alreadyProcessed: false };
}

function listBuyerOrders(config, buyerId) {
  return ensureMarketplace(config).marketplaceOrders
    .filter(order => order.buyerId === String(buyerId))
    .map(order => ({ ...order }));
}

function listOrders(config) {
  return ensureMarketplace(config).marketplaceOrders.map(order => ({ ...order }));
}

function updateFulfillment(config, orderId, status, note) {
  const allowed = ['new', 'in_progress', 'delivered', 'refunded'];
  if (!allowed.includes(String(status))) throw new Error('Invalid fulfillment status.');
  const order = ensureMarketplace(config).marketplaceOrders.find(item => item.orderId === String(orderId));
  if (!order) return null;
  order.fulfillmentStatus = String(status);
  order.fulfillmentNote = String(note || '').trim().slice(0, 1000);
  order.updatedAt = new Date().toISOString();
  return { ...order };
}

module.exports = {
  PRODUCTS, getProduct, ensureMarketplace, createPendingOrder, completeOrder,
  listBuyerOrders, listOrders, updateFulfillment
};
