'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_TEMPLATE, normalizeTemplate, renderWelcomeImage, fetchSafeImage, createPinnedLookup } = require('../services/welcome-image-renderer.cjs');

test('image template normalisation clamps dimensions and layer properties', () => {
  const template = normalizeTemplate({ width: 9000, height: -1, background: 'url(javascript:alert(1))', layers: [{ type: 'text', x: -40, y: 9000, width: 0, height: 9000, opacity: 5 }] });
  assert.equal(template.width, 1920);
  assert.equal(template.height, 180);
  assert.equal(template.background, '#171923');
  assert.equal(template.layers[0].x, 0);
  assert.equal(template.layers[0].y, 180);
  assert.equal(template.layers[0].width, 1);
  assert.equal(template.layers[0].height, 180);
  assert.equal(template.layers[0].opacity, 1);
});

test('image templates limit layer count and remote image layers', () => {
  const template = normalizeTemplate({
    layers: Array.from({ length: 60 }, (_, index) => ({ id: String(index), type: 'image', imageUrl: 'https://example.com/a.png' }))
  });
  assert.equal(template.layers.length, 30);
  assert.equal(template.layers.filter(layer => layer.type === 'image').length, 5);
});

test('renderer creates a real PNG for a template without remote assets', async () => {
  const member = { id: '123', displayName: 'Example', user: { username: 'Example', displayAvatarURL: () => null } };
  const guild = { id: '456', name: 'Example Server', memberCount: 25 };
  const png = await renderWelcomeImage(DEFAULT_TEMPLATE, member, guild, 'welcome');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(png.length > 1000);
});


test('pinned DNS lookup supports Node single-address and all-address callback shapes', async () => {
  const pinned = { address: '203.0.113.10', family: 4 };
  const lookup = createPinnedLookup(pinned);

  const single = await new Promise((resolve, reject) => {
    lookup('cdn.example.com', {}, (error, address, family) => {
      if (error) return reject(error);
      resolve({ address, family });
    });
  });
  assert.deepEqual(single, { address: pinned.address, family: pinned.family });

  const all = await new Promise((resolve, reject) => {
    lookup('cdn.example.com', { all: true }, (error, addresses) => {
      if (error) return reject(error);
      resolve(addresses);
    });
  });
  assert.deepEqual(all, [pinned]);
});

test('remote image loader rejects non-HTTPS and private hosts before fetching', async () => {
  await assert.rejects(fetchSafeImage('http://example.com/image.png'), /HTTPS/);
  await assert.rejects(fetchSafeImage('https://127.0.0.1/image.png'), /private or local/i);
});

test('normalised templates preserve only public HTTPS background image URLs', () => {
  assert.equal(normalizeTemplate({ backgroundImageUrl: 'https://cdn.example.com/card.jpg' }).backgroundImageUrl, 'https://cdn.example.com/card.jpg');
  assert.equal(normalizeTemplate({ backgroundImageUrl: 'http://example.com/card.jpg' }).backgroundImageUrl, '');
  assert.equal(normalizeTemplate({ backgroundImageUrl: 'javascript:alert(1)' }).backgroundImageUrl, '');
});
