const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSupportTicketStore } = require('../services/support-tickets.cjs');

test('support tickets persist, keep screenshots private, and track replies/status', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spidey-support-'));
  const filePath = path.join(directory, 'tickets.json');
  try {
    const store = createSupportTicketStore({ filePath });
    const created = store.create({
      guildId: '123456789012345678',
      guildName: 'Example server',
      userId: '234567890123456789',
      username: 'ServerAdmin',
      title: 'Dashboard issue',
      description: 'The welcome panel does not save.',
      screenshot: { mimeType: 'image/jpeg', base64: 'ZmFrZQ==' }
    });

    assert.equal(created.status, 'open');
    assert.equal(created.hasScreenshot, true);
    assert.equal('screenshot' in created, false);
    assert.equal(store.list({ guildId: '123456789012345678' }).length, 1);
    assert.equal(store.list({ guildId: '999999999999999999' }).length, 0);

    const replied = store.reply(created.id, {
      authorType: 'spidey',
      authorId: 'owner',
      authorName: 'Spidey',
      body: 'I am looking into this.'
    });
    assert.equal(replied.messages.length, 2);
    assert.equal(replied.messages[1].authorName, 'Spidey');
    assert.equal(replied.status, 'in_progress');

    const closed = store.setStatus(created.id, 'closed');
    assert.equal(closed.status, 'closed');
    assert.equal(store.screenshot(created.id).mimeType, 'image/jpeg');

    const reloaded = createSupportTicketStore({ filePath });
    assert.equal(reloaded.get(created.id).messages.length, 2);
    assert.equal(reloaded.list({ status: 'closed' }).length, 1);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
