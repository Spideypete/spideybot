'use strict';

const PRODUCTS = Object.freeze([
  {
    "id": "starter-server-setup",
    "name": "Starter Server Setup",
    "category": "Server Setup",
    "price": "9.99",
    "currency": "USD",
    "description": "A clean, professional foundation for a new Discord community.",
    "includes": [
      "Channel and category layout",
      "Essential roles and permissions",
      "Rules and information structure"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "community-server-setup",
    "name": "Community Server Setup",
    "category": "Server Setup",
    "price": "19.99",
    "currency": "USD",
    "description": "A more complete community setup with onboarding and engagement features.",
    "includes": [
      "Everything in Starter",
      "Welcome and goodbye configuration",
      "Reaction roles and onboarding",
      "Basic moderation configuration"
    ],
    "delivery": "Manual setup",
    "featured": true
  },
  {
    "id": "complete-server-setup",
    "name": "Complete Server Setup",
    "category": "Server Setup",
    "price": "39.99",
    "currency": "USD",
    "description": "Hands-on setup for communities that want their core experience configured end to end.",
    "includes": [
      "Everything in Community",
      "Ticket panel configuration",
      "Moderation and AutoMod review",
      "Custom embeds and announcements"
    ],
    "delivery": "Manual setup",
    "featured": true
  },
  {
    "id": "welcome-design-pack",
    "name": "Welcome Design Pack",
    "category": "Design Packs",
    "price": "4.99",
    "currency": "USD",
    "description": "A coordinated collection of polished welcome-card concepts.",
    "includes": [
      "Three design concepts",
      "Colour and typography guidance",
      "Image-builder setup instructions"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "embed-design-pack",
    "name": "Embed Design Pack",
    "category": "Design Packs",
    "price": "4.99",
    "currency": "USD",
    "description": "Reusable rich-message layouts for everyday community communication.",
    "includes": [
      "Rules and information layouts",
      "Announcement and update layouts",
      "Ticket panel design"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "premium-welcome-kit",
    "name": "Premium Welcome Kit",
    "category": "Design Packs",
    "price": "7.99",
    "currency": "USD",
    "description": "A richer welcome experience with matching visual assets and copy.",
    "includes": [
      "Five welcome layouts",
      "Welcome and goodbye copy",
      "Colour palette suggestions"
    ],
    "delivery": "Manual digital delivery",
    "featured": true
  },
  {
    "id": "server-branding-starter",
    "name": "Server Branding Starter",
    "category": "Branding",
    "price": "12.99",
    "currency": "USD",
    "description": "Give your server a consistent visual identity.",
    "includes": [
      "Logo direction and colour palette",
      "Banner concept",
      "Icon and typography guidance"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "server-banner-pack",
    "name": "Server Banner Pack",
    "category": "Branding",
    "price": "8.99",
    "currency": "USD",
    "description": "A set of coordinated banner concepts for your server.",
    "includes": [
      "Three banner concepts",
      "Desktop and mobile-safe layouts",
      "Matching colour treatment"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "role-icon-pack",
    "name": "Role Icon Pack",
    "category": "Design Packs",
    "price": "5.99",
    "currency": "USD",
    "description": "A matching visual set to make your server roles easier to recognise.",
    "includes": [
      "Twenty role icon concepts",
      "Consistent visual style",
      "Usage guide"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "rules-and-info-pack",
    "name": "Rules & Info Embed Pack",
    "category": "Embed Designs",
    "price": "5.99",
    "currency": "USD",
    "description": "Clear, attractive layouts for rules, FAQs and getting-started information.",
    "includes": [
      "Rules embed",
      "FAQ embed",
      "Getting-started embed"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "announcement-pack",
    "name": "Announcement Embed Pack",
    "category": "Embed Designs",
    "price": "5.99",
    "currency": "USD",
    "description": "A set of announcement templates for launches, events and updates.",
    "includes": [
      "General announcement",
      "Event announcement",
      "Changelog announcement"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "giveaway-setup",
    "name": "Giveaway Setup",
    "category": "Server Services",
    "price": "9.99",
    "currency": "USD",
    "description": "A configured giveaway experience using SpideyBot's giveaway features.",
    "includes": [
      "Giveaway settings review",
      "Entry and winner configuration",
      "Test run and handover"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "reaction-role-setup",
    "name": "Reaction Roles Setup",
    "category": "Server Services",
    "price": "9.99",
    "currency": "USD",
    "description": "Make onboarding easier with a clean self-role selection experience.",
    "includes": [
      "Up to three role menus",
      "Role descriptions and grouping",
      "Permission and test review"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "moderation-setup",
    "name": "Moderation Setup",
    "category": "Server Services",
    "price": "14.99",
    "currency": "USD",
    "description": "A practical moderation baseline tailored to your community.",
    "includes": [
      "AutoMod review",
      "Moderation permissions",
      "Logging and staff workflow"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "ticket-system-setup",
    "name": "Ticket System Setup",
    "category": "Server Services",
    "price": "14.99",
    "currency": "USD",
    "description": "A clear support workflow for members and staff.",
    "includes": [
      "Ticket categories and panel",
      "Staff access configuration",
      "Transcript and close-flow review"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "leveling-setup",
    "name": "Levels & Rewards Setup",
    "category": "Server Services",
    "price": "12.99",
    "currency": "USD",
    "description": "A progression system that rewards active community members.",
    "includes": [
      "XP configuration",
      "Up to ten level rewards",
      "Level-up message styling"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "social-alerts-setup",
    "name": "Social Alerts Setup",
    "category": "Server Services",
    "price": "12.99",
    "currency": "USD",
    "description": "Bring creator updates into your Discord community.",
    "includes": [
      "Configure supported social alerts",
      "Destination channel setup",
      "Test notification"
    ],
    "delivery": "Manual setup",
    "featured": false
  },
  {
    "id": "custom-embed-service",
    "name": "Custom Embed Design",
    "category": "Custom Services",
    "price": "19.99",
    "currency": "USD",
    "description": "A bespoke Discord embed designed around your server's identity.",
    "includes": [
      "One custom embed layout",
      "Brand-matched colours",
      "One revision"
    ],
    "delivery": "Manual digital delivery",
    "featured": false
  },
  {
    "id": "server-audit",
    "name": "Server Health Check",
    "category": "Custom Services",
    "price": "14.99",
    "currency": "USD",
    "description": "A practical review of your server's structure, permissions and member journey.",
    "includes": [
      "Channel and role review",
      "Permission and moderation notes",
      "Prioritised improvement checklist"
    ],
    "delivery": "Manual report",
    "featured": false
  },
  {
    "id": "complete-community-refresh",
    "name": "Complete Community Refresh",
    "category": "Custom Services",
    "price": "49.99",
    "currency": "USD",
    "description": "A guided refresh for an established community that needs a more polished experience.",
    "includes": [
      "Structure and role review",
      "Welcome and onboarding refresh",
      "Moderation and ticket review",
      "Brand and embed recommendations"
    ],
    "delivery": "Manual service",
    "featured": true
  }
]);

function getProduct(productId) { return PRODUCTS.find(product => product.id === String(productId || '')) || null; }
function ensureMarketplace(config) {
  config.global_configs = config.global_configs || {};
  config.global_configs.marketplacePendingOrders = config.global_configs.marketplacePendingOrders || {};
  config.global_configs.marketplaceOrders = Array.isArray(config.global_configs.marketplaceOrders) ? config.global_configs.marketplaceOrders : [];
  return config.global_configs;
}
function createPendingOrder(config, order) {
  const store=ensureMarketplace(config);
  if(!order||!order.orderId||!order.buyerId||!getProduct(order.productId)) throw new Error('A valid marketplace order, buyer and product are required.');
  store.marketplacePendingOrders[String(order.orderId)]={...order,status:'pending'};
  return store.marketplacePendingOrders[String(order.orderId)];
}
function completeOrder(config, orderId, payment) {
  const store=ensureMarketplace(config), pending=store.marketplacePendingOrders[String(orderId)];
  if(!pending) throw new Error('Marketplace order was not found.');
  const existing=store.marketplaceOrders.find(order=>order.orderId===String(orderId));
  if(existing) return {order:existing,alreadyProcessed:true};
  if(pending.status!=='pending') throw new Error('Marketplace order is not available for capture.');
  const product=getProduct(pending.productId); if(!product) throw new Error('Marketplace product is no longer available.');
  const order={orderId:String(orderId),productId:product.id,productName:product.name,buyerId:String(pending.buyerId),buyerName:String(pending.buyerName||''),recipientId:String(pending.buyerId),recipientName:String(pending.buyerName||''),targetGuildId:String(pending.targetGuildId||''),details:String(pending.details||''),amount:String(payment.amount),currency:String(payment.currency),captureId:String(payment.captureId||''),paidAt:String(payment.paidAt||new Date().toISOString()),paymentStatus:'paid',orderType:'purchase',fulfillmentStatus:'new',fulfillmentNote:''};
  store.marketplaceOrders.unshift(order); store.marketplaceOrders=store.marketplaceOrders.slice(0,2000);
  pending.status='completed';pending.completedAt=order.paidAt;pending.captureId=order.captureId;
  return {order,alreadyProcessed:false};
}
function createGiftOrder(config, gift) {
  const store=ensureMarketplace(config), product=getProduct(gift?.productId);
  if(!product) throw new Error('Choose a valid marketplace product.');
  const recipientId=String(gift.recipientId||'').trim(), targetGuildId=String(gift.targetGuildId||'').trim();
  if(!/^\d{17,20}$/.test(recipientId)) throw new Error('Enter a valid Discord user ID for the recipient.');
  if(!/^\d{17,20}$/.test(targetGuildId)) throw new Error('Choose a valid Discord server.');
  const order={orderId:'GIFT-'+Date.now()+'-'+Math.random().toString(36).slice(2,8).toUpperCase(),productId:product.id,productName:product.name,buyerId:String(gift.giftedBy),buyerName:String(gift.giftedByName||'SpideyBot Owner'),recipientId,recipientName:String(gift.recipientName||recipientId),targetGuildId,details:String(gift.details||'Complimentary gift from SpideyBot.'),amount:'0.00',currency:product.currency,captureId:'',paidAt:new Date().toISOString(),paymentStatus:'complimentary',orderType:'gift',giftedBy:String(gift.giftedBy),fulfillmentStatus:'new',fulfillmentNote:String(gift.note||'Complimentary item gifted by SpideyBot.')};
  store.marketplaceOrders.unshift(order);store.marketplaceOrders=store.marketplaceOrders.slice(0,2000);return {...order};
}
function listBuyerOrders(config,buyerId) {
  return ensureMarketplace(config).marketplaceOrders.filter(order=>order.buyerId===String(buyerId)||order.recipientId===String(buyerId)).map(order=>({...order}));
}
function listOrders(config) { return ensureMarketplace(config).marketplaceOrders.map(order=>({...order})); }
function updateFulfillment(config,orderId,status,note) {
  if(!['new','in_progress','delivered'].includes(String(status))) throw new Error('Invalid fulfillment status.');
  const order=ensureMarketplace(config).marketplaceOrders.find(item=>item.orderId===String(orderId));if(!order)return null;
  order.fulfillmentStatus=String(status);order.fulfillmentNote=String(note||'').trim().slice(0,1000);order.updatedAt=new Date().toISOString();return {...order};
}
module.exports={PRODUCTS,getProduct,ensureMarketplace,createPendingOrder,completeOrder,createGiftOrder,listBuyerOrders,listOrders,updateFulfillment};
