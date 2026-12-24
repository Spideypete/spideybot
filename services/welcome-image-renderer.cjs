'use strict';

const axios = require('axios');
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const net = require('node:net');
const https = require('node:https');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const MAX_DIMENSION = 1920;
const MAX_LAYERS = 30;
const MAX_REMOTE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TEMPLATE = Object.freeze({
  enabled: true,
  width: 960,
  height: 540,
  background: '#171923',
  layers: [
    { id: 'accent-a', type: 'rect', x: 257, y: 257, width: 430, height: 430, radius: 48, fill: '#168acb', opacity: 0.9 },
    { id: 'accent-b', type: 'rect', x: 703, y: 297, width: 430, height: 430, radius: 48, fill: '#10b9bd', opacity: 0.9 },
    { id: 'card', type: 'rect', x: 480, y: 270, width: 736, height: 400, radius: 42, fill: '#22252c', opacity: 1 },
    { id: 'avatar', type: 'avatar', x: 480, y: 202, width: 140, height: 140, radius: 70, opacity: 1 },
    { id: 'heading', type: 'text', x: 480, y: 340, width: 700, height: 64, text: 'Welcome, {username}!', fontSize: 42, fontFamily: 'Arial', fontWeight: '700', color: '#ffffff', align: 'center', opacity: 1 },
    { id: 'subheading', type: 'text', x: 480, y: 398, width: 700, height: 38, text: 'to {server}', fontSize: 25, fontFamily: 'Arial', fontWeight: '500', color: '#e2e6f0', align: 'center', opacity: 1 },
    { id: 'count', type: 'text', x: 480, y: 438, width: 700, height: 24, text: 'MEMBER #{membercount}', fontSize: 16, fontFamily: 'Arial', fontWeight: '600', color: '#aeb7ca', align: 'center', opacity: 1 }
  ]
});

function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function safeColour(value, fallback) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    return normalized === '::' || normalized === '::1' || normalized.startsWith('fc') ||
      normalized.startsWith('fd') || normalized.startsWith('fe80:') || normalized.startsWith('::ffff:');
  }
  return true;
}
function createPinnedLookup(pinned) {
  return (_hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (options?.all) return callback(null, [{ address: pinned.address, family: pinned.family }]);
    return callback(null, pinned.address, pinned.family);
  };
}

