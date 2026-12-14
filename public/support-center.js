const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const formatDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleString();
};
const statusLabel = value => ({open:'Open',in_progress:'In progress',closed:'Closed'}[value] || 'Open');

async function imageAsDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Choose an image smaller than 12 MB.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78));
  if (!blob) throw new Error('Could not process this screenshot.');
  if (blob.size > 550 * 1024) {
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(1, Math.round(canvas.width * 0.75));
    smaller.height = Math.max(1, Math.round(canvas.height * 0.75));
    smaller.getContext('2d').drawImage(canvas, 0, 0, smaller.width, smaller.height);
    blob = await new Promise(resolve => smaller.toBlob(resolve, 'image/jpeg', 0.62));
  }
  if (!blob || blob.size > 550 * 1024) throw new Error('Screenshot is too large. Please crop it and try again.');
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the screenshot.'));
    reader.readAsDataURL(blob);
  });
}

export async function renderSupportCenter({ id, api, body, overview, workspace, title, description }) {
  overview.hidden = true;
  workspace.hidden = false;
  title.textContent = 'Support';
  description.textContent = 'Contact the SPIDEY BOT team directly. Your ticket and replies stay in your dashboard.';
  if (!document.getElementById('spidey-support-center-styles')) {
    const style = document.createElement('style');
    style.id = 'spidey-support-center-styles';
    style.textContent = `
      .sp-support-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(280px,.9fr);gap:16px;align-items:start}
      .sp-support-panel{background:var(--surface);border:1px solid var(--border);border-radius:13px;padding:18px;box-shadow:var(--shadow)}
      .sp-support-panel h3{font-size:15px;margin:0 0 6px}.sp-support-muted{color:var(--muted);font-size:12px}
      .sp-support-field{display:flex;flex-direction:column;gap:7px;margin-top:14px}.sp-support-field label{font-size:12px;font-weight:750}
      .sp-support-field input,.sp-support-field textarea{width:100%;padding:11px 12px;border:1px solid var(--border);border-radius:9px;background:var(--surface2);color:var(--text);font:inherit;outline:none}
      .sp-support-field textarea{min-height:150px;resize:vertical}.sp-support-field input:focus,.sp-support-field textarea:focus{border-color:var(--purple)}
      .sp-support-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px}
      .sp-support-submit,.sp-support-back{border:0;border-radius:9px;padding:10px 15px;background:var(--purple);color:#fff;font-weight:800;cursor:pointer}
      .sp-support-submit:disabled{opacity:.55;cursor:wait}.sp-support-list{display:flex;flex-direction:column;gap:9px;margin-top:14px}
      .sp-support-ticket{width:100%;text-align:left;border:1px solid var(--border);border-radius:10px;background:var(--surface2);padding:12px;color:var(--text);cursor:pointer}
      .sp-support-ticket:hover{border-color:var(--purple)}.sp-support-ticket strong{display:block;font-size:13px}.sp-support-ticket small{display:block;color:var(--muted);font-size:11px;margin-top:4px}
      .sp-support-status{display:inline-flex;border-radius:999px;padding:3px 8px;font-size:10px;font-weight:800;background:var(--accent-soft);color:var(--purple)}
      .sp-support-thread{display:flex;flex-direction:column;gap:10px;margin:16px 0}.sp-support-message{border:1px solid var(--border);border-radius:11px;padding:12px;background:var(--surface2)}
      .sp-support-message.is-spidey{border-color:rgba(35,127,136,.45);background:var(--petrol-soft)}
      .sp-support-message-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:11px;font-weight:800;margin-bottom:7px}
      .sp-support-message-body{font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.sp-support-screenshot{max-width:100%;max-height:420px;border-radius:10px;border:1px solid var(--border);margin-top:12px}
      .sp-support-note{font-size:11px;color:var(--muted);margin-top:8px}.sp-support-error{color:#d34d65;font-size:12px;margin-top:10px}
      @media(max-width:850px){.sp-support-grid{grid-template-columns:1fr}}
    `;
    document.head.appendChild(style);
  }

  async function loadTickets() {
    const data = await api('/api/support/tickets?guildId=' + encodeURIComponent(id));
    return Array.isArray(data.tickets) ? data.tickets : [];
  }

  function renderList(tickets) {
    body.innerHTML = `
      <div class="sp-support-grid">
        <section class="sp-support-panel">
          <h3>Make a ticket</h3>
          <p class="sp-support-muted">Tell us what is going wrong. You can attach a screenshot if it helps explain the issue.</p>
          <form id="spSupportForm">
            <div class="sp-support-field"><label for="spSupportTitle">Issue title</label><input id="spSupportTitle" maxlength="120" minlength="4" required placeholder="e.g. Welcome messages are not sending"></div>
            <div class="sp-support-field"><label for="spSupportDescription">Describe the issue</label><textarea id="spSupportDescription" maxlength="5000" minlength="10" required placeholder="What happened? What did you expect to happen? Include any error message you saw."></textarea></div>
            <div class="sp-support-field"><label for="spSupportScreenshot">Screenshot (optional)</label><input id="spSupportScreenshot" type="file" accept="image/png,image/jpeg,image/webp"><span class="sp-support-note">PNG, JPG or WebP. The image is resized before upload.</span></div>
            <div class="sp-support-actions"><button class="sp-support-submit" id="spSupportSend" type="submit">Send ticket</button><span class="sp-support-muted">Replies will appear here.</span></div>
            <div id="spSupportFormStatus" class="sp-support-error" role="status"></div>
          </form>
        </section>
        <section class="sp-support-panel">
          <h3>Your support tickets</h3>
          <p class="sp-support-muted">Tickets opened for this Discord server.</p>
          <div class="sp-support-list" id="spSupportTicketList"></div>
        </section>
      </div>`;
    const list = body.querySelector('#spSupportTicketList');
    if (!tickets.length) list.innerHTML = '<p class="sp-support-muted">No tickets yet. If you need help, create one here.</p>';
    else list.innerHTML = tickets.map(ticket => `
      <button class="sp-support-ticket" type="button" data-ticket-id="${escapeHtml(ticket.id)}">
        <strong>${escapeHtml(ticket.title)}</strong>
        <small><span class="sp-support-status">${statusLabel(ticket.status)}</span> · ${formatDate(ticket.createdAt)} · ${Number(ticket.messages?.length || 1)} message(s)</small>
      </button>`).join('');
    list.querySelectorAll('[data-ticket-id]').forEach(button => button.addEventListener('click', () => openTicket(button.dataset.ticketId)));
    body.querySelector('#spSupportForm').addEventListener('submit', async event => {
      event.preventDefault();
      const submit = body.querySelector('#spSupportSend');
      const status = body.querySelector('#spSupportFormStatus');
      submit.disabled = true;
      submit.textContent = 'Sending…';
      status.textContent = '';
      try {
        const file = body.querySelector('#spSupportScreenshot').files?.[0];
        const screenshotDataUrl = file ? await imageAsDataUrl(file) : null;
        const result = await api('/api/support/tickets', {
          method: 'POST',
          body: JSON.stringify({
            guildId: id,
            title: body.querySelector('#spSupportTitle').value.trim(),
            description: body.querySelector('#spSupportDescription').value.trim(),
            screenshotDataUrl
          })
        });
        await openTicket(result.ticket.id);
      } catch (error) {
        status.textContent = error.message || 'Could not send the ticket.';
        submit.disabled = false;
        submit.textContent = 'Send ticket';
      }
    });
  }

  async function openTicket(ticketId) {
    body.innerHTML = '<div class="sp-support-panel"><p class="sp-support-muted">Loading ticket…</p></div>';
    try {
      const data = await api('/api/support/tickets/' + encodeURIComponent(ticketId));
      const ticket = data.ticket;
      const messages = Array.isArray(ticket.messages) ? ticket.messages : [];
      body.innerHTML = `
        <section class="sp-support-panel">
          <div class="sp-support-actions" style="justify-content:space-between;margin-top:0">
            <button type="button" class="sp-support-back" id="spSupportBack">← All support tickets</button>
            <span class="sp-support-status">${statusLabel(ticket.status)}</span>
          </div>
          <h3 style="margin-top:18px">${escapeHtml(ticket.title)}</h3>
          <p class="sp-support-muted">Ticket #${escapeHtml(ticket.id.slice(0,8))} · Opened ${formatDate(ticket.createdAt)} · ${escapeHtml(ticket.guildName)}</p>
          <div class="sp-support-thread">${messages.map(message => `
            <article class="sp-support-message ${message.authorType === 'spidey' ? 'is-spidey' : ''}">
              <div class="sp-support-message-head"><span>${message.authorType === 'spidey' ? 'SPIDEY' : escapeHtml(message.authorName)}</span><span>${formatDate(message.createdAt)}</span></div>
              <div class="sp-support-message-body">${escapeHtml(message.body)}</div>
            </article>`).join('')}</div>
          ${ticket.hasScreenshot ? '<div><div class="sp-support-muted">Attached screenshot</div><img class="sp-support-screenshot" src="/api/support/tickets/' + encodeURIComponent(ticket.id) + '/screenshot" alt="Ticket screenshot"></div>' : ''}
          ${ticket.status === 'closed' ? '<p class="sp-support-muted">This ticket is closed. Send a new ticket if you need further help.</p>' : `
            <form id="spSupportReplyForm">
              <div class="sp-support-field"><label for="spSupportReply">Reply to Spidey</label><textarea id="spSupportReply" maxlength="5000" required placeholder="Add more details or answer a question…"></textarea></div>
              <div class="sp-support-actions"><button class="sp-support-submit" id="spSupportReplySend" type="submit">Send reply</button></div>
              <div id="spSupportReplyStatus" class="sp-support-error" role="status"></div>
            </form>`}
        </section>`;
      body.querySelector('#spSupportBack').addEventListener('click', refreshList);
      body.querySelector('#spSupportReplyForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        const button = body.querySelector('#spSupportReplySend');
        const status = body.querySelector('#spSupportReplyStatus');
        button.disabled = true;
        button.textContent = 'Sending…';
        try {
          await api('/api/support/tickets/' + encodeURIComponent(ticket.id) + '/replies', {
            method: 'POST',
            body: JSON.stringify({ message: body.querySelector('#spSupportReply').value.trim() })
          });
          await openTicket(ticket.id);
        } catch (error) {
          status.textContent = error.message || 'Could not send your reply.';
          button.disabled = false;
          button.textContent = 'Send reply';
        }
      });
    } catch (error) {
      body.innerHTML = '<div class="sp-support-panel"><p class="sp-support-error">' + escapeHtml(error.message || 'Could not load this ticket.') + '</p><button type="button" class="sp-support-back" id="spSupportBack">Back to tickets</button></div>';
      body.querySelector('#spSupportBack').addEventListener('click', refreshList);
    }
  }

  async function refreshList() {
    body.innerHTML = '<div class="sp-support-panel"><p class="sp-support-muted">Loading support tickets…</p></div>';
    try { renderList(await loadTickets()); }
    catch (error) { body.innerHTML = '<div class="sp-support-panel"><p class="sp-support-error">' + escapeHtml(error.message || 'Could not load support tickets.') + '</p></div>'; }
  }

  await refreshList();
}
