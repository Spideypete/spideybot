const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const indexSource = fs.readFileSync(path.join(root, 'index.cjs'), 'utf8');
const handlerSource = fs.readFileSync(path.join(root, 'src/features/spidey-suite/spidey-suite.handler.cjs'), 'utf8');
const { spideyCommands } = require('../src/features/spidey-suite/spidey-suite.commands.cjs');

const definitions = spideyCommands.map(command => command.toJSON());
const byName = new Map(definitions.map(command => [command.name, command]));

test('the requested command map is registered without the three excluded AI subcommands', () => {
  const required = [
    'ask','premium','welcome','goodbye','reactionrole','ban','kick','timeout','warn','cases','purge',
    'automod','auditlog','rank','levels','achievements','cc','invites','invite','ticket','emoji','poll',
    'embed','remind','reminders','birthday','birthdays','alerts','giveaway','balance','pay','work','shop',
    'play','pause','resume','skip','queue','shuffle','loop','volume','stop','blackjack','slots','lottery','tictactoe','trivia','command','system'
  ];
  for (const name of required) assert.ok(byName.has(name), 'missing /' + name);
  assert.equal(new Set(definitions.map(command => command.name)).size, definitions.length, 'duplicate top-level command names');
  assert.ok(!byName.has('ai'), '/ai should not be registered while AI subcommands are excluded');
  assert.ok(!byName.has('premium-ai'));
});

test('legacy slash routing waits for the integrated command router to finish', () => {
  assert.ok(indexSource.includes('const spideyInteractionDispatch = new WeakMap()'));
  assert.ok(indexSource.includes('const pendingDispatch = spideyInteractionDispatch.get(interaction)'));
  assert.ok(indexSource.includes('if (pendingDispatch && await pendingDispatch) return;'));
  assert.ok(indexSource.includes('finishSpideyDispatch(spideyDispatchHandled || interaction.replied || interaction.deferred)'));
});

test('every registered built-in slash command has an integrated or legacy route', () => {
  const hasRoute = (source, name) => [
    "commandRoot==='" + name + "'", "commandRoot === '" + name + "'",
    "n==='" + name + "'", "n === '" + name + "'",
    "commandName==='" + name + "'", "commandName === '" + name + "'",
    'commandName === "' + name + '"'
  ].some(fragment => source.includes(fragment));
  const missing = definitions.map(command => command.name).filter(name =>
    !hasRoute(handlerSource, name) && !hasRoute(indexSource, name)
  );
  assert.deepEqual(missing, [], 'commands without a handler route');
});
test('birthday slash commands are not intercepted by the legacy interaction router', () => {
  assert.ok(indexSource.includes('["birthday", "birthdays"].includes(interaction.commandName)'),
    'birthday commands must be left to the integrated Spidey Suite handler');
});

test('/ask remains available as a separate existing command', () => {
  const ask = byName.get('ask');
  assert.ok(ask);
  assert.equal(ask.options.length, 1);
  assert.equal(ask.options[0].name, 'question');
  assert.equal(ask.options[0].required, true);
});

test('all requested slash command definitions serialize within Discord command limits', () => {
  for (const command of definitions) {
    assert.ok(command.name.length <= 32, command.name + ' name exceeds Discord limit');
    assert.ok(command.description.length <= 100, command.name + ' description exceeds Discord limit');
    assert.ok((command.options || []).length <= 25, command.name + ' has too many top-level options');
  }
});

test('the existing /ask command is global while other built-ins stay guild-scoped', () => {
  assert.ok(indexSource.includes("const globalCommands = commands.filter(command => command.name === 'ask')"),
    'the existing /ask command must be included in global application commands');
  assert.ok(indexSource.includes("const guildCommands = commands.filter(command => command.name !== 'ask')"),
    'other built-in commands must remain guild-scoped to avoid duplicate entries');
  assert.ok(indexSource.includes('rest.put(Routes.applicationCommands(client.user.id), { body: globalCommands })'),
    'startup must publish /ask globally for Supports Commands badge eligibility');
  assert.ok(indexSource.includes('const merged = [...guildCommands, ...retainedCustom].slice(0, 100)'),
    'guild registration must preserve server-specific custom commands');
});