async function fetchSafeImage(source) {
  const url = new URL(String(source || ''));
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) {
    throw new Error('Image URLs must be public HTTPS URLs.');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || net.isIP(host) && isPrivateAddress(host)) {
    throw new Error('Private or local image hosts are not allowed.');
  }
  const addresses = await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => isPrivateAddress(item.address))) {
    throw new Error('Image host resolves to a private or local address.');
  }
  const pinned = addresses[0];
  // Node's lookup callback contract changes when callers request { all: true }:
  // return an array of address records in that case, otherwise address + family.
  // Axios/Node may request all addresses internally; always honour that shape.
  const pinnedLookup = createPinnedLookup(pinned);
  const agent = new https.Agent({ lookup: pinnedLookup });
  const response = await axios.get(url.toString(), {
    responseType: 'arraybuffer',
    timeout: 7000,
    maxRedirects: 0,
    maxContentLength: MAX_REMOTE_BYTES,
    maxBodyLength: MAX_REMOTE_BYTES,
    httpsAgent: agent,
    validateStatus: status => status >= 200 && status < 300,
    headers: { Accept: 'image/png,image/jpeg,image/webp,image/gif' }
  });
  const mime = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)) {
    throw new Error('Only PNG, JPEG, WEBP and GIF image files are supported.');
  }
  const buffer = Buffer.from(response.data);
  if (!buffer.length || buffer.length > MAX_REMOTE_BYTES) throw new Error('Image file is too large.');
  return buffer;
}
function replaceTokens(value, member, guild, mode) {
  return String(value || '')
    .replace(/\{username\}/gi, member?.user?.username || '')
    .replace(/\{displayname\}/gi, member?.displayName || member?.user?.username || '')
    .replace(/\{user\}/gi, member?.user?.username || '')
    .replace(/\{server\}/gi, guild?.name || '')
    .replace(/\{membercount\}/gi, String(Number(guild?.memberCount || 0)))
    .replace(/\{userId\}/gi, member?.id || '')
    .replace(/\{boostCount\}/gi, String(guild?.premiumSubscriptionCount || 0))
    .replace(/\{[^}]+\}/g, '');
}
function normalizeTemplate(input) {
  const source = input && typeof input === 'object' ? input : {};
  const width = clamp(source.width, 320, MAX_DIMENSION, DEFAULT_TEMPLATE.width);
  const height = clamp(source.height, 180, MAX_DIMENSION, DEFAULT_TEMPLATE.height);
  const layers = Array.isArray(source.layers) ? source.layers.slice(0, MAX_LAYERS) : DEFAULT_TEMPLATE.layers;
  const allowed = new Set(['text', 'avatar', 'image', 'rect']);
  let imageLayers = 0;
  return {
    enabled: source.enabled !== false,
    width, height,
    background: safeColour(source.background, DEFAULT_TEMPLATE.background),
    backgroundImageUrl: typeof source.backgroundImageUrl === 'string' && /^https:\/\//i.test(source.backgroundImageUrl.trim()) ? source.backgroundImageUrl.trim().slice(0, 2048) : '',
    layers: layers.map((raw, index) => {
      const item = raw && typeof raw === 'object' ? raw : {};
      let type = allowed.has(item.type) ? item.type : 'text';
      if (type === 'image' && imageLayers++ >= 5) type = 'text';
      return {
        id: String(item.id || 'layer-' + index).slice(0, 64),
        type,
        x: clamp(item.x, 0, width, width / 2),
        y: clamp(item.y, 0, height, height / 2),
        width: clamp(item.width, 1, width, 240),
        height: clamp(item.height, 1, height, 60),
        radius: clamp(item.radius, 0, Math.min(width, height) / 2, 0),
        opacity: clamp(item.opacity, 0, 1, 1),
        fill: safeColour(item.fill, '#ffffff'),
        color: safeColour(item.color, '#ffffff'),
        text: String(item.text || '').slice(0, 500),
        fontSize: clamp(item.fontSize, 8, 160, 28),
        fontFamily: ['Arial', 'Verdana', 'Georgia', 'Trebuchet MS'].includes(item.fontFamily) ? item.fontFamily : 'Arial',
        fontWeight: ['400', '500', '600', '700', '800', '900'].includes(String(item.fontWeight)) ? String(item.fontWeight) : '700',
        align: ['left', 'center', 'right'].includes(item.align) ? item.align : 'center',
        imageUrl: type === 'image' ? String(item.imageUrl || '').slice(0, 2048) : '',
        imageFileId: type === 'image' && /^[a-f0-9-]{36}$/i.test(String(item.imageFileId || '')) ? String(item.imageFileId) : ''
      };
    })
  };
}
function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
function loadGuildUpload(guildId, fileId) {
  if (!/^[0-9]{5,25}$/.test(String(guildId || '')) || !/^[a-f0-9-]{36}$/i.test(String(fileId || ''))) return null;
  const configPath = process.env.SPIDEYBOT_CONFIG_PATH || path.join(process.cwd(), 'config.json');
  const filePath = path.join(path.dirname(configPath), 'welcome-image-uploads', String(guildId), String(fileId) + '.img');
  try { const stat = fs.statSync(filePath); if (!stat.isFile() || stat.size > MAX_REMOTE_BYTES) return null; return fs.readFileSync(filePath); }
  catch (_) { return null; }
}
function assertImageDimensions(image) {
  if (!image.width || !image.height || image.width > 4096 || image.height > 4096 || image.width * image.height > 16000000) {
    throw new Error('Image dimensions must be 4096 × 4096 pixels or smaller (16 megapixels maximum).');
  }
  return image;
}

async function validateImageBuffer(buffer) {
  assertImageDimensions(await loadImage(buffer));
  return true;
}

