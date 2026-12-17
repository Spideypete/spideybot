'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { syncLiveRoles } = require('../src/features/social-notifications/social-notifications.handler.cjs');

function fixture(initiallyHasRole = false) {
  const calls = [];
  const role = { id: 'role-1', name: 'Twitch Live', editable: true };
  const cache = new Map(initiallyHasRole ? [[role.id, role]] : []);
  const member = {
    roles: {
      cache: { has: id => cache.has(id) },
      add: async value => { calls.push(['add', value.id]); cache.set(value.id, value); },
      remove: async value => { calls.push(['remove', value.id]); cache.delete(value.id); }
    }
  };
  const guild = {
    members: { fetch: async id => id === 'member-1' ? member : null },
    roles: { cache: new Map([[role.id, role]]), fetch: async id => id === role.id ? role : null }
  };
  return { guild, calls };
}

for (const platform of ['twitch', 'kick', 'youtube', 'tiktok', 'rumble']) {
  test(`assigns configured Live roles for ${platform} notifications`, async () => {
    const { guild, calls } = fixture();
    await syncLiveRoles(guild, { memberId: 'member-1', liveRoleIds: ['role-1'], platform }, true);
    assert.deepEqual(calls, [['add', 'role-1']]);
  });
}

test('removes each configured Live role when a stream ends', async () => {
  const { guild, calls } = fixture(true);
  await syncLiveRoles(guild, { memberId: 'member-1', liveRoleIds: ['role-1'], assignedLiveRoleIds: ['role-1'], platform: 'twitch' }, false);
  assert.deepEqual(calls, [['remove', 'role-1']]);
});


test('does not remove a role that was not assigned by the bot', async () => {
  const { guild, calls } = fixture(true);
  await syncLiveRoles(guild, { memberId: 'member-1', liveRoleIds: ['role-1'], assignedLiveRoleIds: [], platform: 'twitch' }, false);
  assert.deepEqual(calls, []);
});

test('does not duplicate an already assigned Live role on repeat live checks', async () => {
  const { guild, calls } = fixture(true);
  await syncLiveRoles(guild, { memberId: 'member-1', liveRoleIds: ['role-1'], platform: 'twitch' }, true);
  assert.deepEqual(calls, []);
});

test('Social platform pages include Discord member search and multi-role selection', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard-app.js'), 'utf8');
  assert.match(source, /socialMemberSearch/);
  assert.match(source, /socialMemberSelect/);
  assert.match(source, /socialLiveRoles/);
  assert.match(source, /memberId,liveRoleIds/);
});

test('social API validates member selection and role hierarchy', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'social-notifications', 'social-notifications.routes.cjs'), 'utf8');
  assert.match(source, /guild\.members\.search/);
  assert.match(source, /role\.editable/);
  assert.doesNotMatch(source, /member\.manageable/);
  assert.match(source, /ManageRoles/);
});
