'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

test('Discord client does not request the privileged Message Content intent', () => {
  const index = read('index.cjs');
  assert.doesNotMatch(index, /GatewayIntentBits\\.MessageContent/);
});

test('legacy DM text verification falls back to the interactive image challenge', () => {
  const index = read('index.cjs');
  assert.match(index, /configuredVerificationMethod === 'dm_text' \\? 'dm_image' : configuredVerificationMethod/);
  assert.doesNotMatch(index, /item\\.method === 'dm_text'/);
  assert.doesNotMatch(index, /String\\(message\\.content/);
});

test('ordinary level XP does not inspect message text', () => {
  const levels = read('src/features/levels/levels.handler.cjs');
  assert.doesNotMatch(levels, /message\\.content/);
  assert.match(levels, /levelsService\\.addXp\\(guildId, userId, xpGain\\)/);
});

test('text-based Server Guard checks are gated when content is unavailable', () => {
  const guard = read('src/features/server-guard/server-guard.handler.cjs');
  assert.match(guard, /if \\(typeof message\\.content === 'string' && message\\.content\\.length > 0\\)/);
});

test('custom response commands are handled through slash commands, not message prefixes', () => {
  const handler = read('src/features/custom-commands/custom-commands.handler.cjs');
  assert.match(handler, /if \\(!message\\.content\\) return;/);
  const runtime = read('src/features/custom-commands/custom-slash-runtime.cjs');
  assert.match(runtime, /async function handleCustomSlashCommand\\(interaction\\)/);
});