async function renderWelcomeImage(inputTemplate, member, guild, mode = 'welcome') {
  const template = normalizeTemplate(inputTemplate);
  const canvas = createCanvas(template.width, template.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = template.background;
  ctx.fillRect(0, 0, template.width, template.height);
  if (template.backgroundImageUrl) {
    const backgroundBuffer = await fetchSafeImage(template.backgroundImageUrl);
    const backgroundImage = assertImageDimensions(await loadImage(backgroundBuffer));
    const scale = Math.max(template.width / backgroundImage.width, template.height / backgroundImage.height);
    const drawWidth = backgroundImage.width * scale;
    const drawHeight = backgroundImage.height * scale;
    ctx.drawImage(backgroundImage, (template.width - drawWidth) / 2, (template.height - drawHeight) / 2, drawWidth, drawHeight);
  }
  const avatarUrl = member?.user?.displayAvatarURL?.({ extension: 'png', size: 256 });
  let avatar = null;
  if (avatarUrl && template.layers.some(layer => layer.type === 'avatar')) {
    const avatarBuffer = await fetchSafeImage(avatarUrl);
    avatar = assertImageDimensions(await loadImage(avatarBuffer));
  }
  for (const layer of template.layers) {
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    const x = layer.x - layer.width / 2;
    const y = layer.y - layer.height / 2;
    if (layer.type === 'rect') {
      roundedRect(ctx, x, y, layer.width, layer.height, layer.radius);
      ctx.fillStyle = layer.fill;
      ctx.fill();
    } else if (layer.type === 'avatar' && avatar) {
      ctx.beginPath();
      ctx.arc(layer.x, layer.y, Math.min(layer.width, layer.height) / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      const size = Math.min(layer.width, layer.height);
      ctx.drawImage(avatar, layer.x - size / 2, layer.y - size / 2, size, size);
    } else if (layer.type === 'image' && (layer.imageFileId || layer.imageUrl)) {
      const imageBuffer = layer.imageFileId ? loadGuildUpload(guild.id, layer.imageFileId) : await fetchSafeImage(layer.imageUrl);
      if (!imageBuffer) throw new Error('Uploaded image is missing or unavailable.');
      const image = assertImageDimensions(await loadImage(imageBuffer));
      ctx.drawImage(image, x, y, layer.width, layer.height);
    } else if (layer.type === 'text') {
      const text = replaceTokens(layer.text, member, guild, mode).trim();
      if (text) {
        // Keep configured text readable in the final PNG. The browser preview
        // and native renderer use different canvas implementations; avoid a
        // font string that some native builds silently reject.
        ctx.globalAlpha = Math.max(layer.opacity, 0.85);
        ctx.fillStyle = layer.color || '#ffffff';
        ctx.font = layer.fontWeight + ' ' + layer.fontSize + 'px ' + layer.fontFamily;
        ctx.textAlign = layer.align;
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = Math.max(2, Math.round(layer.fontSize * 0.12));
        ctx.shadowOffsetY = 1;
        const tx = layer.align === 'left' ? x : layer.align === 'right' ? x + layer.width : layer.x;
        const words = text.split(/\s+/);
        const lines = [];
        let line = '';
        for (const word of words) {
          const candidate = line ? line + ' ' + word : word;
          if (line && ctx.measureText(candidate).width > layer.width) {
            lines.push(line); line = word;
          } else line = candidate;
        }
        if (line) lines.push(line);
        const visibleLines = lines.slice(0, 4);
        const lineHeight = layer.fontSize * 1.2;
        visibleLines.forEach((entry, i) => ctx.fillText(entry, tx, layer.y + (i - (visibleLines.length - 1) / 2) * lineHeight, layer.width));
      }
    }
    ctx.restore();
  }
  return Buffer.from(await canvas.encode('png'));
}
module.exports = { DEFAULT_TEMPLATE, normalizeTemplate, renderWelcomeImage, fetchSafeImage, loadGuildUpload, validateImageBuffer, createPinnedLookup };
