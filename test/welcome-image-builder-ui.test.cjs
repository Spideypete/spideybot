'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'welcome-image-builder.js'), 'utf8');

test('selected layer controls render in the dedicated right-hand properties panel', () => {
  assert.match(source, /fieldsEl=wrap\.querySelector\('\.sib-grid > \.sib-panel:last-child \.sib-fields'\)/);
  assert.doesNotMatch(source, /fieldsEl=wrap\.querySelector\('\.sib-fields'\)/);
});

test('canvas supports moving and resizing selected layers', () => {
  assert.match(source, /drag=\{mode:'move'/);
  assert.match(source, /drag=\{mode:'resize'/);
  assert.match(source, /item\.width=Math\.max\(12/);
  assert.match(source, /item\.height=Math\.max\(12/);
});

test('layer creation, deletion, ordering and template save controls are wired', () => {
  assert.match(source, /querySelectorAll\('\[data-add\]'\)/);
  assert.match(source, /querySelector\('\[data-delete\]'\)/);
  assert.match(source, /querySelector\('\[data-up\]'\)/);
  assert.match(source, /querySelector\('\[data-down\]'\)/);
  assert.match(source, /api\/config\/server-messages/);
});

test('canvas exposes and previews a saved public HTTPS background image URL', () => {
  assert.match(source, /data-canvas-field=\"backgroundImageUrl\"/);
  assert.match(source, /backgroundPreviewImage/);
  assert.match(source, /current\(\)\.backgroundImageUrl=value\.slice\(0,2048\)/);
});
