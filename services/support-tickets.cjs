const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createSupportTicketStore({ filePath }) {
  if (!filePath) throw new Error('A persistent support ticket file path is required.');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  function readAll() {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('Support ticket store is not a valid array.');
    return parsed;
  }

  function writeAll(tickets) {
    const temp = filePath + '.tmp-' + process.pid;
    fs.writeFileSync(temp, JSON.stringify(tickets), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, filePath);
  }

  function publicTicket(ticket) {
    const { screenshot, ...safe } = ticket;
    return {
      ...safe,
      hasScreenshot: !!screenshot,
      latestMessage: ticket.messages?.[ticket.messages.length - 1] || null
    };
  }

  function list({ guildId, status } = {}) {
    let tickets = readAll();
    if (guildId) tickets = tickets.filter(ticket => ticket.guildId === String(guildId));
    if (status && status !== 'all') tickets = tickets.filter(ticket => ticket.status === status);
    return tickets.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).map(publicTicket);
  }

  function get(ticketId) {
    const ticket = readAll().find(item => item.id === String(ticketId));
    return ticket || null;
  }

  function create(input) {
    const tickets = readAll();
    const now = new Date().toISOString();
    const ticket = {
      id: crypto.randomUUID(),
      guildId: String(input.guildId),
      guildName: String(input.guildName || 'Discord server').slice(0, 100),
      createdBy: String(input.userId),
      createdByName: String(input.username || 'Discord user').slice(0, 80),
      title: String(input.title).trim().slice(0, 120),
      description: String(input.description).trim().slice(0, 5000),
      status: 'open',
      createdAt: now,
      updatedAt: now,
      messages: [{
        id: crypto.randomUUID(),
        authorType: 'user',
        authorId: String(input.userId),
        authorName: String(input.username || 'Discord user').slice(0, 80),
        body: String(input.description).trim().slice(0, 5000),
        createdAt: now
      }],
      screenshot: input.screenshot || null
    };
    tickets.push(ticket);
    writeAll(tickets);
    return publicTicket(ticket);
  }

  function reply(ticketId, input) {
    const tickets = readAll();
    const ticket = tickets.find(item => item.id === String(ticketId));
    if (!ticket) return null;
    const now = new Date().toISOString();
    ticket.messages = Array.isArray(ticket.messages) ? ticket.messages : [];
    ticket.messages.push({
      id: crypto.randomUUID(),
      authorType: input.authorType,
      authorId: String(input.authorId || ''),
      authorName: String(input.authorName || (input.authorType === 'spidey' ? 'Spidey' : 'Discord user')).slice(0, 80),
      body: String(input.body).trim().slice(0, 5000),
      createdAt: now
    });
    ticket.updatedAt = now;
    if (input.authorType === 'user' && ticket.status === 'closed') ticket.status = 'open';
    if (input.authorType === 'spidey' && ticket.status === 'open') ticket.status = 'in_progress';
    writeAll(tickets);
    return publicTicket(ticket);
  }

  function setStatus(ticketId, status) {
    const tickets = readAll();
    const ticket = tickets.find(item => item.id === String(ticketId));
    if (!ticket) return null;
    ticket.status = status;
    ticket.updatedAt = new Date().toISOString();
    writeAll(tickets);
    return publicTicket(ticket);
  }

  function screenshot(ticketId) {
    const ticket = get(ticketId);
    return ticket?.screenshot || null;
  }

  return { list, get, create, reply, setStatus, screenshot };
}

module.exports = { createSupportTicketStore };
