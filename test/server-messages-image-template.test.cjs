'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ServerMessagesService } = require('../src/features/server-messages/server-messages.service.cjs');

test('loads Dynamic Image Builder templates saved at guild level', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spidey-welcome-'));
  const configPath = path.join(dir, 'config.json');
  const template = { enabled: true, backgroundUrl: 'https://example.com/welcome.png' };
  fs.writeFileSync(configPath, JSON.stringify({ guilds: { 'guild-1': { welcomeImageTemplate: template } } }));
  try {
    const service = new ServerMessagesService(configPath);
    const config = await service.getConfig('guild-1');
    assert.deepEqual(config.welcomeImageTemplate, template);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loads Dynamic Image Builder templates saved in legacy server-messages settings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spidey-welcome-'));
  const configPath = path.join(dir, 'config.json');
  const template = { enabled: true, backgroundUrl: 'https://example.com/legacy.png' };
  fs.writeFileSync(configPath, JSON.stringify({ guilds: { 'guild-1': { 'server-messages': { welcomeImageTemplate: template } } } }));
  try {
    const service = new ServerMessagesService(configPath);
    const config = await service.getConfig('guild-1');
    assert.deepEqual(config.welcomeImageTemplate, template);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
