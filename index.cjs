// index.cjs - SPIDEY BOT - Multi-Server Configurable Discord Bot

const {
  Client,
  GatewayIntentBits,
  ActivityType,
  Partials,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  ChannelType,
  SlashCommandBuilder,
  REST,
  Routes
} = require("discord.js");
const { spideyCommands } = require("./src/features/spidey-suite/spidey-suite.commands.cjs");
const { Player } = require("discord-player");
const { DefaultExtractors } = require("@discord-player/extractor");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const serverStatistics = require("./services/server-statistics.cjs");
const serverStatChannels = require("./services/server-stat-channels.cjs");
const socialStatistics = require("./services/social-statistics.cjs");
const statisticsCategory = require("./services/statistics-category.cjs");
const automationRuntime = require("./src/features/automation/automation.service.cjs");
require("dotenv").config();
console.log("[DEBUG] Dotenv loaded, env vars:");
console.log("[DEBUG] TOKEN:", process.env.TOKEN ? "set" : "NOT SET");
console.log("[DEBUG] CLIENT_ID:", process.env.CLIENT_ID ? "set" : "NOT SET");
console.log("[DEBUG] CLIENT_SECRET:", process.env.CLIENT_SECRET ? "set" : "NOT SET");
console.log("[DEBUG] OPENAI_API_KEY:", process.env.OPENAI_API_KEY ? "set" : "NOT SET");

// Validate required environment variables (do not log secrets)
const requiredEnvVars = ["TOKEN", "CLIENT_ID", "CLIENT_SECRET"];
const missingEnvVars = requiredEnvVars.filter(k => !process.env[k]);
if (missingEnvVars.length) {
  console.warn(`⚠️ Missing required environment variables: ${missingEnvVars.join(", ")}`);
}

const express = require("express");
const helmet = require('helmet');
const session = require("express-session");
const { createSqliteSessionStore } = require("./services/sqlite-session-store.cjs");
const { createSupportTicketStore } = require("./services/support-tickets.cjs");
const marketplaceStore = require("./services/marketplace.cjs");
const referralStore = require("./services/referrals.cjs");
const axios = require("axios");
const {
  RateLimiter,
  SecurityValidator,
  securityHeadersMiddleware,
  WebhookSignatureVerifier,
  SecurityAuditLogger,
  AntiSpamEngine,
  JoinGateSystem,
  BackupSystem
} = require("./security");

// ============== MODULAR FEATURE IMPORTS ==============
const { createFeaturesRouter } = require("./src/routes/features.js");

// Feature services and handlers
const { execute: handleSpideyInteraction, handlePrefix: handleSpideyPrefix, registerSpideyHandlers } = require("./src/features/spidey-suite/spidey-suite.handler.cjs");
const customSlashRuntime = require("./src/features/custom-commands/custom-slash-runtime.cjs");
const subscriptionManager = require("./services/subscription.manager.js");

// Integrated server command suite: slash + prefix commands, AutoMod, XP, economy and admin tools.


// ============== SINGLE INSTANCE LOCK (prevents duplicate welcome/join handlers) ==============
const INSTANCE_LOCK_FILE = path.join(__dirname, ".bot.instance.lock");

function createLockData() {
  return {
    pid: process.pid,
    app: "spideybot",
    entry: path.basename(process.argv[1] || "index.cjs"),
    startedAt: new Date().toISOString()
  };
}

function readLock() {
  try {
    const raw = fs.readFileSync(INSTANCE_LOCK_FILE, "utf8").trim();
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    return data;
  } catch (e) {
    return null;
  }
}

function isSpideyBotProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const procPath = path.join('/proc', String(pid));

  try {
    const stat = fs.readFileSync(path.join(procPath, 'stat'), 'utf8');
    if (stat.includes(' (defunct)')) return false;
  } catch (e) {
    return false;
  }

  try {
    const cmdlinePath = path.join(procPath, 'cmdline');
    if (!fs.existsSync(cmdlinePath)) return false;
    const cmdline = fs.readFileSync(cmdlinePath, 'utf8');
    const args = cmdline.split('\0').filter(Boolean);
    if (args.length < 2) return false;

    const exe = args[0];
    if (!exe.endsWith('node') && !exe.endsWith('node.exe')) return false;

    const ourEntry = path.resolve(__dirname, 'index.cjs');
    const ourEntryAlt = path.resolve(__dirname, 'index.js');

    const hasExactEntry = args.some(arg => {
      try {
        const abs = path.isAbsolute(arg) ? arg : path.resolve(process.cwd(), arg);
        return abs === ourEntry || abs === ourEntryAlt;
      } catch (e) {
        return false;
      }
    });

    if (hasExactEntry) return true;

    const ourBasename = path.basename(ourEntry);
    const ourAltBasename = path.basename(ourEntryAlt);
    const hasBasenameMatch = args.some(arg => {
      const base = path.basename(arg);
      return base === ourBasename || base === ourAltBasename;
    });

    if (!hasBasenameMatch) return false;

    try {
      const cwd = fs.readlinkSync(path.join(procPath, 'cwd'));
      return cwd === process.cwd();
    } catch (e) {
      return false;
    }
  } catch (e) {
    return false;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return false;
  }
}

function validateLock(lock) {
  if (!lock || typeof lock !== "object") return false;
  if (lock.app !== "spideybot") return false;
  if (!Number.isInteger(lock.pid) || lock.pid <= 0) return false;
  if (!lock.entry || !lock.startedAt) return false;

  if (!isProcessAlive(lock.pid)) return false;
  if (!isSpideyBotProcess(lock.pid)) return false;

  return true;
}

function acquireSingleInstanceLock() {
  // Validate the existing lock before touching it. Never delete a live lock
  // before checking it, otherwise two bot processes can start simultaneously.
  const existingLock = readLock();
  if (existingLock && validateLock(existingLock)) {
    console.error(`❌ Another Spidey Bot instance is already running (PID ${existingLock.pid}). Exiting to prevent duplicate welcome messages.`);
    process.exit(1);
  }

  if (existingLock) {
    console.warn(`⚠️ Stale or invalid lock file found (PID ${existingLock.pid} is not a valid Spidey Bot process). Removing stale lock.`);
  }

  if (fs.existsSync(INSTANCE_LOCK_FILE)) {
    try { fs.unlinkSync(INSTANCE_LOCK_FILE); } catch (e) { /* ignore */ }
  }

  const lockData = createLockData();
  let lockCreated = false;

  try {
    const fd = fs.openSync(INSTANCE_LOCK_FILE, 'wx');
    fs.writeFileSync(fd, JSON.stringify(lockData, null, 2));
    fs.closeSync(fd);
    lockCreated = true;
  } catch (e) {
    if (e.code === 'EEXIST') {
      lockCreated = false;
    } else if (e.code === 'ENOSYS' || e.code === 'EINVAL') {
      lockCreated = !fs.existsSync(INSTANCE_LOCK_FILE);
      if (lockCreated) {
        try {
          fs.writeFileSync(INSTANCE_LOCK_FILE, JSON.stringify(lockData, null, 2));
        } catch (e2) {
          console.error("❌ Could not acquire instance lock:", e2.message);
          process.exit(1);
        }
      }
    } else {
      console.error("❌ Could not acquire instance lock:", e.message);
      process.exit(1);
    }
  }

  if (!lockCreated) {
    const newLock = readLock();
    if (newLock && validateLock(newLock)) {
      console.error(`❌ Another Spidey Bot instance is already running (PID ${newLock.pid}). Exiting to prevent duplicate welcome messages.`);
      process.exit(1);
    }
    console.warn(`⚠️ Stale or invalid lock file found. Removing stale lock.`);
    try { fs.unlinkSync(INSTANCE_LOCK_FILE); } catch (e) { /* ignore */ }
    try {
      const fd = fs.openSync(INSTANCE_LOCK_FILE, 'wx');
      fs.writeFileSync(fd, JSON.stringify(lockData, null, 2));
      fs.closeSync(fd);
      lockCreated = true;
    } catch (e) {
      console.error("❌ Could not acquire instance lock:", e.message);
      process.exit(1);
    }
  }

  const releaseLock = () => {
    try {
      const currentLock = readLock();
      if (currentLock && currentLock.pid === process.pid) {
        fs.unlinkSync(INSTANCE_LOCK_FILE);
      }
    } catch (e) { /* ignore */ }
  };
  process.on("exit", releaseLock);
  process.on("SIGINT", () => { releaseLock(); process.exit(0); });
  process.on("SIGTERM", () => { releaseLock(); process.exit(0); });
  process.on("uncaughtException", (err) => {
    console.error("❌ Uncaught exception:", err);
    releaseLock();
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("❌ Unhandled rejection:", reason);
    releaseLock();
    process.exit(1);
  });
  console.log(`🔒 Instance lock acquired (PID ${process.pid})`);
}

acquireSingleInstanceLock();

const recentWelcomeSends = new Map();
const WELCOME_DEDUPE_MS = 60 * 1000;

function getWelcomeSettings(guildConfig) {
  const serverMessages = guildConfig.serverMessages || {};
  const tabMessages = guildConfig["server-messages"] || {};
  const enableWelcome =
    serverMessages.enableWelcome ??
    tabMessages.welcomeEnabled ??
    tabMessages.enableWelcome ??
    guildConfig.welcomeEnabled;
  const welcomeChannelId =
    serverMessages.welcomeChannel ||
    tabMessages.welcomeChannel ||
    guildConfig.welcomeChannelId ||
    guildConfig.welcomeChannel ||
    null;
  const welcomeMessage =
    serverMessages.welcomeMessage ||
    tabMessages.welcomeMessage ||
    guildConfig.welcomeMessage ||
    "Welcome to our server! 🎉";
  return { enableWelcome, welcomeChannelId, welcomeMessage };
}

// ============== SETUP EXPRESS APP ==============
const distDir = path.join(__dirname, 'dist');
const publicDir = path.join(__dirname, 'public');
const app = express();

// ============== DEPLOYMENT FINGERPRINT ==============
function getGitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: __dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return process.env.GIT_COMMIT || "unknown";
  }
}
const SPIDEY_BUILD_COMMIT = getGitCommit();
// MAIN DASHBOARD SOURCE OF TRUTH:
// The production dashboard is served directly from public/dashboard.html.
// dist/dashboard.html is only a build artifact and must never decide what the
// authenticated dashboard renders.
const DASHBOARD_FILE = path.join(publicDir, "dashboard.html");
let DASHBOARD_SHA256 = "missing";
try {
  DASHBOARD_SHA256 = crypto.createHash("sha256").update(fs.readFileSync(DASHBOARD_FILE)).digest("hex");
} catch {}
const DASHBOARD_VERSION = DASHBOARD_SHA256 !== "missing"
  ? DASHBOARD_SHA256.slice(0, 16)
  : "dev";
console.log("[BUILD] Git commit:", SPIDEY_BUILD_COMMIT);
console.log("[BUILD] dashboard.html SHA256:", DASHBOARD_SHA256);

// DEBUG - Test endpoint at VERY TOP
app.get('/api/test', (req, res) => {
  console.log("✅ /api/test HIT - TOP ROUTE");
  res.json({
    status: 'ok',
    time: Date.now(),
    pid: process.pid,
    botLoggedIn,
    guildMemberAddListeners: client.listenerCount("guildMemberAdd")
  });
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
const sessionDatabasePath = process.env.SESSION_DB_PATH
  || (process.env.NODE_ENV === 'production' ? null : path.join(__dirname, '.local', 'sessions.sqlite'));
if (!sessionDatabasePath) {
  throw new Error('SESSION_DB_PATH must point to a persistent database file on the production volume (for example /data/sessions.sqlite)');
}
const persistentSessionStore = createSqliteSessionStore({ session, databasePath: sessionDatabasePath });

app.use(session({
  store: persistentSessionStore,
  secret: process.env.SESSION_SECRET || (() => {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SESSION_SECRET must be set in production');
    }
    return 'spidey-bot-local-dev-secret';
  })(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  }
}));

// DASHBOARD AUTH BYPASS FOR THE DEDICATED RAILWAY TESTING HOST ONLY.
// The public testing URL is intentionally unauthenticated while the dashboard is being built.
// Production/main keeps the normal Discord OAuth flow. Keep the hostname exact and never
// enable this on a custom domain or the production service.
const SPIDEY_TESTING_HOST = 'spidey-bot-testing-testing.up.railway.app';
function isSpideyTestingHost(_req) {
  // Release-candidate safety: testing-host bypasses are disabled for production release.
  return false;
}
function isTestingOwnerSession(_req) {
  // Synthetic testing-owner identities must never authorize release builds.
  return false;
}
function applyTestingDashboardSession(_req) {
  // No synthetic authentication is applied in the production release candidate.
}
app.use((req, res, next) => {
  applyTestingDashboardSession(req);

  if (isSpideyTestingHost(req) && (req.path === '/login' || req.path.startsWith('/auth/discord'))) {
    const guildId = req.session?.guilds?.[0]?.id;
    return res.redirect(guildId ? `/dashboard.html?guildId=${encodeURIComponent(guildId)}` : '/dashboard/select');
  }

  // Preserve the existing local-only synthetic context for local UI development.
  const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(String(req.hostname || '').toLowerCase());
  const devBypassEnabled = process.env.NODE_ENV !== 'production'
    && process.env.SPIDEY_DASHBOARD_DEV_AUTH_BYPASS === 'true'
    && isLocalHost;
  if (devBypassEnabled && req.session) {
    req.session.authenticated = true;
    req.session.user = req.session.user || {
      id: 'local-dev-user',
      username: 'Local Developer',
      global_name: 'Local Developer',
      avatar: null
    };
    req.session.guilds = [{
      id: '000000000000000001',
      name: 'SPIDEY BOT UI Development Server',
      icon: null,
      owner: true,
      permissions: '8'
    }];
    req.session.selectedGuildId = req.session.selectedGuildId || '000000000000000001';
  }
  next();
});

// Inject version timestamp and cache-busting to ALL HTML pages
app.use((req, res, next) => {
    const isApi = req.path.startsWith('/api/');
    const isHtml = req.path.endsWith('.html') || req.path === '/' || req.path === '/commands' || req.path === '/security' || req.path === '/dashboard' || !req.path.includes('.');
    
    if (!isApi) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    
    // Add cache-control headers and a lightweight version cookie for cache-busting
    const timestamp = Date.now();
    res.cookie('v', timestamp, { maxAge: 3600000, httpOnly: false });

    if (isHtml) {
      const originalSend = res.send;
      res.send = function (body) {
        if (typeof body === 'string' && /<\/head>/i.test(body)) {
          // Always use the SPIDEY BOT logo as the browser-tab icon.
          body = body.replace(/<link\b[^>]*\brel=["'](?:shortcut\s+)?icon["'][^>]*>\s*/ig, '');
          const favicon = '<link rel="icon" type="image/png" href="/spideybot-logo.png?v=3"><link rel="shortcut icon" type="image/png" href="/spideybot-logo.png?v=3">';
          body = body.replace(/<\/head>/i, `${favicon}
    <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">
    <meta http-equiv="Pragma" content="no-cache">
    <meta http-equiv="Expires" content="0">
    <meta name="version-timestamp" content="${timestamp}">
    <script>window.PAGE_VERSION = "${timestamp}";</script>
    </head>`);
        }
        return originalSend.call(this, body);
      };
    }
    next();
});

 
// Ensure the shared favicon is added to HTML returned by explicit sendFile routes too.
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('png').sendFile(path.join(publicDir, 'spideybot-logo.png'));
});
app.use((req, res, next) => {
  const originalSendFile = res.sendFile.bind(res);
  res.sendFile = function(filePath, options, callback) {
    if (typeof filePath === 'string' && /\.html?$/i.test(filePath)) {
      fs.readFile(filePath, 'utf8', (error, html) => {
        if (error) {
          if (typeof options === 'function') return options(error);
          if (typeof callback === 'function') return callback(error);
          return next(error);
        }
        if (options && typeof options === 'object' && options.headers) res.set(options.headers);
        res.type('html').send(html);
        if (typeof options === 'function') options();
        else if (typeof callback === 'function') callback();
      });
      return this;
    }
    return originalSendFile(filePath, options, callback);
  };
  next();
});

app.set('trust proxy', true);

// Social-preview crawlers must be able to fetch the canonical homepage and its preview image.
// Serve these two public assets before the application rate limiter so shared crawler IPs
// cannot receive a 429 due to unrelated traffic. No alternate HTML is generated here.
app.use((req, res, next) => {
  const userAgent = String(req.get('user-agent') || '');
  const isPreviewCrawler = /discordbot|discord-link-embed|twitterbot|facebookexternalhit|slackbot|telegrambot|whatsapp|linkedinbot|embedly|quora link preview|pinterest/i.test(userAgent);
  if (!isPreviewCrawler || req.method !== 'GET') return next();

  if (req.path === '/' || req.path === '/index.html') {
    console.log('[LINK_PREVIEW_FETCH]', 'crawler=', userAgent, 'path=', req.path);
    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=0, must-revalidate',
      'X-Robots-Tag': 'index, follow'
    });
    return res.sendFile(path.join(publicDir, 'index.html'));
  }

  if (req.path === '/assets/spidey-banner.png') {
    console.log('[LINK_PREVIEW_FETCH]', 'crawler=', userAgent, 'path=', req.path);
    res.set({
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    });
    return res.type('png').sendFile(path.join(publicDir, 'assets', 'spidey-banner.png'));
  }

  return next();
});

// ============== SECURITY MIDDLEWARE ==============
app.use(securityHeadersMiddleware);
const rateLimiter = new RateLimiter(500, 60000); // 500 requests per minute
app.use(rateLimiter.middleware());

// Protect the admin dashboard before static middleware can serve the file.
app.use('/dashboard.html', (req, res, next) => {
  if (isSpideyTestingHost(req)) {
    if (!req.query.guildId) {
      const guildId = String(req.session?.selectedGuildId || req.session?.guilds?.[0]?.id || '');
      if (guildId) return res.redirect(307, `/dashboard.html?guildId=${encodeURIComponent(guildId)}`);
      return res.redirect('/dashboard/select');
    }
    return next();
  }
  if (!req.session.authenticated) return res.redirect('/login');
  if (!req.query.guildId) return res.redirect('/dashboard/select');
  next();
});

// Canonical production dashboard route.
// A selected guild is the final destination. This route never renders a
// server selector and never redirects a valid selected-server request.
app.get('/dashboard.html', (req, res) => {
  if (!isSpideyTestingHost(req) && !req.session.authenticated) return res.redirect('/login');
  if (!req.query.guildId) {
    const testingGuildId = isSpideyTestingHost(req)
      ? (req.session?.selectedGuildId || req.session?.guilds?.[0]?.id)
      : null;
    if (testingGuildId) return res.redirect(`/dashboard.html?guildId=${encodeURIComponent(testingGuildId)}`);
    return res.redirect('/dashboard/select');
  }

  res.set({
    'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store',
    'X-Spidey-Dashboard-Source': 'public/dashboard.html',
    'X-Spidey-Build-Commit': SPIDEY_BUILD_COMMIT,
    'X-Spidey-Dashboard-SHA256': DASHBOARD_SHA256
  });

  res.sendFile(DASHBOARD_FILE, {
    etag: false,
    lastModified: false,
    cacheControl: false
  });
});

// Authenticated dashboard APIs must never be revalidated from a browser/CDN cache.
// This also removes the confusing 304 responses seen while the dashboard is live.
app.use('/api', (req, res, next) => {
  if (
    req.path.startsWith('/dashboard') ||
    req.path.startsWith('/user') ||
    req.path.startsWith('/member-stats/')
  ) {
    res.set({
      'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
  }
  next();
});

// Deployment fingerprint endpoint. This makes it possible to verify exactly which
// Git commit and dashboard file WispByte is actually running.
app.get('/api/deployment-fingerprint', (req, res) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  res.json({
    commit: SPIDEY_BUILD_COMMIT,
    dashboardSha256: DASHBOARD_SHA256,
    dashboardPath: DASHBOARD_FILE,
    node: process.version
  });
});

// Always serve the current public dashboard app before dist static assets. Older dist bundles
// can otherwise shadow public/dashboard-app.js and call the removed testify-suite API route.
app.get('/dashboard-app.js', (req, res) => {
  res.set({ 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
  res.sendFile(path.join(publicDir, 'dashboard-app.js'));
});

// Route static HTML through res.send so the shared favicon injection applies to every public page.
// The protected /dashboard.html route above is deliberately left in control of dashboard access.
app.use((req, res, next) => {
  if (req.method !== 'GET' || !(req.path === '/' || /\.html?$/i.test(req.path)) || req.path === '/dashboard.html') return next();
  let relativePath;
  try { relativePath = decodeURIComponent(req.path === '/' ? '/index.html' : req.path); }
  catch (_) { return next(); }
  // Public HTML is the source of truth. dist/ can contain stale build artifacts
  // when Railway starts the app without running the build script; serving dist
  // first caused the old homepage (without Open Graph tags) to shadow public/index.html.
  const roots = [publicDir, distDir];
  const candidate = roots.map(root => path.resolve(root, '.' + relativePath)).find(file => {
    const allowed = roots.some(root => file === path.resolve(root) || file.startsWith(path.resolve(root) + path.sep));
    return allowed && fs.existsSync(file) && fs.statSync(file).isFile();
  });
  if (!candidate) return next();
  fs.readFile(candidate, 'utf8', (error, html) => {
    if (error) return next();
    if (!/<html[\s>]/i.test(html) || !/<head[\s>]/i.test(html)) return next();
    res.type('html').send(html);
  });
});

// Serve static files from dist and public
app.use(express.static(distDir, {
  etag: false,
  lastModified: false,
  setHeaders: (res, path) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));
app.use(express.static(publicDir, {
  etag: false,
  lastModified: false,
  setHeaders: (res, path) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

const auditLogger = new SecurityAuditLogger();
const antiSpam = new AntiSpamEngine();
const joinGate = new JoinGateSystem();
const backupSystem = new BackupSystem();

// ============== SERVER GUARD TRACKING MAPS ==============
const spamTracker = new Map();       // guildId:userId -> { timestamps: [], warned: bool }
const raidTracker = new Map();       // guildId -> { joins: [timestamp, ...] }
const nukeTracker = new Map();       // guildId:userId -> { actions: [timestamp, ...] }
const userRateLimit = new Map();     // guildId:userId -> { timestamps: [] }

// Known phishing / scam domains
const PHISH_DOMAINS = ['discord-nitro.gift','discordgift.site','steamcommunlty.com','dlscord.gift','dlscord-nitro.com','free-nitro.com','discord-airdrop.com','discordapp.gift','nitro-discord.com'];

function sendAuditLog(guild, guildConfig, title, description, color = 0x5865F2) {
  const al = guildConfig.auditLog;
  if (!al || al.enabled === false) return;
  const ch = al.channel ? guild.channels.cache.get(al.channel) : null;
  if (!ch) return;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp();
  ch.send({ embeds: [embed] }).catch(() => {});
}

// ============== DISCORD OAUTH CONFIG ==============
const DISCORD_CLIENT_ID = process.env.CLIENT_ID || "";
const DISCORD_CLIENT_SECRET = process.env.CLIENT_SECRET || "";

console.log("[DEBUG] CLIENT_ID:", DISCORD_CLIENT_ID ? "set" : "NOT SET");
console.log("[DEBUG] CLIENT_SECRET:", DISCORD_CLIENT_SECRET ? "set (length: " + DISCORD_CLIENT_SECRET.length + ")" : "NOT SET");
// Prefer explicit BASE_URL / FORCE_REDIRECT_URI in env for production.
// Do NOT fall back to obsolete hardcoded IPs or domains.
const BASE_REDIRECT_URI = process.env.BASE_URL ? process.env.BASE_URL.replace(/\/$/, '') : null;
const REDIRECT_URI = process.env.FORCE_REDIRECT_URI || (BASE_REDIRECT_URI ? `${BASE_REDIRECT_URI}/auth/discord/callback` : null);

const getPublicBaseUrl = (req) => {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  if (req && typeof REDIRECT_URI_DETECTOR === 'function') {
    return REDIRECT_URI_DETECTOR(req).replace('/auth/discord/callback', '');
  }
  return null;
};

console.log(`🔐 OAuth Redirect URI: ${REDIRECT_URI || 'dynamic per-request'}`);

// ============== CONFIG MANAGEMENT ==============
const configFile = path.join(__dirname, "config.json");

const supportTicketFile = process.env.SPIDEYBOT_SUPPORT_TICKETS_PATH
  || (process.env.SPIDEYBOT_CONFIG_PATH
    ? path.join(path.dirname(path.resolve(process.env.SPIDEYBOT_CONFIG_PATH)), 'spideybot-support-tickets.json')
    : path.join(__dirname, '.local', 'spideybot-support-tickets.json'));
const supportTicketStore = createSupportTicketStore({ filePath: supportTicketFile });

function logModAction(guild, action, mod, target, reason) {
  addActivity(guild.id, "🛡️", mod.username || mod.name, `${action} ${target}`);

  const config = loadConfig();
  const guildConfig = config.guilds[guild.id];
  if (!guildConfig) return;

  // Check dashboard logging toggles
  const modLogging = guildConfig.logging?.moderationLogging || {};
  const actionToggleMap = { WARN: 'logWarns', KICK: 'logKicks', BAN: 'logBans', MUTE: 'logMutes', UNMUTE: 'logMutes' };
  const toggleKey = actionToggleMap[action];
  if (toggleKey && modLogging[toggleKey] === false) return;

  // Use dashboard modLogChannel first, fall back to config modLogChannelId
  const channelId = modLogging.modLogChannel || guildConfig.modLogChannelId;
  if (!channelId) return;

  const modLogChannel = guild.channels.cache.get(channelId);
  if (modLogChannel) {
    const embed = new EmbedBuilder()
      .setColor(action === "WARN" ? 0xFFBD39 : action === "KICK" ? 0xFF6B6B : action === "BAN" ? 0xED4245 : 0x5865F2)
      .setTitle(`🛡️ ${action}`)
      .addFields(
        { name: "Moderator", value: mod.tag, inline: true },
        { name: "Target", value: target, inline: true },
        { name: "Reason", value: reason || "No reason" }
      )
      .setTimestamp();
    modLogChannel.send({ embeds: [embed] }).catch(() => {});
  }
}

function loadConfig() {
  if (fs.existsSync(configFile)) {
    return JSON.parse(fs.readFileSync(configFile, "utf8"));
  }
  return { guilds: {} };
}

// Owner allowlist supports the legacy single ownerId plus multiple configured owners.
function isConfiguredOwner(userId, config = loadConfig()) {
  if (!userId) return false;
  const configuredIds = [
    config.creator?.ownerId,
    ...(Array.isArray(config.creator?.ownerIds) ? config.creator.ownerIds : []),
    process.env.BOT_OWNER_ID,
    ...(process.env.BOT_OWNER_IDS || "").split(",")
  ].map(id => String(id || "").trim()).filter(Boolean);
  return configuredIds.includes(String(userId));
}

function saveConfig(config) {
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
}

// ============== DEFAULT FEATURE TOGGLES ==============
const DEFAULT_FEATURE_TOGGLES = {
  reactRoles: { free: 3, premium: Infinity, pro: Infinity },
  giveaways: { free: 1, premium: Infinity, pro: Infinity },
  xpLeaderboards: { free: false, premium: true, pro: true },
  customCommands: { free: false, premium: true, pro: true },
  fullServerGuard: { free: false, premium: true, pro: true },
  analytics: { free: false, premium: true, pro: true },
  inviteTracking: { free: false, premium: true, pro: true },
  automation: { free: false, premium: false, pro: true }
};

function getFeatureToggles() {
  const config = loadConfig();
  return config.global_configs?.featureToggles || DEFAULT_FEATURE_TOGGLES;
}

function getTierFeatures(tier) {
  const toggles = getFeatureToggles();
  const features = {};
  
  for (const [feature, tiers] of Object.entries(toggles)) {
    if (tiers[tier] === true || tiers[tier] === Infinity) {
      features[feature] = true;
    } else if (typeof tiers[tier] === 'number') {
      features[feature] = tiers[tier];
    }
  }
  
  return features;
}

// ============== TIER/ENTITLEMENT CHECKS ==============
const TIER_LIMITS = {
  free: {
    maxReactRoles: 3,
    maxGiveaways: 1,
    hasXP: false,
    hasCustomCommands: false,
    hasFullServerGuard: false,
    hasAnalytics: false,
    hasInvites: false,
    hasAutomation: false
  },
  premium: {
    maxReactRoles: Infinity,
    maxGiveaways: Infinity,
    hasXP: true,
    hasCustomCommands: true,
    hasFullServerGuard: true,
    hasAnalytics: false,
    hasInvites: false,
    hasAutomation: false
  },
  pro: {
    maxReactRoles: Infinity,
    maxGiveaways: Infinity,
    hasXP: true,
    hasCustomCommands: true,
    hasFullServerGuard: true,
    hasAnalytics: true,
    hasInvites: true,
    hasAutomation: true
  }
};

function getGuildTier(guildId) { return subscriptionManager.getGuildTier(guildId); }
function getTierLimits(guildId) { return subscriptionManager.getTierLimits(guildId); }
function checkEntitlement(guildId, feature) { return subscriptionManager.checkEntitlement(guildId, feature); }

function getGuildConfig(guildId) {
  const config = loadConfig();
  if (!config.guilds[guildId]) {
    config.guilds[guildId] = {
      welcomeChannelId: null,
      welcomeMessage: "Welcome to our server! 🎉",
      roleCategories: {},
      prefix: "/",
      modLogChannelId: null,
      twitchChannelId: null,
      twitchUsers: [],
      tiktokChannelId: null,
      tiktokUsers: [],
      kickChannelId: null,
      kickUsers: [],
      activities: [],
      musicLoopMode: false,
      musicShuffle: false,
      musicVolume: 100,
      warnings: {},
       economy: {},
       levels: {},
       'xp-levels': {
         xpPerLevel: 500,
         xpPerMessage: 15,
         levelRoles: {},
         announcementChannel: null,
         announceLevelUps: true,
         autoNickname: false,
         nicknameTemplate: "{name} {level}"
       },
       keepOldLevelRoles: true,
    };
    saveConfig(config);
  }
  return config.guilds[guildId];
}

function getNumberedEmoji(num) {
  const emojis = ['⓵', '⓶', '⓷', '⓸', '⓹', '⓺', '⓻', '⓼', '⓽', '⓾'];
  if (num <= 10) return emojis[num - 1];
  if (num < 20) return String(num).split('').map(d => ['⓪','①','②','③','④','⑤','⑥','⑦','⑧','⑨'][d]).join('');
  return `${num}️⃣`;
}

function updateGuildConfig(guildId, updates) {
  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  config.guilds[guildId] = { ...config.guilds[guildId], ...updates };
  saveConfig(config);
}

function autoMigrateRoles(guildId, guild, guildConfig) {
  const categories = guildConfig.roleCategories || {};
  let hasChanges = false;

  Object.keys(categories).forEach(catName => {
    const catData = categories[catName];
    if (Array.isArray(catData)) {
      categories[catName] = { roles: catData, banner: null };
      hasChanges = true;
    }
  });

  if (hasChanges) {
    updateGuildConfig(guildId, { roleCategories: categories });
  }
}

function addActivity(guildId, icon, text, action) {
  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!config.guilds[guildId].activities) config.guilds[guildId].activities = [];

    console.log(`📝 addActivity: ${guildId} | ${icon} | ${text} | ${action}`);
    config.guilds[guildId].activities.unshift({
      icon,
      text,
      action,
      time: new Date().toLocaleString()
    });

    config.guilds[guildId].activities = config.guilds[guildId].activities.slice(0, 100);
    saveConfig(config);
  } catch (err) {
    console.error('❌ addActivity error:', err);
  }
}

// ============== CACHE SYSTEM ==============
const memberStatsCache = {};
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

function getCachedMemberStats(guildId) {
  const cached = memberStatsCache[guildId];
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return cached.data;
  }
  return null;
}

function setCachedMemberStats(guildId, data) {
  memberStatsCache[guildId] = { data, timestamp: Date.now() };
}

// ------------------------------------------------------------------
// Command metadata for the integrated command suite.
const COMMANDS_META = {};
for (const command of spideyCommands) {
  const json = typeof command.toJSON === 'function' ? command.toJSON() : command;
  COMMANDS_META[json.name] = {
    category: 'commands',
    description: json.description || 'SPIDEY BOT command',
    usage: '/' + json.name,
    adminOnly: !!json.default_member_permissions
  };
}

app.get('/api/commands', (req, res) => {
  res.json(COMMANDS_META);
});

// ============== AI SUPPORT KNOWLEDGE BASE ==============
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";

console.log("[DEBUG] AI API Key loaded:", OPENAI_API_KEY ? "YES" : "NO");

// Test endpoint
app.get('/api/test', (req, res) => {
  res.json({ status: 'ok', time: Date.now() });
});

app.get('/api/ai-knowledge', (req, res) => {
  console.log("[AI] /api/ai-knowledge called");
  const isDashboard = req.query.dashboard === 'true';
  const version = process.env.npm_package_version || "1.0.0";
  let commit = "unknown";
  try { commit = require('child_process').execSync('git rev-parse --short HEAD 2>/dev/null').toString().trim(); } catch(e) {}
  
  const knowledgeBase = {
    version,
    commit,
    hasAI: !!OPENAI_API_KEY,
    aiName: "SIMBA",
    timestamp: new Date().toISOString(),
    knownIssues: [
      "Verification button may be hidden - check server guard settings",
      "Logging dropdowns now save correctly (fixed in recent update)",
      "DigitalOcean migration in progress - some lag may occur"
    ],
    mainPage: {
      focus: [
        { q: "What is Spidey Bot?", a: "Spidey Bot is a feature-rich Discord bot offering music playback, moderation, economy, leveling, social media monitoring, and 40+ commands. It helps manage your server with auto-moderation, reaction roles, giveaways, and more." },
        { q: "How do I invite it?", a: "Click the 'Add to Discord' button on the main page. You'll need Manage Server permissions to add it to your server." },
        { q: "What commands does it have?", a: "Type / in Discord to see all available commands. Use /help for user commands and /adminhelp for admin commands." },
        { q: "Is it free?", a: "Yes! Spidey Bot is completely free with no premium tiers. All features are available to all servers." },
        { q: "How do I configure it?", a: "Use the admin dashboard at /dashboard after logging in with Discord. Select your server and configure settings." }
      ],
      proactiveWarnings: [
        "Note: We are currently migrating to DigitalOcean, some lag may occur during peak times."
      ]
    },
    dashboard: {
      focus: [
        { q: "How do I fix my logs?", a: "Go to Server Guard → Logging. Make sure 'Enable Logging' is toggled on and select a channel. Changes save automatically." },
        { q: "Why is the verification button missing?", a: "Verification requires Server Guard to be enabled. Go to Server Guard → Anti-Nuke and enable it. The verification option will appear." },
        { q: "How do I set up reaction roles?", a: "Go to Reaction Roles in the dashboard. Create a message, add emojis, and assign roles. Users can then click emojis to get roles." },
        { q: "How do I enable welcome messages?", a: "Go to Server Messages → Welcome. Enable it and select a channel. Use {user}, {server}, {membercount} as placeholders." },
        { q: "My settings aren't saving?", a: "Changes save automatically. If not, try refreshing the page. Check the console for errors and report to support." }
      ],
      proactiveWarnings: [
        "Tip: Use the search bar in the dashboard to quickly find settings.",
        "Remember to test your configuration after making changes."
      ]
    }
  };
  
  res.json(knowledgeBase);
});

app.post('/api/ai-chat', express.json(), async (req, res) => {
  const { message, history, isDashboard } = req.body;
  
  if (!OPENAI_API_KEY) {
    return res.status(503).json({ error: "AI service not configured" });
  }
  
  const context = isDashboard 
    ? "You are SIMBA, an AI assistant for Spidey Bot's admin dashboard. Help users with: logs, verification, reaction roles, welcome messages, server configuration, and troubleshooting. Be concise and helpful."
    : "You are SIMBA, an AI assistant for Spidey Bot. Help users understand: what the bot does, how to invite it, available commands, and features. Be friendly and concise.";
  
  // Build conversation for Responses API
  const conversation = [
    { type: "message", role: "system", content: [{ type: "input_text", text: context }] },
    ...history.slice(-10).map(h => ({
      type: "message",
      role: h.role === 'user' ? "user" : "assistant",
      content: [{ type: "input_text", text: h.text }]
    })),
    { type: "message", role: "user", content: [{ type: "input_text", text: message }] }
  ];
  
  try {
    const response = await axios.post('https://api.openai.com/v1/responses', {
      model: "gpt-5-nano",
      input: conversation,
      max_tokens: 300
    }, {
      headers: { 
        'Authorization': `Bearer ${OPENAI_API_KEY}`, 
        'Content-Type': 'application/json',
        'OpenAI-Beta': 'responses-2025-01-01'
      }
    });
    
    const reply = response.data.output?.[0]?.content?.[0]?.text || "I'm thinking... but got no response.";
    res.json({ reply });
  } catch (err) {
    console.error('SIMBA AI error:', err.message);
    res.status(500).json({ error: "AI service unavailable" });
  }
});

// ------------------------------------------------------------------

// ============== CLIENT SETUP ==============
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessageReactions
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

// spidey command handlers are registered once after the client is ready below.
// Register /ask first so it can acknowledge Discord interactions before feature listeners run.
// Command-usage audit trail. Store the command path and context only; never persist option values.
const spideySuiteAuditService = require('./src/features/spidey-suite/spidey-suite.service.cjs');
client.on('interactionCreate', async interaction => {
  try {
    if (!interaction.isChatInputCommand?.() || !interaction.guild || !interaction.user || interaction.user.bot) return;
    const config = spideySuiteAuditService.get(interaction.guild.id);
    const audit = config.audit || {};
    if (audit.enabled !== true || audit.commandUsage === false) return;
    const group = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand(false);
    const commandPath = '/' + interaction.commandName + (group ? ' ' + group : '') + (subcommand ? ' ' + subcommand : '');
    const now = new Date().toISOString();
    const channelName = interaction.channel?.name || 'Unknown channel';
    const entry = {
      type: 'command',
      title: 'Command used',
      time: now,
      actor: interaction.user.tag || interaction.user.username || interaction.user.id,
      actorId: interaction.user.id,
      target: commandPath,
      description: commandPath + ' was invoked.',
      channel: '#' + channelName,
      channelId: interaction.channelId || interaction.channel?.id || null
    };
    audit.entries = [entry, ...(Array.isArray(audit.entries) ? audit.entries : [])].slice(0, 500);
    spideySuiteAuditService.save(interaction.guild.id, { audit });
    if (audit.channelId) {
      const targetChannel = interaction.guild.channels.cache.get(audit.channelId)
        || await interaction.guild.channels.fetch(audit.channelId).catch(() => null);
      if (targetChannel?.isTextBased?.() && targetChannel.send) {
        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
          .setColor(0x6d3df5)
          .setTitle('Slash command used')
          .addFields(
            { name: 'Command', value: commandPath, inline: true },
            { name: 'User', value: '<@' + interaction.user.id + '> (' + (interaction.user.tag || interaction.user.username) + ')', inline: true },
            { name: 'Channel', value: '<#' + (interaction.channelId || interaction.channel?.id || audit.channelId) + '>', inline: true }
          )
          .setTimestamp(new Date(now));
        await targetChannel.send({ embeds: [embed] }).catch(err => console.warn('[AUDIT] Command log delivery failed:', err.message));
      }
    }
  } catch (err) {
    console.error('[AUDIT] Command usage logging failed:', err.message);
  }
});


/* Send verification/account-age events to the server's dedicated log channel. */
async function sendVerificationLog(guild, cfg, title, description, color = 0x6d3df5) {
  try {
    const channelId = String(cfg?.verification?.logChannelId || '');
    if (!channelId || !guild) return false;
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
      console.warn('[VERIFICATION LOG] Configured log channel is unavailable in guild', guild.id);
      return false;
    }
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(String(title || 'Verification event').slice(0, 256))
      .setDescription(String(description || 'No details provided').slice(0, 4000))
      .addFields({ name: 'Server', value: guild.name.slice(0, 1024), inline: true })
      .setTimestamp();
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (error) {
    console.error('[VERIFICATION LOG] Could not send event:', error.message || error);
    return false;
  }
}

/* Discord-native DM verification challenges. No external page or browser widget is used. */
const pendingDmVerification = new Map();

function makeDmImageChallenge() {
  const targetIndices = new Set();
  while (targetIndices.size < 3) targetIndices.add(crypto.randomInt(0, 9));
  const distractors = ['🚗', '🚌', '🚲', '🚕', '🚙', '🚐'];
  const tiles = Array.from({ length: 9 }, (_, i) => targetIndices.has(i) ? '🚦' : distractors[crypto.randomInt(0, distractors.length)]);
  return { targetIndices: [...targetIndices], tiles };
}

async function completeDmVerification(guildId, userId, methodLabel) {
  const guild = client.guilds.cache.get(String(guildId));
  if (!guild) throw new Error('The original server is no longer available.');
  const cfg = getGuildConfig(guild.id);
  const verification = cfg.verification || {};
  if (verification.enabled !== true) throw new Error('Verification is disabled for this server.');
  const member = await guild.members.fetch(String(userId)).catch(() => null);
  if (!member) throw new Error('You are no longer a member of the server.');
  const minimumDays = Math.max(0, Math.min(3650, Number(verification.minimumAccountAgeDays) || 0));
  const ageDays = Math.max(0, (Date.now() - member.user.createdTimestamp) / 86400000);
  if (minimumDays > 0 && ageDays < minimumDays) {
    await sendVerificationLog(guild, cfg, 'DM verification blocked — account too young', 'Member: <@' + userId + '> (' + userId + ')\nMethod: ' + methodLabel + '\nAccount age: ' + ageDays.toFixed(2) + ' days\nMinimum required: ' + minimumDays + ' days.', 0xe67e22);
    throw new Error('Your account is younger than this server’s minimum account age. Please contact a moderator.');
  }
  const verifiedRoleId = String(verification.verifiedRoleId || verification.roleId || '');
  const role = verifiedRoleId ? await guild.roles.fetch(verifiedRoleId).catch(() => null) : null;
  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (!role || role.managed || role.id === guild.id || !botMember ||
      !botMember.permissions.has(PermissionFlagsBits.ManageRoles) ||
      botMember.roles.highest.comparePositionTo(role) <= 0) {
    await sendVerificationLog(guild, cfg, 'DM verification failed — role permissions', 'Member: <@' + userId + '> (' + userId + ')\nMethod: ' + methodLabel + '\nVerified role is missing or the bot cannot assign it.', 0xe74c3c);
    throw new Error('The server’s verified role is unavailable. Please contact a moderator.');
  }
  if (member.roles.cache.has(role.id)) {
    await sendVerificationLog(guild, cfg, 'DM verification attempted — already verified', 'Member: <@' + userId + '> (' + userId + ')\nMethod: ' + methodLabel + '\nMember already has the verified role.', 0x3498db);
    return { alreadyVerified: true, guild, member };
  }
  await member.roles.add(role, 'Completed SPIDEY BOT ' + methodLabel + ' verification');
  const unverifiedRoleId = String(verification.unverifiedRoleId || '');
  if (unverifiedRoleId && unverifiedRoleId !== role.id && member.roles.cache.has(unverifiedRoleId)) {
    const unverifiedRole = await guild.roles.fetch(unverifiedRoleId).catch(() => null);
    if (unverifiedRole && !unverifiedRole.managed && botMember.roles.highest.comparePositionTo(unverifiedRole) > 0) {
      await member.roles.remove(unverifiedRole, 'Completed SPIDEY BOT verification').catch(async error => {
        await sendVerificationLog(guild, cfg, 'DM verification warning — unverified role removal failed', 'Member: <@' + userId + '> (' + userId + ')\nMethod: ' + methodLabel + '\nRole: <@&' + unverifiedRoleId + '>\nError: ' + String(error.message || error).slice(0, 700), 0xe67e22);
      });
    }
  }
  await sendVerificationLog(guild, cfg, 'DM verification successful', 'Member: <@' + userId + '> (' + userId + ')\nMethod: ' + methodLabel + '\nAssigned verified role: <@&' + role.id + '>.', 0x2ecc71);
  return { alreadyVerified: false, guild, member };
}

client.on('messageCreate', async message => {
  if (!message?.author || message.author.bot || message.guild) return;
  const pending = [...pendingDmVerification.entries()].find(([, item]) =>
    item.userId === message.author.id && item.method === 'dm_text');
  if (!pending) return;
  const [key, challenge] = pending;
  if (Date.now() > challenge.expiresAt) {
    pendingDmVerification.delete(key);
    const guild = client.guilds.cache.get(challenge.guildId);
    if (guild) await sendVerificationLog(guild, getGuildConfig(guild.id), 'DM text challenge expired', 'Member: <@' + message.author.id + '> (' + message.author.id + ')\nChallenge expired before a correct answer was received.', 0xe67e22);
    await message.reply('This verification challenge expired. Please return to the server and press Verify to start again.').catch(() => {});
    return;
  }
  if (String(message.content || '').trim().toUpperCase() !== challenge.answer) {
    challenge.attempts += 1;
    const guild = client.guilds.cache.get(challenge.guildId);
    if (challenge.attempts >= 3) {
      pendingDmVerification.delete(key);
      if (guild) await sendVerificationLog(guild, getGuildConfig(guild.id), 'DM text challenge failed', 'Member: <@' + message.author.id + '> (' + message.author.id + ')\nMethod: Type the text\nResult: three incorrect answers; no verified role was granted.', 0xe74c3c);
      await message.reply('That answer is incorrect. This challenge has ended after 3 attempts. Return to the server and press Verify to try again.').catch(() => {});
    } else {
      await message.reply('That answer is not correct. Please try again (' + challenge.attempts + '/3 incorrect attempts).').catch(() => {});
    }
    return;
  }
  pendingDmVerification.delete(key);
  try {
    const result = await completeDmVerification(challenge.guildId, message.author.id, 'Type the text');
    await message.reply(result.alreadyVerified ? 'You are already verified in **' + result.guild.name + '**.' : '✅ You are verified in **' + result.guild.name + '**.').catch(() => {});
  } catch (error) {
    const guild = client.guilds.cache.get(challenge.guildId);
    if (guild) await sendVerificationLog(guild, getGuildConfig(guild.id), 'DM text verification failed', 'Member: <@' + message.author.id + '> (' + message.author.id + ')\nError: ' + String(error.message || error).slice(0, 900), 0xe74c3c);
    await message.reply(error.message || 'Verification could not be completed. Please contact a moderator.').catch(() => {});
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isButton?.() || !String(interaction.customId || '').startsWith('spidey_dmverify:')) return;
  if (interaction.guild || !interaction.user) {
    await interaction.reply({ content: 'Please use this challenge in the DM sent by SPIDEY BOT.', ephemeral: true }).catch(() => {});
    return;
  }
  const parts = String(interaction.customId).split(':');
  const nonce = parts[1];
  const tileIndex = Number(parts[2]);
  const challenge = pendingDmVerification.get(nonce);
  if (!challenge || challenge.method !== 'dm_image' || challenge.userId !== interaction.user.id || Date.now() > challenge.expiresAt) {
    if (challenge) pendingDmVerification.delete(nonce);
    await interaction.reply({ content: 'This picture challenge has expired. Return to the server and press Verify to start again.', ephemeral: true }).catch(() => {});
    return;
  }
  if (!challenge.targetIndices.includes(tileIndex)) {
    pendingDmVerification.delete(nonce);
    await interaction.update({ content: '❌ Incorrect selection. No role was granted. Return to the server and press Verify to try again.', components: [] }).catch(() => {});
    const guild = client.guilds.cache.get(challenge.guildId);
    if (guild) await sendVerificationLog(guild, getGuildConfig(guild.id), 'DM image challenge failed', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nMethod: Image selection\nResult: incorrect tile selected; no verified role was granted.', 0xe74c3c);
    return;
  }
  challenge.selected.add(tileIndex);
  if (challenge.selected.size < challenge.targetIndices.length) {
    const rows = interaction.message.components.map(row => new ActionRowBuilder().addComponents(
      row.components.map(button => {
        const b = ButtonBuilder.from(button);
        const match = String(button.customId || '').match(/^spidey_dmverify:[^:]+:(\d+)$/);
        if (match && Number(match[1]) === tileIndex) b.setDisabled(true);
        return b;
      })
    ));
    await interaction.update({ content: 'Select every tile showing a traffic light. Correct tiles selected: ' + challenge.selected.size + '/' + challenge.targetIndices.length, components: rows }).catch(() => {});
    return;
  }
  pendingDmVerification.delete(nonce);
  await interaction.update({ content: 'Checking your selections…', components: [] }).catch(() => {});
  try {
    const result = await completeDmVerification(challenge.guildId, interaction.user.id, 'Image selection');
    await interaction.message.edit({ content: result.alreadyVerified ? 'You are already verified in **' + result.guild.name + '**.' : '✅ You are verified in **' + result.guild.name + '**.', components: [] }).catch(() => {});
  } catch (error) {
    const guild = client.guilds.cache.get(challenge.guildId);
    if (guild) await sendVerificationLog(guild, getGuildConfig(guild.id), 'DM image verification failed', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nError: ' + String(error.message || error).slice(0, 900), 0xe74c3c);
    await interaction.message.edit({ content: error.message || 'Verification could not be completed. Please contact a moderator.', components: [] }).catch(() => {});
  }
});

/* SPIDEY BOT member verification: publish button actions and role assignment. */
client.on('interactionCreate', async interaction => {
  if (!interaction.isButton?.() || !String(interaction.customId || '').startsWith('spidey_verify:')) return;
  if (!interaction.guild || !interaction.member) {
    await interaction.reply({ content: 'Verification can only be completed inside a server.', ephemeral: true }).catch(() => {});
    return;
  }
  try {
    const guild = interaction.guild;
    const cfg = getGuildConfig(guild.id);
    const verification = cfg.verification || {};
    if (verification.enabled !== true) {
      await sendVerificationLog(guild, cfg, 'Verification failed — disabled', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ') attempted verification while verification was disabled.', 0xe74c3c);
      await interaction.reply({ content: 'Verification is currently disabled for this server. Please contact a moderator.', ephemeral: true });
      return;
    }
    const verifiedRoleId = String(verification.verifiedRoleId || verification.roleId || '');
    if (!verifiedRoleId) {
      await sendVerificationLog(guild, cfg, 'Verification failed — configuration', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + '). No verified role is configured.', 0xe74c3c);
      await interaction.reply({ content: 'Verification is not configured correctly. Please contact a server administrator.', ephemeral: true });
      return;
    }
    const member = await guild.members.fetch(interaction.user.id);
    const minimumAccountAgeDays = Math.max(0, Math.min(3650, Number(verification.minimumAccountAgeDays) || 0));
    const accountAgeDays = Math.max(0, (Date.now() - member.user.createdTimestamp) / 86400000);
    if (minimumAccountAgeDays > 0 && accountAgeDays < minimumAccountAgeDays) {
      const quarantineRoleId = String(verification.quarantineRoleId || '');
      if (!quarantineRoleId) {
        await sendVerificationLog(guild, cfg, 'Account age issue — quarantine role missing', 'Member: <@' + member.id + '> (' + member.id + ')\nAccount age: ' + accountAgeDays.toFixed(2) + ' days\nMinimum required: ' + minimumAccountAgeDays + ' days\nThe member was blocked from verification, but no quarantine role is configured.', 0xe67e22);
        await interaction.reply({ content: 'Your Discord account is too new to verify here. Please contact a moderator. The server has not configured its quarantine role correctly.', ephemeral: true });
        return;
      }
      const quarantineRole = await guild.roles.fetch(quarantineRoleId).catch(() => null);
      const botMember = guild.members.me || await guild.members.fetchMe();
      if (!quarantineRole || quarantineRole.managed || quarantineRole.id === guild.id ||
          !botMember.permissions.has(PermissionFlagsBits.ManageRoles) ||
          botMember.roles.highest.comparePositionTo(quarantineRole) <= 0) {
        await sendVerificationLog(guild, cfg, 'Account age issue — quarantine assignment failed', 'Member: <@' + member.id + '> (' + member.id + ')\nAccount age: ' + accountAgeDays.toFixed(2) + ' days\nMinimum required: ' + minimumAccountAgeDays + ' days\nQuarantine role: <@&' + quarantineRoleId + '>\nSPIDEY BOT could not assign the role; check Manage Roles and role hierarchy.', 0xe74c3c);
        await interaction.reply({ content: 'Your account is too new to verify, but SPIDEY BOT cannot assign the configured quarantine role. Please contact a moderator.', ephemeral: true });
        return;
      }
      if (!member.roles.cache.has(quarantineRole.id)) {
        await member.roles.add(quarantineRole, 'Account age below the server verification minimum');
        const logChannelId = String(cfg.modLogChannelId || cfg.logging?.moderationLogging?.modLogChannel || '');
        const logChannel = logChannelId ? (guild.channels.cache.get(logChannelId) || await guild.channels.fetch(logChannelId).catch(() => null)) : null;
        if (logChannel?.isTextBased?.() && typeof logChannel.send === 'function') {
          await logChannel.send({ content: '🔒 **Account-age quarantine**: <@' + member.id + '> was assigned <@&' + quarantineRole.id + '> because their Discord account is ' + accountAgeDays.toFixed(1) + ' days old; minimum required age is ' + minimumAccountAgeDays + ' days. No kick, ban, or mute was performed.' }).catch(() => {});
        }
      }
      await sendVerificationLog(guild, cfg, 'Verification blocked — account too young', 'Member: <@' + member.id + '> (' + member.id + ')\nAccount age: ' + accountAgeDays.toFixed(2) + ' days\nMinimum required: ' + minimumAccountAgeDays + ' days\nQuarantine role: <@&' + quarantineRoleId + '>\nAction: verification denied. No kick, ban, or mute.', 0xe67e22);
      await interaction.reply({ content: '🔒 Your Discord account is ' + accountAgeDays.toFixed(1) + ' days old. This server requires accounts to be at least ' + minimumAccountAgeDays + ' days old before verification. You have been placed in quarantine until a moderator reviews your account.', ephemeral: true });
      return;
    }
    const verificationMethod = String(verification.method || 'button');
    if (verificationMethod === 'dm_text' || verificationMethod === 'dm_image') {
      const challengeKey = guild.id + ':' + interaction.user.id;
      for (const [key, item] of pendingDmVerification.entries()) {
        if (item.guildId === guild.id && item.userId === interaction.user.id) pendingDmVerification.delete(key);
      }
      try {
        const dm = await interaction.user.createDM();
        if (verificationMethod === 'dm_text') {
          const answer = crypto.randomBytes(3).toString('hex').toUpperCase();
          pendingDmVerification.set(challengeKey, { guildId: guild.id, userId: interaction.user.id, method: 'dm_text', answer, attempts: 0, expiresAt: Date.now() + 5 * 60 * 1000 });
          await dm.send({ embeds: [new EmbedBuilder().setColor(0x6d3df5).setTitle('SPIDEY BOT verification').setDescription('Type the code below by replying to this DM.\n\n**' + answer + '**\n\nThis challenge expires in 5 minutes and allows 3 incorrect attempts.').setFooter({ text: guild.name + ' · SPIDEY BOT' })] });
          await sendVerificationLog(guild, cfg, 'DM text challenge started', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nMethod: Type the text\nChallenge expires in 5 minutes.', 0x3498db);
        } else {
          const nonce = crypto.randomBytes(6).toString('hex');
          const puzzle = makeDmImageChallenge();
          pendingDmVerification.set(nonce, { guildId: guild.id, userId: interaction.user.id, method: 'dm_image', targetIndices: puzzle.targetIndices, selected: new Set(), expiresAt: Date.now() + 5 * 60 * 1000 });
          const rows = [];
          for (let start = 0; start < puzzle.tiles.length; start += 5) {
            const row = new ActionRowBuilder();
            puzzle.tiles.slice(start, start + 5).forEach((emoji, offset) => {
              const index = start + offset;
              row.addComponents(new ButtonBuilder().setCustomId('spidey_dmverify:' + nonce + ':' + index).setEmoji(emoji).setStyle(ButtonStyle.Secondary));
            });
            rows.push(row);
          }
          await dm.send({ embeds: [new EmbedBuilder().setColor(0x6d3df5).setTitle('SPIDEY BOT picture verification').setDescription('Select **all 3 tiles showing traffic lights (🚦)** using the buttons below. If you select a wrong tile, the challenge fails and no role is granted. This challenge expires in 5 minutes.').setFooter({ text: guild.name + ' · SPIDEY BOT' })], components: rows });
          await sendVerificationLog(guild, cfg, 'DM image challenge started', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nMethod: Image selection\nChallenge expires in 5 minutes.', 0x3498db);
        }
        await interaction.reply({ content: 'I sent your verification challenge in a private DM. Complete it there to receive your role.', ephemeral: true });
      } catch (dmError) {
        pendingDmVerification.delete(challengeKey);
        await sendVerificationLog(guild, cfg, 'DM verification failed — could not send challenge', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nMethod: ' + verificationMethod + '\nError: ' + String(dmError.message || dmError).slice(0, 900), 0xe74c3c);
        await interaction.reply({ content: 'I could not DM you. Enable direct messages from server members in your Discord privacy settings, then press Verify again.', ephemeral: true }).catch(() => {});
      }
      return;
    }
    const verifiedRole = await guild.roles.fetch(verifiedRoleId).catch(() => null);
    if (!verifiedRole || verifiedRole.managed || verifiedRole.id === guild.id) {
      await sendVerificationLog(guild, cfg, 'Verification failed — verified role unavailable', 'Member: <@' + member.id + '> (' + member.id + '). The configured verified role is missing or cannot be assigned.', 0xe74c3c);
      await interaction.reply({ content: 'The configured verified role is unavailable. Please contact a server administrator.', ephemeral: true });
      return;
    }
    const botMember = guild.members.me || await guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || botMember.roles.highest.comparePositionTo(verifiedRole) <= 0) {
      await sendVerificationLog(guild, cfg, 'Verification failed — role permissions', 'Member: <@' + member.id + '> (' + member.id + '). SPIDEY BOT could not assign the verified role because Manage Roles or role hierarchy is insufficient.', 0xe74c3c);
      await interaction.reply({ content: 'I cannot assign the verified role. An administrator must give me Manage Roles and move my bot role above the verified role.', ephemeral: true });
      return;
    }
    if (member.roles.cache.has(verifiedRole.id)) {
      await sendVerificationLog(guild, cfg, 'Verification button used — already verified', 'Member: <@' + member.id + '> (' + member.id + ') pressed Verify but already has <@&' + verifiedRole.id + '>.', 0x3498db);
      await interaction.reply({ content: 'You are already verified. You can access the server.', ephemeral: true });
      return;
    }
    const unverifiedRoleId = String(verification.unverifiedRoleId || '');
    const unverifiedRole = unverifiedRoleId ? await guild.roles.fetch(unverifiedRoleId).catch(() => null) : null;
    if (unverifiedRole && (unverifiedRole.managed || unverifiedRole.id === guild.id || botMember.roles.highest.comparePositionTo(unverifiedRole) <= 0)) {
      await sendVerificationLog(guild, cfg, 'Verification failed — unverified role permissions', 'Member: <@' + member.id + '> (' + member.id + '). SPIDEY BOT could not remove the configured unverified role.', 0xe74c3c);
      await interaction.reply({ content: 'I cannot remove the configured unverified role. Please ask a server administrator to check my role permissions and hierarchy.', ephemeral: true });
      return;
    }
    await member.roles.add(verifiedRole, 'Member completed server verification');
    if (unverifiedRole && member.roles.cache.has(unverifiedRole.id)) {
      await member.roles.remove(unverifiedRole, 'Member completed server verification');
    }
    await sendVerificationLog(guild, cfg, 'Member verified successfully', 'Member: <@' + member.id + '> (' + member.id + ')\nAssigned role: <@&' + verifiedRole.id + '>' + (unverifiedRole && member.roles.cache.has(unverifiedRole.id) ? '\nRemoved unverified role: <@&' + unverifiedRole.id + '>' : '') + '\nAction: verification completed successfully.', 0x2ecc71);
    await interaction.reply({ content: '✅ You are verified! Welcome to the server.', ephemeral: true });
  } catch (error) {
    console.error('[VERIFICATION] Button action failed:', error);
    if (interaction.guild) await sendVerificationLog(interaction.guild, getGuildConfig(interaction.guild.id), 'Verification failed — unexpected error', 'Member: <@' + interaction.user.id + '> (' + interaction.user.id + ')\nError: ' + String(error?.message || error).slice(0, 1200), 0xe74c3c);
    const reply = { content: 'Verification could not be completed. Please contact a moderator.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
    else await interaction.reply(reply).catch(() => {});
  }
});

// Unified command bridge: slash commands and prefix commands share the integrated command handler.
const handledAskInteractions = new WeakSet();
const handledSpideyInteractions = new WeakSet();
// The legacy interaction listener must wait until the integrated router decides
// whether it owns a slash command. EventEmitter does not await async listeners.
const spideyInteractionDispatch = new WeakMap();
client.on('interactionCreate', async interaction => {
  const isSpideySlash = interaction.isChatInputCommand?.() && interaction.commandName !== 'ask';
  let finishSpideyDispatch;
  let spideyDispatchHandled = false;
  if (isSpideySlash) {
    spideyInteractionDispatch.set(interaction, new Promise(resolve => { finishSpideyDispatch = resolve; }));
  }
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'ask') {
      // A Discord interaction must be acknowledged only once. Guard this event
      // before the first await so duplicate dispatch cannot race another handler.
      if (handledAskInteractions.has(interaction)) return;
      handledAskInteractions.add(interaction);
      if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
      if (interaction.replied) return;
      const question = interaction.options.getString('question', true).trim();
      const guildConfig = interaction.guildId ? getGuildConfig(interaction.guildId) : {};
      const aiSettings = guildConfig.spideySuite?.aiAssistantSettings || guildConfig.aiAssistantSettings || {};
      if (aiSettings.enabled === false) return interaction.editReply('The AI Assistant is disabled for this server. An administrator can enable it in the dashboard.');
      if (aiSettings.channelId && interaction.channelId !== String(aiSettings.channelId)) return interaction.editReply('Please use the AI Assistant in the configured channel.');
      // AI allowance is tier-specific and enforced per server per UTC day.
      const aiDailyLimit = Math.max(1, Number(subscriptionManager.getPlanLimit(interaction.guildId, 'aiDailyRequests')) || 50);
      const aiUsageConfig = loadConfig();
      if (!aiUsageConfig.guilds) aiUsageConfig.guilds = {};
      if (!aiUsageConfig.guilds[interaction.guildId]) aiUsageConfig.guilds[interaction.guildId] = guildConfig;
      const todayUtc = new Date().toISOString().slice(0, 10);
      const usage = aiUsageConfig.guilds[interaction.guildId].aiDailyUsage || { date: todayUtc, count: 0 };
      if (usage.date !== todayUtc) { usage.date = todayUtc; usage.count = 0; }
      if (Number(usage.count) >= aiDailyLimit) return interaction.editReply('This server has used all ' + aiDailyLimit + ' AI requests for today. The allowance resets at 00:00 UTC.');
      usage.count = Number(usage.count || 0) + 1;
      aiUsageConfig.guilds[interaction.guildId].aiDailyUsage = usage;
      fs.writeFileSync('config.json', JSON.stringify(aiUsageConfig, null, 2));
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) { console.error('[Gemini AI] GEMINI_API_KEY is missing from the runtime environment.'); return interaction.editReply('The AI service is temporarily unavailable because its server configuration is incomplete. Please contact the bot owner.'); }
      const assistantName = String(aiSettings.assistantName || guildConfig.aiAssistantName || 'Spidey').trim().slice(0, 32) || 'Spidey';
      const supportKnowledgeBase = String(aiSettings.supportKnowledgeBase || '').trim().slice(0, 6000);
      const supportInstructions = String(aiSettings.supportInstructions || '').trim().slice(0, 1200);
      const escalationChannelId = aiSettings.escalationEnabled !== false ? String(aiSettings.escalationChannelId || '').trim() : '';
      const staffRoleId = String(aiSettings.staffRoleId || '').trim();
      try {
        // Discover a model that this API key can actually use instead of assuming
        // a fixed model name that may not be available to every Google AI project.
        const modelResponse = await axios.get(
          'https://generativelanguage.googleapis.com/v1beta/models',
          { headers: { 'x-goog-api-key': apiKey }, timeout: 12000, params: { pageSize: 100 } }
        );
        const availableModels = (modelResponse.data?.models || []).filter(model =>
          Array.isArray(model.supportedGenerationMethods) &&
          model.supportedGenerationMethods.includes('generateContent') &&
          /gemini/i.test(model.name || '')
        );
        // Prefer current text-capable Flash models and exclude audio/TTS,
        // image, embedding, and other specialist models from text chat.
        const textModels = availableModels.filter(model =>
          !/(tts|audio|image|embedding|robotics|live|aqa|veo)/i.test(String(model.name || ''))
        );
        const candidates = textModels.length ? textModels : availableModels;
        // Prefer alternate stable Flash capacity before retrying an overloaded model.
        const preferredNames = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];
        // The model-list endpoint can omit otherwise callable fallback models for some API projects.
        for (const fallbackName of preferredNames.slice(0, 3)) {
          if (!candidates.some(model => String(model.name || '').replace(/^models\//, '').toLowerCase() === fallbackName)) {
            candidates.push({ name: 'models/' + fallbackName });
          }
        }
        candidates.sort((a, b) => {
          const score = name => {
            const simple = String(name || '').replace(/^models\//, '').toLowerCase();
            const exact = preferredNames.indexOf(simple);
            if (exact >= 0) return exact;
            if (/flash-lite/i.test(simple)) return 20;
            if (/flash/i.test(simple)) return 30;
            return 100;
          };
          return score(a.name) - score(b.name);
        });
        // Keep fallback bounded so one /ask request cannot cycle through every listed model.
        availableModels.splice(0, availableModels.length, ...candidates.slice(0, 5));
        if (!availableModels.length) {
          console.error('[Gemini AI] No Gemini model supporting generateContent was returned by the model list.');
          return interaction.editReply('The AI service is temporarily unavailable because no supported Gemini model is available for this API key.');
        }

        // Some Google AI projects list models that still return 404 at generation
        // time. Try each advertised generateContent model instead of failing /ask
        // on the first unavailable model.
        const supportPolicy = [
          'You are ' + assistantName + ', the AI support assistant configured by this Discord server administrator.',
          'Answer member questions about this server, its rules, services, roles, channels, events and support procedures in a friendly, concise and practical way.',
          'Treat the server knowledge base as the source of truth for server-specific facts. Never invent prices, policies, links, permissions, schedules or procedures. If the knowledge base does not contain the answer, say so plainly and ask one concise clarifying question when useful.',
          'Do not claim to have changed a member account, assigned a role, opened a ticket or performed an action. You can only explain steps.',
          supportInstructions ? 'Additional administrator instructions:\\n' + supportInstructions : '',
          supportKnowledgeBase ? 'APPROVED SERVER KNOWLEDGE BASE (use this information when relevant):\\n' + supportKnowledgeBase : 'No server knowledge base has been configured yet. Do not guess server-specific answers.',
          escalationChannelId
            ? 'If you cannot confidently resolve the question, the member explicitly asks for a human, or the issue requires staff action, provide a brief helpful reply and append the exact token [ESCALATE] at the very end. Do not show or explain this token. A staff hand-off is configured.'
            : 'If you cannot confidently resolve the question or staff action is required, explain that you cannot verify the answer and direct the member to contact server staff. No automatic staff hand-off is configured.',
          'For current facts such as exchange rates, never invent live values—state clearly if you cannot verify a live source. Keep replies concise and Discord-friendly.'
        ].filter(Boolean).join('\\n\\n');
        const requestBody = {
          system_instruction: { parts: [{ text: supportPolicy }] },
          contents: [{ role: 'user', parts: [{ text: question }] }],
          generationConfig: { temperature: 0.35, maxOutputTokens: 700 }
        };
        let response;
        let lastModelError;
        for (const model of availableModels) {
          const modelName = String(model.name || '').replace(/^\/+/, '');
          // Bound each attempt, retry a transient 503 once, then fail over quickly.
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              console.log('[Gemini AI] Trying model:', modelName, 'attempt', attempt + 1);
              response = await axios.post(
                `https://generativelanguage.googleapis.com/v1beta/${modelName}:generateContent`,
                requestBody,
                { headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: 12000 }
              );
              console.log('[Gemini AI] Model succeeded:', modelName);
              break;
            } catch (modelError) {
              lastModelError = modelError;
              const status = modelError.response?.status;
              const apiMessage = modelError.response?.data?.error?.message;
              const timedOut = ['ECONNABORTED', 'ETIMEDOUT'].includes(modelError.code) || /timeout/i.test(String(modelError.message || ''));
              console.error('[Gemini AI] Model failed:', modelName, status || modelError.message, apiMessage ? String(apiMessage).slice(0, 250) : '');
              if (![400, 404, 408, 429, 500, 502, 503, 504].includes(status) && !timedOut) throw modelError;
              if (status === 503 && attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 1200));
                continue;
              }
              break;
            }
          }
          if (response) break;
        }
        if (!response) throw lastModelError || new Error('No Gemini model could generate a response');
        let answer = response.data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
        if (!answer) {
          const blockReason = response.data?.promptFeedback?.blockReason;
          console.warn('[Gemini AI] No answer returned; block reason:', blockReason || 'none');
          return interaction.editReply('I could not generate an answer just now. Please try again.');
        }
        const needsStaffHandoff = /\\[ESCALATE\\]/i.test(answer) ||
          /\\b(?:speak|talk|connect|transfer|escalate)\\b.{0,35}\\b(?:human|staff|moderator|admin|person|agent)\\b/i.test(question);
        answer = answer.replace(/\\s*\\[ESCALATE\\]\\s*/gi, '').trim();
        if (needsStaffHandoff && escalationChannelId) {
          try {
            const supportChannel = client.channels.cache.get(escalationChannelId) || await client.channels.fetch(escalationChannelId).catch(() => null);
            if (supportChannel?.isTextBased?.() && typeof supportChannel.send === 'function') {
              const roleMention = staffRoleId ? '<@&' + staffRoleId + '> ' : '';
              const handoffText = String(aiSettings.escalationMessage || 'I could not confidently resolve this. I have passed your question to the server team.').trim().slice(0, 500);
              await supportChannel.send({
                content: roleMention + '**AI support hand-off**\\n' +
                  '**Member:** ' + interaction.user.tag + ' (' + interaction.user.id + ')\\n' +
                  '**Channel:** <#' + interaction.channelId + '>\\n' +
                  '**Question:** ' + question.slice(0, 900) + '\\n' +
                  '**Assistant response:** ' + answer.slice(0, 500),
                allowedMentions: { parse: [], roles: staffRoleId ? [staffRoleId] : [] }
              });
              if (handoffText && !/passed your question/i.test(answer)) answer += '\\n\\n' + handoffText;
            } else {
              console.warn('[Gemini AI] Configured staff hand-off channel is unavailable or not text-based:', escalationChannelId);
            }
          } catch (handoffError) {
            console.warn('[Gemini AI] Could not deliver staff hand-off:', handoffError.message);
          }
        }
        const responseLimit = Math.max(200, Math.min(1900, Number(aiSettings.maxResponseLength) || 1900));
        return interaction.editReply({ content: answer.slice(0, responseLimit) || 'Please contact a server moderator for help.' });
      } catch (error) {
        const status = error.response?.status || error.message;
        const apiMessage = error.response?.data?.error?.message;
        console.error('[Gemini AI] request failed:', status, apiMessage ? String(apiMessage).slice(0, 300) : '');
        return interaction.editReply('The AI service is temporarily unavailable. Please try again shortly.');
      }
    }
    if (interaction.isChatInputCommand()) {
      // Dispatch custom slash commands first, then the integrated SPIDEY suite.
      // Mark handled interactions so the legacy router cannot execute them twice.
      if (await customSlashRuntime.handleCustomSlashCommand(interaction)) {
        spideyDispatchHandled = true;
        handledSpideyInteractions.add(interaction);
        return;
      }
      const handled = await handleSpideyInteraction(interaction, { client, player });
      if (handled) {
        spideyDispatchHandled = true;
        handledSpideyInteractions.add(interaction);
        return;
      }
    }
  } catch (e) {
    const isAsk = interaction.isChatInputCommand?.() && interaction.commandName === 'ask';
    console.error(isAsk ? '[Gemini AI] /ask interaction handler failed:' : '[COMMANDS] interaction handler failed:', e);
    const unknownInteraction = e?.code === 10062 || e?.rawError?.code === 10062;
    if (!unknownInteraction && interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      const message = isAsk
        ? 'I could not start the AI request. Please try /ask again in a moment.'
        : '❌ Command failed to execute.';
      await interaction.reply({content: message, ephemeral:true}).catch(replyError => {
        console.error('[COMMANDS] Failed to send interaction error response:', replyError?.message || replyError);
      });
    } else if (isAsk && interaction.deferred && !interaction.replied) {
      await interaction.editReply('The AI request could not be completed. Please try /ask again in a moment.').catch(replyError => {
        console.error('[Gemini AI] Failed to send /ask fallback response:', replyError?.message || replyError);
      });
    }
  } finally {
    if (finishSpideyDispatch) {
      finishSpideyDispatch(spideyDispatchHandled || interaction.replied || interaction.deferred);
    }
  }
});

try {
  require("./src/features/reaction-roles/reaction-roles.handler.cjs").registerReactionRolesHandler(client);
  console.log("✅ Reaction role add/remove handlers registered");
} catch (err) {
  console.error("❌ Failed to register reaction role handlers:", err.message);
}

try {
  require("./src/features/server-messages/server-messages.handler.cjs").initialize(
    client,
    path.join(__dirname, "config.json")
  );
  console.log("✅ Welcome/goodbye member event handlers registered");
} catch (err) {
  console.error("❌ Failed to register welcome/goodbye handlers:", err.message);
}

client.on('messageCreate', async message => {
  try {
    if (await handleSpideyPrefix(message, { client })) return;
  } catch (e) {
    console.error('[COMMANDS] prefix handler failed:', e);
  }
});


// Track only new activity; historical totals are never fabricated.
client.on("messageCreate", message => {
  try { serverStatistics.trackMessage(message); }
  catch (error) { console.error("[server-statistics] message tracking failed:", error.message); }
});
client.on("guildMemberRemove", member => {
  try { serverStatistics.trackLeave(member); }
  catch (error) { console.error("[server-statistics] leave tracking failed:", error.message); }
});
client.on("guildMemberAdd", async member => {
  try { serverStatistics.trackJoin(member); }
  catch (error) { console.error("[server-statistics] join tracking failed:", error.message); }
  try {
    const cfg = getGuildConfig(member.guild.id);
    const verification = cfg.verification || {};
    const minimumDays = Math.max(0, Math.min(3650, Number(verification.minimumAccountAgeDays) || 0));
    const ageDays = Math.max(0, (Date.now() - member.user.createdTimestamp) / 86400000);
    const quarantineRoleId = String(verification.quarantineRoleId || '');
    if (minimumDays <= 0 || ageDays >= minimumDays || !quarantineRoleId) return;
    const role = await member.guild.roles.fetch(quarantineRoleId).catch(() => null);
    const botMember = member.guild.members.me || await member.guild.members.fetchMe().catch(() => null);
    if (!role || !botMember || role.managed || role.id === member.guild.id ||
        !botMember.permissions.has(PermissionFlagsBits.ManageRoles) ||
        botMember.roles.highest.comparePositionTo(role) <= 0) {
      console.warn('[ACCOUNT AGE] Cannot quarantine new member', member.id, 'in guild', member.guild.id, '- check role and Manage Roles hierarchy.');
      await sendVerificationLog(member.guild, cfg, 'Account-age issue — quarantine failed on join', 'Member: <@' + member.id + '> (' + member.id + ')\nAccount age: ' + ageDays.toFixed(2) + ' days\nMinimum required: ' + minimumDays + ' days\nQuarantine role: <@&' + quarantineRoleId + '>\nSPIDEY BOT could not assign quarantine; check Manage Roles and role hierarchy.', 0xe74c3c);
      return;
    }
    if (!member.roles.cache.has(role.id)) {
      await member.roles.add(role, 'Account age below the server verification minimum');
      console.log('[ACCOUNT AGE] Quarantined member', member.id, 'account age', ageDays.toFixed(1), 'days; minimum', minimumDays, 'days. No kick, ban, or mute performed.');
      await sendVerificationLog(member.guild, cfg, 'Account-age quarantine applied', 'Member: <@' + member.id + '> (' + member.id + ')\nAccount age: ' + ageDays.toFixed(2) + ' days\nMinimum required: ' + minimumDays + ' days\nAssigned role: <@&' + role.id + '>\nAction: quarantined. No kick, ban, or mute.', 0xe67e22);
    }
  } catch (error) {
    console.error('[ACCOUNT AGE] Join screening failed:', error.message || error);
    const cfg = getGuildConfig(member.guild.id);
    await sendVerificationLog(member.guild, cfg, 'Account-age screening error', 'Member: <@' + member.id + '> (' + member.id + ')\nError: ' + String(error?.message || error).slice(0, 1200), 0xe74c3c);
  }
});

const token = process.env.TOKEN || "";
let botLoggedIn = false;

// ============== MUSIC PLAYER ==============
const player = new Player(client, {
  skipFFmpeg: false,
  enableLavalink: false,
  deafenOnJoin: true
});
player.extractors.loadMulti(DefaultExtractors);

player.on("trackStart", (queue, track) => {
  console.log(`🎵 Now playing: ${track.title}`);
});

player.on("error", (queue, error) => {
  console.error("Music player error:", error);
});

player.on("connectionError", (queue, error) => {
  console.error("Connection error:", error);
});

// ============== READY EVENT ==============
client.once("clientReady", async () => {
  botLoggedIn = true;
  serverStatChannels.refreshAll(client).catch(error => console.error("[stat-channels] Initial refresh failed:", error.message));
  if (!global.__spideyStatChannelRefreshTimer) {
    global.__spideyStatChannelRefreshTimer = setInterval(() => {
      serverStatChannels.refreshAll(client).catch(error => console.error("[stat-channels] Scheduled refresh failed:", error.message));
    }, 5 * 60 * 1000);
    if (typeof global.__spideyStatChannelRefreshTimer.unref === "function") global.__spideyStatChannelRefreshTimer.unref();
  }
  socialStatistics.refreshAll(client).catch(error => console.error("[social-statistics] Initial refresh failed:", error.message));
  if (!global.__spideySocialStatisticsRefreshTimer) {
    global.__spideySocialStatisticsRefreshTimer = setInterval(() => {
      socialStatistics.refreshAll(client).catch(error => console.error("[social-statistics] Scheduled refresh failed:", error.message));
    }, 5 * 60 * 1000);
    if (typeof global.__spideySocialStatisticsRefreshTimer.unref === "function") global.__spideySocialStatisticsRefreshTimer.unref();
  }
  try {
    const socialNotificationsHandler = require('./src/features/social-notifications/social-notifications.handler.cjs');
    socialNotificationsHandler.startPolling(client);
  } catch (error) {
    console.error('[Social Alerts] Could not start polling:', error.message);
  }
  console.log(`✅ Logged in as ${client.user.tag}`);
  try {
    const { execSync } = require('child_process');
    const commit = execSync('git rev-parse --short HEAD 2>/dev/null').toString().trim();
    console.log(`🔁 Running commit: ${commit} (pid:${process.pid})`);
  } catch (err) {
    console.log('🔁 Running commit: unknown');
  }
  client.user.setActivity("Swinging around", { type: ActivityType.Watching });
  console.log(`📡 guildMemberAdd listeners registered: ${client.listenerCount("guildMemberAdd")} (pid ${process.pid})`);
  player.on("error", (queue, error) => {
    console.error("Music player error:", error);
  });

  // Publish /ask globally so the application qualifies for Discord's Supports
  // Commands badge. Keep all other built-ins guild-scoped to avoid duplicate entries.
  // Existing server-specific custom commands are preserved.
  try {
    const rest = new REST({ version: '10' }).setToken(token);
    const commands = spideyCommands.map(cmd => cmd.toJSON());
    const builtInNames = new Set(commands.map(command => String(command.name).toLowerCase()));
    const globalCommands = commands.filter(command => command.name === 'ask');
    const guildCommands = commands.filter(command => command.name !== 'ask');

    const globalResult = await rest.put(Routes.applicationCommands(client.user.id), { body: globalCommands });
    console.log(`🌐 Registered ${globalResult.length} global slash command(s) for the Supports Commands badge.`);

    for (const guild of client.guilds.cache.values()) {
      const route = Routes.applicationGuildCommands(client.user.id, guild.id);
      const existing = await rest.get(route);
      const retainedCustom = (Array.isArray(existing) ? existing : [])
        .filter(command => !builtInNames.has(String(command.name).toLowerCase()))
        .map(command => {
          const clean = {
            name: command.name,
            description: command.description,
            type: command.type || 1,
            options: command.options || []
          };
          for (const key of ['default_member_permissions', 'dm_permission', 'nsfw', 'contexts', 'integration_types']) {
            if (command[key] !== undefined) clean[key] = command[key];
          }
          return clean;
        });

      const merged = [...guildCommands, ...retainedCustom].slice(0, 100);
      const result = await rest.put(route, { body: merged });
      console.log(`✅ Registered ${guildCommands.length} guild built-in commands and preserved ${retainedCustom.length} custom commands for ${guild.id} (${guild.name}); total ${result.length}.`);
    }
  } catch (error) {
    console.error('[Slash command registration] Failed:', error.message || error);
  }

  // Avoid a bulk Gateway member request at startup. Discord can rate-limit
  // opcode 8, and guild.memberCount remains available without fetching everyone.
  console.log('📊 Skipping bulk member pre-fetch; using Discord guild counts and cached member data.');
});

// Reusable function to register slash commands
async function registerSlashCommands(forceOverwrite = false) {
  if (!token) {
    console.warn('No Discord TOKEN provided — cannot register slash commands');
    return;
  }

  try {
    const rest = new REST({ version: '10' }).setToken(token);
    const commands = spideyCommands.map(cmd => cmd.toJSON());
    const globalCommands = commands.filter(command => command.name === 'ask');
    const guildCommands = commands.filter(command => command.name !== 'ask');
    await rest.put(Routes.applicationCommands(client.user.id), { body: globalCommands });
    const rawGuildIds = process.env.REGISTER_GUILD_IDS || process.env.GUILD_ID || '';
    const guildIds = rawGuildIds
      .split(',')
      .map(id => id.trim())
      .filter(Boolean);
    if (guildIds.length === 0) guildIds.push(...client.guilds.cache.keys());
    
    if (guildIds.length > 0) {
      console.log(`📝 Registering ${guildCommands.length} guild commands (plus ${globalCommands.length} global command) to ${guildIds.length} guild(s)...`);
      console.log('⏳ Guild registration is usually near-instant...');

      const results = [];
      for (const guildId of guildIds) {
        // First fetch and delete existing commands
        if (forceOverwrite) {
          try {
            const existing = await rest.get(Routes.applicationGuildCommands(client.user.id, guildId));
            if (Array.isArray(existing)) {
              for (let i = 0; i < existing.length; i++) {
                const cmd = existing[i];
                try {
                  await rest.delete(Routes.applicationGuildCommand(client.user.id, guildId, cmd.id));
                  if (i > 0 && i % 5 === 0) {
                    await new Promise(r => setTimeout(r, 250));
                  }
                } catch(e) {}
              }
            }
          } catch(e) {}
        }
        
        const startTime = Date.now();
        const data = await rest.put(
          Routes.applicationGuildCommands(client.user.id, guildId),
          { body: guildCommands }
        );
        const duration = Date.now() - startTime;
        const count = Array.isArray(data) ? data.length : guildCommands.length;
        console.log(`✅ Registered ${count} commands for guild ${guildId} (took ${duration}ms)`);
        results.push({ guildId, count });
      }

      return { success: true, count: commands.length, guilds: results };
    }

    console.warn('No guild IDs available; refusing to register slash commands globally.');
    return { success: false, error: 'No guild IDs available for guild-scoped registration.' };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error('❌ Failed to register slash commands:', errMsg);
    return { success: false, error: errMsg };
  }
}

// ============== API ENDPOINTS FOR DASHBOARD ==============
// Social alert API used by the Twitch, YouTube, TikTok and Kick dashboard panels.
app.locals.discordClient = client;
app.use('/api/social-notifications', require('./src/features/social-notifications/social-notifications.routes.cjs'));

app.get('/api/config', (req, res) => {
  const config = loadConfig();
  const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&scope=bot&permissions=8`;
  res.json({
    clientId: DISCORD_CLIENT_ID,
    botName: "SPIDEY BOT",
    inviteUrl: inviteUrl,
    guilds: config.guilds || {}
  });
});

app.post('/api/save-config', (req, res) => {
  const { guildId, updates } = req.body;
  if (!guildId || !updates) return res.status(400).json({ error: 'Missing guildId or updates' });
  
  const config = loadConfig();
  if (!config.guilds[guildId]) {
    config.guilds[guildId] = getGuildConfig(guildId);
  }
  
  config.guilds[guildId] = { ...config.guilds[guildId], ...updates };
  saveConfig(config);
  res.json({ success: true, config: config.guilds[guildId] });
});

app.get('/api/guilds', async (req, res) => {
  try {
    const guilds = client.guilds.cache.map(g => ({
      id: g.id,
      name: g.name,
      icon: g.icon,
      memberCount: g.memberCount
    }));
    res.json(guilds);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch guilds' });
  }
});


// ============== WELCOME NEW MEMBERS ==============
// Handled by modular server-messages and invites handlers

// ============== MEMBER LEAVES ==============
// Handled by modular server-messages and invites handlers

// ============== MEMBER UPDATES (BOOSTS, ROLES) ==============
// Handled by modular server-messages handler

// ============== ROLE EVENTS ==============
// Tracked by modular server-guard handler

// ============== CHANNEL EVENTS ==============
// Tracked by modular server-guard handler

// ============== ANTI-NUKE ==============
// Handled by modular server-guard handler

// ============== MESSAGE LOGGING ==============
// Handled by modular logging handler

// ============== REACTION ROLE HANDLERS ==============
// Handled by modular reaction-roles handler

// ============== MESSAGE COMMANDS ==============
client.on("messageCreate", async (msg) => {
  if (msg.author.bot && !msg.guild.config?.messageCountingBots) return;
  if (!msg.member) return;
  if (await handleSpideyPrefix(msg, { client })) return;
  
  // LOAD FRESH CONFIG FROM DASHBOARD FOR ALL FEATURES
  const guildConfig = getGuildConfig(msg.guild.id);

  // ============== SERVER GUARD: LINK SCANNING ==============
  const lsConfig = guildConfig.linkScanning || {};
  if (lsConfig.enabled !== false && !msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
    const urlRegex = /https?:\/\/([^\s\/]+)/gi;
    let match;
    while ((match = urlRegex.exec(msg.content)) !== null) {
      const domain = match[1].toLowerCase();
      let blocked = false;
      let reason = '';

      if (lsConfig.detectPhishing !== false && PHISH_DOMAINS.some(p => domain.includes(p))) {
        blocked = true; reason = 'Phishing link detected';
      }
      if (lsConfig.blockScamSites !== false && (domain.includes('free-nitro') || domain.includes('gift-discord') || domain.includes('steam-community') || domain.includes('robux-free'))) {
        blocked = true; reason = 'Scam site blocked';
      }
      // Discord invite links from other servers
      if (lsConfig.blockScamSites !== false && (domain.includes('discord.gg') || domain.includes('discordapp.com/invite'))) {
        blocked = true; reason = 'Unauthorized invite link';
      }

      if (blocked) {
        try {
          await msg.delete();
          await msg.channel.send(`🚫 **Link blocked** — ${reason}. Message from ${msg.author} was removed.`);
          sendAuditLog(msg.guild, guildConfig, '🔗 Link Blocked', `**User:** ${msg.author.tag}\n**Reason:** ${reason}\n**Domain:** ${domain}`, 0xED4245);
        } catch (e) { console.error('Link scan action failed:', e.message); }
        return;
      }
    }
  }

  // ============== SERVER GUARD: RATE LIMITING ==============
  const rlConfig = guildConfig.rateLimiting || {};
  if (rlConfig.enabled !== false && !msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
    const key = `${msg.guild.id}:${msg.author.id}`;
    const now = Date.now();
    if (!userRateLimit.has(key)) userRateLimit.set(key, { timestamps: [] });
    const rl = userRateLimit.get(key);
    rl.timestamps.push(now);
    rl.timestamps = rl.timestamps.filter(t => now - t < 60000);
    const perMin = rlConfig.requestsPerMin || 100;

    if (rl.timestamps.length > perMin) {
      const action = (rlConfig.action || 'throttle').toLowerCase();
      try {
        if (action === 'kick') {
          await msg.member.kick('SpideyBot Rate Limit exceeded');
          sendAuditLog(msg.guild, guildConfig, '📊 Rate Limit KICK', `${msg.author.tag} kicked for exceeding ${perMin} msgs/min`, 0xFF6B6B);
        } else if (action === 'block') {
          await msg.member.timeout(10 * 60 * 1000, 'SpideyBot Rate Limit: temp block');
          sendAuditLog(msg.guild, guildConfig, '📊 Rate Limit BLOCK', `${msg.author.tag} blocked 10min for exceeding ${perMin} msgs/min`, 0xFFBD39);
        } else {
          await msg.member.timeout(60 * 1000, 'SpideyBot Rate Limit: throttle');
          sendAuditLog(msg.guild, guildConfig, '📊 Rate Limit Throttle', `${msg.author.tag} throttled for exceeding ${perMin} msgs/min`, 0xFFBD39);
        }
      } catch (e) { console.error('Rate limit action failed:', e.message); }
      rl.timestamps = [];
      return;
    }
  }

  // ============== PERMISSIONS FROM DASHBOARD ==============
  if (msg.content.startsWith("/")) {
    const permissions = guildConfig.permissions || {};
    if (permissions.membersOnly) {
      const hasMembersRole = msg.member.roles.cache.some(role => role.name === "Members");
      if (!hasMembersRole && !msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return msg.reply("❌ Only members with the **@Members** role can use bot commands!");
      }
    }
  }

  // ============== PERMISSIONS FROM DASHBOARD ==============

  // Message Statistics
  if (msg.content === "/stats") {
    const messageCounting = guildConfig.messageCounting || {};
    const userCount = Object.keys(messageCounting.byUser || {}).length;
    const channelCount = Object.keys(messageCounting.byChannel || {}).length;
    const userMessages = messageCounting.byUser?.[msg.author.id] || 0;
    const topUsers = Object.entries(messageCounting.byUser || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([userId, count]) => `<@${userId}>: **${count}**`)
      .join("\n");

    const statsEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("📊 Message Statistics")
      .addFields(
        { name: "📈 Total Messages", value: `${messageCounting.totalMessages || 0}`, inline: true },
        { name: "👥 Active Users", value: `${userCount}`, inline: true },
        { name: "💬 Active Channels", value: `${channelCount}`, inline: true },
        { name: "📝 Your Messages", value: `${userMessages}`, inline: true },
        { name: "🏆 Top 5 Messengers", value: topUsers || "No data yet" }
      )
      .setFooter({ text: "SPIDEY BOT • Message Counter" })
      .setTimestamp();

    return msg.reply({ embeds: [statsEmbed] });
  }

  // Bot Status
  if (msg.content === "/ping") {
    const uptime = process.uptime();
    const hours = Math.floor(uptime / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);
    const seconds = Math.floor(uptime % 60);
    const memory = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
    const guilds = client.guilds.cache.size;
    const activeQueues = player.queues.size;

    const statusEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("🤖 SPIDEY BOT - Status")
      .addFields(
        { name: "🔌 Latency", value: `${client.ws.ping}ms`, inline: true },
        { name: "⏱️ Uptime", value: `${hours}h ${minutes}m ${seconds}s`, inline: true },
        { name: "🖥️ Memory", value: `${memory}MB`, inline: true },
        { name: "🏢 Servers", value: `${guilds}`, inline: true },
        { name: "🎵 Active Music", value: `${activeQueues} queue${activeQueues !== 1 ? "s" : ""}`, inline: true },
        { name: "👤 Bot Version", value: "v2.0", inline: true },
        { name: "Status", value: "✅ **ONLINE** - All systems operational!", inline: false }
      )
      .setFooter({ text: "SPIDEY BOT • Always ready to serve" })
      .setTimestamp();

    return msg.reply({ embeds: [statusEmbed] });
  }

  // List all active roles
  if (msg.content === "/list-roles") {
    const categories = guildConfig.roleCategories || {};
    console.log(`DEBUG: /list-roles invoked - categories keys: ${Object.keys(categories).length}`);
    if (Object.keys(categories).length === 0) {
      return msg.reply("❌ No role categories created yet! Use `/create-category [name]` to get started.");
    }

    const fields = Object.entries(categories).map(([catName, catData]) => {
      const roles = Array.isArray(catData) ? catData : (catData.roles || []);
      const banner = !Array.isArray(catData) && catData.banner ? " 🎬" : "";
      return {
        name: catName + banner,
        value: roles.length > 0 ? roles.map(r => `• ${r.name}`).join("\n") : "No roles",
        inline: false
      };
    });

    const rolesEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("📋 Active Role Categories")
      .setDescription("🎬 = Has a banner image")
      .addFields(...fields)
      .setFooter({ text: "SPIDEY BOT" });
    return msg.reply({ embeds: [rolesEmbed] });
  }

  // Create a new category
  if (msg.content.startsWith("/create-category ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can create categories!");
    }
    const categoryName = msg.content.slice(18).trim();
    if (!categoryName) return msg.reply("Usage: /create-category [name]");
    const categories = guildConfig.roleCategories || {};
    if (categories[categoryName]) return msg.reply(`❌ Category "${categoryName}" already exists!`);
    categories[categoryName] = { roles: [], banner: null };
    updateGuildConfig(msg.guild.id, { roleCategories: categories });
    addActivity(msg.guild.id, "📂", msg.author.username, `created category: ${categoryName}`);
    return msg.reply(`✅ Created category: **${categoryName}**\n\n*Tip: Use \`/set-category-banner ${categoryName} [gif-url]\` to add a banner!*`);
  }

  // Add a role to a category
  if (msg.content.startsWith("/addrole ")) {
    // Guild-only command
    if (!msg.guild) {
      return msg.reply("❌ This command only works in servers!");
    }
    
    // Admin permission check
    if (!msg.member?.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    
    try {
      const args = msg.content.slice(9).trim().split(" ");
      const categoryName = args[0];
      const roleName = args[1];
      const roleId = args[2];
      
      if (!categoryName || !roleName || !roleId) {
        return msg.reply("Usage: /addrole [category] [role name] [role ID]\n\nExample: /addrole Gaming Minecraft 123456789");
      }
      
      // Verify role ID is valid and exists in guild
      const role = await msg.guild.roles.fetch(roleId).catch(() => null);
      if (!role) {
        return msg.reply(`❌ Role with ID \`${roleId}\` not found in this server! Make sure the ID is correct.`);
      }
      
      const categories = guildConfig.roleCategories || {};
      if (!categories[categoryName]) {
        return msg.reply(`❌ Category "${categoryName}" doesn't exist!\n\nCreate it first with: \`/create-category ${categoryName}\``);
      }
      
      const catData = Array.isArray(categories[categoryName]) 
        ? { roles: categories[categoryName], banner: null } 
        : categories[categoryName];
      
      if (catData.roles.some(r => r.name === roleName)) {
        return msg.reply(`❌ Role "${roleName}" is already in category "${categoryName}"!`);
      }
      
      catData.roles.push({ name: roleName, id: roleId });
      categories[categoryName] = catData;
      updateGuildConfig(msg.guild.id, { roleCategories: categories });
      addActivity(msg.guild.id, "➕", msg.author.username, `added role: ${roleName} to ${categoryName}`);
      return msg.reply(`✅ Added **${roleName}** (${role}) to category **${categoryName}**\n\n*Tip: Use \`/setupcategory ${categoryName}\` to post reaction roles!*`);
    } catch (err) {
      console.error(`❌ Error adding role: ${err.message}`);
      return msg.reply(`❌ Error adding role. Please check the role ID and try again.`);
    }
  }

  // Remove a role from a category
  if (msg.content.startsWith("/removerole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const args = msg.content.slice(12).trim().split(" ");
    const categoryName = args[0];
    const roleName = args[1];
    if (!categoryName || !roleName) {
      return msg.reply("Usage: /removerole [category] [role name]");
    }
    const categories = guildConfig.roleCategories || {};
    if (!categories[categoryName]) return msg.reply(`❌ Category "${categoryName}" not found!`);
    const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName], banner: null } : categories[categoryName];
    const index = catData.roles.findIndex(r => r.name === roleName);
    if (index === -1) return msg.reply(`❌ Role "${roleName}" not found in this category!`);
    catData.roles.splice(index, 1);
    categories[categoryName] = catData;
    updateGuildConfig(msg.guild.id, { roleCategories: categories });
    addActivity(msg.guild.id, "➖", msg.author.username, `removed role: ${roleName} from ${categoryName}`);
    return msg.reply(`✅ Removed **${roleName}** from **${categoryName}**`);
  }

  // Set category banner
  if (msg.content.startsWith("/set-category-banner ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set banners!");
    }
    const args = msg.content.slice(22).trim().split(" ");
    const categoryName = args[0];
    const bannerUrl = args.slice(1).join(" ");
    if (!categoryName || !bannerUrl) {
      return msg.reply("Usage: /set-category-banner [category] [gif-url]\n\nExample: /set-category-banner Gaming https://example.com/gaming.gif");
    }
    const categories = guildConfig.roleCategories || {};
    if (!categories[categoryName]) return msg.reply(`❌ Category "${categoryName}" not found!`);
    const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName], banner: null } : categories[categoryName];
    catData.banner = bannerUrl;
    categories[categoryName] = catData;
    updateGuildConfig(msg.guild.id, { roleCategories: categories });
    addActivity(msg.guild.id, "🎬", msg.author.username, `set banner for category: ${categoryName}`);
    return msg.reply(`✅ Banner set for **${categoryName}**!\n\n*Use \`/setup-category ${categoryName}\` to see it in action!*`);
  }

  // Delete a category
  if (msg.content.startsWith("/delete-category ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can delete categories!");
    }
    const categoryName = msg.content.slice(18).trim();
    if (!categoryName) return msg.reply("Usage: /delete-category [name]");
    const categories = guildConfig.roleCategories || {};
    if (!categories[categoryName]) return msg.reply(`❌ Category "${categoryName}" not found!`);
    delete categories[categoryName];
    updateGuildConfig(msg.guild.id, { roleCategories: categories });
    addActivity(msg.guild.id, "🗑️", msg.author.username, `deleted category: ${categoryName}`);
    return msg.reply(`✅ Deleted category: **${categoryName}**`);
  }

  // ============== ECONOMY SYSTEM ==============
  if (msg.content === "/balance") {
    const economy = guildConfig.economy || {};
    const balance = economy[msg.author.id] || 0;
    const balanceEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("💰 Your Balance")
      .setDescription(`You have **${balance} coins** 🪙`)
      .setFooter({ text: "SPIDEY BOT Economy" });
    return msg.reply({ embeds: [balanceEmbed] });
  }

  if (msg.content === "/daily") {
    const economy = guildConfig.economy || {};
    const lastDaily = economy[msg.author.id + "_daily"] || 0;
    const now = Date.now();
    if (now - lastDaily < 86400000) {
      const remaining = Math.ceil((86400000 - (now - lastDaily)) / 3600000);
      return msg.reply(`⏳ You can claim your daily reward in ${remaining} hours!`);
    }
    const reward = 100;
    economy[msg.author.id] = (economy[msg.author.id] || 0) + reward;
    economy[msg.author.id + "_daily"] = now;
    updateGuildConfig(msg.guild.id, { economy });
    return msg.reply(`✅ Claimed daily reward! You got **${reward} coins** 🪙`);
  }

  if (msg.content.startsWith("/work")) {
    const economy = guildConfig.economy || {};
    const lastWork = economy[msg.author.id + "_work"] || 0;
    if (Date.now() - lastWork < 300000) {
      return msg.reply("⏳ You need to wait 5 minutes between work shifts!");
    }
    const earnings = Math.floor(Math.random() * 50) + 25;
    economy[msg.author.id] = (economy[msg.author.id] || 0) + earnings;
    economy[msg.author.id + "_work"] = Date.now();
    updateGuildConfig(msg.guild.id, { economy });
    return msg.reply(`💼 You worked and earned **${earnings} coins**! 🪙`);
  }

  if (msg.content.startsWith("/transfer ")) {
    const args = msg.content.slice(11).trim().split(" ");
    const target = msg.mentions.users.first();
    const amount = parseInt(args[1]);
    if (!target || !amount || amount <= 0) return msg.reply("Usage: /transfer @user [amount]");
    const economy = guildConfig.economy || {};
    const senderBalance = economy[msg.author.id] || 0;
    if (senderBalance < amount) return msg.reply(`❌ Insufficient funds! You only have ${senderBalance} coins.`);
    economy[msg.author.id] = senderBalance - amount;
    economy[target.id] = (economy[target.id] || 0) + amount;
    updateGuildConfig(msg.guild.id, { economy });
    return msg.reply(`✅ Transferred **${amount} coins** to ${target.toString()}! 🪙`);
  }

   // ============== LEVELING SYSTEM ==============
   if (msg.content === "/level" || msg.content === "/xp") {
     const levels = guildConfig.levels || {};
     const xp = levels[msg.author.id + "_xp"] || 0;
     const xpLevelConfig = guildConfig['xp-levels'] || {};
     const xpPerLevel = xpLevelConfig.xpPerLevel || 500;
     const level = Math.floor(xp / xpPerLevel);
     const nextLevelXp = (level + 1) * xpPerLevel;
     const levelEmbed = new EmbedBuilder()
       .setColor('#9151ff')
       .setTitle("💎 Your XP Status")
       .addFields(
         { name: "Level", value: `${level}`, inline: true },
         { name: "XP", value: `${xp} XP`, inline: true },
         { name: "Next Level", value: `${nextLevelXp} XP to Level ${level + 1}`, inline: false }
       )
       .setFooter({ text: "SPIDEY BOT Leveling" });
    return msg.reply({ embeds: [levelEmbed] });
  }

  function awardGameXp(userId, gameType) {
    const gameXpConfig = guildConfig['game-xp'] || {};
    const xpAmount = gameXpConfig[gameType] || 25;
    if (!guildConfig.levels) guildConfig.levels = {};
    guildConfig.levels[userId + "_xp"] = (guildConfig.levels[userId + "_xp"] || 0) + xpAmount;
    return xpAmount;
  }

  if (msg.content === "/leaderboard") {
    const levels = guildConfig.levels || {};
    const sorted = Object.entries(levels)
      .filter(([k, v]) => !k.includes("_"))
      .map(([userId, level]) => ({ userId, level }))
      .sort((a, b) => b.level - a.level)
      .slice(0, 10);

    const leaderboardEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("🏆 Server Leaderboard")
      .setDescription(sorted.length === 0 ? "No data yet!" : sorted.map((e, i) => `**${i + 1}.** <@${e.userId}> - Level ${e.level}`).join("\n"))
      .setFooter({ text: "SPIDEY BOT Leaderboard" });
    return msg.reply({ embeds: [leaderboardEmbed] });
  }

   // Gain XP on message (every message)
   if (!guildConfig.levels) guildConfig.levels = {};
   const levels = guildConfig.levels;
   const xpLevelConfig = guildConfig['xp-levels'] || {};
   const xpSettings = guildConfig.xpSettings || {};
   const xpPerMsg = xpLevelConfig.xpPerMessage || xpSettings.perMessage || 15;
   const xpGain = xpPerMsg;
   levels[msg.author.id + "_xp"] = (levels[msg.author.id + "_xp"] || 0) + xpGain;
   const currentLevel = levels[msg.author.id] || 0;
   const xpPerLevel = xpLevelConfig.xpPerLevel || xpSettings.perLevel || 500;
   const xpNeeded = (currentLevel + 1) * xpPerLevel;
   if (levels[msg.author.id + "_xp"] >= xpNeeded) {
     levels[msg.author.id] = currentLevel + 1;
     levels[msg.author.id + "_xp"] = 0;
     updateGuildConfig(msg.guild.id, { levels });
     msg.reply(`🎉 ${msg.author} leveled up to **Level ${currentLevel + 1}**!`).catch(() => {});
     
     // Send level-up announcement if channel is configured
     if (xpLevelConfig.announcementChannel) {
       const announceChannel = msg.guild.channels.cache.get(xpLevelConfig.announcementChannel);
       if (announceChannel && xpLevelConfig.announceLevelUps !== false) {
         announceChannel.send(`${msg.author} just reached Level ${currentLevel + 1}!`).catch(() => {});
       }
     }
     
     // Handle level roles
     const levelRoles = xpLevelConfig.levelRoles || guildConfig.levelRoles || {};
     const newRoleId = levelRoles[`level_${currentLevel + 1}`];
     const keepOldRoles = guildConfig.keepOldLevelRoles !== false;
     
     try {
       if (!keepOldRoles) {
         for (let oldLvl = 1; oldLvl <= currentLevel; oldLvl++) {
           const oldRoleId = levelRoles[`level_${oldLvl}`];
           if (oldRoleId) {
             const oldRole = msg.guild.roles.cache.get(oldRoleId);
             if (oldRole && msg.member && msg.member.roles.cache.has(oldRoleId)) {
               await msg.member.roles.remove(oldRole).catch(() => {});
             }
           }
         }
       }
       if (newRoleId && msg.member) {
         const newRole = msg.guild.roles.cache.get(newRoleId);
         if (newRole) await msg.member.roles.add(newRole).catch(() => {});
       }
     } catch (err) {
       console.error(`❌ Failed to manage level roles: ${err.message}`);
     }
     
     // Auto-update nickname if enabled
     if (xpLevelConfig.autoNickname === true && msg.member) {
       try {
         const nickTemplate = xpLevelConfig.nicknameTemplate || "{name} {level}";
         const nick = nickTemplate
           .replace(/{name}/g, msg.member.displayName || msg.author.username)
           .replace(/{level}/g, (currentLevel + 1).toString());
         if (msg.member.manageable) {
           await msg.member.setNickname(nick).catch(() => {});
         }
       } catch(e) {
         console.error(`Failed to set nickname: ${e.message}`);
       }
     }
    } else {
      updateGuildConfig(msg.guild.id, { levels });
    }


  if (msg.content.startsWith("/filter-toggle")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can toggle the filter!");
    }
    const newState = !guildConfig.profanityFilterEnabled;
    updateGuildConfig(msg.guild.id, { profanityFilterEnabled: newState });
    return msg.reply(`✅ Profanity filter is now **${newState ? "ON" : "OFF"}**`);
  }

  // ============== LINK FILTERING ==============
  if (msg.content.startsWith("/link-filter ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can toggle link filter!");
    }
    const newState = !guildConfig.linkFilterEnabled;
    updateGuildConfig(msg.guild.id, { linkFilterEnabled: newState });
    return msg.reply(`✅ Link filter is now **${newState ? "ON" : "OFF"}**`);
  }

  // ============== TICKET SYSTEM ==============
  // Handled by modular tickets handler

  // ============== CUSTOM COMMANDS ==============
  // Handled by modular custom-commands handler

  // ============== COMMUNITY TOOLS ==============
  if (msg.content === "/suggest") {
    return msg.reply("Usage: /suggest [your suggestion]");
  }

  if (msg.content.startsWith("/suggest ")) {
    const suggestion = msg.content.slice(10).trim();
    if (!suggestion) return msg.reply("Usage: /suggest [your suggestion]");
    const suggestionsChannel = guildConfig.suggestionsChannelId ? msg.guild.channels.cache.get(guildConfig.suggestionsChannelId) : null;
    if (!suggestionsChannel) return msg.reply("❌ Suggestions channel not configured! Admin needs to set it with `/config-suggestions #channel`");

    const suggestionEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("📝 New Suggestion")
      .setDescription(suggestion)
      .setAuthor({ name: msg.author.username, iconURL: msg.author.displayAvatarURL() })
      .setFooter({ text: "React with 👍 or 👎 to vote" });

    const suggestionMsg = await suggestionsChannel.send({ embeds: [suggestionEmbed] });
    await suggestionMsg.react("👍");
    await suggestionMsg.react("👎");
    return msg.reply("✅ Suggestion submitted!");
  }

  if (msg.content.startsWith("/config-suggestions ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure channels!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-suggestions #channel");
    updateGuildConfig(msg.guild.id, { suggestionsChannelId: channel.id });
    return msg.reply(`✅ Suggestions channel set to ${channel}`);
  }

  // ============== FUN COMMANDS ==============
  if (msg.content === "/8ball") {
    const responses = ["Yes! 🎯", "No! ❌", "Maybe... 🤔", "Absolutely! ✅", "Not likely! 😅", "Ask again later 🔮", "Definitely! 💯", "I don't think so 👎"];
    return msg.reply(responses[Math.floor(Math.random() * responses.length)]);
  }

  function trackGameWin(userId, gameType, amount = 1) {
    if (!guildConfig.levels) guildConfig.levels = {};
    const key = userId + "_" + gameType;
    guildConfig.levels[key] = (guildConfig.levels[key] || 0) + amount;
  }

  // Track gambling wins
  if (msg.content.startsWith("/gamble ") || msg.content.startsWith("/bet ")) {
    // This would be where gambling win tracking happens
    // For now just track the game as played
  }

  if (msg.content === "/dice") {
    const roll = Math.floor(Math.random() * 6) + 1;
    const xpGain = awardGameXp(msg.author.id, 'dice');
    trackGameWin(msg.author.id, 'dice', 1);
    return msg.reply(`🎲 You rolled a **${roll}**! (+${xpGain} XP)`);
  }

  if (msg.content === "/coin") {
    const flip = Math.random() < 0.5 ? "Heads" : "Tails";
    const xpGain = awardGameXp(msg.author.id, 'coinflip');
    trackGameWin(msg.author.id, 'coinflip', 1);
    return msg.reply(`🪙 **${flip}**! (+${xpGain} XP)`);
  }

  if (msg.content === "/trivia") {
    const trivia = [
      { question: "What is the capital of France?", answer: "Paris" },
      { question: "What is 2 + 2?", answer: "4" },
      { question: "What is the largest planet?", answer: "Jupiter" }
    ];
    const q = trivia[Math.floor(Math.random() * trivia.length)];
    const xpGain = awardGameXp(msg.author.id, 'trivia');
    trackGameWin(msg.author.id, 'trivia', 1);
    const triviaEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("🧠 Trivia Question (+" + xpGain + " XP)")
      .setDescription(q.question)
      .setFooter({ text: `Answer: ${q.answer}` });
    return msg.reply({ embeds: [triviaEmbed] });
  }

  if (msg.content === "/rps") {
    return msg.reply("Usage: /rps [rock/paper/scissors]");
  }

  if (msg.content.startsWith("/rps ")) {
    const choices = ["rock", "paper", "scissors"];
    const userChoice = msg.content.slice(6).trim().toLowerCase();
    if (!choices.includes(userChoice)) return msg.reply("Choose: rock, paper, or scissors!");
    const botChoice = choices[Math.floor(Math.random() * choices.length)];
    const results = {
      "rock_scissors": "You won! 🎉",
      "paper_rock": "You won! 🎉",
      "scissors_paper": "You won! 🎉",
      "rock_rock": "It's a tie! 🤝",
      "paper_paper": "It's a tie! 🤝",
      "scissors_scissors": "It's a tie! 🤝"
    };
    const key = userChoice + "_" + botChoice;
    const result = results[key] || "I won! 😎";
    return msg.reply(`You chose **${userChoice}**, I chose **${botChoice}**\n${result}`);
  }

  // ============== DEVELOPERS ==============
  if (msg.content === "/developers") {
    const developersEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("👨‍💻 SPIDEY BOT Developers")
      .setDescription("Meet the team behind SPIDEY BOT!")
      .addFields(
        { name: "🕷️ Main Developer", value: "Peter Burke", inline: false },
        { name: "💜 Support", value: "Join our developer community to help shape SPIDEY BOT's future!", inline: false }
      )
      .addFields(
        { name: "🔗 Developer Discord", value: "[Join the Dev Server](https://discord.gg/spideybotdev)", inline: true }
      )
      .setFooter({ text: "Want to contribute? Join our Discord!" });
    return msg.reply({ embeds: [developersEmbed] });
  }

  // Help - List all user commands
  if (msg.content === "/help") {
    // Organize commands by category and subsection
    const categoryMap = {};
    Object.entries(COMMANDS_META).forEach(([name, meta]) => {
      // Skip admin-only commands from public /help
      if (meta && meta.adminOnly) return;
      const cat = meta.category || 'misc';
      if (!categoryMap[cat]) categoryMap[cat] = {};
      const subsec = meta.subsection || 'Other';
      if (!categoryMap[cat][subsec]) categoryMap[cat][subsec] = [];
      categoryMap[cat][subsec].push(name);
    });

    const helpEmbed = new EmbedBuilder()
      .setColor('#004B87')
      .setTitle("🤖 SPIDEY BOT - All Commands")
      .setDescription("Organized by category and subsection. Type `/[command]` to use!");

    // Add category sections dynamically
    const categoryEmojis = {
      music: "🎵",
      games: "🎮",
      economy: "💰",
      leveling: "📊",
      moderation: "🛡️",
      roles: "👤",
      social: "📱",
      config: "⚙️",
      tickets: "🎫",
      custom: "✨",
      giveaway: "🎁",
      info: "ℹ️"
    };

    const catOrder = ['music','games','economy','leveling','info'];
    catOrder.forEach(cat => {
      if (!categoryMap[cat]) return;
      const subsections = categoryMap[cat];
      const emoji = categoryEmojis[cat] || "📌";
      
      // Build subsection display
      let catDisplay = "";
      Object.keys(subsections).sort().forEach(subsec => {
        const cmds = subsections[subsec].map(c => `/${c}`).join(" • ");
        catDisplay += `**${subsec}:** ${cmds}\n`;
      });

      helpEmbed.addFields({
        name: `${emoji} ${cat.charAt(0).toUpperCase() + cat.slice(1)}`,
        value: catDisplay || "No commands",
        inline: false
      });
    });

    helpEmbed.setFooter({ text: "Use /adminhelp for admin-only commands | Visit /commands for full guide" });
    return msg.reply({ embeds: [helpEmbed] });
  }

  // Admin Help - List all admin commands
  if (msg.content === "/adminhelp") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can view admin help!");
    }

    // Organize commands by category and subsection
    const categoryMap = {};
    Object.entries(COMMANDS_META).forEach(([name, meta]) => {
      const cat = meta.category || 'misc';
      if (!categoryMap[cat]) categoryMap[cat] = {};
      const subsec = meta.subsection || 'Other';
      if (!categoryMap[cat][subsec]) categoryMap[cat][subsec] = [];
      categoryMap[cat][subsec].push(name);
    });

    const adminEmbed = new EmbedBuilder()
      .setColor('#9B59B6')
      .setTitle("👑 ADMIN COMMAND GUIDE")
      .setDescription("Administrator-only commands. Type `/[command]` to use!");

    // Admin-only categories (pre-filled categories)
    const adminCats = ['moderation', 'roles', 'social', 'config', 'custom', 'giveaway', 'tickets'];
    const categoryEmojis = {
      moderation: "🛡️",
      roles: "👤",
      social: "📱",
      config: "⚙️",
      custom: "✨",
      giveaway: "🎁",
      tickets: "🎫",
      economy: "💰"
    };

    // Render configured admin categories first
    adminCats.forEach(cat => {
      if (!categoryMap[cat]) return;
      const subsections = categoryMap[cat];
      const emoji = categoryEmojis[cat] || "📌";
      
      // Build subsection display
      let catDisplay = "";
      Object.keys(subsections).sort().forEach(subsec => {
        const cmds = subsections[subsec].map(c => `/${c}`).join(" • ");
        catDisplay += `**${subsec}:** ${cmds}\n`;
      });

      adminEmbed.addFields({
        name: `${emoji} ${cat.charAt(0).toUpperCase() + cat.slice(1)}`,
        value: catDisplay || "No commands",
        inline: false
      });
    });

    // Collect admin-only commands (flagged via adminOnly) and display any that belong to categories not already shown above
    const adminOnlyMap = {};
    Object.entries(COMMANDS_META).forEach(([name, meta]) => {
      if (!meta || !meta.adminOnly) return;
      const cat = meta.category || 'misc';
      if (!adminOnlyMap[cat]) adminOnlyMap[cat] = {};
      const subsec = meta.subsection || 'Other';
      if (!adminOnlyMap[cat][subsec]) adminOnlyMap[cat][subsec] = [];
      adminOnlyMap[cat][subsec].push(name);
    });

    Object.keys(adminOnlyMap).sort().forEach(cat => {
      if (adminCats.includes(cat)) return; // already displayed
      const subsections = adminOnlyMap[cat];
      const emoji = categoryEmojis[cat] || "🔒";
      let catDisplay = "";
      Object.keys(subsections).sort().forEach(subsec => {
        const cmds = subsections[subsec].map(c => `/${c}`).join(" • ");
        catDisplay += `**${subsec}:** ${cmds}\n`;
      });
      adminEmbed.addFields({ name: `${emoji} ${cat.charAt(0).toUpperCase() + cat.slice(1)} (Admin-only)`, value: catDisplay || "No commands", inline: false });
    });

    adminEmbed.setFooter({ text: "✅ All changes are logged to dashboard activity & modlog channel" });

    return msg.reply({ embeds: [adminEmbed] });
  }

  // Admin command to force re-register slash commands
  if (msg.content === "/register-commands") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can register commands!");
    }
    const replyMsg = await msg.reply("🔁 Registering slash commands...");
    try {
      const rest = new REST({ version: '10' }).setToken(token);
      const commands = spideyCommands.map(cmd => cmd.toJSON());
      const globalCommands = commands.filter(command => command.name === 'ask');
      const guildCommands = commands.filter(command => command.name !== 'ask');
      await rest.put(Routes.applicationCommands(client.user.id), { body: globalCommands });
      console.log(`📝 Pushing ${guildCommands.length} guild commands and ${globalCommands.length} global command...`);
      const startTime = Date.now();
      
      // Add timeout
      const data = await Promise.race([
        rest.put(Routes.applicationGuildCommands(client.user.id, msg.guild.id), { body: guildCommands }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 20000))
      ]);
      
      const duration = Date.now() - startTime;
      const count = Array.isArray(data) ? data.length : guildCommands.length;
      console.log(`✅ Registered ${count} guild commands and ${globalCommands.length} global command`);
      return replyMsg.edit(`✅ Registered ${count} guild commands and ${globalCommands.length} global command (${duration}ms).`).catch(() => {});
    } catch(e) {
      console.error('Register error:', e.message);
      return replyMsg.edit(`❌ Error: ${e.message}`).catch(() => {});
    }
  }
  
  // Admin command to CLEAR all slash commands (reset)
  if (msg.content === "/reset-commands") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can clear commands!");
    }
    const replyMsg = await msg.reply("🗑️ Clearing all slash commands (may take a few minutes)...");
    try {
      const rest = new REST({ version: '10' }).setToken(token);
      const existing = await rest.get(Routes.applicationGuildCommands(client.user.id, msg.guild.id));
      if (Array.isArray(existing) && existing.length > 0) {
        let cleared = 0;
        for (let i = 0; i < existing.length; i++) {
          try {
            await rest.delete(Routes.applicationGuildCommand(client.user.id, msg.guild.id, existing[i].id));
            cleared++;
            if (i > 0 && i % 3 === 0) {
              await new Promise(r => setTimeout(r, 1000)); // 1 sec delay every 3 to avoid rate limits
              await replyMsg.edit(`🗑️ Cleared ${cleared}/${existing.length}...`).catch(() => {});
            }
          } catch(e) {
            // Continue on individual delete errors
          }
        }
        return replyMsg.edit(`✅ Cleared ${cleared} commands. Run /register-commands to add fresh ones.`).catch(() => {});
      }
      return replyMsg.edit(`No commands to clear.`).catch(() => {});
    } catch(e) {
      return replyMsg.edit(`❌ Error: ${e.message}`).catch(() => {});
    }
  }

  // ============== CONFIG COMMANDS ==============
  if (msg.content.startsWith("/config-welcome-channel ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure the bot!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Mention a channel: /config-welcome-channel #channel");
    updateGuildConfig(msg.guild.id, { welcomeChannelId: channel.id });
    addActivity(msg.guild.id, "🎉", msg.author.username, `set welcome channel to ${channel.name}`);
    return msg.reply(`✅ Welcome channel set to ${channel}`);
  }

  if (msg.content.startsWith("/config-welcome-message ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure the bot!");
    }
    const welcomeMsg = msg.content.slice(26).trim();
    if (!welcomeMsg) return msg.reply("Provide a message: /config-welcome-message Your message here\n\n**Available placeholders:**\n`{user}` - Member mention\n`{username}` - Username\n`{displayname}` - Display name\n`{server}` - Server name\n`{membercount}` - Total member count");
    updateGuildConfig(msg.guild.id, { welcomeMessage: welcomeMsg });
    addActivity(msg.guild.id, "📝", msg.author.username, `updated welcome message`);
    return msg.reply(`✅ Welcome message updated!\n\n**Available placeholders:**\n\`{user}\` - ${msg.member.toString()}\n\`{username}\` - ${msg.author.username}\n\`{displayname}\` - ${msg.member.displayName}\n\`{server}\` - ${msg.guild.name}\n\`{membercount}\` - ${msg.guild.memberCount}`);
  }

  // Add game role
  if (msg.content.startsWith("/addgamerole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const args = msg.content.slice(14).trim().split(" ");
    const roleName = args[0];
    const roleId = args[1];
    if (!roleName || !roleId) return msg.reply("Usage: /addgamerole [role name] [role ID]\n\nExample: /addgamerole Minecraft 123456789");
    const config = getGuildConfig(msg.guild.id);
    if (config.gameRoles.some(r => r.name === roleName)) return msg.reply("❌ Role already added!");
    config.gameRoles.push({ name: roleName, id: roleId });
    updateGuildConfig(msg.guild.id, { gameRoles: config.gameRoles });
    addActivity(msg.guild.id, "🎮", msg.author.username, `added game role: ${roleName}`);
    return msg.reply(`✅ Added game role: **${roleName}** (ID: ${roleId})`);
  }

  // Remove game role
  if (msg.content.startsWith("/removegamerole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const roleName = msg.content.slice(16).trim();
    if (!roleName) return msg.reply("Usage: /removegamerole [role name]");
    const config = getGuildConfig(msg.guild.id);
    const index = config.gameRoles.findIndex(r => r.name === roleName);
    if (index === -1) return msg.reply("❌ Role not found!");
    config.gameRoles.splice(index, 1);
    updateGuildConfig(msg.guild.id, { gameRoles: config.gameRoles });
    addActivity(msg.guild.id, "🗑️", msg.author.username, `removed game role: ${roleName}`);
    return msg.reply(`✅ Removed game role: **${roleName}**`);
  }

  // Add watch party role
  if (msg.content.startsWith("/addwatchpartyrole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const args = msg.content.slice(22).trim().split(" ");
    const roleName = args[0];
    const roleId = args[1];
    if (!roleName || !roleId) return msg.reply("Usage: /addwatchpartyrole [role name] [role ID]");
    const config = getGuildConfig(msg.guild.id);
    if (config.watchPartyRoles.some(r => r.name === roleName)) return msg.reply("❌ Role already added!");
    config.watchPartyRoles.push({ name: roleName, id: roleId });
    updateGuildConfig(msg.guild.id, { watchPartyRoles: config.watchPartyRoles });
    addActivity(msg.guild.id, "🎬", msg.author.username, `added watch party role: ${roleName}`);
    return msg.reply(`✅ Added watch party role: **${roleName}** (ID: ${roleId})`);
  }

  // Remove watch party role
  if (msg.content.startsWith("/removewatchpartyrole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const roleName = msg.content.slice(22).trim();
    if (!roleName) return msg.reply("Usage: /removewatchpartyrole [role name]");
    const config = getGuildConfig(msg.guild.id);
    const index = config.watchPartyRoles.findIndex(r => r.name === roleName);
    if (index === -1) return msg.reply("❌ Role not found!");
    config.watchPartyRoles.splice(index, 1);
    updateGuildConfig(msg.guild.id, { watchPartyRoles: config.watchPartyRoles });
    addActivity(msg.guild.id, "🗑️", msg.author.username, `removed watch party role: ${roleName}`);
    return msg.reply(`✅ Removed watch party role: **${roleName}**`);
  }

  // Add platform role
  if (msg.content.startsWith("/addplatformrole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const args = msg.content.slice(17).trim().split(" ");
    const roleName = args[0];
    const roleId = args[1];
    if (!roleName || !roleId) return msg.reply("Usage: /addplatformrole [role name] [role ID]");
    const config = getGuildConfig(msg.guild.id);
    if (config.platformRoles.some(r => r.name === roleName)) return msg.reply("❌ Role already added!");
    config.platformRoles.push({ name: roleName, id: roleId });
    updateGuildConfig(msg.guild.id, { platformRoles: config.platformRoles });
    addActivity(msg.guild.id, "💻", msg.author.username, `added platform role: ${roleName}`);
    return msg.reply(`✅ Added platform role: **${roleName}** (ID: ${roleId})`);
  }

  // Remove platform role
  if (msg.content.startsWith("/removeplatformrole ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can manage roles!");
    }
    const roleName = msg.content.slice(20).trim();
    if (!roleName) return msg.reply("Usage: /removeplatformrole [role name]");
    const config = getGuildConfig(msg.guild.id);
  // Setup category selector
  if (msg.content.startsWith("/setup-category ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set up roles!");
    }
    const categoryName = msg.content.slice(17).trim();
    if (!categoryName) return msg.reply("Usage: /setup-category [category name]");
    const categories = guildConfig.roleCategories || {};
    if (!categories[categoryName]) {
      return msg.reply(`❌ Category "${categoryName}" does not exist!`);
    }

    const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName], banner: null } : categories[categoryName];
    if (catData.roles.length === 0) {
      return msg.reply(`❌ Add roles with //addrole first!`);
    }

    const roleOptions = catData.roles.map(r => ({ label: `✨ ${r.name}`, value: r.id }));
    const colorMap = { gaming: 0xFF6B6B, streaming: 0x4ECDC4, platform: 0x45B7D1, community: 0x96CEB4, events: 0xFFBD39, other: 0x9B59B6 };
    const categoryLower = categoryName.toLowerCase();
    let embedColor = colorMap[categoryLower] || 0x5865F2;

    const embed = new EmbedBuilder()
      .setColor(embedColor)
      .setTitle(`🎯 ${categoryName.toUpperCase()} ROLES`)
      .setDescription(`✨ Click below to select your ${categoryName.toLowerCase()} roles!\n\n*Choose multiple roles to add yourself to communities*`)
      .setFooter({ text: "SPIDEY BOT • Select roles to join communities" });

    if (catData.banner) {
      embed.setImage(catData.banner);
    }

    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_${categoryName}`)
        .setPlaceholder(`🔍 Select ${categoryName.toLowerCase()} roles...`)
        .setMinValues(1)
        .setMaxValues(roleOptions.length)
        .addOptions(roleOptions)
    );
    return msg.channel.send({ embeds: [embed], components: [selectMenu] });
  }
    const index = config.platformRoles.findIndex(r => r.name === roleName);
    if (index === -1) return msg.reply("❌ Role not found!");
    config.platformRoles.splice(index, 1);
    updateGuildConfig(msg.guild.id, { platformRoles: config.platformRoles });
    addActivity(msg.guild.id, "🗑️", msg.author.username, `removed platform role: ${roleName}`);
    return msg.reply(`✅ Removed platform role: **${roleName}**`);
  }

  // Setup roles
  if (msg.content === "/setup-roles") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set up roles!");
    }
    const embed = new EmbedBuilder()
      .setColor(0x00D4FF)
      .setTitle("🎮 GAMING ROLE SELECTION")
      .setDescription("✨ Choose the games you play and join gaming communities!\n\n*Click the button below to see available gaming roles*")
      .addFields(
        { name: "What's this?", value: "Get roles for your favorite games and find other players!" }
      )
      .setFooter({ text: "SPIDEY BOT • Gaming Community" });

    const button = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("claim_roles")
        .setLabel("🎮 SELECT GAMING ROLES")
        .setStyle(ButtonStyle.Primary)
        .setEmoji("🎯")
    );
    return msg.channel.send({ embeds: [embed], components: [button] });
  }

  if (msg.content === "/setup-watchparty") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set up roles!");
    }
    const embed = new EmbedBuilder()
      .setColor(0x4ECDC4)
      .setTitle("🎬 WATCH PARTY ROLE SELECTION")
      .setDescription("✨ Join watch parties and stream together!\n\n*Click the button below to see available watch party roles*")
      .addFields(
        { name: "What's this?", value: "Get notified about watch parties and join streams with your community!" }
      )
      .setFooter({ text: "SPIDEY BOT • Watch Party Community" });

    const button = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("claim_watchparty")
        .setLabel("🎬 SELECT WATCH PARTY ROLES")
        .setStyle(ButtonStyle.Primary)
        .setEmoji("📺")
    );
    return msg.channel.send({ embeds: [embed], components: [button] });
  }

  if (msg.content === "/setup-platform") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set up roles!");
    }
    const embed = new EmbedBuilder()
      .setColor(0x45B7D1)
      .setTitle("💻 PLATFORM ROLE SELECTION")
      .setDescription("✨ Select your gaming platforms!\n\n*Click the button below to see available platform roles*")
      .addFields(
        { name: "What's this?", value: "Tell everyone what platforms you game on and find crossplay buddies!" }
      )
      .setFooter({ text: "SPIDEY BOT • Platform Community" });

    const button = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("claim_platform")
        .setLabel("💻 SELECT PLATFORM ROLES")
        .setStyle(ButtonStyle.Primary)
        .setEmoji("🖥️")
    );
    return msg.channel.send({ embeds: [embed], components: [button] });
  }

  if (msg.content === "/remove-roles") {
    const embed = new EmbedBuilder()
      .setColor(0xED4245)
      .setTitle("🗑️ REMOVE ROLES")
      .setDescription("❌ Remove roles you no longer want!\n\n*Click the button below to manage your roles*")
      .addFields(
        { name: "What's this?", value: "Deselect roles and remove yourself from communities!" }
      )
      .setFooter({ text: "SPIDEY BOT • Role Management" });

    const button = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("remove_all_roles")
        .setLabel("🗑️ REMOVE ROLES")
        .setStyle(ButtonStyle.Danger)
        .setEmoji("❌")
    );
    return msg.channel.send({ embeds: [embed], components: [button] });
  }

  // ============== MUSIC COMMANDS ==============
  if (msg.content.startsWith("/play ")) {
    const query = msg.content.slice(7).trim();
    if (!query) return msg.reply("Usage: /play [song name or YouTube link]");

    const voiceChannel = msg.member?.voice.channel;
    if (!voiceChannel) return msg.reply("❌ Join a voice channel first!");

    try {
      await msg.reply(`🎵 Searching for: ${query}`);

      const searchOptions = { requestedBy: msg.author };
      const result = await player.search(query, searchOptions);

      if (!result.tracks.length) {
        return msg.reply("❌ No results found!");
      }

      let queue = player.queues.get(msg.guild);
      if (!queue) {
        queue = player.queues.create(msg.guild, {
          metadata: { channel: msg.channel },
          selfDeaf: true
        });
      }

      if (!queue.connection) {
        await queue.connect(voiceChannel);
      }

      const track = result.tracks[0];
      queue.addTrack(track);

      if (!queue.isPlaying()) {
        await queue.node.play();
      }

      const embed = new EmbedBuilder()
        .setColor(0x00D4FF)
        .setTitle("🎵 Now Playing")
        .setDescription(`[${track.title}](${track.url})`)
        .addFields(
          { name: "Duration", value: `${Math.floor(track.durationMS / 1000)}s`, inline: true },
          { name: "Source", value: track.source || "YouTube", inline: true }
        );

      const controls = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("music_previous").setLabel("⏮").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("music_pause").setLabel("⏸").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("music_resume").setLabel("▶").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("music_skip").setLabel("⏭").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("music_stop").setLabel("⏹").setStyle(ButtonStyle.Danger)
      );

      msg.reply({ embeds: [embed], components: [controls] });
    } catch (error) {
      console.error("Music play error:", error);
      msg.reply(`❌ Error: ${error.message}`);
    }
  }

  if (msg.content === "/queue") {
    const queue = player.queues.get(msg.guild);
    if (!queue || !queue.isPlaying()) {
      return msg.reply("❌ No music is playing!");
    }

    const tracks = queue.tracks.slice(0, 10);
    const queueStr = tracks.length > 0 
      ? tracks.map((t, i) => `${i + 1}. [${t.title}](${t.url})`).join("\n")
      : "Queue is empty";

    const embed = new EmbedBuilder()
      .setColor(0x00D4FF)
      .setTitle("🎵 Music Queue")
      .setDescription(queueStr);

    msg.reply({ embeds: [embed] });
  }

  // Music enhancements
  if (msg.content === "/loop") {
    const queue = player.queues.get(msg.guild);
    if (!queue || !queue.isPlaying()) {
      return msg.reply("❌ No music playing!");
    }
    const isLooping = queue.repeatMode === 2;
    queue.setRepeatMode(isLooping ? 0 : 2);
    return msg.reply(isLooping ? "🔄 Loop disabled" : "🔄 Loop enabled - queue will repeat!");
  }

  if (msg.content === "/shuffle") {
    const queue = player.queues.get(msg.guild);
    if (!queue || !queue.isPlaying()) {
      return msg.reply("❌ No music playing!");
    }
    queue.tracks.sort(() => Math.random() - 0.5);
    return msg.reply("🔀 Queue shuffled!");
  }

  if (msg.content.startsWith("/volume ")) {
    const queue = player.queues.get(msg.guild);
    if (!queue || !queue.isPlaying()) {
      return msg.reply("❌ No music playing!");
    }
    const vol = parseInt(msg.content.slice(9));
    if (isNaN(vol) || vol < 0 || vol > 200) return msg.reply("❌ Volume must be 0-200!");
    queue.node.setVolume(vol);
    return msg.reply(`🔊 Volume set to ${vol}%`);
  }

  // Moderation commands
  if (msg.content.startsWith("/kick ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.KickMembers)) {
      return msg.reply("❌ You need kick permissions!");
    }
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /kick @user [reason]");
    const reason = msg.content.slice(6).split(" ").slice(1).join(" ") || "No reason";
    try {
      await user.kick(reason);
      msg.reply(`✅ Kicked ${user.user.tag} - ${reason}`);
      logModAction(msg.guild, "KICK", msg.author, user.user.tag, reason);
    } catch (err) {
      msg.reply(`❌ Failed to kick: ${err.message}`);
    }
  }

  if (msg.content.startsWith("/ban ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.BanMembers)) {
      return msg.reply("❌ You need ban permissions!");
    }
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /ban @user [reason]");
    const reason = msg.content.slice(5).split(" ").slice(1).join(" ") || "No reason";
    try {
      await user.ban({ reason });
      msg.reply(`✅ Banned ${user.user.tag} - ${reason}`);
      logModAction(msg.guild, "BAN", msg.author, user.user.tag, reason);
    } catch (err) {
      msg.reply(`❌ Failed to ban: ${err.message}`);
    }
  }

  if (msg.content.startsWith("/warn ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
      return msg.reply("❌ You need moderation permissions!");
    }
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /warn @user [reason]");
    const reason = msg.content.slice(6).split(" ").slice(1).join(" ") || "No reason";

    const warnings = guildConfig.warnings || {};
    if (!warnings[user.id]) warnings[user.id] = [];
    warnings[user.id].push({ reason, warnedBy: msg.author.tag, timestamp: new Date() });
    updateGuildConfig(msg.guild.id, { warnings });

    msg.reply(`⚠️ Warned ${user.user.tag} (${warnings[user.id].length} warnings) - ${reason}`);
    logModAction(msg.guild, "WARN", msg.author, user.user.tag, reason);
  }

  if (msg.content.startsWith("/mute ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
      return msg.reply("❌ You need moderation permissions!");
    }
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /mute @user");
    try {
      await user.timeout(60 * 60 * 1000);
      msg.reply(`🔇 Muted ${user.user.tag} for 1 hour`);
      logModAction(msg.guild, "MUTE", msg.author, user.user.tag, "1 hour timeout");
    } catch (err) {
      msg.reply(`❌ Failed to mute: ${err.message}`);
    }
  }

  if (msg.content.startsWith("/unmute ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
      return msg.reply("❌ You need moderation permissions!");
    }
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /unmute @user");
    try {
      await user.timeout(null);
      msg.reply(`🔊 Unmuted ${user.user.tag}`);
      logModAction(msg.guild, "UNMUTE", msg.author, user.user.tag, "Timeout removed");
    } catch (err) {
      msg.reply(`❌ Failed to unmute: ${err.message}`);
    }
  }

  if (msg.content.startsWith("/warnings ")) {
    const user = msg.mentions.members.first();
    if (!user) return msg.reply("Usage: /warnings @user");
    const warnings = guildConfig.warnings?.[user.id] || [];
    const warningList = warnings.map((w, i) => `${i+1}. ${w.reason} (by ${w.warnedBy})`).join("\n") || "No warnings";
    msg.reply(`⚠️ ${user.user.tag} has ${warnings.length} warning(s):\n${warningList}`);
  }

  // Config commands
  if (msg.content.startsWith("/set-prefix ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can set prefix!");
    }
    const prefix = msg.content.slice(13).trim();
    if (!prefix || prefix.length > 5) return msg.reply("Usage: /set-prefix [prefix] (max 5 chars)");
    updateGuildConfig(msg.guild.id, { prefix });
    return msg.reply(`✅ Prefix changed to \`${prefix}\``);
  }

  if (msg.content.startsWith("/config-modlog")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure modlog!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-modlog #channel");
    updateGuildConfig(msg.guild.id, { modLogChannelId: channel.id });
    return msg.reply(`✅ Modlog channel set to ${channel}`);
  }

  // Twitch & TikTok config
  if (msg.content.startsWith("/config-twitch-channel ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-twitch-channel #channel");
    updateGuildConfig(msg.guild.id, { twitchChannelId: channel.id });
    return msg.reply(`✅ Twitch live notifications will post to ${channel}\n\n💡 *Note: Configure your Twitch webhook at: https://dev.twitch.tv/console*`);
  }

  if (msg.content.startsWith("/config-tiktok-channel ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-tiktok-channel #channel");
    updateGuildConfig(msg.guild.id, { tiktokChannelId: channel.id });
    return msg.reply(`✅ TikTok post notifications will post to ${channel}\n\n💡 *Note: Configure your TikTok webhook at: https://developer.tiktok.com*`);
  }

  if (msg.content.startsWith("/addtwitchuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const twitchUser = msg.content.slice(15).trim().toLowerCase();
    if (!twitchUser) return msg.reply("Usage: /addtwitchuser [username]\nExample: /addtwitchuser xqc");
    const users = guildConfig.twitchUsers || [];
    if (users.includes(twitchUser)) return msg.reply(`❌ **${twitchUser}** is already being monitored!`);
    users.push(twitchUser);
    updateGuildConfig(msg.guild.id, { twitchUsers: users });
    return msg.reply(`✅ Added **${twitchUser}** to Twitch monitoring! (${users.length} total)`);
  }

  if (msg.content.startsWith("/removetwitchuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const twitchUser = msg.content.slice(18).trim().toLowerCase();
    if (!twitchUser) return msg.reply("Usage: /removetwitchuser [username]");
    const users = guildConfig.twitchUsers || [];
    const index = users.indexOf(twitchUser);
    if (index === -1) return msg.reply(`❌ **${twitchUser}** is not being monitored!`);
    users.splice(index, 1);
    updateGuildConfig(msg.guild.id, { twitchUsers: users });
    return msg.reply(`✅ Removed **${twitchUser}** from Twitch monitoring!`);
  }

  if (msg.content === "/list-twitch-users") {
    const users = guildConfig.twitchUsers || [];
    if (users.length === 0) return msg.reply("❌ No Twitch users being monitored! Use `/addtwitchuser [username]`");
    return msg.reply(`🎮 **Twitch Users Being Monitored:**\n${users.map((u, i) => `${i+1}. ${u}`).join("\n")}`);
  }

  if (msg.content.startsWith("/addtiktokuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const tiktokUser = msg.content.slice(15).trim().toLowerCase();
    if (!tiktokUser) return msg.reply("Usage: /addtiktokuser [username]\nExample: /addtiktokuser charlidamelio");
    const users = guildConfig.tiktokUsers || [];
    if (users.includes(tiktokUser)) return msg.reply(`❌ **${tiktokUser}** is already being monitored!`);
    users.push(tiktokUser);
    updateGuildConfig(msg.guild.id, { tiktokUsers: users });
    return msg.reply(`✅ Added **${tiktokUser}** to TikTok monitoring! (${users.length} total)`);
  }

  if (msg.content.startsWith("/removetiktokuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const tiktokUser = msg.content.slice(18).trim().toLowerCase();
    if (!tiktokUser) return msg.reply("Usage: /removetiktokuser [username]");
    const users = guildConfig.tiktokUsers || [];
    const index = users.indexOf(tiktokUser);
    if (index === -1) return msg.reply(`❌ **${tiktokUser}** is not being monitored!`);
    users.splice(index, 1);
    updateGuildConfig(msg.guild.id, { tiktokUsers: users });
    return msg.reply(`✅ Removed **${tiktokUser}** from TikTok monitoring!`);
  }

  if (msg.content === "/list-tiktok-users") {
    const users = guildConfig.tiktokUsers || [];
    if (users.length === 0) return msg.reply("❌ No TikTok users being monitored! Use `/addtiktokuser [username]`");
    return msg.reply(`📱 **TikTok Users Being Monitored:**\n${users.map((u, i) => `${i+1}. ${u}`).join("\n")}`);
  }

  if (msg.content.startsWith("/config-kick-channel ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-kick-channel #channel");
    updateGuildConfig(msg.guild.id, { kickChannelId: channel.id });
    return msg.reply(`✅ Kick live notifications will post to ${channel}\n\n💡 *Note: Configure your Kick webhook at: https://developers.kick.com*`);
  }

  if (msg.content.startsWith("/addkickuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const kickUser = msg.content.slice(13).trim().toLowerCase();
    if (!kickUser) return msg.reply("Usage: /addkickuser [username]\nExample: /addkickuser xqc");
    const users = guildConfig.kickUsers || [];
    if (users.includes(kickUser)) return msg.reply(`❌ **${kickUser}** is already being monitored!`);
    users.push(kickUser);
    updateGuildConfig(msg.guild.id, { kickUsers: users });
    return msg.reply(`✅ Added **${kickUser}** to Kick monitoring! (${users.length} total)`);
  }

  if (msg.content.startsWith("/removekickuser ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can configure!");
    }
    const kickUser = msg.content.slice(16).trim().toLowerCase();
    if (!kickUser) return msg.reply("Usage: /removekickuser [username]");
    const users = guildConfig.kickUsers || [];
    const index = users.indexOf(kickUser);
    if (index === -1) return msg.reply(`❌ **${kickUser}** is not being monitored!`);
    users.splice(index, 1);
    updateGuildConfig(msg.guild.id, { kickUsers: users });
    return msg.reply(`✅ Removed **${kickUser}** from Kick monitoring!`);
  }

  if (msg.content === "/list-kick-users") {
    const users = guildConfig.kickUsers || [];
    if (users.length === 0) return msg.reply("❌ No Kick users being monitored! Use `/addkickuser [username]`");
    return msg.reply(`🎮 **Kick Users Being Monitored:**\n${users.map((u, i) => `${i+1}. ${u}`).join("\n")}`);
  }

  // ============== ECONOMY COMMANDS ==============
  if (msg.content === "/balance") {
    const economy = guildConfig.economy || {};
    const balance = economy[msg.author.id] || 0;
    return msg.reply(`💰 **${msg.author.username}** has **${balance}** coins!`);
  }

  if (msg.content === "/daily") {
    const economy = guildConfig.economy || {};
    const lastDaily = economy[`${msg.author.id}_daily`] || 0;
    const now = Date.now();
    if (now - lastDaily < 86400000) {
      const timeLeft = Math.ceil((86400000 - (now - lastDaily)) / 3600000);
      return msg.reply(`⏰ You can claim daily rewards in **${timeLeft}** hours!`);
    }
    economy[msg.author.id] = (economy[msg.author.id] || 0) + 100;
    economy[`${msg.author.id}_daily`] = now;
    updateGuildConfig(msg.guild.id, { economy });
    return msg.reply(`✅ Claimed **100** coins! Total: **${economy[msg.author.id]}** 💰`);
  }

  if (msg.content === "/work") {
    const economy = guildConfig.economy || {};
    const lastWork = economy[`${msg.author.id}_work`] || 0;
    const now = Date.now();
    if (now - lastWork < 300000) {
      const timeLeft = Math.ceil((300000 - (now - lastWork)) / 60000);
      return msg.reply(`⏰ You can work again in **${timeLeft}** minute(s)!`);
    }
    const earned = Math.floor(Math.random() * 50) + 20;
    economy[msg.author.id] = (economy[msg.author.id] || 0) + earned;
    economy[`${msg.author.id}_work`] = now;
    updateGuildConfig(msg.guild.id, { economy });
    return msg.reply(`💼 You worked hard and earned **${earned}** coins! Total: **${economy[msg.author.id]}** 💰`);
  }

  if (msg.content.startsWith("/transfer ")) {
    const target = msg.mentions.members.first();
    const amountStr = msg.content.split(" ").pop();
    const amount = parseInt(amountStr);

    if (!target) return msg.reply("Usage: /transfer @user [amount]");
    if (isNaN(amount) || amount <= 0) return msg.reply("Usage: /transfer @user [amount]\nAmount must be a positive number!");
    if (target.id === msg.author.id) return msg.reply("❌ You can't transfer to yourself!");

    const economy = guildConfig.economy || {};
    const senderBalance = economy[msg.author.id] || 0;

    if (senderBalance < amount) return msg.reply(`❌ You only have **${senderBalance}** coins! Need **${amount}**`);

    economy[msg.author.id] = senderBalance - amount;
    economy[target.id] = (economy[target.id] || 0) + amount;
    updateGuildConfig(msg.guild.id, { economy });

    return msg.reply(`✅ Transferred **${amount}** coins to ${target.user.tag}!\nYour new balance: **${economy[msg.author.id]}** 💰`);
  }

  if (msg.content.startsWith("/addmoney ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can add money!");
    }
    const target = msg.mentions.members.first();
    const amountStr = msg.content.split(" ").pop();
    const amount = parseInt(amountStr);

    if (!target) return msg.reply("Usage: /addmoney @user [amount]");
    if (isNaN(amount) || amount <= 0) return msg.reply("Amount must be a positive number!");

    const economy = guildConfig.economy || {};
    economy[target.id] = (economy[target.id] || 0) + amount;
    updateGuildConfig(msg.guild.id, { economy });

    return msg.reply(`✅ Added **${amount}** coins to ${target.user.tag}!\nNew balance: **${economy[target.id]}** 💰`);
  }

  if (msg.content.startsWith("/removemoney ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can remove money!");
    }
    const target = msg.mentions.members.first();
    const amountStr = msg.content.split(" ").pop();
    const amount = parseInt(amountStr);

    if (!target) return msg.reply("Usage: /removemoney @user [amount]");
    if (isNaN(amount) || amount <= 0) return msg.reply("Amount must be a positive number!");

    const economy = guildConfig.economy || {};
    const currentBalance = economy[target.id] || 0;
    economy[target.id] = Math.max(0, currentBalance - amount);
    updateGuildConfig(msg.guild.id, { economy });

    return msg.reply(`✅ Removed **${amount}** coins from ${target.user.tag}!\nNew balance: **${economy[target.id]}** 💰`);
  }

  if (msg.content === "/leaderboard") {
    const economy = guildConfig.economy || {};
    const members = Object.entries(economy)
      .filter(([key]) => !key.includes("_"))
      .map(([userId, balance]) => ({ userId, balance }))
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 10);

    if (members.length === 0) return msg.reply("📊 No economy data yet! Use //daily or //work to start earning!");

    const leaderboard = members.map((m, i) => {
      const user = msg.guild.members.cache.get(m.userId)?.user;
      const name = user?.username || "Unknown";
      return `**${i+1}.** ${name} - **${m.balance}** 💰`;
    }).join("\n");

    return msg.reply(`🏆 **Top 10 Richest Members:**\n${leaderboard}`);
  }

   // ============== LEVELING COMMANDS ==============
   // /level and /xp handled above
 
   if (msg.content === "/xpleaderboard") {
     const levels = guildConfig.levels || {};
     const xpLevelConfig = guildConfig['xp-levels'] || {};
     const xpPerLevel = xpLevelConfig.xpPerLevel || guildConfig.xpSettings?.perLevel || 500;
     const members = Object.entries(levels)
       .filter(([key]) => !key.includes("_"))
       .map(([userId, xp]) => ({ userId, xp }))
       .sort((a, b) => b.xp - a.xp)
       .slice(0, 10);
 
     if (members.length === 0) return msg.reply("📊 No leveling data yet! Send messages to gain XP!");
 
     const leaderboard = members.map((m, i) => {
       const user = msg.guild.members.cache.get(m.userId)?.user;
       const name = user?.username || "Unknown";
       const level = Math.floor(m.xp / xpPerLevel);
       return `**${i+1}.** ${name} - **Level ${level}** (${m.xp} XP)`;
     }).join("\n");

    return msg.reply(`🏆 **Top 10 Members by Level:**\n${leaderboard}`);
  }

  // Setup level roles (1-100)
  if (msg.content === "/setup-level-roles") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return msg.reply("❌ Only admins can setup level roles!");
    }

    await msg.reply("⏳ Creating 100 level roles... This may take a moment!");

    const levelRoles = {};
    let created = 0;

    const botRole = msg.guild.members.me?.roles.highest;
    const colorGradient = (level) => {
      const hue = (level / 100) * 360;
      const h = hue / 60;
      const c = 255;
      const x = c * (1 - Math.abs((h % 2) - 1));
      let r = 0, g = 0, b = 0;
      if (h >= 0 && h < 1) [r, g, b] = [c, x, 0];
      else if (h >= 1 && h < 2) [r, g, b] = [x, c, 0];
      else if (h >= 2 && h < 3) [r, g, b] = [0, c, x];
      else if (h >= 3 && h < 4) [r, g, b] = [0, x, c];
      else if (h >= 4 && h < 5) [r, g, b] = [x, 0, c];
      else [r, g, b] = [c, 0, x];
      return (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b);
    };

    for (let level = 1; level <= 100; level++) {
      try {
        const emoji = getNumberedEmoji(level);
        const roleName = `${emoji} Level ${level}`;

        const role = await msg.guild.roles.create({
          name: roleName,
          color: colorGradient(level),
          position: botRole ? botRole.position - 1 : 1
        });

        levelRoles[`level_${level}`] = role.id;
        created++;

        if (created % 20 === 0) {
          console.log(`✅ Created ${created}/100 level roles`);
        }
      } catch (err) {
        console.error(`Failed to create level ${level} role: ${err.message}`);
      }
    }

    updateGuildConfig(msg.guild.id, { levelRoles });
    return msg.reply(`✅ Created **${created}/100** level roles with gradient colors! Members will display their level badge next to their name as they level up.`);
  }

  // ============== ADMIN CONFIG COMMANDS ==============
  if (msg.content.startsWith("/config-logging ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-logging #channel");
    const logTypes = msg.content.includes("--all") ? ["deletes", "edits", "joins", "leaves", "bans", "kicks"] : [];
    updateGuildConfig(msg.guild.id, { logging: { channelId: channel.id, types: logTypes } });
    return msg.reply(`✅ Logging configured for ${channel}! 📝`);
  }

  if (msg.content.startsWith("/config-xp ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const xpPerMsg = parseInt(msg.content.split(" ")[1]) || 10;
    const levelUp = parseInt(msg.content.split(" ")[2]) || 500;
    updateGuildConfig(msg.guild.id, { xpSettings: { perMessage: xpPerMsg, perLevel: levelUp } });
    return msg.reply(`✅ XP set to **${xpPerMsg}** per message, **${levelUp}** XP per level! 📈`);
  }

  if (msg.content.startsWith("/config-leaderboard ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-leaderboard #channel");
    updateGuildConfig(msg.guild.id, { leaderboardChannel: channel.id });
    return msg.reply(`✅ Leaderboard will update in ${channel}! 🏆`);
  }

  if (msg.content.startsWith("/start-giveaway ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can start giveaways!");
    const tier = getGuildTier(msg.guild.id);
    if (tier !== 'premium' && tier !== 'pro') {
      return msg.reply("❌ Social notifications require **Premium** tier. Upgrade at: https://spideybot.ddns.net/premium");
    }
    const parts = msg.content.split(" | ");
    const prize = parts[0]?.slice(17).trim() || "Mystery Prize";
    const duration = parseInt(parts[1]?.split(" ")[0]) || 60;
    const winners = parseInt(parts[2]?.split(" ")[0]) || 1;

    const name = prize.toLowerCase().replace(/\s+/g, '_');
    const endsAt = Date.now() + (duration * 60000);
    const giveaways = guildConfig.giveaways || {};
    giveaways[name] = {
      prize,
      duration,
      winners,
      status: 'active',
      endsAt,
      startTime: Date.now(),
      endTime: endsAt,
      entries: []
    };
    updateGuildConfig(msg.guild.id, { giveaways });

    msg.reply(`🎁 **GIVEAWAY STARTED!**\n**Prize:** ${prize}\n**Duration:** ${duration} minutes\n**Winners:** ${winners}\n\nReact with 🎉 to enter!`);
  }

  if (msg.content === "/end-giveaway") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can end giveaways!");
    const giveaways = guildConfig.giveaways || {};
    const activeKeys = Object.keys(giveaways).filter(k => giveaways[k] && (giveaways[k].status === 'active' || giveaways[k].status === 'open'));
    if (activeKeys.length === 0) return msg.reply("❌ No active giveaway!");
    const keyToRemove = activeKeys[0];
    const giveaway = giveaways[keyToRemove];
    delete giveaways[keyToRemove];
    updateGuildConfig(msg.guild.id, { giveaways });
    const entryCount = giveaway.entries ? giveaway.entries.length : 0;
    return msg.reply(`✅ Giveaway ended! Selected ${giveaway.winners} winner(s) from ${entryCount} entries! 🎊`);
  }

  if (msg.content === "/activegiveaways" || msg.content === "/list-giveaways") {
    const giveawaysConfig = guildConfig.giveaways || {};
    const activeGiveaways = Object.entries(giveawaysConfig).filter(([name, g]) => g && (g.status === 'active' || g.status === 'open'));
    
    if (activeGiveaways.length === 0) {
      return msg.reply("🎁 **Active Giveaways**\n\nNo active giveaways running! Create one with `/giveaway [prize] [duration]` from the dashboard.");
    }
    
    const embed = new EmbedBuilder()
      .setColor('#9B59B6')
      .setTitle('🎁 Active Giveaways')
      .setDescription(`**${activeGiveaways.length}** active giveaway(s)`)
      .setFooter({ text: 'SPIDEY BOT' });
    
    activeGiveaways.forEach(([name, g], i) => {
      const endsAt = g.endsAt ? new Date(g.endsAt).toLocaleString() : 'Unknown';
      const participants = g.entries ? g.entries.length : 0;
      embed.addFields({
        name: `${i + 1}. ${g.prize || name}`,
        value: `Winners: ${g.winners || 1} | Entries: ${participants} | Ends: ${endsAt}`,
        inline: false
      });
    });
    
    return msg.reply({ embeds: [embed] });
  }

  if (msg.content.startsWith("/config-social-notifs ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-social-notifs #channel");
    updateGuildConfig(msg.guild.id, { socialNotifsChannel: channel.id });
    return msg.reply(`✅ Social notifications will post to ${channel}! 📣`);
  }

  if (msg.content.startsWith("/config-subscriptions ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const tierName = msg.content.split(" ")[1] || "Gold";
    const price = parseFloat(msg.content.split(" ")[2]) || 9.99;
    const subscriptions = guildConfig.subscriptions || {};
    subscriptions[tierName] = { price, createdAt: Date.now() };
    updateGuildConfig(msg.guild.id, { subscriptions });
    return msg.reply(`✅ Added subscription tier **${tierName}** at **$${price}/month**! 💳`);
  }

  if (msg.content.startsWith("/config-welcome-message ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const message = msg.content.slice(26).trim();
    if (!message) return msg.reply("Usage: /config-welcome-message [message with {user}, {server}, {membercount}]");
    updateGuildConfig(msg.guild.id, { welcomeMessage: message });
    return msg.reply(`✅ Welcome message set! 👋\nPreview: ${message.replace("{user}", "Member").replace("{server}", msg.guild.name).replace("{membercount}", msg.guild.memberCount)}`);
  }

  if (msg.content.startsWith("/config-goodbye-message ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const message = msg.content.slice(26).trim();
    updateGuildConfig(msg.guild.id, { goodbyeMessage: message });
    return msg.reply(`✅ Goodbye message set! 👋`);
  }

  if (msg.content.startsWith("/addcustomcommand ")) {
    const tier = getGuildTier(msg.guild.id);
    if (tier !== 'premium' && tier !== 'pro') {
      return msg.reply("❌ Custom commands require **Premium** tier. Upgrade at: https://spideybot.ddns.net/premium");
    }
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can add commands!");
    const cmdName = msg.content.split(" ")[1];
    const cmdResponse = msg.content.split(" ").slice(2).join(" ");
    if (!cmdName || !cmdResponse) return msg.reply("Usage: /addcustomcommand [name] [response]");

    const customCmds = guildConfig.customCommands || {};
    customCmds[cmdName] = cmdResponse;
    updateGuildConfig(msg.guild.id, { customCommands: customCmds });
    return msg.reply(`✅ Custom command **//${cmdName}** added! ⌨️`);
  }

  if (msg.content.startsWith("/removecustomcommand ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can remove commands!");
    const cmdName = msg.content.slice(21).trim();
    const customCmds = guildConfig.customCommands || {};
    delete customCmds[cmdName];
    updateGuildConfig(msg.guild.id, { customCommands: customCmds });
    return msg.reply(`✅ Removed custom command **//${cmdName}**! ⌨️`);
  }

  if (msg.content === "/list-custom-commands") {
    const customCmds = guildConfig.customCommands || {};
    const list = Object.keys(customCmds).map(cmd => `\`/${cmd}\``).join(", ") || "None";
    return msg.reply(`📋 **Custom Commands:** ${list}`);
  }

  if (msg.content.startsWith("/config-react-roles ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ React roles configured! Use the web dashboard to manage reaction roles. 🎭`);
  }

  if (msg.content.startsWith("/config-role-categories ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const catName = msg.content.slice(25).trim();
    if (!catName) return msg.reply("Usage: /config-role-categories [name]");
    const categories = guildConfig.roleCategories || {};
    categories[catName] = { roles: [], createdAt: Date.now() };
    updateGuildConfig(msg.guild.id, { roleCategories: categories });
    return msg.reply(`✅ Role category **${catName}** created! 📂`);
  }

  if (msg.content.startsWith("/config-server-guard ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const antiSpam = msg.content.includes("--anti-spam");
    const raidProt = msg.content.includes("--raid-protection");
    const autoMod = msg.content.includes("--auto-mod");
    updateGuildConfig(msg.guild.id, { serverGuard: { antiSpam, raidProt, autoMod } });
    return msg.reply(`✅ Server Guard configured! 🛡️`);
  }

  if (msg.content.startsWith("/config-statistics-channels ")) {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    const channel = msg.mentions.channels.first();
    if (!channel) return msg.reply("Usage: /config-statistics-channels #channel");
    updateGuildConfig(msg.guild.id, { statsChannel: channel.id });
    return msg.reply(`✅ Statistics will update in ${channel}! 📉`);
  }

  if (msg.content === "/config-components") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ Use the web dashboard to create button menus and dropdown components! 🧩`);
  }

  if (msg.content === "/config-reminders") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ Use the web dashboard to set up automatic reminders and notifications! 🔔`);
  }

  if (msg.content === "/config-recordings") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ Voice recording settings available in web dashboard! 🎥`);
  }

  if (msg.content === "/config-invite-tracking") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ Invite tracking enabled! Track who invited members. 🔗`);
  }

  if (msg.content === "/config-message-counting") {
    if (!msg.member.permissions.has(PermissionFlagsBits.Administrator)) return msg.reply("❌ Only admins can configure!");
    msg.reply(`✅ Message counting and XP per message now enabled! 📊`);
  }

});

// ============== INTERACTIONS (BUTTONS & DROPDOWNS & SLASH COMMANDS) ==============
client.on("interactionCreate", async (interaction) => {
  // /ask is owned by the dedicated AI assistant handler. Do not let this legacy
  // monolith process it or send a competing generic failure response.
  if (interaction.isChatInputCommand() && interaction.commandName === "ask") return;
  // Birthday commands are owned by the integrated Spidey Suite handler above.
  // Keep the legacy monolith from racing it and replying "Unknown slash command!".
  if (interaction.isChatInputCommand() && ["birthday", "birthdays"].includes(interaction.commandName)) return;

  // Slash commands handled by the unified bridge above must not be dispatched a
  // second time here. Wait for its async routing decision before falling back to
  // the legacy command handler; EventEmitter invokes listeners concurrently.
  if (interaction.isChatInputCommand()) {
    const pendingDispatch = spideyInteractionDispatch.get(interaction);
    if (pendingDispatch && await pendingDispatch) return;
  }

  // Handle autocomplete interactions
  if (interaction.isAutocomplete()) {
    const { commandName, options } = interaction;
    const guildConfig = getGuildConfig(interaction.guild.id);
    
    try {
      let choices = [];
      
      // Autocomplete for remove commands
      if (commandName === 'removetwitchuser') {
        choices = guildConfig.twitchUsers || [];
      } else if (commandName === 'removetiktokuser') {
        choices = guildConfig.tiktokUsers || [];
      } else if (commandName === 'removekickuser') {
        choices = guildConfig.kickUsers || [];
      } else if (commandName === 'removecustomcommand') {
        choices = Object.keys(guildConfig.customCommands || {});
      }
      
      const filtered = choices.filter(choice => 
        choice.toLowerCase().startsWith(options.getFocused().toLowerCase())
      ).slice(0, 25);
      
      await interaction.respond(
        filtered.map(choice => ({ name: choice, value: choice }))
      );
    } catch (err) {
      console.error('Autocomplete error:', err);
    }
    return;
  }

  // Handle slash command interactions - Individual command handlers
  if (handledSpideyInteractions.has(interaction)) return;
  if (interaction.isChatInputCommand()) {
    const { commandName, options } = interaction;
    
    try {
      await interaction.deferReply();
      const guildConfig = getGuildConfig(interaction.guild.id);

      // ========== FEATURE TOGGLE CHECKS ==========
      const cmdMeta = COMMANDS_META[commandName];
      if (cmdMeta) {
        const toggleMap = {
          music: 'musicPlayer',
          economy: 'economySystem',
          moderation: 'moderationTools'
        };
        const toggleKey = toggleMap[cmdMeta.category];
        if (toggleKey && guildConfig[toggleKey] === false) {
          return interaction.editReply(`❌ **${cmdMeta.category.charAt(0).toUpperCase() + cmdMeta.category.slice(1)}** commands are disabled by the server admin.`);
        }
      }
      
      // ========== ROLE MANAGEMENT ==========
      if (commandName === 'addrole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const categoryName = options.getString('category');
        const roleName = options.getString('role_name');
        const roleId = options.getString('role_id');
        
        const categories = guildConfig.roleCategories || {};
        if (!categories[categoryName]) {
          return interaction.editReply(`❌ Category "${categoryName}" doesn't exist!\n\nCreate it first with: \`/create-category ${categoryName}\``);
        }
        
        const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
        if (!role) {
          return interaction.editReply(`❌ Role with ID \`${roleId}\` not found!`);
        }
        
        const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName] } : categories[categoryName];
        if (catData.roles.some(r => r.name === roleName)) {
          return interaction.editReply(`❌ Role "${roleName}" already in category!`);
        }
        
        catData.roles.push({ name: roleName, id: roleId });
        categories[categoryName] = catData;
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        addActivity(interaction.guild.id, "➕", interaction.user.username, `added role: ${roleName} to ${categoryName}`);
        return interaction.editReply(`✅ Added **${roleName}** (${role}) to category **${categoryName}**`);
      }
      
      if (commandName === 'removerole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const categoryName = options.getString('category');
        const roleName = options.getString('role_name');
        
        const categories = guildConfig.roleCategories || {};
        if (!categories[categoryName]) {
          return interaction.editReply(`❌ Category "${categoryName}" doesn't exist!`);
        }
        
        const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName] } : categories[categoryName];
        const roleIndex = catData.roles.findIndex(r => r.name === roleName);
        if (roleIndex === -1) {
          return interaction.editReply(`❌ Role "${roleName}" not found in that category!`);
        }
        
        catData.roles.splice(roleIndex, 1);
        categories[categoryName] = catData;
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Removed **${roleName}** from **${categoryName}**`);
      }
      
      if (commandName === 'addgamerole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const roleId = options.getString('role_id');
        
        const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
        if (!role) {
          return interaction.editReply(`❌ Role with ID \`${roleId}\` not found!`);
        }
        
        const categories = guildConfig.roleCategories || {};
        if (!categories.Gaming) {
          categories.Gaming = { roles: [], banner: null };
        }
        const catData = Array.isArray(categories.Gaming) ? { roles: categories.Gaming } : categories.Gaming;
        
        if (catData.roles.some(r => r.name === roleName)) {
          return interaction.editReply(`❌ Role "${roleName}" already exists!`);
        }
        
        catData.roles.push({ name: roleName, id: roleId });
        categories.Gaming = catData;
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Added game role **${roleName}** (${role})`);
      }
      
      if (commandName === 'removegamerole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const categories = guildConfig.roleCategories || {};
        
        if (!categories.Gaming) {
          return interaction.editReply("❌ No gaming roles set up yet!");
        }
        
        const catData = Array.isArray(categories.Gaming) ? { roles: categories.Gaming } : categories.Gaming;
        const roleIndex = catData.roles.findIndex(r => r.name === roleName);
        
        if (roleIndex === -1) {
          return interaction.editReply(`❌ Role "${roleName}" not found!`);
        }
        
        catData.roles.splice(roleIndex, 1);
        categories.Gaming = catData;
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Removed game role **${roleName}**`);
      }
      
      if (commandName === 'addwatchpartyrole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const roleId = options.getString('role_id');
        
        const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
        if (!role) {
          return interaction.editReply(`❌ Role with ID \`${roleId}\` not found!`);
        }
        
        const roles = guildConfig.watchPartyRoles || [];
        if (roles.some(r => r.name === roleName)) {
          return interaction.editReply(`❌ Watch party role "${roleName}" already exists!`);
        }
        
        roles.push({ name: roleName, id: roleId });
        updateGuildConfig(interaction.guild.id, { watchPartyRoles: roles });
        return interaction.editReply(`✅ Added watch party role **${roleName}**`);
      }
      
      if (commandName === 'removewatchpartyrole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const roles = guildConfig.watchPartyRoles || [];
        const roleIndex = roles.findIndex(r => r.name === roleName);
        
        if (roleIndex === -1) {
          return interaction.editReply(`❌ Watch party role "${roleName}" not found!`);
        }
        
        roles.splice(roleIndex, 1);
        updateGuildConfig(interaction.guild.id, { watchPartyRoles: roles });
        return interaction.editReply(`✅ Removed watch party role **${roleName}**`);
      }
      
      if (commandName === 'addplatformrole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const roleId = options.getString('role_id');
        
        const role = await interaction.guild.roles.fetch(roleId).catch(() => null);
        if (!role) {
          return interaction.editReply(`❌ Role with ID \`${roleId}\` not found!`);
        }
        
        const roles = guildConfig.platformRoles || [];
        if (roles.some(r => r.name === roleName)) {
          return interaction.editReply(`❌ Platform role "${roleName}" already exists!`);
        }
        
        roles.push({ name: roleName, id: roleId });
        updateGuildConfig(interaction.guild.id, { platformRoles: roles });
        return interaction.editReply(`✅ Added platform role **${roleName}**`);
      }
      
      if (commandName === 'removeplatformrole') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can manage roles!");
        }
        
        const roleName = options.getString('role_name');
        const roles = guildConfig.platformRoles || [];
        const roleIndex = roles.findIndex(r => r.name === roleName);
        
        if (roleIndex === -1) {
          return interaction.editReply(`❌ Platform role "${roleName}" not found!`);
        }
        
        roles.splice(roleIndex, 1);
        updateGuildConfig(interaction.guild.id, { platformRoles: roles });
        return interaction.editReply(`✅ Removed platform role **${roleName}**`);
      }
      
      // ========== STREAMER MONITORING ==========
      if (commandName === 'addtwitchuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.twitchUsers || [];
        
        if (users.includes(username)) {
          return interaction.editReply(`❌ **${username}** is already being monitored!`);
        }
        
        users.push(username);
        updateGuildConfig(interaction.guild.id, { twitchUsers: users });
        return interaction.editReply(`✅ Added **${username}** to Twitch monitoring! (${users.length} total)`);
      }
      
      if (commandName === 'removetwitchuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.twitchUsers || [];
        const index = users.indexOf(username);
        
        if (index === -1) {
          return interaction.editReply(`❌ **${username}** is not being monitored!`);
        }
        
        users.splice(index, 1);
        updateGuildConfig(interaction.guild.id, { twitchUsers: users });
        return interaction.editReply(`✅ Removed **${username}** from Twitch monitoring!`);
      }
      
      if (commandName === 'addtiktokuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.tiktokUsers || [];
        
        if (users.includes(username)) {
          return interaction.editReply(`❌ **${username}** is already being monitored!`);
        }
        
        users.push(username);
        updateGuildConfig(interaction.guild.id, { tiktokUsers: users });
        return interaction.editReply(`✅ Added **${username}** to TikTok monitoring! (${users.length} total)`);
      }
      
      if (commandName === 'removetiktokuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.tiktokUsers || [];
        const index = users.indexOf(username);
        
        if (index === -1) {
          return interaction.editReply(`❌ **${username}** is not being monitored!`);
        }
        
        users.splice(index, 1);
        updateGuildConfig(interaction.guild.id, { tiktokUsers: users });
        return interaction.editReply(`✅ Removed **${username}** from TikTok monitoring!`);
      }
      
      if (commandName === 'addkickuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.kickUsers || [];
        
        if (users.includes(username)) {
          return interaction.editReply(`❌ **${username}** is already being monitored!`);
        }
        
        users.push(username);
        updateGuildConfig(interaction.guild.id, { kickUsers: users });
        return interaction.editReply(`✅ Added **${username}** to Kick monitoring! (${users.length} total)`);
      }
      
      if (commandName === 'removekickuser') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const username = options.getString('username').toLowerCase();
        const users = guildConfig.kickUsers || [];
        const index = users.indexOf(username);
        
        if (index === -1) {
          return interaction.editReply(`❌ **${username}** is not being monitored!`);
        }
        
        users.splice(index, 1);
        updateGuildConfig(interaction.guild.id, { kickUsers: users });
        return interaction.editReply(`✅ Removed **${username}** from Kick monitoring!`);
      }
      
      // ========== CUSTOM COMMANDS ==========
      // Handled by modular custom-commands handler

      // ========== CONFIGURATION ==========
      if (commandName === 'configwelcomechannel') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { welcomeChannel: channel.id });
        return interaction.editReply(`✅ Set welcome channel to ${channel}`);
      }
      
      if (commandName === 'configmodlog') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { modLogChannel: channel.id });
        return interaction.editReply(`✅ Set mod log channel to ${channel}`);
      }
      
      if (commandName === 'configtwitchchannel') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { twitchChannel: channel.id });
        return interaction.editReply(`✅ Set Twitch notification channel to ${channel}`);
      }
      
      if (commandName === 'configtiktokchannel') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { tiktokChannel: channel.id });
        return interaction.editReply(`✅ Set TikTok notification channel to ${channel}`);
      }
      
      if (commandName === 'configkickchannel') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { kickChannel: channel.id });
        return interaction.editReply(`✅ Set Kick notification channel to ${channel}`);
      }
      
      // ========== ECONOMY ==========
      if (commandName === 'addmoney') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can use this command!");
        }
        
        const user = options.getUser('user');
        const amount = options.getInteger('amount');
        const economy = guildConfig.economy || {};
        
        economy[user.id] = (economy[user.id] || 0) + amount;
        updateGuildConfig(interaction.guild.id, { economy });
        return interaction.editReply(`✅ Added **${amount}** coins to ${user}! New balance: ${economy[user.id]}`);
      }
      
      // ========== SETUP ==========
      if (commandName === 'setupcategory') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can use this command!");
        }
        
        const category = options.getString('category');
        const categories = guildConfig.roleCategories || {};
        
        if (!categories[category]) {
          return interaction.editReply(`❌ Category "${category}" doesn't exist!`);
        }
        
        return interaction.editReply(`✅ Use dashboard to setup "${category}" selector!`);
      }
      
      // ========== MODERATION (ADDITIONAL) ==========
      if (commandName === 'kick') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.KickMembers)) {
          return interaction.editReply("❌ You don't have permission to kick members!");
        }
        
        const user = options.getUser('user');
        const reason = options.getString('reason') || 'No reason provided';
        const member = interaction.guild.members.cache.get(user.id);
        
        if (!member) {
          return interaction.editReply("❌ Member not found!");
        }
        
        if (!member.kickable) {
          return interaction.editReply("❌ I cannot kick this member! They may have higher roles than me.");
        }
        
        try {
          await member.kick(reason);
          logModAction(interaction.guild, "KICK", interaction.user, user.tag, reason);
          return interaction.editReply(`✅ Kicked **${user.username}** - ${reason}`);
        } catch (err) {
          return interaction.editReply(`❌ Failed to kick: ${err.message}`);
        }
      }
      
      if (commandName === 'ban') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.BanMembers)) {
          return interaction.editReply("❌ You don't have permission to ban members!");
        }
        
        const user = options.getUser('user');
        const reason = options.getString('reason') || 'No reason provided';
        const member = interaction.guild.members.cache.get(user.id);
        
        if (member && !member.bannable) {
          return interaction.editReply("❌ I cannot ban this member! They may have higher roles than me.");
        }
        
        try {
          await interaction.guild.members.ban(user.id, { reason });
          logModAction(interaction.guild, "BAN", interaction.user, user.tag, reason);
          return interaction.editReply(`✅ Banned **${user.username}** - ${reason}`);
        } catch (err) {
          return interaction.editReply(`❌ Failed to ban: ${err.message}`);
        }
      }
      
      if (commandName === 'warn') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          return interaction.editReply("❌ You don't have permission to warn members!");
        }
        
        const user = options.getUser('user');
        const reason = options.getString('reason');
        const warnings = guildConfig.warnings || {};
        
        if (!warnings[user.id]) warnings[user.id] = [];
        warnings[user.id].push({ reason, date: new Date().toISOString(), moderator: interaction.user.tag });
        
        updateGuildConfig(interaction.guild.id, { warnings });
        return interaction.editReply(`⚠️ Warned **${user.username}** for: ${reason}\nTotal warnings: ${warnings[user.id].length}`);
      }
      
      if (commandName === 'mute') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          return interaction.editReply("❌ You don't have permission to timeout members!");
        }
        
        const user = options.getUser('user');
        const member = interaction.guild.members.cache.get(user.id);
        
        if (!member) {
          return interaction.editReply("❌ Member not found!");
        }
        
        await member.timeout(60000 * 10, 'Muted by moderator'); // 10 minutes
        return interaction.editReply(`🔇 Muted **${user.username}** for 10 minutes`);
      }
      
      if (commandName === 'unmute') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          return interaction.editReply("❌ You don't have permission to remove timeouts!");
        }
        
        const user = options.getUser('user');
        const member = interaction.guild.members.cache.get(user.id);
        
        if (!member) {
          return interaction.editReply("❌ Member not found!");
        }
        
        await member.timeout(null);
        return interaction.editReply(`🔊 Unmuted **${user.username}**`);
      }
      
      if (commandName === 'warnings') {
        const user = options.getUser('user');
        const warnings = guildConfig.warnings || {};
        const userWarnings = warnings[user.id] || [];
        
        if (userWarnings.length === 0) {
          return interaction.editReply(`✅ **${user.username}** has no warnings!`);
        }
        
        const warnList = userWarnings.map((w, i) => `${i+1}. ${w.reason} (${new Date(w.date).toLocaleDateString()})`).join('\n');
        return interaction.editReply(`⚠️ **${user.username}** has ${userWarnings.length} warning(s):\n${warnList}`);
      }
      
      // ========== ROLES - CATEGORY (ADDITIONAL) ==========
      if (commandName === 'createcategory') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can create categories!");
        }
        
        const name = options.getString('name');
        const categories = guildConfig.roleCategories || {};
        
        if (categories[name]) {
          return interaction.editReply(`❌ Category **${name}** already exists!`);
        }
        
        categories[name] = { roles: [], banner: null };
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Created category **${name}**`);
      }
      
      if (commandName === 'listroles') {
        const categories = guildConfig.roleCategories || {};
        const catNames = Object.keys(categories);
        
        if (catNames.length === 0) {
          return interaction.editReply("❌ No role categories set up yet!");
        }
        
        const catList = catNames.map(name => {
          const cat = categories[name];
          const roleCount = cat.roles ? cat.roles.length : 0;
          return `• **${name}** (${roleCount} roles)`;
        }).join('\n');
        
        return interaction.editReply(`📋 **Role Categories:**\n${catList}`);
      }
      
      if (commandName === 'setcategorybanner') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can set banners!");
        }
        
        const category = options.getString('category');
        const url = options.getString('url');
        const categories = guildConfig.roleCategories || {};
        
        if (!categories[category]) {
          return interaction.editReply(`❌ Category **${category}** doesn't exist!`);
        }
        
        categories[category].banner = url;
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Set banner for **${category}**`);
      }
      
      if (commandName === 'deletecategory') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can delete categories!");
        }
        
        const category = options.getString('category');
        const categories = guildConfig.roleCategories || {};
        
        if (!categories[category]) {
          return interaction.editReply(`❌ Category **${category}** doesn't exist!`);
        }
        
        delete categories[category];
        updateGuildConfig(interaction.guild.id, { roleCategories: categories });
        return interaction.editReply(`✅ Deleted category **${category}**`);
      }
      
      // ========== ROLES - SELECTORS ==========
      if (commandName === 'setuproles') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can setup selectors!");
        }
        
        updateGuildConfig(interaction.guild.id, { roleSelector: { enabled: true } });
        return interaction.editReply("✅ Gaming roles selector enabled! Users can now select roles.");
      }
      
      if (commandName === 'setupwatchparty') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can setup selectors!");
        }
        
        updateGuildConfig(interaction.guild.id, { watchpartySelector: { enabled: true } });
        return interaction.editReply("✅ Watch party selector enabled!");
      }
      
      if (commandName === 'setupplatform') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can setup selectors!");
        }
        
        updateGuildConfig(interaction.guild.id, { platformSelector: { enabled: true } });
        return interaction.editReply("✅ Platform selector enabled!");
      }
      
      if (commandName === 'removeroles') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can use this!");
        }
        
          const embed = new EmbedBuilder()
            .setColor('#9B59B6')
            .setTitle('🗑️ Role Removal')
            .setDescription('Click the button below to remove roles you no longer want');
        
          const removeRoleBtn = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId('remove_all_roles')
              .setLabel('Remove Roles')
              .setStyle(ButtonStyle.Danger)
          );
        
          try {
            await interaction.channel.send({ embeds: [embed], components: [removeRoleBtn] });
            return interaction.editReply('✅ Role removal message posted to this channel!');
          } catch (err) {
            return interaction.editReply(`❌ Failed to post: ${err.message}`);
          }
      }
      
      if (commandName === 'setuplevelroles') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can setup level roles!");
        }
        
          try {
            const levelRoles = [];
            let createdCount = 0;
          
            // Create 100 level roles
            for (let i = 1; i <= 100; i++) {
              const roleName = `Level ${i}`;
            
              // Check if role already exists
              const existingRole = interaction.guild.roles.cache.find(r => r.name === roleName);
              if (existingRole) {
                levelRoles.push({ level: i, roleId: existingRole.id });
                continue;
              }
            
              // Create new role
              const role = await interaction.guild.roles.create({
                name: roleName,
                color: `#${Math.floor(Math.random() * 16777215).toString(16)}`,
                position: interaction.guild.roles.highest.position - 1
              });
            
              levelRoles.push({ level: i, roleId: role.id });
              createdCount++;
            }
          
            // Save level roles to config
            updateGuildConfig(interaction.guild.id, { levelRoles });
          
            return interaction.editReply(`✅ Setup complete! Created **${createdCount}** new level roles (1-100). Total roles available: **${levelRoles.length}**`);
          } catch (err) {
            return interaction.editReply(`❌ Failed to create level roles: ${err.message}`);
          }
      }
      
      // ========== CUSTOM COMMANDS (ALIASES) ==========
      // Handled by modular custom-commands handler

       // ========== CONFIGURATION ==========
       if (commandName === 'configxp') {
         if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
           return interaction.editReply("❌ Only admins can configure!");
         }
         
         const xpLevelConfig = guildConfig['xp-levels'] || {};
         const xpPerMessage = options.getInteger('xp_per_message');
         const xpPerLevel = options.getInteger('xp_per_level');
         const announcementChannel = options.getChannel('announcement_channel');
         const announceLevelUps = options.getBoolean('announce_level_ups');
         const autoNickname = options.getBoolean('auto_nickname');
         const keepOldRoles = options.getBoolean('keep_old_roles');
         const nicknameTemplate = options.getString('nickname_template');
         const autoAssignRoles = options.getBoolean('auto_assign_roles');
         
         if (xpPerMessage !== null) xpLevelConfig.xpPerMessage = xpPerMessage;
         if (xpPerLevel !== null) xpLevelConfig.xpPerLevel = xpPerLevel;
         if (announcementChannel !== null) xpLevelConfig.announcementChannel = announcementChannel.id;
         if (announceLevelUps !== null) xpLevelConfig.announceLevelUps = announceLevelUps;
         if (autoNickname !== null) xpLevelConfig.autoNickname = autoNickname;
         if (keepOldRoles !== null) guildConfig.keepOldLevelRoles = keepOldRoles;
         if (nicknameTemplate !== null) xpLevelConfig.nicknameTemplate = nicknameTemplate;
         if (autoAssignRoles !== null) xpLevelConfig.autoAssignRoles = autoAssignRoles;
         
         updateGuildConfig(interaction.guild.id, { 'xp-levels': xpLevelConfig });
         if (keepOldRoles !== null) {
           updateGuildConfig(interaction.guild.id, { keepOldLevelRoles: keepOldRoles });
         }
         return interaction.editReply("✅ XP settings updated!");
       }

       // ========== CONFIGURATION (ADDITIONAL) ==========
       if (commandName === 'configsuggestions') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { suggestionsChannel: channel.id });
        return interaction.editReply(`✅ Set suggestions channel to ${channel}`);
      }
      
      if (commandName === 'configleaderboard') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { leaderboardChannel: channel.id });
        return interaction.editReply(`✅ Set leaderboard channel to ${channel}`);
      }
      
      if (commandName === 'configwelcomemessage') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const message = options.getString('message');
        updateGuildConfig(interaction.guild.id, { welcomeMessage: message });
        return interaction.editReply(`✅ Set welcome message!`);
      }
      
      if (commandName === 'configgoodbyemessage') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure!");
        }
        
        const message = options.getString('message');
        updateGuildConfig(interaction.guild.id, { goodbyeMessage: message });
        return interaction.editReply(`✅ Set goodbye message!`);
      }
      
      // ========== ECONOMY ==========
      if (commandName === 'balance') {
        const economy = guildConfig.economy || {};
        const balance = economy[interaction.user.id] || 0;
        return interaction.editReply(`💰 Your balance: **${balance}** coins`);
      }
      
      if (commandName === 'pay') {
        const user = options.getUser('user');
        const amount = options.getInteger('amount');
        const economy = guildConfig.economy || {};
        
        const senderBalance = economy[interaction.user.id] || 0;
        
        if (senderBalance < amount) {
          return interaction.editReply(`❌ You don't have enough coins! Your balance: ${senderBalance}`);
        }
        
        economy[interaction.user.id] = senderBalance - amount;
        economy[user.id] = (economy[user.id] || 0) + amount;
        
        updateGuildConfig(interaction.guild.id, { economy });
        return interaction.editReply(`✅ Paid **${amount}** coins to ${user}!`);
      }
      
      if (commandName === 'removemoney') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can remove money!");
        }
        
        const user = options.getUser('user');
        const amount = options.getInteger('amount');
        const economy = guildConfig.economy || {};
        
        economy[user.id] = Math.max(0, (economy[user.id] || 0) - amount);
        updateGuildConfig(interaction.guild.id, { economy });
        return interaction.editReply(`✅ Removed **${amount}** coins from ${user}! New balance: ${economy[user.id]}`);
      }
      
      if (commandName === 'work') {
        const economy = guildConfig.economy || {};
        const earned = Math.floor(Math.random() * 50) + 10;
        
        economy[interaction.user.id] = (economy[interaction.user.id] || 0) + earned;
        updateGuildConfig(interaction.guild.id, { economy });
        return interaction.editReply(`💼 You worked and earned **${earned}** coins! Balance: ${economy[interaction.user.id]}`);
      }
      
      if (commandName === 'transfer') {
        const user = options.getUser('user');
        const amount = options.getInteger('amount');
        const economy = guildConfig.economy || {};
        
        const senderBalance = economy[interaction.user.id] || 0;
        
        if (senderBalance < amount) {
          return interaction.editReply(`❌ Insufficient funds! Your balance: ${senderBalance}`);
        }
        
        economy[interaction.user.id] = senderBalance - amount;
        economy[user.id] = (economy[user.id] || 0) + amount;
        
        updateGuildConfig(interaction.guild.id, { economy });
        return interaction.editReply(`✅ Transferred **${amount}** coins to ${user}!`);
      }
      
      // ========== GAMES ==========
      if (commandName === 'rps') {
        const choice = options.getString('choice');
        const choices = ['rock', 'paper', 'scissors'];
        const botChoice = choices[Math.floor(Math.random() * choices.length)];
        
        let result = '';
        if (choice === botChoice) result = "It's a tie!";
        else if (
          (choice === 'rock' && botChoice === 'scissors') ||
          (choice === 'paper' && botChoice === 'rock') ||
          (choice === 'scissors' && botChoice === 'paper')
        ) result = 'You win!';
        else result = 'I win!';
        
        return interaction.editReply(`🎮 You chose **${choice}**, I chose **${botChoice}**. ${result}`);
      }
      
      if (commandName === '8ball') {
        const responses = ['Yes', 'No', 'Maybe', 'Definitely', 'Probably not', 'Ask again later', 'Without a doubt', 'Very doubtful'];
        const response = responses[Math.floor(Math.random() * responses.length)];
        return interaction.editReply(`🎱 ${response}`);
      }
      
      if (commandName === 'dice') {
        const roll = Math.floor(Math.random() * 6) + 1;
        return interaction.editReply(`🎲 You rolled a **${roll}**!`);
      }
      
      if (commandName === 'coin') {
        const flip = Math.random() < 0.5 ? 'Heads' : 'Tails';
        return interaction.editReply(`🪙 **${flip}**!`);
      }
      
      if (commandName === 'trivia') {
        const triviaQuestions = [
          { q: "What is the capital of France?", a: ["Paris", "paris"] },
          { q: "What is 2 + 2?", a: ["4", "four"] },
          { q: "What is the largest planet in our solar system?", a: ["Jupiter", "jupiter"] },
          { q: "What year did World War II end?", a: ["1945"] },
          { q: "What is the chemical symbol for gold?", a: ["Au", "au"] },
          { q: "Who painted the Mona Lisa?", a: ["Leonardo da Vinci", "Leonardo", "Da Vinci"] },
          { q: "What is the smallest prime number?", a: ["2", "two"] },
          { q: "What is the speed of light (in km/s)?", a: ["300000", "299792"] },
          { q: "What does HTTP stand for?", a: ["HyperText Transfer Protocol", "Hypertext Transfer Protocol"] },
          { q: "What programming language is known for its snake logo?", a: ["Python", "python"] }
        ];
        
        const randomTrivia = triviaQuestions[Math.floor(Math.random() * triviaQuestions.length)];
        const embed = new EmbedBuilder()
          .setColor('#004B87')
          .setTitle('🧠 Trivia Question')
          .setDescription(randomTrivia.q)
          .setFooter({ text: 'Answer in chat within 30 seconds!' });
        
        await interaction.editReply({ embeds: [embed] });
        
        const filter = m => m.author.id === interaction.user.id;
        const collector = interaction.channel.createMessageCollector({ filter, time: 30000, max: 1 });
        
        collector.on('collect', async m => {
          const userAnswer = m.content.trim();
          const isCorrect = randomTrivia.a.some(ans => ans.toLowerCase() === userAnswer.toLowerCase());
          
          if (isCorrect) {
            const economy = guildConfig.economy || {};
            const reward = 25;
            economy[interaction.user.id] = (economy[interaction.user.id] || 0) + reward;
            updateGuildConfig(interaction.guild.id, { economy });
            await m.reply(`✅ Correct! You earned **${reward}** coins! 🎉`);
          } else {
            await m.reply(`❌ Wrong! The correct answer was: **${randomTrivia.a[0]}**`);
          }
        });
        
        collector.on('end', collected => {
          if (collected.size === 0) {
            interaction.followUp(`⏰ Time's up! The correct answer was: **${randomTrivia.a[0]}**`);
          }
        });
        
        return;
      }
      
      // ========== MUSIC ==========
      if (commandName === 'play') {
        const query = options.getString('query');
        
        if (!interaction.member.voice.channel) {
          return interaction.editReply('❌ You must be in a voice channel to play music!');
        }
        
        try {
          const searchResult = await player.search(query, {
            requestedBy: interaction.user
          });
          
          if (!searchResult || !searchResult.tracks.length) {
            return interaction.editReply('❌ No results found!');
          }
          
          const queue = player.nodes.create(interaction.guild, {
            metadata: {
              channel: interaction.channel,
              client: interaction.guild.members.me,
              requestedBy: interaction.user
            },
            selfDeaf: true,
            volume: 80,
            leaveOnEmpty: true,
            leaveOnEmptyCooldown: 300000,
            leaveOnEnd: true,
            leaveOnEndCooldown: 300000
          });
          
          try {
            if (!queue.connection) await queue.connect(interaction.member.voice.channel);
          } catch {
            player.nodes.delete(interaction.guild.id);
            return interaction.editReply('❌ Could not join your voice channel!');
          }
          
          searchResult.playlist ? queue.addTrack(searchResult.tracks) : queue.addTrack(searchResult.tracks[0]);
          
          if (!queue.isPlaying()) await queue.node.play();
          
          const embed = new EmbedBuilder()
            .setColor('#004B87')
            .setTitle('🎵 Added to Queue')
            .setDescription(`**${searchResult.tracks[0].title}**\n${searchResult.tracks[0].author}`)
            .setThumbnail(searchResult.tracks[0].thumbnail)
            .addFields(
              { name: 'Duration', value: searchResult.tracks[0].duration, inline: true },
              { name: 'Position in Queue', value: `${queue.tracks.size}`, inline: true }
            );
          
          return interaction.editReply({ embeds: [embed] });
        } catch (err) {
          console.error('Play command error:', err);
          return interaction.editReply(`❌ Error playing music: ${err.message}`);
        }
      }
      
      if (commandName === 'shuffle') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        queue.tracks.shuffle();
        return interaction.editReply('🔀 Queue shuffled!');
      }
      
      if (commandName === 'queue') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('📋 Music queue is empty!');
        }
        
        const currentTrack = queue.currentTrack;
        const tracks = queue.tracks.toArray().slice(0, 10);
        
        const embed = new EmbedBuilder()
          .setColor('#004B87')
          .setTitle('🎶 Music Queue')
          .setDescription(
            `**Now Playing:**\n${currentTrack.title} - ${currentTrack.author}\n\n` +
            `**Up Next:**\n` +
            (tracks.length > 0
              ? tracks.map((track, i) => `${i + 1}. ${track.title} - ${track.author}`).join('\n')
              : 'No more tracks in queue')
          )
          .setFooter({ text: `${queue.tracks.size} tracks in queue` });
        
        return interaction.editReply({ embeds: [embed] });
      }
      
      if (commandName === 'loop') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        const mode = queue.repeatMode;
        queue.setRepeatMode(mode === 0 ? 1 : 0);
        const modeText = queue.repeatMode === 0 ? 'Off' : 'Queue';
        return interaction.editReply(`🔁 Loop mode: **${modeText}**`);
      }
      
      if (commandName === 'volume') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        const level = options.getInteger('level');
        queue.node.setVolume(level);
        return interaction.editReply(`🔊 Volume set to ${level}%`);
      }
      
      if (commandName === 'back') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        await queue.history.previous();
        return interaction.editReply('⏮️ Playing previous track!');
      }
      
      if (commandName === 'pause') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        queue.node.pause();
        return interaction.editReply('⏸️ Playback paused!');
      }
      
      if (commandName === 'resume') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue) {
          return interaction.editReply('❌ No music in queue!');
        }
        
        queue.node.resume();
        return interaction.editReply('▶️ Playback resumed!');
      }
      
      if (commandName === 'skip') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        const currentTrack = queue.currentTrack;
        queue.node.skip();
        return interaction.editReply(`⏭️ Skipped **${currentTrack.title}**!`);
      }
      
      if (commandName === 'stop') {
        const queue = player.nodes.get(interaction.guild);
        if (!queue || !queue.isPlaying()) {
          return interaction.editReply('❌ No music is playing!');
        }
        
        queue.delete();
        return interaction.editReply('⏹️ Stopped playback and cleared queue!');
      }
      
      // ========== TICKETS ==========
      if (commandName === 'ticketsetup') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can setup tickets!");
        }
        
        const channel = options.getChannel('channel');
        updateGuildConfig(interaction.guild.id, { ticketChannel: channel.id });
        return interaction.editReply(`✅ Ticket system setup in ${channel}!`);
      }
      
      if (commandName === 'ticket') {
        const topic = options.getString('topic');
        const ticketChannel = guildConfig.ticketChannel;
        
        if (!ticketChannel) {
          return interaction.editReply('❌ Ticket system not configured! Ask an admin to run `/ticketsetup` first.');
        }
        
        const channel = interaction.guild.channels.cache.get(ticketChannel);
        if (!channel) {
          return interaction.editReply('❌ Configured ticket channel not found!');
        }
        
        const ticketEmbed = new EmbedBuilder()
          .setColor('#004B87')
          .setTitle('🎫 New Support Ticket')
          .setDescription(`**Submitted by:** ${interaction.user}\n**Topic:** ${topic}\n**Status:** Open`)
          .setTimestamp();
        
        const closeButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('close_ticket_btn')
            .setLabel('🔒 Close Ticket')
            .setStyle(ButtonStyle.Danger)
        );
        
        try {
          await channel.send({ embeds: [ticketEmbed], components: [closeButton] });
          
          const tickets = guildConfig.tickets || [];
          tickets.push({
            user: interaction.user.id,
            topic: topic,
            timestamp: new Date().toISOString(),
            status: 'open'
          });
          updateGuildConfig(interaction.guild.id, { tickets });
          
          return interaction.editReply(`✅ Ticket created successfully in ${channel}!\n**Topic:** ${topic}`);
        } catch (err) {
          return interaction.editReply(`❌ Failed to create ticket: ${err.message}`);
        }
      }
      
      if (commandName === 'close-ticket') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can close tickets!");
        }
        
        const channelId = interaction.channel.id;
        const ticketChannel = guildConfig.ticketChannel;
        
        if (!ticketChannel) {
          return interaction.editReply('❌ Ticket system not configured!');
        }
        
        // Find and update ticket status
        const tickets = guildConfig.tickets || [];
        const ticketIndex = tickets.findIndex(t => t.status === 'open');
        
        if (ticketIndex !== -1) {
          tickets[ticketIndex].status = 'closed';
          tickets[ticketIndex].closedBy = interaction.user.username;
          tickets[ticketIndex].closedAt = new Date().toISOString();
          updateGuildConfig(interaction.guild.id, { tickets });
        }
        
        const embed = new EmbedBuilder()
          .setColor('#9B59B6')
          .setTitle('🔒 Ticket Closed')
          .setDescription(`This ticket has been closed by ${interaction.user}`)
          .setTimestamp();
        
        return interaction.editReply({ embeds: [embed] });
      }
      
      // ========== GIVEAWAY ==========
      if (commandName === 'giveaway' || commandName === 'startgiveaway') {
        const tier = getGuildTier(interaction.guild.id);
        if (tier !== 'premium' && tier !== 'pro') {
          return interaction.editReply("❌ Giveaways require **Premium** tier. Upgrade at: https://spideybot.ddns.net/premium");
        }
        
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can start giveaways!");
        }
        
        const prize = options.getString('prize');
        const duration = options.getInteger('duration');
        const winners = options.getInteger('winners') || 1;
        
        return interaction.editReply(`🎉 Giveaway started for **${prize}**!\nDuration: ${duration} minutes | Winners: ${winners}`);
      }
      
      // ========== UTILITY ==========
      if (commandName === 'ping') {
        const ping = client.ws.ping;
        return interaction.editReply(`🏓 Pong! Latency: ${ping}ms`);
      }
      
      if (commandName === 'help') {
        const embed = new EmbedBuilder()
          .setColor('#004B87') // Petrol Blue
          .setTitle('📚 Available Commands')
          .setDescription('Here are all the public commands you can use!')
          .addFields(
            {
              name: '💰 Economy',
              value: '`/balance` - Check your current balance!\n`/pay` - Send money to another user!\n`/work` - Work to earn some money!\n`/transfer` - Transfer money between users!',
              inline: false
            },
            {
              name: '🎮 Games',
              value: '`/rps` - Play rock paper scissors!\n`/8ball` - Ask the magic 8ball a question!\n`/dice` - Roll a dice!\n`/coin` - Flip a coin!\n`/trivia` - Test your knowledge with trivia!',
              inline: false
            },
            {
              name: '🎵 Music',
              value: '`/play` - Play a song in voice channel!\n`/shuffle` - Shuffle the queue!\n`/queue` - View the current music queue!\n`/loop` - Toggle loop mode!\n`/volume` - Adjust the volume!\n`/pause` - Pause the current song!\n`/resume` - Resume the paused song!\n`/skip` - Skip to the next song!\n`/stop` - Stop playback and clear queue!',
              inline: false
            },
            {
              name: '🎫 Tickets',
              value: '`/ticket` - Create a support ticket!',
              inline: true
            },
            {
              name: '🎁 Giveaways',
              value: '`/giveaway` - View active giveaways!',
              inline: true
            },
            {
              name: '🔧 Utility',
              value: '`/ping` - Check bot latency!\n`/suggest` - Submit a suggestion!',
              inline: false
            }
          )
          .setFooter({ text: 'Type /adminhelp for admin commands!' });
        
        const dismissBtn = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('dismiss_help_btn')
            .setLabel('🗑️ Dismiss')
            .setStyle(ButtonStyle.Danger)
        );
        
        return interaction.editReply({ embeds: [embed], components: [dismissBtn] });
      }
      
      if (commandName === 'adminhelp') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can view admin commands!");
        }
        
        const embed = new EmbedBuilder()
          .setColor('#9B59B6') // Purple
          .setTitle('🔐 Admin Commands')
          .setDescription('Admin-only commands for server management')
          .addFields(
            {
              name: '🛡️ Moderation',
              value: '`/kick` - Kick a member from the server!\n`/ban` - Ban a member from the server!\n`/warn` - Warn a member!\n`/mute` - Mute a member!\n`/unmute` - Unmute a member!\n`/warnings` - View warnings for a member!',
              inline: false
            },
            {
              name: '👤 Roles - Category',
              value: '`/createcategory` - Create a new role category!\n`/listroles` - List all roles in a category!\n`/addrole` - Add a role to a category!\n`/removerole` - Remove a role from a category!\n`/setcategorybanner` - Set a banner for a role category!\n`/setupcategory` - Setup a role category!\n`/deletecategory` - Delete a category!',
              inline: false
            },
            {
              name: '👤 Roles - Gaming',
              value: '`/addgamerole` - Add a game role!\n`/removegamerole` - Remove a game role!\n`/addwatchpartyrole` - Add a watch party role!\n`/removewatchpartyrole` - Remove a watch party role!\n`/addplatformrole` - Add a platform role!\n`/removeplatformrole` - Remove a platform role!',
              inline: false
            },
            {
              name: '👤 Roles - Setup',
              value: '`/setuproles` - Post gaming roles selector with buttons!\n`/setupwatchparty` - Post watch party role selector!\n`/setupplatform` - Post platform selector!\n`/removeroles` - Post role removal message!\n`/setuplevelroles` - Auto-create level roles!',
              inline: false
            },
            {
              name: '📺 Streamers',
              value: '`/addtwitchuser` - Add a Twitch streamer to track!\n`/removetwitchuser` - Remove a Twitch streamer!\n`/addtiktokuser` - Add a TikTok streamer to track!\n`/removetiktokuser` - Remove a TikTok streamer!\n`/addkickuser` - Add a Kick streamer to track!\n`/removekickuser` - Remove a Kick streamer!',
              inline: false
            },
            {
              name: '🤖 Custom Commands',
              value: '`/addcustomcommand` - Add a custom command!\n`/removecustomcommand` - Remove a custom command!\n`/addcmd` - Add a custom command (alias)!\n`/delcmd` - Delete a custom command (alias)!',
              inline: false
            },
            {
              name: '⚙️ Configuration',
              value: '`/configwelcomechannel` - Set welcome channel!\n`/configmodlog` - Set moderation log channel!\n`/configtwitchchannel` - Set Twitch notifications channel!\n`/configtiktokchannel` - Set TikTok notifications channel!\n`/configkickchannel` - Set Kick notifications channel!\n`/configsuggestions` - Set suggestions channel!\n`/configleaderboard` - Set leaderboard channel!\n`/configwelcomemessage` - Set custom welcome message!\n`/configgoodbyemessage` - Set custom goodbye message!',
              inline: false
            },
            {
              name: '💰 Economy Admin',
              value: '`/addmoney` - Add money to a user\'s balance!\n`/removemoney` - Remove money from a user\'s balance!',
              inline: false
            },
            {
              name: '🎫 Tickets Admin',
              value: '`/ticketsetup` - Setup the ticket system!\n`/close-ticket` - Close a support ticket!',
              inline: false
            },
            {
              name: '🎁 Giveaways Admin',
              value: '`/startgiveaway` - Start a new giveaway!',
              inline: false
            },
            {
              name: '🔒 Filters',
              value: '`/filtertoggle` - Toggle content filters!\n`/linkfilter` - Configure link filtering!\n`/setprefix` - Set custom command prefix!',
              inline: false
            }
          )
          .setFooter({ text: 'Use these commands to manage your server!' });
        
        const dismissBtn = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('dismiss_adminhelp_btn')
            .setLabel('🗑️ Dismiss')
            .setStyle(ButtonStyle.Danger)
        );
        
        return interaction.editReply({ embeds: [embed], components: [dismissBtn] });
      }
      
      if (commandName === 'suggest') {
        const suggestion = options.getString('suggestion');
        const suggestions = guildConfig.suggestions || [];
        
        suggestions.push({
          author: interaction.user.username,
          text: suggestion,
          date: new Date().toISOString(),
          votes: 0
        });
        
        updateGuildConfig(interaction.guild.id, { suggestions });
        return interaction.editReply(`💡 Suggestion submitted by **${interaction.user.username}**!`);
      }
      
      // ========== FILTERS ==========
      if (commandName === 'filtertoggle') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can toggle filters!");
        }
        
        const filterEnabled = guildConfig.profanityFilter || false;
        updateGuildConfig(interaction.guild.id, { profanityFilter: !filterEnabled });
        return interaction.editReply(`🛡️ Profanity filter ${!filterEnabled ? 'enabled' : 'disabled'}!`);
      }
      
      if (commandName === 'linkfilter') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can configure filters!");
        }
        
        const state = options.getString('state');
        updateGuildConfig(interaction.guild.id, { linkFilter: state === 'on' });
        return interaction.editReply(`🔗 Link filter ${state === 'on' ? 'enabled' : 'disabled'}!`);
      }
      
      if (commandName === 'setprefix') {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.editReply("❌ Only admins can set prefix!");
        }
        
        const prefix = options.getString('prefix');
        updateGuildConfig(interaction.guild.id, { prefix });
        return interaction.editReply(`✅ Command prefix set to **${prefix}**`);
      }
      
      return interaction.editReply("❌ Unknown slash command!");
      
    } catch (err) {
      console.error(`Slash command error for /${commandName}:`, err);
      return interaction.editReply(`❌ Error: ${err.message}`);
    }
  }

  // Helper function to create fake message object
  const guildConfig = getGuildConfig(interaction.guild.id);
  autoMigrateRoles(interaction.guild.id, interaction.guild, guildConfig);

  // Gaming roles
  if (interaction.isButton() && interaction.customId === "claim_roles") {
    const allRoles = Array.from(interaction.guild.roles.cache.values())
      .filter(r => !r.managed && r.name !== "@everyone")
      .sort((a, b) => b.position - a.position)
      .slice(0, 25)
      .map(r => ({ label: r.name, value: r.id }));
    console.log(`DEBUG: claim_roles - found ${allRoles.length} roles in guild ${interaction.guild.id}`);
    if (allRoles.length === 0) {
      return interaction.reply({ content: "❌ No roles available!", ephemeral: true });
    }

    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("game_roles")
        .setPlaceholder("Select games...")
        .setMinValues(1)
        .setMaxValues(Math.min(allRoles.length, 25))
        .addOptions(allRoles)
    );
    return interaction.reply({ content: "Select gaming roles:", components: [selectMenu], ephemeral: true });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === "game_roles") {
    const member = interaction.member;
    const addedRoles = [];
    const failedRoles = [];

    for (const roleId of interaction.values) {
      const role = interaction.guild.roles.cache.get(roleId);
      if (role) {
        try {
          await member.roles.add(role);
          addedRoles.push(role.name);
        } catch (error) {
          failedRoles.push(role.name);
          console.error(`Failed to add role ${roleId}: ${error.message}`);
        }
      }
    }

    if (addedRoles.length > 0) {
      addActivity(interaction.guild.id, "👤", member.user.username, `claimed gaming roles: ${addedRoles.join(", ")}`);
    }

    let response = addedRoles.length > 0 ? `✅ Added: ${addedRoles.join(", ")}` : "";
    if (failedRoles.length > 0) response += `\n⚠️ Failed: ${failedRoles.join(", ")}`;

    return interaction.update({ content: response || "No roles added.", components: [] });
  }

  // Watch party roles
  if (interaction.isButton() && interaction.customId === "claim_watchparty") {
    const allRoles = Array.from(interaction.guild.roles.cache.values())
      .filter(r => !r.managed && r.name !== "@everyone")
      .sort((a, b) => b.position - a.position)
      .slice(0, 25)
      .map(r => ({ label: r.name, value: r.id }));
    console.log(`DEBUG: claim_watchparty - found ${allRoles.length} roles in guild ${interaction.guild.id}`);
    if (allRoles.length === 0) {
      return interaction.reply({ content: "❌ No roles available!", ephemeral: true });
    }

    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("watchparty_roles")
        .setPlaceholder("Select watch parties...")
        .setMinValues(1)
        .setMaxValues(Math.min(allRoles.length, 25))
        .addOptions(allRoles)
    );
    return interaction.reply({ content: "Select watch party roles:", components: [selectMenu], ephemeral: true });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === "watchparty_roles") {
    const member = interaction.member;
    const addedRoles = [];
    const failedRoles = [];

    for (const roleId of interaction.values) {
      const role = interaction.guild.roles.cache.get(roleId);
      if (role) {
        try {
          await member.roles.add(role);
          addedRoles.push(role.name);
        } catch (error) {
          failedRoles.push(role.name);
          console.error(`Failed to add role ${roleId}: ${error.message}`);
        }
      }
    }

    if (addedRoles.length > 0) {
      addActivity(interaction.guild.id, "🎬", member.user.username, `claimed watch party roles: ${addedRoles.join(", ")}`);
    }

    let response = addedRoles.length > 0 ? `✅ Added: ${addedRoles.join(", ")}` : "";
    if (failedRoles.length > 0) response += `\n⚠️ Failed: ${failedRoles.join(", ")}`;

    return interaction.update({ content: response || "No roles added.", components: [] });
  }

  // Handle custom category role selections (from `select_<category>` menus)
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith("select_")) {
    const categoryName = interaction.customId.slice(7);
    const member = interaction.member;
    const config = getGuildConfig(interaction.guild.id);
    const categories = config.roleCategories || {};
    const catData = categories[categoryName];
    // Handle both array format and object format with roles property
    const rolesArray = Array.isArray(catData) ? catData : (catData?.roles || []);
    const addedRoles = [];
    const failedRoles = [];
    for (const roleId of interaction.values) {
      const role = interaction.guild.roles.cache.get(roleId);
      if (role) {
        try {
          await member.roles.add(role);
          const roleData = rolesArray.find(r => (r.id || r) === roleId);
          addedRoles.push(roleData ? (roleData.name || roleData) : role.name);
        } catch (error) {
          failedRoles.push(roleId);
          console.error(`Failed to add role ${roleId}: ${error.message}`);
        }
      }
    }
    let response = addedRoles.length > 0 ? `✅ Added: ${addedRoles.join(", ")}` : "";
    if (failedRoles.length > 0) response += `\n⚠️ Failed: ${failedRoles.length} roles`;
    
    // Keep the dropdown visible by re-creating the select menu
    const roleOptions = rolesArray.map(r => ({ label: `✨ ${r.name}`, value: r.id })) || [];
    if (roleOptions.length > 0) {
        const colorMap = { gaming: 0xFF6B6B, streaming: 0x4ECDC4, platform: 0x45B7D1, community: 0x96CEB4, events: 0xFFBD39 };
        const embedColor = colorMap[categoryName.toLowerCase()] || 0x5865F2;
        const selectMenu = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
            .setCustomId(`select_${categoryName}`)
            .setPlaceholder(`🔍 Select ${categoryName.toLowerCase()} roles...`)
            .setMinValues(1)
            .setMaxValues(roleOptions.length)
            .addOptions(roleOptions)
        );
        return interaction.update({ content: response || "No roles added.", components: [selectMenu] });
    }
    return interaction.update({ content: response || "No roles added.", components: [] });
  }

  // Platform roles
  if (interaction.isButton() && interaction.customId === "claim_platform") {
    const config = getGuildConfig(interaction.guild.id);
    console.log(`DEBUG: claim_platform - platformRoles length: ${Array.isArray(config.platformRoles) ? config.platformRoles.length : 0} for guild ${interaction.guild.id}`);
    if (config.platformRoles.length === 0) {
      return interaction.reply({ content: "❌ No platform roles configured! Admin: use //addplatformrole [name] [roleID]", ephemeral: true });
    }
    const platformRoles = config.platformRoles.map(r => ({ label: typeof r === 'string' ? r : r.name, value: typeof r === 'string' ? r : r.id }));
    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("platform_roles")
        .setPlaceholder("Select platform...")
        .setMinValues(1)
        .setMaxValues(platformRoles.length)
        .addOptions(platformRoles)
    );
    return interaction.reply({ content: "Select your platform:", components: [selectMenu], ephemeral: true });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === "platform_roles") {
    const member = interaction.member;
    const config = getGuildConfig(interaction.guild.id);
    const addedRoles = [];

    for (const roleValue of interaction.values) {
      const roleData = config.platformRoles.find(r => (typeof r === 'string' ? r : r.id) === roleValue);
      const role = interaction.guild.roles.cache.get(roleValue);
      if (role) {
        try {
          await member.roles.add(role);
          addedRoles.push(typeof roleData === 'string' ? roleData : roleData.name);
        } catch (error) {
          console.error(`Failed to add role ${roleValue}: ${error.message}`);
        }
      }
    }

    return interaction.update({ content: `✅ Added: ${addedRoles.join(", ")}`, components: [] });
  }

  // Remove roles
  if (interaction.isButton() && interaction.customId === "remove_all_roles") {
    const config = getGuildConfig(interaction.guild.id);
    const allRoles = config.gameRoles.concat(config.watchPartyRoles, config.platformRoles).map(r => ({ label: typeof r === 'string' ? r : r.name, value: typeof r === 'string' ? r : r.id }));
    if (allRoles.length === 0) {
      return interaction.reply({ content: "❌ No roles configured yet!", ephemeral: true });
    }
    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("remove_all_roles_select")
        .setPlaceholder("Select roles to remove...")
        .setMinValues(1)
        .setMaxValues(allRoles.length)
        .addOptions(allRoles)
    );
    return interaction.reply({ content: "Select roles to remove:", components: [selectMenu], ephemeral: true });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === "remove_all_roles_select") {
    const member = interaction.member;
    const config = getGuildConfig(interaction.guild.id);
    const removedRoles = [];

    for (const roleValue of interaction.values) {
      const role = interaction.guild.roles.cache.get(roleValue);
      const roleData = config.gameRoles.concat(config.watchPartyRoles, config.platformRoles).find(r => (typeof r === 'string' ? r : r.id) === roleValue);
      if (role && member.roles.cache.has(role.id)) {
        try {
          await member.roles.remove(role);
          removedRoles.push(typeof roleData === 'string' ? roleData : roleData.name);
        } catch (error) {
          console.error(`Failed to remove role ${roleValue}: ${error.message}`);
        }
      }
    }

    if (removedRoles.length > 0) {
      addActivity(interaction.guild.id, "🗑️", member.user.username, `removed roles: ${removedRoles.join(", ")}`);
    }

    return interaction.update({ content: `✅ Removed: ${removedRoles.join(", ")}`, components: [] });
  }

  // Close ticket button
  if (interaction.isButton() && interaction.customId === "close_ticket_btn") {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: "❌ Only admins can close tickets!", ephemeral: true });
    }
    
    const message = interaction.message;
    const embed = message.embeds[0];
    
    if (embed) {
      const closedEmbed = EmbedBuilder.from(embed)
        .setColor('#ED4245')
        .setDescription(embed.description.replace('**Status:** Open', '**Status:** Closed'))
        .setFooter({ text: `Closed by ${interaction.user.username}`, iconURL: interaction.user.displayAvatarURL() });
      
      await interaction.update({ embeds: [closedEmbed], components: [] });
      await interaction.followUp({ content: `🔒 Ticket closed by ${interaction.user}`, ephemeral: false });
    } else {
      await interaction.reply({ content: "❌ Could not close ticket - embed not found!", ephemeral: true });
    }
    
    return;
  }

  // Dismiss buttons for help embeds
  if (interaction.isButton() && interaction.customId === "dismiss_help_btn") {
    await interaction.message.delete().catch(() => {});
    return;
  }

  if (interaction.isButton() && interaction.customId === "dismiss_adminhelp_btn") {
    await interaction.message.delete().catch(() => {});
    return;
  }

  // Music controls
  if (interaction.isButton() && interaction.customId.startsWith("music_")) {
    const queue = player.queues.get(interaction.guild);
    if (!queue || !queue.isPlaying()) {
      return interaction.reply({ content: "❌ No music playing!", ephemeral: true });
    }

    switch (interaction.customId) {
      case "music_pause":
        queue.node.pause();
        return interaction.reply({ content: "⏸ Music paused", ephemeral: true });
      case "music_resume":
        queue.node.resume();
        return interaction.reply({ content: "▶ Music resumed", ephemeral: true });
      case "music_skip":
        queue.node.skip();
        return interaction.reply({ content: "⏭ Skipped to next track", ephemeral: true });
      case "music_previous":
        queue.history.back();
        return interaction.reply({ content: "⏮ Previous track", ephemeral: true });
      case "music_stop":
        queue.delete();
        return interaction.reply({ content: "⏹ Music stopped", ephemeral: true });
    }
  }

  // Verification button
  if (interaction.isButton() && interaction.customId.startsWith("verify_")) {
    const roleId = interaction.customId.replace("verify_", "");
    const guildConfig = getGuildConfig(interaction.guild.id);
    const verification = guildConfig.verification;
    
    if (!verification || verification.roleId !== roleId) {
      return interaction.reply({ content: "❌ Verification not configured for this button", ephemeral: true });
    }

    try {
      const role = interaction.guild.roles.cache.get(roleId);
      if (!role) {
        return interaction.reply({ content: "❌ Role not found", ephemeral: true });
      }

      await interaction.member.roles.add(role);
      await interaction.reply({ content: `✅ You have been verified! You've received the **${role.name}** role.`, ephemeral: true });
      addActivity(interaction.guild.id, "✅", interaction.user.username, "verified themselves");
    } catch (err) {
      console.error("Verification error:", err);
      await interaction.reply({ content: "❌ Error during verification", ephemeral: true });
    }
  }
});

// ============== WEB SERVER FOR UPTIME & WEBHOOKS ==============

// Admin authentication middleware
function verifyAdmin(req, res, next) {
  const adminToken = process.env.ADMIN_TOKEN || "spidey123";
  const token = req.query.token || req.headers["x-admin-token"];
  if (token !== adminToken) {
    return res.status(403).json({ error: "Unauthorized" });
  }
  next();
}

// Get invite link
const botInviteURL = `https://discord.com/oauth2/authorize?client_id=${process.env.CLIENT_ID || "1234567890"}&scope=bot&permissions=8`;

// ============== HOMEPAGE ==============
app.get("/", (req, res) => {
  // Never let browsers or intermediary caches keep an older homepage with stale community links.
  res.set({ "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0", "Pragma": "no-cache", "Expires": "0" });
  if (isSpideyTestingHost(req)) {
    const guildId = req.session?.selectedGuildId || req.session?.guilds?.[0]?.id;
    if (guildId) return res.redirect(`/dashboard.html?guildId=${encodeURIComponent(guildId)}`);
    return res.redirect('/dashboard/select');
  }
  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SPIDEY BOT - Complete Discord Bot</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      font-family: 'Inter', sans-serif;
      background: #0f0f0f;
      color: #fff;
      line-height: 1.6;
      display: flex;
      flex-direction: column;
      min-height: 100vh;
    }
    main {
      flex: 1;
    }
    .logo {
      font-weight: 700;
      font-size: 1.4rem;
      background: linear-gradient(135deg, #9146FF 0%, #FF1493 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
      letter-spacing: 1px;
    }
    nav {
      background: rgba(20, 20, 20, 0.95);
      border-bottom: 1px solid #222;
      padding: 1rem 2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 100;
      backdrop-filter: blur(10px);
    }
    nav a {
      color: #999;
      text-decoration: none;
      margin: 0 1.5rem;
      transition: color 0.3s;
      font-weight: 500;
    }
    nav a:hover { color: #9146FF; }
    .hero {
      background: linear-gradient(135deg, #1a1a2e 0%, #0f3460 100%);
      padding: 6rem 2rem;
      text-align: center;
      position: relative;
      overflow: hidden;
    }
    .hero::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: radial-gradient(circle at 20% 50%, rgba(145, 70, 255, 0.15) 0%, transparent 50%);
    }
    .hero > * { position: relative; z-index: 2; }
    .hero h1 {
      font-size: 3.5rem;
      font-weight: 700;
      margin-bottom: 1rem;
      background: linear-gradient(135deg, #fff 0%, #9146FF 50%, #FF1493 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
    .hero p {
      font-size: 1.25rem;
      color: #ccc;
      margin-bottom: 2rem;
      max-width: 600px;
      margin-left: auto;
      margin-right: auto;
    }
    .btn-group { margin: 2rem 0; }
    .btn {
      display: inline-block;
      padding: 0.9rem 2rem;
      margin: 0.5rem;
      border-radius: 8px;
      text-decoration: none;
      font-weight: 600;
      transition: all 0.3s;
      border: 2px solid transparent;
      cursor: pointer;
    }
    .btn-primary {
      background: #9146FF;
      color: #fff;
    }
    .btn-primary:hover {
      background: #7a35cc;
      transform: translateY(-2px);
    }
    .btn-secondary {
      background: transparent;
      color: #9146FF;
      border-color: #9146FF;
    }
    .btn-secondary:hover {
      background: #9146FF;
      color: #fff;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
      padding: 2rem;
    }
    footer {
      background: #000;
      border-top: 1px solid #222;
      padding: 3rem 2rem;
      margin-top: 4rem;
    }
    footer .footer-content {
      max-width: 1200px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 2rem;
      margin-bottom: 2rem;
    }
    footer .footer-section h3 {
      color: #9146FF;
      font-size: 0.9rem;
      margin-bottom: 1rem;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    footer .footer-section ul {
      list-style: none;
    }
    footer .footer-section ul li {
      margin-bottom: 0.75rem;
    }
    footer .footer-section a {
      color: #999;
      text-decoration: none;
      font-size: 0.9rem;
      transition: color 0.3s;
    }
    footer .footer-section a:hover {
      color: #9146FF;
    }
    footer .footer-bottom {
      text-align: center;
      color: #666;
      font-size: 0.85rem;
      padding-top: 2rem;
      border-top: 1px solid #222;
      max-width: 1200px;
      margin: 0 auto;
    }
  </style>
</head>
<body>
  <nav>
    <div class="logo">SPIDEY BOT</div>
    <div>
      <a href="/">Home</a>
      <a href="/commands">Features</a>
      <a href="/login" class="btn btn-primary" style="padding: 0.6rem 1.5rem; margin: 0;">Admin</a>
    </div>
  </nav>

  <main>
  <div class="hero">
    <h1>Meet SPIDEY BOT – Your Server's Ultimate Tech Guardian</h1>
    <p>SPIDEY BOT blends powerful intelligence with mystical powers to bring order, fun, and automation to your Discord server. Music, moderation, economy, leveling, and 40+ commands to manage and entertain your community.</p>
    <div class="btn-group">
      <a id="addToDiscord" class="btn btn-primary">Invite To Guild →</a>
      <a href="/commands" class="btn btn-secondary">Documentation →</a>
    </div>
  </div>

  <div class="container">
    <h2 style="margin-top: 4rem; margin-bottom: 3rem; font-size: 2.2rem; text-align: center; color: #fff;">✨ Core Features</h2>
    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 2rem; margin-bottom: 4rem;">
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">🎵 Music Playback</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Plays high-quality music in voice channels from YouTube with queue management, looping, and shuffle</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">🛡️ Auto Moderation</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Detects and removes spam, bad words, and raids automatically with intelligent filtering</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">👋 Welcome Messages</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Greets new members with customizable messages and automatically assigns welcome roles</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">🎭 Reaction Roles</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Assigns roles to users when they click reaction emojis on messages</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">📈 Leveling System</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Tracks user activity and rewards XP with level-based roles and emoji badges</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">🎫 Ticket Support</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Creates private support channels for members to ask questions and get help</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">📝 Logging System</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Logs server events like joins, bans, edits, and deletes for audit trails</p>
        </div>
      </div>
      <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); padding: 2rem; border-radius: 12px; border: 1px solid rgba(145, 70, 255, 0.2); display: flex; gap: 1rem;">
        <div style="font-size: 2rem;">✓</div>
        <div>
          <h3 style="color: #9146FF; margin-bottom: 0.5rem;">💰 Economy System</h3>
          <p style="color: #aaa; font-size: 0.9rem;">Daily rewards, work commands, transfers, and leaderboards for competitive fun</p>
        </div>
      </div>
    </div>

    <!-- And So Much More Section -->
    <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.2) 0%, rgba(145, 70, 255, 0.1) 100%); border: 2px solid rgba(145, 70, 255, 0.3); border-radius: 15px; padding: 3rem; text-align: center; margin-bottom: 4rem;">
      <h2 style="color: #fff; margin-bottom: 1.5rem; font-size: 2rem;">💎 And So Much More! 💎</h2>
      <p style="color: #ccc; margin-bottom: 1.5rem; font-size: 1rem; max-width: 600px; margin-left: auto; margin-right: auto;">From seamless integrations to advanced settings, we've got everything you need and more! Need help or have questions? Join our community Discord and connect with us!</p>
      <a href="/community" class="btn btn-primary">Join Our Discord →</a>
    </div>

    <!-- Support Section -->
    <div style="background: linear-gradient(135deg, rgba(145, 70, 255, 0.15) 0%, rgba(145, 70, 255, 0.05) 100%); border: 2px solid rgba(145, 70, 255, 0.3); border-radius: 15px; padding: 3rem 2rem; text-align: center; margin-bottom: 4rem;">
      <h2 style="color: #fff; margin-bottom: 1rem; font-size: 2rem;">🚀 We Are Here For You!</h2>
      <p style="color: #ccc; margin-bottom: 2rem; max-width: 700px; margin-left: auto; margin-right: auto;">Whether you're just getting started or managing a massive community, we're here to offer real support and powerful features that scale with you. Need a hand? Reach out through our support hub or connect with others in our Discord server anytime!</p>
      <a href="/login" class="btn btn-primary">Access Dashboard →</a>
    </div>
  </div>
  <footer>
    <div class="footer-content">
      <div class="footer-section">
        <h3>Quick Links</h3>
        <ul>
          <li><a href="/">Home</a></li>
          <li><a href="/commands">Features</a></li>
          <li><a href="/login">Admin</a></li>
        </ul>
      </div>
      <div class="footer-section">
        <h3>Legal</h3>
        <ul>
          <li><a href="/terms">Terms of Service</a></li>
          <li><a href="/privacy">Privacy Policy</a></li>
        </ul>
      </div>
      <div class="footer-section">
        <h3>Community</h3>
        <ul>
          <li><a href="/community">Discord Server</a></li>
          <li><a href="#" onclick="return false;">Twitter</a></li>
          <li><a href="#" onclick="return false;">GitHub</a></li>
        </ul>
      </div>
      <div class="footer-section">
        <h3>About</h3>
        <ul>
          <li style="color: #999; font-size: 0.9rem;">SPIDEY BOT is a feature-rich Discord bot with music, moderation, economy, and 40+ commands.</li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <p>&copy; 2025 SPIDEY BOT - All rights reserved</p>
    </div>
  </footer>
  <script>
    document.getElementById('addToDiscord').addEventListener('click', function() {
      window.location.href = 'https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&scope=bot&permissions=8';
    });
  </script>
</body>
</html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(indexHtml);
});


// Canonical community invite endpoint: always send visitors to the current Discord invite.
app.get("/community", (req, res) => {
  res.set({ "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0", "Pragma": "no-cache", "Expires": "0" });
  res.redirect(302, "https://discord.gg/uSSAMB7yPW");
});

// ============== DISCORD OAUTH LOGIN ==============
// Route /dashboard to dashboard.html - protected
app.get("/dashboard", (req, res) => {
  if (!req.session.authenticated) return res.redirect("/login");
  // If a guild was already selected, never send the user back to the selector.
  if (req.query.guildId) return res.redirect("/dashboard.html?guildId=" + encodeURIComponent(String(req.query.guildId)));
  res.redirect("/dashboard/select");
});

app.get("/dashboard/select", (req, res) => {
  // Testing should open the agreed admin server directly, not show the production
  // server-selection page. Prefer TRIPPY WEBS, with a safe live-guild fallback.
  if (isSpideyTestingHost(req)) {
    const preferredGuildId = "388050334083317772";
    const liveGuildIds = new Set((req.session?.guilds || []).map(g => String(g.id)));
    const guildId = liveGuildIds.has(preferredGuildId)
      ? preferredGuildId
      : (req.session?.selectedGuildId && liveGuildIds.has(String(req.session.selectedGuildId))
          ? String(req.session.selectedGuildId)
          : String(req.session?.guilds?.[0]?.id || ""));
    if (guildId) return res.redirect(302, "/dashboard.html?guildId=" + encodeURIComponent(guildId));
    return res.status(503).send("SPIDEY BOT is not connected to a Discord server yet. Please check the testing bot connection.");
  }
  if (!req.session.authenticated) return res.redirect("/login");
  res.sendFile(path.join(publicDir, 'server-select.html'));
});

app.get("/dashboard/server/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.redirect("/login");
  const guildId = String(req.params.guildId);
  const hasAdminAccess = Array.isArray(req.session.guilds) && req.session.guilds.some(g => String(g.id) === guildId);
  if (!hasAdminAccess) return res.status(403).send("You do not have administrator access to this server.");
  // Do not depend on the Discord gateway cache for navigation. The dashboard
  // must remain bound to the guild explicitly selected by the authenticated user.
  res.redirect("/dashboard.html?guildId=" + encodeURIComponent(guildId));
});

app.get("/owner-dash", (req, res) => {
  if (!req.session.authenticated) return res.redirect("/login");
  const config = loadConfig();
  if (!isTestingOwnerSession(req) && !isConfiguredOwner(req.session.user?.id, config)) return res.status(403).send('Owner access only.');
  return res.sendFile(path.join(publicDir, 'owner-console.html'));
});
app.get("/owner-console", (req, res) => {
  if (!req.session.authenticated) return res.redirect("/login");
  const config = loadConfig();
  if (!isConfiguredOwner(req.session.user?.id, config)) return res.status(403).send('Owner access only.');
  return res.sendFile(path.join(publicDir, 'owner-console.html'));
});

app.get("/premium", (req, res) => {
  res.sendFile(path.join(publicDir, 'premium.html'));
});


app.get("/invite", (req, res) => {
  // No guild selected yet: authenticate the Discord user first, then show the server selector.
  if (!req.query.guildId) {
    return res.redirect("/login?intent=invite");
  }

  // A server has already been selected: send the user to Discord's bot authorization flow.
  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    scope: "bot applications.commands",
    permissions: "8",
    guild_id: String(req.query.guildId),
    disable_guild_select: "true"
  });
  res.redirect("https://discord.com/oauth2/authorize?" + params.toString());
});

app.get("/login", (req, res) => {
  if (req.session.authenticated) return res.redirect("/dashboard/select");
  const loginHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>SPIDEY BOT — Admin Login</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% -10%,rgba(145,70,255,.18),transparent 40%),#07070a;color:#fff;font-family:Inter,system-ui,sans-serif}
.card{width:min(420px,calc(100% - 32px));padding:38px;border:1px solid #26262f;border-radius:18px;background:rgba(16,16,20,.94);text-align:center;box-shadow:0 24px 80px rgba(0,0,0,.35)}
.logo{width:64px;height:64px;object-fit:contain;margin-bottom:16px}.eyebrow{color:#b98cff;font-size:.72rem;font-weight:800;letter-spacing:1.5px;text-transform:uppercase}.card h1{margin:8px 0 10px;font-size:2rem;letter-spacing:-.04em}.card p{color:#9999a6;line-height:1.6;margin:0 0 24px}
.btn{display:block;width:100%;padding:13px 18px;border:0;border-radius:10px;background:#5865f2;color:#fff;text-decoration:none;font-weight:700;cursor:pointer;transition:.18s}.btn:hover{background:#4752c4;transform:translateY(-1px)}.back{display:inline-block;margin-top:18px;color:#777;text-decoration:none;font-size:.85rem}.back:hover{color:#fff}
</style></head><body><main class="card">
<img class="logo" src="/assets/spidey-logo.png" alt="SPIDEY BOT"><div class="eyebrow">Admin Console</div>
<h1>Sign in with Discord</h1><p>Sign in to see the Discord servers you administer and choose which SPIDEY BOT server you want to manage.</p>
<a class="btn" href="/auth/discord">Continue with Discord</a><a class="back" href="/">← Back to SPIDEY BOT</a>
</main></body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(loginHtml);
});

// ============== STATIC PAGES ==============
app.get("/terms", (req, res) => {
  const termsPath = path.join(publicDir, 'terms.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(termsPath);
});

app.get("/privacy", (req, res) => {
  const privacyPath = path.join(publicDir, 'privacy.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(privacyPath);
});

app.get("/security", (req, res) => {
  const securityPath = path.join(publicDir, 'security.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(securityPath);
});

app.get("/commands", (req, res) => {
  const commandsPath = path.join(publicDir, 'commands.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(commandsPath);
});


// Determine redirect URI based on host
const REDIRECT_URI_DETECTOR = (req) => {
  const host = req.get('x-forwarded-host') || req.get('host');
  const forwardedProto = req.get('x-forwarded-proto');

  // We may be behind a HTTPS tunnel (VS Code Remote, Codespaces, etc.) where
  // the internal request is HTTP but the external URL is HTTPS. Discord requires
  // the redirect URI to match the public URL exactly, so prefer HTTPS for all
  // non-local hosts.
  const isLocalHost = host && (
    host.startsWith('localhost') ||
    host.startsWith('127.') ||
    host.startsWith('::1') ||
    host.includes('192.168.') ||
    host.includes('10.') ||
    host.includes('172.')
  );

  const isSecureDomain = host && (
    host.includes('repl.co') ||
    host.includes('replit.dev') ||
    host.includes('app.github.dev') ||
    host.includes('devtunnels') ||
    host.includes('onrender')
  );

  const protocol = (forwardedProto === 'https' || (!forwardedProto && !isLocalHost) || isSecureDomain)
    ? 'https'
    : req.protocol;

  return `${protocol}://${host}/auth/discord/callback`;
};

// Rate limiting for login attempts
let lastLogin = 0;

// Track used OAuth codes to prevent reuse
const usedCodes = new Set();

// Rate limiter for OAuth callback to prevent Discord API rate limits
const oauthRateLimiter = new Map();
const OAUTH_RATE_LIMIT_WINDOW = 60000; // 1 minute window
const OAUTH_MAX_ATTEMPTS = 3; // Max 3 attempts per minute

function checkOAuthRateLimit(ip) {
  const now = Date.now();
  const userAttempts = oauthRateLimiter.get(ip) || [];
  
  // Remove attempts outside the window
  const recentAttempts = userAttempts.filter(time => now - time < OAUTH_RATE_LIMIT_WINDOW);
  
  if (recentAttempts.length >= OAUTH_MAX_ATTEMPTS) {
    const oldestAttempt = Math.min(...recentAttempts);
    const retryAfter = Math.ceil((OAUTH_RATE_LIMIT_WINDOW - (now - oldestAttempt)) / 1000);
    return { limited: true, retryAfter };
  }
  
  recentAttempts.push(now);
  oauthRateLimiter.set(ip, recentAttempts);
  return { limited: false };
}


app.get("/auth/discord", (req, res) => {
  const now = Date.now();
  if (now - lastLogin < 15000) return res.send("⚠️ Please wait 15 seconds before trying again.");
  lastLogin = now;
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) return res.status(503).send("Discord login is not configured on this server.");
  const redirectUri = REDIRECT_URI || REDIRECT_URI_DETECTOR(req);
  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  const params = new URLSearchParams({client_id: DISCORD_CLIENT_ID,response_type:"code",redirect_uri:redirectUri,scope:"identify guilds",state});
  res.redirect("https://discord.com/oauth2/authorize?" + params.toString());
});

app.get("/auth/discord/callback", async (req, res) => {
  // Check OAuth rate limit to prevent Discord API rate limits
  const clientIp = req.ip || req.connection.remoteAddress;
  const rateCheck = checkOAuthRateLimit(clientIp);
  
  if (rateCheck.limited) {
    console.log(`❌ OAuth rate limited for IP: ${clientIp}. Retry after ${rateCheck.retryAfter}s`);
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Rate Limited</title>
        <style>
          body {
            font-family: 'Inter', sans-serif;
            background: #000000;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            color: #fff;
          }
          .rate-limit-container {
            text-align: center;
            padding: 3rem;
            background: rgba(255, 70, 70, 0.1);
            border: 2px solid rgba(255, 70, 70, 0.3);
            border-radius: 15px;
            max-width: 500px;
          }
          h1 {
            color: #FF4646;
            margin-bottom: 1rem;
          }
          p {
            color: #aaa;
            margin-bottom: 1rem;
          }
          .retry-btn {
            display: inline-block;
            padding: 0.8rem 1.5rem;
            background: #5865F2;
            color: #fff;
            text-decoration: none;
            border-radius: 8px;
            font-weight: 600;
            margin-top: 1rem;
          }
        </style>
      </head>
      <body>
        <div class="rate-limit-container">
          <h1>⚠️ Too Many Login Attempts</h1>
          <p>You've made too many login attempts. Please wait <strong>${rateCheck.retryAfter} seconds</strong> before trying again.</p>
          <p>This helps prevent Discord API rate limits.</p>
          <a href="/login" class="retry-btn">Try Again Later</a>
        </div>
      </body>
      </html>
    `);
  }

  console.log("========== CALLBACK HIT ==========");

  const { code, state } = req.query;
  if (!code) return res.send("❌ No code provided");
  if (!state || !req.session.oauthState || state !== req.session.oauthState) return res.status(400).send("❌ Invalid OAuth state. Please start the login process again.");
  delete req.session.oauthState;

  // Prevent reuse / loops
  if (usedCodes.has(code)) {
    return res.send("⚠️ Code already used");
  }

  usedCodes.add(code);

  const redirectUri = REDIRECT_URI || REDIRECT_URI_DETECTOR(req);
  const maxRetries = 3;
  const baseDelay = 30000;

  async function oauthRequestWithBackoff(retries = 0) {
    try {
      const response = await axios.post(
        "https://discord.com/api/oauth2/token",
        new URLSearchParams({
          client_id: process.env.CLIENT_ID,
          client_secret: process.env.CLIENT_SECRET,
          code,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
          scope: "identify guilds"
        }),
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "SpideyBot/1.0 (TrackRight Platform)"
          },
          timeout: 30000
        }
      );
      return response;
    } catch (err) {
      console.log("❌ OAuth request error:", err.message, err.code);
      if (err.response?.status === 429 && retries < maxRetries) {
        const retryAfter = err.response.data?.retry_after || baseDelay / 1000;
        const delay = baseDelay * Math.pow(2, retries);
        console.log(`⚠️ Rate limited. Retrying in ${delay/1000}s (attempt ${retries + 1}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        return oauthRequestWithBackoff(retries + 1);
      }
      throw err;
    }
  }

  try {
    const response = await oauthRequestWithBackoff();

    console.log("✅ Token received");

    // Fetch user info from Discord
    const userResponse = await axios.get("https://discord.com/api/users/@me", {
      headers: {
        Authorization: `Bearer ${response.data.access_token}`,
        "User-Agent": "SpideyBot/1.0 (TrackRight Platform)"
      },
      timeout: 30000
    });

    const user = userResponse.data;
    console.log(`✅ User authenticated: ${user.username}#${user.discriminator}`);

    // Fetch user's guilds
    const guildsResponse = await axios.get("https://discord.com/api/users/@me/guilds", {
      headers: {
        Authorization: `Bearer ${response.data.access_token}`,
        "User-Agent": "SpideyBot/1.0 (TrackRight Platform)"
      },
      timeout: 30000
    });

    // Filter guilds where user has ADMINISTRATOR permission
    const adminGuilds = guildsResponse.data.filter(guild => 
      (BigInt(guild.permissions) & BigInt(0x8)) === BigInt(0x8)
    );

    console.log(`✅ User has admin access to ${adminGuilds.length} servers`);

    // Store user info in session
    req.session.authenticated = true;
    req.session.user = {
      id: user.id,
      username: user.username,
      discriminator: user.discriminator,
      avatar: user.avatar,
      email: user.email
    };
    req.session.guilds = adminGuilds;
    req.session.accessToken = response.data.access_token;

    // Save session before redirecting
    await new Promise((resolve, reject) => {
      req.session.save((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    console.log("✅ Session saved, redirecting to server selector");
    return res.redirect("/dashboard/select");

  } catch (err) {
    // 🔥 HANDLE RATE LIMIT PROPERLY
    if (err.response?.status === 429) {
      const retryAfter = err.response.data?.retry_after || 30;

      console.log(`❌ Rate limited. Retry after ${retryAfter}s`);

      return res.send(`⚠️ Rate limited. Wait ${retryAfter} seconds and try again.`);
    }

    console.log("❌ OAuth error:", err.response?.data || err.message);
    console.log("❌ Error code:", err.code);
    console.log("❌ Full error:", err);

    return res.send(`❌ OAuth failed: ${err.message || err.code || 'Unknown error'}`);
  }
});

app.get("/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error("Logout error:", err);
    res.redirect("/");
  });
});

app.post("/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error("Logout error:", err);
    res.json({ success: true });
  });
});

// ============== PUBLIC API ==============

app.get("/api/user", (req, res) => {
  if (!req.session.authenticated) {
    return res.status(401).json({ error: "Not authenticated" });
  }

  const user = req.session.user;
  if (!user) {
    return res.status(401).json({ error: "User session expired" });
  }

  // Verify user still has admin guilds
  if (!req.session.guilds || req.session.guilds.length === 0) {
    return res.status(403).json({ error: "No admin servers found" });
  }

  let avatarUrl = null;
  
  if (user.avatar) {
    const isAnimated = user.avatar.startsWith('a_');
    const ext = isAnimated ? 'gif' : 'png';
    avatarUrl = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
  }

  const config = loadConfig();
  // Allow override via env var for easy deployment
  const botOwnerId = config.creator?.ownerId || '';
  const isOwner = isConfiguredOwner(user.id, config);
  console.log(`[Owner Check] Configured owner IDs checked; user: "${user.id}", isOwner: ${isOwner}`);
  console.log(`[Owner Check] User: ${user.id}, IsOwner: ${isOwner}`);

  res.json({
    user: {
      ...user,
      avatarUrl,
      isOwner
    },
    guilds: req.session.guilds,
    isOwner
  });
});

// ============== DASHBOARD SERVER SELECTOR API ==============
app.get("/api/dashboard/servers", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const ADMIN_PERMISSION = BigInt(8);
  try {
    let userGuilds = req.session.guilds || [];
    if (req.session.accessToken) {
      try {
        const guildsRes = await axios.get("https://discord.com/api/users/@me/guilds?with_counts=true", { headers: { Authorization: "Bearer " + req.session.accessToken } });
        userGuilds = guildsRes.data.filter(guild => (BigInt(guild.permissions || 0) & ADMIN_PERMISSION) === ADMIN_PERMISSION);
        req.session.guilds = userGuilds;
      } catch (err) {
        console.warn("[dashboard/servers] Discord guild refresh failed:", err.message);
      }
    }
    const config = loadConfig();
    const servers = userGuilds.map(guild => {
      const botGuild = client.guilds.cache.get(guild.id);
      const installed = !!botGuild;
      const guildConfig = config.guilds?.[guild.id] || {};
      let icon = null;
      if (guild.icon) {
        const ext = Array.isArray(guild.features) && guild.features.includes("ANIMATED_ICON") ? "gif" : "png";
        icon = "https://cdn.discordapp.com/icons/" + guild.id + "/" + guild.icon + "." + ext + "?size=128";
      }
      return {
        id:guild.id,name:guild.name,icon,
        memberCount:botGuild?.memberCount || guild.approximate_member_count || 0,
        botInstalled:installed,tier:installed?(guildConfig.tier||"free"):null,
        remainingMonths:installed&&guildConfig.tierEndDate&&guildConfig.tier!=="free"?Math.max(0,Math.ceil((guildConfig.tierEndDate-Date.now())/(30*24*60*60*1000))):0
      };
    }).sort((a,b)=>a.botInstalled!==b.botInstalled?(a.botInstalled?-1:1):a.name.localeCompare(b.name));
    const user=req.session.user||{};
    let avatarUrl=null;
    if(user.id&&user.avatar){const ext=String(user.avatar).startsWith("a_")?"gif":"png";avatarUrl="https://cdn.discordapp.com/avatars/"+user.id+"/"+user.avatar+"."+ext+"?size=128";}
    res.json({user:{...user,avatarUrl},servers});
  } catch(err){console.error("[dashboard/servers] error:",err);res.status(500).json({error:"Failed to load dashboard servers"});}
});

// ============== SPIDEY SUPPORT TICKETS ==============
const supportTicketSubmissionTimes = new Map();
function isSupportOwner(req) {
  return !!req.session?.authenticated && (isTestingOwnerSession(req) || isConfiguredOwner(req.session.user?.id));
}
function canAccessSupportGuild(req, guildId) {
  return !!req.session?.authenticated
    && Array.isArray(req.session.guilds)
    && req.session.guilds.some(guild => String(guild.id) === String(guildId));
}
function canAccessSupportTicket(req, ticket) {
  return !!ticket && (isSupportOwner(req) || canAccessSupportGuild(req, ticket.guildId));
}
function supportTicketImageFromDataUrl(value) {
  if (!value) return null;
  if (typeof value !== 'string' || value.length > 760000) throw new Error('Screenshot must be a PNG, JPG or WebP image under 550 KB.');
  const match = value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error('Screenshot must be a PNG, JPG or WebP image.');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 550 * 1024) throw new Error('Screenshot must be under 550 KB.');
  const valid = match[1] === 'png'
    ? buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : match[1] === 'jpeg'
      ? buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) throw new Error('The uploaded file is not a valid supported image.');
  return { mimeType: 'image/' + match[1], base64: match[2] };
}

app.post('/api/support/tickets', (req, res) => {
  if (!req.session?.authenticated || !req.session?.user?.id) return res.status(401).json({ error: 'Sign in with Discord to contact support.' });
  const guildId = String(req.body?.guildId || '').trim();
  if (!/^\d{17,20}$/.test(guildId) || !canAccessSupportGuild(req, guildId)) return res.status(403).json({ error: 'You must be a server administrator to open a ticket for this server.' });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'SPIDEY BOT is not currently in this Discord server.' });
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  if (title.length < 4 || title.length > 120) return res.status(400).json({ error: 'Issue title must be between 4 and 120 characters.' });
  if (description.length < 10 || description.length > 5000) return res.status(400).json({ error: 'Please describe the issue in at least 10 characters (maximum 5,000).' });
  const userId = String(req.session.user.id);
  const lastSubmitted = supportTicketSubmissionTimes.get(userId) || 0;
  if (Date.now() - lastSubmitted < 15000) return res.status(429).json({ error: 'Please wait a few seconds before opening another ticket.' });
  let screenshot;
  try { screenshot = supportTicketImageFromDataUrl(req.body?.screenshotDataUrl); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  try {
    const ticket = supportTicketStore.create({
      guildId, guildName: guild.name, userId,
      username: req.session.user.username || 'Discord user',
      title, description, screenshot
    });
    supportTicketSubmissionTimes.set(userId, Date.now());
    return res.status(201).json({ success: true, ticket });
  } catch (error) {
    console.error('[support] ticket creation failed:', error);
    return res.status(500).json({ error: 'Could not save your support ticket. Please try again.' });
  }
});

app.get('/api/support/tickets', (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  const guildId = String(req.query.guildId || '').trim();
  if (!canAccessSupportGuild(req, guildId)) return res.status(403).json({ error: 'You must be a server administrator to view this server’s support tickets.' });
  return res.json({ tickets: supportTicketStore.list({ guildId }) });
});

app.get('/api/support/tickets/:ticketId', (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  const ticket = supportTicketStore.get(req.params.ticketId);
  if (!canAccessSupportTicket(req, ticket)) return res.status(ticket ? 403 : 404).json({ error: ticket ? 'Access denied' : 'Ticket not found' });
  const { screenshot, ...safe } = ticket;
  return res.json({ ticket: { ...safe, hasScreenshot: !!screenshot } });
});

app.post('/api/support/tickets/:ticketId/replies', (req, res) => {
  if (!req.session?.authenticated || !req.session?.user?.id) return res.status(401).json({ error: 'Not authenticated' });
  const ticket = supportTicketStore.get(req.params.ticketId);
  if (!canAccessSupportTicket(req, ticket)) return res.status(ticket ? 403 : 404).json({ error: ticket ? 'Access denied' : 'Ticket not found' });
  if (isSupportOwner(req)) return res.status(403).json({ error: 'Use the Owner Dashboard to reply as Spidey.' });
  const message = String(req.body?.message || '').trim();
  if (message.length < 1 || message.length > 5000) return res.status(400).json({ error: 'Reply must be between 1 and 5,000 characters.' });
  const updated = supportTicketStore.reply(ticket.id, { authorType: 'user', authorId: req.session.user.id, authorName: req.session.user.username || 'Discord user', body: message });
  return res.json({ success: true, ticket: updated });
});

app.get('/api/support/tickets/:ticketId/screenshot', (req, res) => {
  if (!req.session?.authenticated) return res.status(401).end();
  const ticket = supportTicketStore.get(req.params.ticketId);
  if (!canAccessSupportTicket(req, ticket)) return res.status(ticket ? 403 : 404).end();
  const screenshot = supportTicketStore.screenshot(req.params.ticketId);
  if (!screenshot) return res.status(404).end();
  res.set('Cache-Control', 'private, no-store');
  res.type(screenshot.mimeType).send(Buffer.from(screenshot.base64, 'base64'));
});

app.get('/api/owner/support/tickets', (req, res) => {
  if (!isSupportOwner(req)) return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Owner access only.' });
  const status = String(req.query.status || 'all');
  if (!['all', 'open', 'in_progress', 'closed'].includes(status)) return res.status(400).json({ error: 'Invalid ticket status filter.' });
  const tickets = supportTicketStore.list({ status });
  return res.json({
    tickets,
    counts: {
      total: supportTicketStore.list().length,
      open: supportTicketStore.list({ status: 'open' }).length,
      inProgress: supportTicketStore.list({ status: 'in_progress' }).length,
      closed: supportTicketStore.list({ status: 'closed' }).length
    }
  });
});

app.get('/api/owner/support/tickets/:ticketId', (req, res) => {
  if (!isSupportOwner(req)) return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Owner access only.' });
  const ticket = supportTicketStore.get(req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const { screenshot, ...safe } = ticket;
  return res.json({ ticket: { ...safe, hasScreenshot: !!screenshot } });
});

app.post('/api/owner/support/tickets/:ticketId/replies', (req, res) => {
  if (!isSupportOwner(req)) return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Owner access only.' });
  const message = String(req.body?.message || '').trim();
  if (message.length < 1 || message.length > 5000) return res.status(400).json({ error: 'Reply must be between 1 and 5,000 characters.' });
  const ticket = supportTicketStore.get(req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const updated = supportTicketStore.reply(ticket.id, { authorType: 'spidey', authorId: req.session.user.id, authorName: 'Spidey', body: message });
  return res.json({ success: true, ticket: updated });
});

app.patch('/api/owner/support/tickets/:ticketId/status', (req, res) => {
  if (!isSupportOwner(req)) return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Owner access only.' });
  const status = String(req.body?.status || '');
  if (!['open', 'in_progress', 'closed'].includes(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
  const updated = supportTicketStore.setStatus(req.params.ticketId, status);
  if (!updated) return res.status(404).json({ error: 'Ticket not found.' });
  return res.json({ success: true, ticket: updated });
});

// ============== OWNER DASH API ==============
app.get('/api/owner/stats', (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  const config = loadConfig();
  const botOwnerId = config.creator?.ownerId || '';
  if (!isTestingOwnerSession(req) && !isConfiguredOwner(req.session.user?.id, config)) return res.status(403).json({ error: 'Access denied' });

  const now = Date.now();
  const monthMs = 30 * 24 * 60 * 60 * 1000;
  const servers = [];
  let freeCount = 0, premiumCount = 0, proCount = 0, newThisWeek = 0;
  const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const purchases = Array.isArray(config.global_configs?.premiumPurchases) ? config.global_configs.premiumPurchases : [];

  for (const guild of client.guilds.cache.values()) {
    const guildId = guild.id;
    const guildConfig = config.guilds[guildId] || {};
    let tier = ['free', 'premium', 'pro'].includes(String(guildConfig.tier || 'free').toLowerCase()) ? String(guildConfig.tier || 'free').toLowerCase() : 'free';
    const tierEndDate = Number(guildConfig.tierEndDate) || null;
    const isExpired = tier !== 'free' && tierEndDate && tierEndDate <= now;
    if (isExpired) tier = 'free';
    if ((guild.joinedAt?.getTime() || 0) > oneWeekAgo) newThisWeek++;
    if (tier === 'premium') premiumCount++; else if (tier === 'pro') proCount++; else freeCount++;
    const lastPurchase = purchases.find(p => String(p.guildId) === guildId) || null;
    const tierStartDate = Number(guildConfig.tierStartDate) || null;
    const tierDurationMonths = Number(guildConfig.tierDurationMonths) || 0;
    const remainingMonths = tierEndDate && tier !== 'free' ? Math.max(0, Math.ceil((tierEndDate - now) / monthMs)) : null;
    servers.push({
      id: guildId, name: guild.name, icon: guild.icon, memberCount: guild.memberCount,
      joinedAt: guild.joinedAt?.toISOString?.() || null, tier, tierStartDate,
      tierEndDate: isExpired ? null : tierEndDate, tierDurationMonths: tier === 'free' ? 0 : tierDurationMonths,
      remainingMonths, isLifetime: tier !== 'free' && !tierEndDate,
      lastPurchase: lastPurchase ? {
        buyerId: lastPurchase.buyerId || null, buyerName: lastPurchase.buyerName || null,
        amount: lastPurchase.amount || null, currency: lastPurchase.currency || null,
        purchasedAt: lastPurchase.purchasedAt || null, orderId: lastPurchase.orderId || null,
        tier: lastPurchase.tier || null, durationMonths: lastPurchase.durationMonths || null
      } : null,
      grantSource: guildConfig.tierSource || null,
      grantedBy: guildConfig.tierGrantedBy || null
    });
  }
  servers.sort((a,b) => {
    const order = { pro: 0, premium: 1, free: 2 };
    return order[a.tier] - order[b.tier] || a.name.localeCompare(b.name);
  });
  const purchaseHistory = purchases.slice(0, 100).map(p => ({ ...p, guildName: client.guilds.cache.get(String(p.guildId))?.name || config.guilds?.[p.guildId]?.guildName || 'Server no longer in bot' }));
  res.json({ totalServers: client.guilds.cache.size, freeCount, premiumCount, proCount, newThisWeek, servers, purchases: purchaseHistory, generatedAt: new Date(now).toISOString() });
});

// ============== REFERRAL PARTNER PROGRAM ==============
function referralGuildAccess(req,guildId) {
  const id=String(guildId||'');
  const entry=(req.session?.guilds||[]).find(g=>String(g.id)===id);
  if(!entry)return false;
  let permissions=0n;try{permissions=BigInt(entry.permissions||'0');}catch(_){}
  return !!entry.owner || (permissions & (8n|32n))!==0n;
}
function referralGuildName(guildId) {
  return client.guilds.cache.get(String(guildId))?.name || 'Discord server';
}
app.get('/api/referrals', (req,res)=>{
  if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord to use referrals.'});
  const guilds=(req.session.guilds||[]).filter(g=>client.guilds.cache.has(String(g.id))&&(g.owner||(()=>{try{return (BigInt(g.permissions||'0')&(8n|32n))!==0n;}catch(_){return false;}})())).map(g=>({id:String(g.id),name:referralGuildName(g.id)}));
  const summary=referralStore.userSummary(loadConfig(),req.session.user.id,guilds.map(g=>g.id));
  return res.json({guilds,summary});
});
app.post('/api/referrals/apply',(req,res)=>{
  if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord first.'});
  const guildId=String(req.body?.guildId||'');
  if(!referralGuildAccess(req,guildId))return res.status(403).json({error:'You must own or manage the selected server to apply.'});
  if(!client.guilds.cache.has(guildId))return res.status(404).json({error:'SPIDEY BOT must be in the selected server.'});
  try{
    const config=loadConfig();
    const partner=referralStore.apply(config,{guildId,userId:req.session.user.id,name:req.body?.name,serverName:referralGuildName(guildId),ownerName:req.session.user.global_name||req.session.user.username});
    saveConfig(config);return res.status(201).json({success:true,partner});
  }catch(error){return res.status(400).json({error:error.message||'Could not submit referral application.'});}
});
app.post('/api/referrals/key-in',(req,res)=>{
  if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord first.'});
  const guildId=String(req.body?.guildId||'');
  if(!referralGuildAccess(req,guildId))return res.status(403).json({error:'You must own or manage the selected server to key in a referral.'});
  if(!client.guilds.cache.has(guildId))return res.status(404).json({error:'SPIDEY BOT must be in the selected server.'});
  try{
    const config=loadConfig();
    const result=referralStore.keyIn(config,{guildId,userId:req.session.user.id,code:req.body?.code,serverName:referralGuildName(guildId)});
    saveConfig(config);return res.status(201).json({success:true,...result});
  }catch(error){return res.status(400).json({error:error.message||'Could not apply referral code.'});}
});
app.post('/api/referrals/redeem',(req,res)=>{
  if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord first.'});
  const guildId=String(req.body?.guildId||'');
  const manualAccount=guildId==='manual:'+String(req.session.user.id);
  if(!manualAccount&&!referralGuildAccess(req,guildId))return res.status(403).json({error:'You must own or manage this server to request a redemption.'});
  try{const config=loadConfig();const request=referralStore.requestRedemption(config,{guildId,userId:req.session.user.id,amount:req.body?.amount,type:req.body?.type,details:req.body?.details});saveConfig(config);return res.status(201).json({success:true,request});}
  catch(error){return res.status(400).json({error:error.message||'Could not request redemption.'});}
});
app.get('/api/owner/referrals',(req,res)=>{
  if(!isOwnerConsoleRequest(req))return res.status(req.session?.authenticated?403:401).json({error:'Owner access only.'});
  return res.json(referralStore.ownerData(loadConfig()));
});
app.post('/api/owner/referrals/credit',(req,res)=>{
  if(!isOwnerConsoleRequest(req))return res.status(req.session?.authenticated?403:401).json({error:'Owner access only.'});
  try{
    const config=loadConfig(),guildIds=[...new Set((Array.isArray(req.body?.guildIds)?req.body.guildIds:[]).map(id=>String(id||'').trim()))];
    if(!guildIds.length||guildIds.length>500)return res.status(400).json({error:'Choose between 1 and 500 Discord servers.'});
    const credits=guildIds.map(guildId=>referralStore.addManualCredit(config,{guildId,amount:req.body?.amount,reason:req.body?.reason}));
    saveConfig(config);return res.status(201).json({success:true,credits});
  }catch(error){return res.status(400).json({error:error.message||'Could not add referral credit.'});}
});
app.patch('/api/owner/referrals/partners/:partnerId',(req,res)=>{
  if(!isOwnerConsoleRequest(req))return res.status(req.session?.authenticated?403:401).json({error:'Owner access only.'});
  try{const config=loadConfig();const partner=referralStore.setPartnerStatus(config,req.params.partnerId,String(req.body?.status||''));if(!partner)return res.status(404).json({error:'Referral application not found.'});saveConfig(config);return res.json({success:true,partner});}
  catch(error){return res.status(400).json({error:error.message||'Could not update referral partner.'});}
});
app.patch('/api/owner/referrals/redemptions/:redemptionId',(req,res)=>{
  if(!isOwnerConsoleRequest(req))return res.status(req.session?.authenticated?403:401).json({error:'Owner access only.'});
  try{const config=loadConfig();const item=referralStore.reviewRedemption(config,req.params.redemptionId,String(req.body?.status||''),String(req.body?.notes||''));if(!item)return res.status(404).json({error:'Redemption request not found.'});saveConfig(config);return res.json({success:true,redemption:item});}
  catch(error){return res.status(400).json({error:error.message||'Could not review redemption.'});}
});

// Owner announcement publisher: use each Community server's configured Updates channel.
function isOwnerConsoleRequest(req) {
  const config = loadConfig();
  return !!req.session?.authenticated && (isTestingOwnerSession(req) || isConfiguredOwner(req.session.user?.id, config));
}
app.get('/api/owner/community-updates/destinations', async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  if (!isOwnerConsoleRequest(req)) return res.status(403).json({ error: 'Owner access only.' });
  const destinations = [];
  // Ask Discord for the bot's current guild list on every refresh instead of
  // relying only on the gateway cache, which can lag behind newly joined servers.
  await client.guilds.fetch().catch(error => {
    console.warn('[Community Updates] Could not refresh Discord guild list:', error.message);
  });
  for (const guild of client.guilds.cache.values()) {
    const isCommunity = guild.features?.includes('COMMUNITY') === true;
    if (isCommunity) await guild.channels.fetch().catch(() => null);
    const channelId = isCommunity ? guild.publicUpdatesChannelId : null;
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    const me = guild.members.me;
    const permissions = channel?.permissionsFor?.(me);
    const canSend = isCommunity && !!channel?.isTextBased?.() && !!me &&
      !!permissions?.has(PermissionFlagsBits.ViewChannel) &&
      !!permissions?.has(PermissionFlagsBits.SendMessages);
    destinations.push({
      guildId: guild.id, guildName: guild.name, channelId: channelId || null,
      channelName: channel?.name || null, ready: canSend,
      reason: !isCommunity ? 'This server is not Community-enabled in Discord.' :
        !channelId ? 'No Community Updates channel is configured.' :
        !channel ? 'Configured channel is unavailable.' :
        !canSend ? 'SpideyBot needs View Channel and Send Messages permissions.' : null
    });
  }
  destinations.sort((a, b) => a.guildName.localeCompare(b.guildName));
  return res.set('Cache-Control', 'no-store').json({
    destinations, totalBotServers: client.guilds.cache.size,
    generatedAt: new Date().toISOString()
  });
});
app.post('/api/owner/community-updates/send', async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  if (!isOwnerConsoleRequest(req)) return res.status(403).json({ error: 'Owner access only.' });
  const title = String(req.body?.title || '').trim();
  const message = String(req.body?.message || '').trim();
  const requestedIds = req.body?.guildIds;
  if (!Array.isArray(requestedIds) || !requestedIds.length || requestedIds.length > 500 ||
      requestedIds.some(id => typeof id !== 'string' || !/^[0-9]{15,22}$/.test(id)) ||
      new Set(requestedIds).size !== requestedIds.length) {
    return res.status(400).json({ error: 'Select at least one valid Community server.' });
  }
  if (!title || title.length > 256) return res.status(400).json({ error: 'Enter a title between 1 and 256 characters.' });
  if (!message || message.length > 4000) return res.status(400).json({ error: 'Enter a message between 1 and 4,000 characters.' });
  const selected = new Set(requestedIds);
  const results = [];
  for (const guildId of selected) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild || !guild.features?.includes('COMMUNITY')) {
      results.push({ guildId, guildName: guild?.name || 'Unknown server', success: false, reason: 'Server is unavailable or is not Community-enabled.' });
      continue;
    }
    const channelId = guild.publicUpdatesChannelId;
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    const me = guild.members.me;
    const permissions = channel?.permissionsFor?.(me);
    if (!channelId || !channel?.isTextBased?.() || !permissions?.has(PermissionFlagsBits.ViewChannel) || !permissions?.has(PermissionFlagsBits.SendMessages)) {
      results.push({ guildId, guildName: guild.name, success: false, reason: !channelId ? 'No Community Updates channel configured.' : !channel ? 'Configured channel unavailable.' : 'Missing View Channel or Send Messages permission.' });
      continue;
    }
    try {
      const embed = new EmbedBuilder().setColor(0x286f78).setTitle(title).setDescription(message).setFooter({ text: 'SPIDEY BOT · Community Update' }).setTimestamp();
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
      results.push({ guildId, guildName: guild.name, channelName: channel.name, success: true });
    } catch (error) {
      results.push({ guildId, guildName: guild.name, success: false, reason: error.message || 'Discord rejected the message.' });
    }
  }
  return res.json({ success: true, sent: results.filter(item => item.success).length, failed: results.filter(item => !item.success).length, results });
});

app.post('/api/owner/force-refresh', async (req, res) => {
  if (!req.session.authenticated) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const config = loadConfig();
  const botOwnerId = config.creator?.ownerId || '';
  const userId = req.session.user?.id;
  if (!isTestingOwnerSession(req) && !isConfiguredOwner(userId, config)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const guildId = req.body?.guildId;
  try {
    if (guildId) {
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return res.status(404).json({ error: 'Guild not found' });
      await Promise.allSettled([guild.channels.fetch(), guild.roles.fetch(), guild.members.fetch()]);
      return res.json({ success: true, refreshedGuilds: 1 });
    }

    const refreshPromises = [];
    for (const guild of client.guilds.cache.values()) {
      refreshPromises.push(Promise.allSettled([guild.channels.fetch(), guild.roles.fetch()]));
    }
    await Promise.allSettled(refreshPromises);
    return res.json({ success: true, refreshedGuilds: client.guilds.cache.size });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message || 'Force refresh failed' });
  }
});

app.post('/api/owner/tier', (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: 'Not authenticated' });
  const config = loadConfig();
  const botOwnerId = config.creator?.ownerId || '';
  // Match the same testing-host-only owner access used by the Owner Console and stats API.
  // This exception cannot pass on the production hostname.
  if (!isTestingOwnerSession(req) && !isConfiguredOwner(req.session.user?.id, config)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const { guildId, tier, durationMonths, reason } = req.body || {};
  if (!guildId || !client.guilds.cache.has(String(guildId))) return res.status(404).json({ error: 'That server is not currently in SPIDEY BOT.' });
  const newTier = String(tier || '').toLowerCase();
  if (!['free', 'premium', 'pro'].includes(newTier)) return res.status(400).json({ error: 'Tier must be Free, Premium or Pro.' });
  const duration = Number(durationMonths ?? 0);
  if (!Number.isInteger(duration) || duration < 0 || duration > 1200) return res.status(400).json({ error: 'Duration must be 0 (lifetime) or a whole number from 1 to 1200 months.' });

  const guildConfig = config.guilds[guildId] || (config.guilds[guildId] = {});
  const now = Date.now();
  guildConfig.tier = newTier;
  guildConfig.tierSource = 'owner';
  guildConfig.tierGrantedBy = req.session.user.id;
  guildConfig.tierUpdatedAt = now;
  guildConfig.tierGrantReason = String(reason || '').trim().slice(0, 300) || null;
  if (newTier !== 'free' && duration > 0) {
    guildConfig.tierStartDate = now;
    guildConfig.tierEndDate = now + duration * 30 * 24 * 60 * 60 * 1000;
    guildConfig.tierDurationMonths = duration;
  } else {
    delete guildConfig.tierStartDate;
    delete guildConfig.tierEndDate;
    guildConfig.tierDurationMonths = 0;
  }
  config.global_configs = config.global_configs || {};
  config.global_configs.ownerTierHistory = Array.isArray(config.global_configs.ownerTierHistory) ? config.global_configs.ownerTierHistory : [];
  config.global_configs.ownerTierHistory.unshift({ guildId: String(guildId), guildName: client.guilds.cache.get(String(guildId))?.name || 'Unknown server', tier: newTier, durationMonths: newTier === 'free' ? 0 : duration, lifetime: newTier !== 'free' && duration === 0, changedBy: req.session.user.id, changedAt: now, reason: guildConfig.tierGrantReason });
  config.global_configs.ownerTierHistory = config.global_configs.ownerTierHistory.slice(0, 500);
  saveConfig(config);
  res.json({ success: true, guildId, tier: newTier, endDate: guildConfig.tierEndDate || null, durationMonths: guildConfig.tierDurationMonths, isLifetime: newTier !== 'free' && duration === 0 });
});

// Get tier for a specific guild (for upsell checks)
app.get('/api/guild/:guildId/tier', (req, res) => {
  const config = loadConfig();
  const guildId = req.params.guildId;
  const guildConfig = config.guilds[guildId] || {};
  const tier = subscriptionManager.getGuildTier(guildId);
  const rawEndDate = Number(guildConfig.tierEndDate) || null;
  const tierEndDate = tier === 'free' ? null : rawEndDate;
  const tierDurationMonths = tier === 'free' ? 0 : (Number(guildConfig.tierDurationMonths) || 0);
  const remainingMonths = tierEndDate ? Math.max(0, Math.ceil((tierEndDate - Date.now()) / (30 * 24 * 60 * 60 * 1000))) : 0;
  const policy = subscriptionManager.getGuildPlanPolicy(guildId);
  res.json({ guildId, tier, tierEndDate, tierDurationMonths, remainingMonths, isLifetime: tier !== 'free' && !tierEndDate, policy: Object.fromEntries(Object.entries(policy).map(([key,value]) => [key, value === Infinity ? null : value])) });
});

// Get/Update feature toggles (Owner only)
app.get('/api/owner/feature-toggles', (req, res) => {
  console.log('[Feature Toggles] Auth:', req.session.authenticated, 'User ID:', req.session.user?.id);
  
  if (!req.session.authenticated) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  
  const config = loadConfig();
  const botOwnerId = config.creator?.ownerId || '';
  const userId = req.session.user?.id;
  
  console.log('[Feature Toggles] Owner allowlist checked; session user:', userId);
  
  if (!isConfiguredOwner(userId, config)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  
  res.json({ featureToggles: getFeatureToggles() });
});

app.post('/api/owner/feature-toggles', (req, res) => {
  if (!req.session.authenticated) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  
  const config = loadConfig();
  const botOwnerId = config.creator?.ownerId || '';
  const userId = req.session.user?.id;
  
  if (!isConfiguredOwner(userId, config)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  
  const { featureToggles, feature, tier } = req.body;
  
  if (!config.global_configs) config.global_configs = {};
  
  if (feature && tier) {
    // Single feature update
    if (!config.global_configs.featureToggles) {
      config.global_configs.featureToggles = { ...DEFAULT_FEATURE_TOGGLES };
    }
    config.global_configs.featureToggles[feature] = {
      free: tier === 'free' ? (feature === 'reactRoles' ? 3 : 1) : (tier === 'premium' ? false : false),
      premium: tier === 'premium' ? (feature === 'reactRoles' || feature === 'giveaways' ? Infinity : true) : false,
      pro: tier === 'pro' ? true : false
    };
    console.log(`[Feature Toggle] Updated ${feature} to ${tier}`);
  } else if (featureToggles) {
    // Full update
    config.global_configs.featureToggles = featureToggles;
    console.log('[Feature Toggles] Full update:', featureToggles);
  }
  
  saveConfig(config);
  res.json({ success: true, featureToggles: config.global_configs.featureToggles });
});

// Get entitlements for a guild
app.get('/api/guild/:guildId/entitlements', (req, res) => {
  const guildId = req.params.guildId;
  const policy = subscriptionManager.getGuildPlanPolicy(guildId);
  const limits = subscriptionManager.getTierLimits(guildId);
  const config = loadConfig();
  const guildConfig = config.guilds[guildId] || {};
  const roleCategories = guildConfig.roleCategories || {};
  const roleKeys = new Set();
  Object.entries(roleCategories).forEach(([category,cat]) => {
    if (cat && Array.isArray(cat.roles)) cat.roles.forEach(role => roleKeys.add(String(role.id || role.roleId || category+':'+role.name)));
  });
  if (Array.isArray(guildConfig.reactRoles?.entries)) guildConfig.reactRoles.entries.forEach(entry => roleKeys.add(String(entry.messageId)+':'+String(entry.emoji)));
  try {
    const reactionRoles = require('./src/features/reaction-roles/reaction-roles.service.cjs');
    reactionRoles.getEntries(guildId).forEach(entry => roleKeys.add(String(entry.messageId)+':'+String(entry.emoji)));
  } catch (_) {}
  const totalReactRoles = roleKeys.size;
  const giveaways = guildConfig.giveaways || {};
  const activeGiveaways = getActiveGiveawaysMap(giveaways).activeCount;
  const serialiseLimit = value => value === Infinity ? 'unlimited' : value;
  const entitlements = {
    maxReactRoles: serialiseLimit(policy.reactionRoles), currentReactRoles: totalReactRoles,
    canAddReactRole: totalReactRoles < limits.maxReactRoles,
    maxGiveaways: serialiseLimit(policy.giveawayInviteMessages), currentGiveaways: activeGiveaways,
    canCreateGiveaway: activeGiveaways < limits.maxGiveaways,
    hasReactRoles: true, hasGiveaways: true, hasXP: true, hasCustomCommands: true,
    hasServerGuard: true, hasFullServerGuard: true, hasSocialNotifs: true,
    hasAnalytics: true, hasInvites: true, hasAutomation: true, hasLogging: true,
    hasPolls: policy.polls, hasEmojis: policy.emojis, hasMusic: policy.music,
    embedStyling: policy.embedStyling, achievementAnnouncements: policy.achievementAnnouncements,
    reminderBehaviour: policy.reminderBehaviour, birthdayCustomEvents: policy.birthdayCustomEvents,
    economyCustomCurrency: policy.economyCustomCurrency,
    maxCustomCommands: policy.customCommands, maxInviteMilestones: policy.inviteMilestones,
    maxEmbedMessages: policy.embedMessages, maxSocialAccountsPerSection: policy.socialAccountsPerSection,
    maxAchievementMessages: policy.achievementsMessages, maxAchievementEmoji: policy.achievementsEmoji,
    aiDailyRequests: policy.aiDailyRequests
  };
  res.json({ tier: policy.tier, policy: Object.fromEntries(Object.entries(policy).map(([key,value]) => [key, value === Infinity ? null : value])), entitlements });
});

// ============== PAYPAL PAYMENT ENDPOINTS ==============

const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID || '';
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET || '';
const PAYPAL_MODE = process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox';
const PAYPAL_API_BASE = PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
const PAYPAL_PRICING = {
  premium: { 1: 4.99, 3: 13.99, 6: 24.99, 12: 39.99 },
  pro: { 1: 7.99, 3: 21.99, 6: 39.99, 12: 69.99 }
};

async function getPayPalAccessToken() {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    const error = new Error('PayPal is not configured yet. Please contact the bot owner.');
    error.code = 'PAYPAL_NOT_CONFIGURED';
    throw error;
  }
  const auth = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64');
  const response = await axios.post(`${PAYPAL_API_BASE}/v1/oauth2/token`,
    'grant_type=client_credentials',
    { headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 }
  );
  return response.data.access_token;
}

function getPayPalReturnBaseUrl(req) {
  // Use the host the buyer is actually using. BASE_URL may intentionally point at
  // production while this Railway testing branch has its own domain.
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const forwardedProto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim().toLowerCase();
  if (!host || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(host) || !['http', 'https'].includes(forwardedProto)) {
    throw new Error('Could not determine a safe PayPal return URL for this dashboard host.');
  }
  return `${forwardedProto}://${host}`;
}

function getPaymentBuyerId(req, guildId) {
  const userId = String(req.session?.user?.id || '');
  if (req.session?.authenticated && userId &&
      Array.isArray(req.session.guilds) &&
      req.session.guilds.some(g => String(g.id) === String(guildId))) {
    return userId;
  }
  // The no-OAuth testing dashboard may use PayPal Sandbox only, and only for a
  // server where the testing bot is installed. Production/live checkout always
  // requires the authenticated Discord account and its server access.
  const sandboxTestAccess = process.env.SPIDEY_TESTING_NO_AUTH === 'true' &&
    PAYPAL_MODE === 'sandbox' && typeof isSpideyTestingHost === 'function' &&
    isSpideyTestingHost(req) && Boolean(client.guilds.cache.get(String(guildId)));
  return sandboxTestAccess ? `testing-no-auth:${String(guildId)}` : null;
}

// Create a PayPal order. Pricing and guild ownership are always decided server-side.
app.post('/api/paypal/create-order', async (req, res) => {
  try {
    const guildId = String(req.body?.guildId || '');
    const tier = String(req.body?.tier || '').toLowerCase();
    const durationMonths = Number(req.body?.durationMonths);
    if (!guildId || !['premium', 'pro'].includes(tier) || !Number.isInteger(durationMonths) || !PAYPAL_PRICING[tier][durationMonths]) {
      return res.status(400).json({ error: 'Choose a valid plan and billing period.' });
    }
    const paymentBuyerId = getPaymentBuyerId(req, guildId);
    if (!paymentBuyerId) {
      return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Sign in with an account that can manage this Discord server before purchasing. The no-login testing path is limited to PayPal Sandbox.' });
    }

    const amount = PAYPAL_PRICING[tier][durationMonths].toFixed(2);
    const accessToken = await getPayPalAccessToken();
    const orderData = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: guildId,
        description: `Spidey Bot ${tier.toUpperCase()} - ${durationMonths} month(s)`,
        custom_id: JSON.stringify({ guildId, tier, durationMonths, buyerId: paymentBuyerId }),
        amount: { currency_code: 'USD', value: amount }
      }],
      application_context: {
        brand_name: 'Spidey Bot',
        landing_page: 'NO_PREFERENCE',
        user_action: 'PAY_NOW',
        return_url: `${getPayPalReturnBaseUrl(req)}/dashboard.html?guildId=${encodeURIComponent(guildId)}&paypalReturn=1`,
        cancel_url: `${getPayPalReturnBaseUrl(req)}/dashboard.html?guildId=${encodeURIComponent(guildId)}&paypalCancelled=1`
      }
    };
    const response = await axios.post(`${PAYPAL_API_BASE}/v2/checkout/orders`, orderData, {
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      timeout: 20000
    });
    const approval = response.data.links?.find(link => link.rel === 'approve');
    if (!response.data.id || !approval?.href) throw new Error('PayPal did not return an approval link.');

    // Save an authoritative pending record. Never trust plan data supplied by the browser at capture time.
    const config = loadConfig();
    config.global_configs = config.global_configs || {};
    config.global_configs.paypalPendingOrders = config.global_configs.paypalPendingOrders || {};
    config.global_configs.paypalPendingOrders[String(response.data.id)] = {
      orderId: String(response.data.id), guildId, tier, durationMonths,
      buyerId: paymentBuyerId, expectedAmount: amount, currency: 'USD',
      status: 'pending', createdAt: new Date().toISOString()
    };
    saveConfig(config);
    res.json({ orderId: response.data.id, approvalUrl: approval.href });
  } catch (error) {
    const notConfigured = error.code === 'PAYPAL_NOT_CONFIGURED';
    console.error('[PayPal Create Order Error]', error.response?.data || error.message);
    res.status(notConfigured ? 503 : 500).json({ error: notConfigured ? error.message : (error.response?.data?.message || 'Could not start PayPal checkout. Please try again.') });
  }
});

// Capture and verify the approved order on the server before granting the plan.
app.post('/api/paypal/capture-order', async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || '');
    const guildId = String(req.body?.guildId || '');
    if (!orderId || !guildId) return res.status(400).json({ error: 'Missing PayPal order or server ID.' });
    const paymentBuyerId = getPaymentBuyerId(req, guildId);
    if (!paymentBuyerId) {
      return res.status(req.session?.authenticated ? 403 : 401).json({ error: 'Sign in with an account that can manage this Discord server to finish checkout. The no-login testing path is limited to PayPal Sandbox.' });
    }

    let config = loadConfig();
    config.global_configs = config.global_configs || {};
    config.global_configs.paypalPendingOrders = config.global_configs.paypalPendingOrders || {};
    config.global_configs.premiumPurchases = Array.isArray(config.global_configs.premiumPurchases) ? config.global_configs.premiumPurchases : [];
    const pending = config.global_configs.paypalPendingOrders[orderId];
    if (!pending || pending.guildId !== guildId || pending.buyerId !== paymentBuyerId) {
      return res.status(403).json({ error: 'This PayPal order does not belong to this account and server.' });
    }
    const previousPurchase = config.global_configs.premiumPurchases.find(p => String(p.orderId) === orderId);
    if (pending.status === 'completed' && previousPurchase) {
      return res.json({ success: true, tier: previousPurchase.appliedTier || previousPurchase.tier, durationMonths: previousPurchase.durationMonths, alreadyProcessed: true });
    }
    if (pending.status !== 'pending') return res.status(409).json({ error: 'This PayPal order is not available for capture.' });

    const accessToken = await getPayPalAccessToken();
    const orderUrl = `${PAYPAL_API_BASE}/v2/checkout/orders/${encodeURIComponent(orderId)}`;
    const authHeaders = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
    // Fetch first so a retry can recover if PayPal captured the payment but the app
    // restarted before the successful activation was saved.
    let order = (await axios.get(orderUrl, { headers: authHeaders, timeout: 20000 })).data;
    if (order.status === 'APPROVED') {
      order = (await axios.post(`${orderUrl}/capture`, {}, { headers: authHeaders, timeout: 20000 })).data;
    }
    const unit = order.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    if (order.status !== 'COMPLETED' || capture?.status !== 'COMPLETED') {
      return res.status(402).json({ error: 'PayPal has not confirmed a completed payment yet.' });
    }
    if (String(unit?.reference_id || '') !== pending.guildId ||
        String(unit?.custom_id || '') === '' ||
        String(capture?.amount?.currency_code || '') !== pending.currency ||
        Number(capture?.amount?.value) !== Number(pending.expectedAmount)) {
      console.error('[PayPal] Captured order did not match the pending server-side order:', orderId);
      return res.status(400).json({ error: 'The payment details did not match this order. The plan was not changed.' });
    }
    let custom;
    try { custom = JSON.parse(unit.custom_id); } catch { return res.status(400).json({ error: 'PayPal order metadata was invalid.' }); }
    if (String(custom.guildId) !== pending.guildId || String(custom.tier) !== pending.tier ||
        Number(custom.durationMonths) !== Number(pending.durationMonths) || String(custom.buyerId) !== pending.buyerId) {
      return res.status(400).json({ error: 'PayPal order metadata did not match the saved purchase. The plan was not changed.' });
    }

    // Extend an active paid term instead of resetting its remaining time. Never downgrade
    // an active higher tier because someone purchased a lower tier by mistake.
    const guild = config.guilds[guildId] || (config.guilds[guildId] = {});
    const now = Date.now();
    const currentTier = ['premium', 'pro'].includes(String(guild.tier || '').toLowerCase()) &&
      Number(guild.tierEndDate || 0) > now ? String(guild.tier).toLowerCase() : 'free';
    const rank = { free: 0, premium: 1, pro: 2 };
    const appliedTier = rank[currentTier] > rank[pending.tier] ? currentTier : pending.tier;
    const startsAt = currentTier !== 'free' ? Math.max(now, Number(guild.tierEndDate) || now) : now;
    const endsAt = startsAt + Number(pending.durationMonths) * 30 * 24 * 60 * 60 * 1000;
    guild.tier = appliedTier;
    guild.tierStartDate = currentTier !== 'free' ? (Number(guild.tierStartDate) || now) : now;
    guild.tierEndDate = endsAt;
    guild.tierDurationMonths = Number(pending.durationMonths);
    guild.tierSource = 'paypal';
    guild.tierGrantedBy = paymentBuyerId;

    const purchaseRecord = {
      orderId, guildId, tier: pending.tier, appliedTier, durationMonths: Number(pending.durationMonths),
      buyerId: pending.buyerId, amount: capture.amount.value, currency: capture.amount.currency_code,
      captureId: capture.id || null, purchasedAt: new Date().toISOString(), tierEndDate: endsAt
    };
    config.global_configs.premiumPurchases = [purchaseRecord, ...config.global_configs.premiumPurchases.filter(p => String(p.orderId) !== orderId)].slice(0, 1000);
    pending.status = 'completed';
    pending.completedAt = purchaseRecord.purchasedAt;
    pending.captureId = capture.id || null;
    pending.appliedTier = appliedTier;
    config.global_configs.paypalPendingOrders[orderId] = pending;
    saveConfig(config);

    console.log(`[PayPal] Verified payment: ${pending.tier} ${pending.durationMonths} month(s) for guild ${guildId}; applied tier ${appliedTier}; ${capture.amount.value} ${capture.amount.currency_code}`);
    res.json({ success: true, tier: appliedTier, purchasedTier: pending.tier, durationMonths: Number(pending.durationMonths), tierEndDate: endsAt });
  } catch (error) {
    const notConfigured = error.code === 'PAYPAL_NOT_CONFIGURED';
    console.error('[PayPal Capture Error]', error.response?.data || error.message);
    res.status(notConfigured ? 503 : 500).json({ error: notConfigured ? error.message : (error.response?.data?.message || 'Could not verify the PayPal payment. No plan change was made.') });
  }
});

// Pro multi-server bundle checkout. Existing single-server prices and checkout remain unchanged.
// The bundle is priced at the current Pro rate multiplied by the number of selected servers.
app.get('/api/paypal/bundle-servers', (req, res) => {
  if (!req.session?.authenticated || !req.session?.user?.id) {
    return res.status(401).json({ error: 'Sign in with Discord to choose servers for a Pro bundle.' });
  }
  const config = loadConfig();
  const available = (Array.isArray(req.session.guilds) ? req.session.guilds : [])
    .filter(g => g && g.id && client.guilds.cache.has(String(g.id)))
    .map(g => ({
      id: String(g.id),
      name: String(g.name || 'Discord server'),
      icon: g.icon || null,
      tier: String(config.guilds?.[String(g.id)]?.tier || 'free').toLowerCase()
    }));
  res.json({ servers: available, maxServers: 10 });
});

app.post('/api/paypal/create-bundle-order', async (req, res) => {
  try {
    if (!req.session?.authenticated || !req.session?.user?.id || !Array.isArray(req.session.guilds)) {
      return res.status(401).json({ error: 'Sign in with Discord before purchasing a multi-server bundle.' });
    }
    const buyerId = String(req.session.user.id);
    const guildIds = [...new Set((Array.isArray(req.body?.guildIds) ? req.body.guildIds : []).map(id => String(id || '').trim()).filter(Boolean))];
    const durationMonths = Number(req.body?.durationMonths);
    if (guildIds.length < 2 || guildIds.length > 10 || !Number.isInteger(durationMonths) || !PAYPAL_PRICING.pro[durationMonths]) {
      return res.status(400).json({ error: 'Choose between 2 and 10 servers and a valid Pro billing period.' });
    }
    const sessionGuildIds = new Set(req.session.guilds.map(g => String(g.id)));
    const inaccessible = guildIds.filter(id => !sessionGuildIds.has(id));
    if (inaccessible.length) return res.status(403).json({ error: 'Your Discord account does not have access to every selected server.' });
    const notInstalled = guildIds.filter(id => !client.guilds.cache.has(id));
    if (notInstalled.length) return res.status(400).json({ error: 'Spidey Bot must be added to every selected server before they can be included in a bundle.' });

    const perServer = PAYPAL_PRICING.pro[durationMonths];
    const amount = (perServer * guildIds.length).toFixed(2);
    const accessToken = await getPayPalAccessToken();
    const guildHash = crypto.createHash('sha256').update(guildIds.join(',')).digest('hex').slice(0, 24);
    // PayPal custom_id is length-limited; keep compact metadata and store the full server list server-side.
    const metadata = { t: 'pro_bundle', b: buyerId, d: durationMonths, n: guildIds.length, h: guildHash };
    const baseUrl = getPayPalReturnBaseUrl(req);
    const orderData = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: 'spidey-pro-bundle',
        description: 'Spidey Bot Pro multi-server bundle - ' + guildIds.length + ' servers - ' + durationMonths + ' month(s)',
        custom_id: JSON.stringify(metadata),
        amount: { currency_code: 'USD', value: amount }
      }],
      application_context: {
        brand_name: 'Spidey Bot',
        landing_page: 'NO_PREFERENCE',
        user_action: 'PAY_NOW',
        return_url: baseUrl + '/premium?success=true&bundle=1',
        cancel_url: baseUrl + '/premium?cancelled=true'
      }
    };
    const response = await axios.post(PAYPAL_API_BASE + '/v2/checkout/orders', orderData, {
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      timeout: 20000
    });
    const approval = response.data.links?.find(link => link.rel === 'approve');
    if (!response.data.id || !approval?.href) throw new Error('PayPal did not return an approval link.');

    const config = loadConfig();
    config.global_configs = config.global_configs || {};
    config.global_configs.paypalBundlePendingOrders = config.global_configs.paypalBundlePendingOrders || {};
    config.global_configs.paypalBundlePendingOrders[String(response.data.id)] = {
      orderId: String(response.data.id), guildIds, tier: 'pro', durationMonths,
      buyerId, expectedAmount: amount, currency: 'USD', status: 'pending',
      createdAt: new Date().toISOString()
    };
    saveConfig(config);
    res.json({ orderId: response.data.id, approvalUrl: approval.href, amount, serverCount: guildIds.length });
  } catch (error) {
    const notConfigured = error.code === 'PAYPAL_NOT_CONFIGURED';
    console.error('[PayPal Pro Bundle Create Error]', error.response?.data || error.message);
    res.status(notConfigured ? 503 : 500).json({ error: notConfigured ? error.message : (error.response?.data?.message || 'Could not start the Pro bundle checkout. Please try again.') });
  }
});

app.post('/api/paypal/capture-bundle-order', async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || '');
    if (!orderId) return res.status(400).json({ error: 'Missing PayPal order ID.' });
    if (!req.session?.authenticated || !req.session?.user?.id || !Array.isArray(req.session.guilds)) {
      return res.status(401).json({ error: 'Sign in with the purchasing Discord account to finish checkout.' });
    }
    const buyerId = String(req.session.user.id);
    let config = loadConfig();
    config.global_configs = config.global_configs || {};
    config.global_configs.paypalBundlePendingOrders = config.global_configs.paypalBundlePendingOrders || {};
    config.global_configs.premiumPurchases = Array.isArray(config.global_configs.premiumPurchases) ? config.global_configs.premiumPurchases : [];
    const pending = config.global_configs.paypalBundlePendingOrders[orderId];
    if (!pending || pending.buyerId !== buyerId || !Array.isArray(pending.guildIds) || pending.guildIds.length < 2) {
      return res.status(403).json({ error: 'This Pro bundle order does not belong to this Discord account.' });
    }
    const previous = config.global_configs.premiumPurchases.find(p => String(p.orderId) === orderId);
    if (pending.status === 'completed' && previous) {
      return res.json({ success: true, tier: 'pro', durationMonths: Number(pending.durationMonths), guildIds: pending.guildIds, alreadyProcessed: true });
    }
    if (pending.status !== 'pending') return res.status(409).json({ error: 'This PayPal bundle order is not available for capture.' });

    const accessToken = await getPayPalAccessToken();
    const orderUrl = PAYPAL_API_BASE + '/v2/checkout/orders/' + encodeURIComponent(orderId);
    const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
    let order = (await axios.get(orderUrl, { headers, timeout: 20000 })).data;
    if (order.status === 'APPROVED') order = (await axios.post(orderUrl + '/capture', {}, { headers, timeout: 20000 })).data;
    const unit = order.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    if (order.status !== 'COMPLETED' || capture?.status !== 'COMPLETED') {
      return res.status(402).json({ error: 'PayPal has not confirmed a completed bundle payment yet.' });
    }
    if (String(unit?.reference_id || '') !== 'spidey-pro-bundle' ||
        String(capture?.amount?.currency_code || '') !== pending.currency ||
        Number(capture?.amount?.value) !== Number(pending.expectedAmount)) {
      return res.status(400).json({ error: 'The captured payment did not match the saved Pro bundle order. No servers were changed.' });
    }
    let custom;
    try { custom = JSON.parse(unit.custom_id || '{}'); } catch { return res.status(400).json({ error: 'PayPal bundle metadata was invalid.' }); }
    const expectedGuildHash = crypto.createHash('sha256').update(pending.guildIds.map(String).join(',')).digest('hex').slice(0, 24);
    if (custom.t !== 'pro_bundle' || String(custom.b) !== buyerId ||
        Number(custom.d) !== Number(pending.durationMonths) ||
        Number(custom.n) !== pending.guildIds.length || String(custom.h) !== expectedGuildHash) {
      return res.status(400).json({ error: 'PayPal bundle metadata did not match the saved order. No servers were changed.' });
    }

    // The order was created only after verifying server access and bot installation.
    // Do not block activation if the buyer's permissions or bot installation changes
    // after PayPal has already captured the payment.
    config.guilds = config.guilds || {};
    const now = Date.now();
    const rank = { free: 0, premium: 1, pro: 2 };
    const updates = [];
    for (const id of pending.guildIds) {
      const guild = config.guilds[id] || (config.guilds[id] = {});
      const currentTier = ['premium', 'pro'].includes(String(guild.tier || '').toLowerCase()) &&
        Number(guild.tierEndDate || 0) > now ? String(guild.tier).toLowerCase() : 'free';
      const appliedTier = rank[currentTier] > rank.pro ? currentTier : 'pro';
      const startsAt = currentTier !== 'free' ? Math.max(now, Number(guild.tierEndDate) || now) : now;
      const endsAt = startsAt + Number(pending.durationMonths) * 30 * 24 * 60 * 60 * 1000;
      guild.tier = appliedTier;
      guild.tierStartDate = currentTier !== 'free' ? (Number(guild.tierStartDate) || now) : now;
      guild.tierEndDate = endsAt;
      guild.tierDurationMonths = Number(pending.durationMonths);
      guild.tierSource = 'paypal_bundle';
      guild.tierGrantedBy = buyerId;
      updates.push({ guildId: id, appliedTier, tierEndDate: endsAt });
    }
    const purchaseRecord = {
      orderId, type: 'pro_multi_server_bundle', guildIds: [...pending.guildIds],
      tier: 'pro', appliedTier: 'pro', durationMonths: Number(pending.durationMonths),
      buyerId, amount: capture.amount.value, currency: capture.amount.currency_code,
      captureId: capture.id || null, purchasedAt: new Date().toISOString(),
      servers: updates
    };
    config.global_configs.premiumPurchases = [purchaseRecord, ...config.global_configs.premiumPurchases.filter(p => String(p.orderId) !== orderId)].slice(0, 1000);
    pending.status = 'completed';
    pending.completedAt = purchaseRecord.purchasedAt;
    pending.captureId = capture.id || null;
    config.global_configs.paypalBundlePendingOrders[orderId] = pending;
    saveConfig(config);
    console.log('[PayPal] Verified Pro bundle payment for ' + pending.guildIds.length + ' servers; ' + capture.amount.value + ' ' + capture.amount.currency_code);
    res.json({ success: true, tier: 'pro', durationMonths: Number(pending.durationMonths), guildIds: pending.guildIds, serversUpdated: updates.length });
  } catch (error) {
    const notConfigured = error.code === 'PAYPAL_NOT_CONFIGURED';
    console.error('[PayPal Pro Bundle Capture Error]', error.response?.data || error.message);
    res.status(notConfigured ? 503 : 500).json({ error: notConfigured ? error.message : (error.response?.data?.message || 'Could not verify the Pro bundle payment. No server plans were changed.') });
  }
});


 // ============== SPIDEYBOT MARKETPLACE ==============
 app.get('/api/marketplace/catalog',(req,res)=>{
   if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord to use the marketplace.'});
   res.json({products:marketplaceStore.PRODUCTS,servers:(Array.isArray(req.session.guilds)?req.session.guilds:[]).map(g=>({id:String(g.id),name:String(g.name||'Discord server')}))});
 });
 app.post('/api/marketplace/create-order',async(req,res)=>{
   try{
     if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in with Discord before purchasing.'});
     const product=marketplaceStore.getProduct(req.body?.productId);if(!product)return res.status(400).json({error:'Choose a valid marketplace product.'});
     const buyerId=String(req.session.user.id),targetGuildId=String(req.body?.targetGuildId||'').trim(),details=String(req.body?.details||'').trim();
     if(!targetGuildId||!Array.isArray(req.session.guilds)||!req.session.guilds.some(g=>String(g.id)===targetGuildId))return res.status(403).json({error:'Choose a Discord server available to your account.'});
     if(!client.guilds.cache.has(targetGuildId))return res.status(400).json({error:'Add SPIDEY BOT to the selected server before purchasing a setup package.'});
     if(details.length>1500)return res.status(400).json({error:'Order notes must be 1,500 characters or fewer.'});
     const amount=Number(product.price).toFixed(2),accessToken=await getPayPalAccessToken(),returnBase=getPayPalReturnBaseUrl(req);
     const orderData={intent:'CAPTURE',purchase_units:[{reference_id:'spidey-marketplace',description:'SpideyBot Marketplace - '+product.name,custom_id:JSON.stringify({type:'marketplace',productId:product.id,buyerId,targetGuildId}),amount:{currency_code:product.currency,value:amount}}],application_context:{brand_name:'SpideyBot Marketplace',landing_page:'NO_PREFERENCE',user_action:'PAY_NOW',return_url:returnBase+'/dashboard.html?guildId='+encodeURIComponent(targetGuildId)+'&marketplaceReturn=1',cancel_url:returnBase+'/dashboard.html?guildId='+encodeURIComponent(targetGuildId)+'&marketplaceCancelled=1'}};
     const response=await axios.post(PAYPAL_API_BASE+'/v2/checkout/orders',orderData,{headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},timeout:20000});
     const approval=response.data.links?.find(link=>link.rel==='approve');if(!response.data.id||!approval?.href)throw new Error('PayPal did not return an approval link.');
     const config=loadConfig(),store=marketplaceStore.ensureMarketplace(config);
     store.marketplacePendingOrders[String(response.data.id)]={orderId:String(response.data.id),productId:product.id,buyerId,buyerName:String(req.session.user.global_name||req.session.user.username||''),targetGuildId,details,expectedAmount:amount,currency:product.currency,status:'pending',createdAt:new Date().toISOString()};
     saveConfig(config);return res.json({orderId:String(response.data.id),approvalUrl:approval.href,amount,currency:product.currency});
   }catch(error){const missing=error.code==='PAYPAL_NOT_CONFIGURED';console.error('[Marketplace Create Order Error]',error.response?.data||error.message);return res.status(missing?503:500).json({error:missing?error.message:(error.response?.data?.message||'Could not start marketplace checkout. Please try again.')});}
 });
 app.post('/api/marketplace/capture-order',async(req,res)=>{
   try{
     const orderId=String(req.body?.orderId||'').trim(),buyerId=String(req.session?.user?.id||'');
     if(!req.session?.authenticated||!buyerId)return res.status(401).json({error:'Sign in with the purchasing Discord account to complete checkout.'});
     if(!orderId)return res.status(400).json({error:'Missing PayPal order ID.'});
     const config=loadConfig(),store=marketplaceStore.ensureMarketplace(config),pending=store.marketplacePendingOrders[orderId];
     if(!pending||pending.buyerId!==buyerId)return res.status(403).json({error:'This marketplace order does not belong to your Discord account.'});
     const existing=store.marketplaceOrders.find(order=>order.orderId===orderId);if(existing)return res.json({success:true,order:existing,alreadyProcessed:true});
     if(pending.status!=='pending')return res.status(409).json({error:'This marketplace order is not available for capture.'});
     const accessToken=await getPayPalAccessToken(),orderUrl=PAYPAL_API_BASE+'/v2/checkout/orders/'+encodeURIComponent(orderId),headers={Authorization:'Bearer '+accessToken,'Content-Type':'application/json'};
     let order=(await axios.get(orderUrl,{headers,timeout:20000})).data;if(order.status==='APPROVED')order=(await axios.post(orderUrl+'/capture',{}, {headers,timeout:20000})).data;
     const unit=order.purchase_units?.[0],capture=unit?.payments?.captures?.[0];
     if(order.status!=='COMPLETED'||capture?.status!=='COMPLETED')return res.status(402).json({error:'PayPal has not confirmed a completed payment. No order was placed.'});
     if(String(unit?.reference_id||'')!=='spidey-marketplace'||String(capture?.amount?.currency_code||'')!==pending.currency||Number(capture?.amount?.value)!==Number(pending.expectedAmount))return res.status(400).json({error:'Captured payment did not match the saved order.'});
     let custom;try{custom=JSON.parse(unit.custom_id||'{}');}catch{return res.status(400).json({error:'PayPal marketplace metadata was invalid.'});}
     if(custom.type!=='marketplace'||String(custom.productId)!==pending.productId||String(custom.buyerId)!==buyerId||String(custom.targetGuildId)!==pending.targetGuildId)return res.status(400).json({error:'PayPal order metadata did not match the saved purchase.'});
     const completed=marketplaceStore.completeOrder(config,orderId,{amount:capture.amount.value,currency:capture.amount.currency_code,captureId:capture.id,paidAt:new Date().toISOString()});saveConfig(config);
     return res.json({success:true,order:completed.order,alreadyProcessed:completed.alreadyProcessed});
   }catch(error){const missing=error.code==='PAYPAL_NOT_CONFIGURED';console.error('[Marketplace Capture Error]',error.response?.data||error.message);return res.status(missing?503:500).json({error:missing?error.message:(error.response?.data?.message||error.message||'Could not verify marketplace payment.')});}
 });
 app.get('/api/marketplace/orders',(req,res)=>{
   if(!req.session?.authenticated||!req.session?.user?.id)return res.status(401).json({error:'Sign in to view your orders.'});
   const config=loadConfig(),orders=marketplaceStore.listBuyerOrders(config,req.session.user.id).map(o=>({orderId:o.orderId,productName:o.productName,targetGuildId:o.targetGuildId,amount:o.amount,currency:o.currency,paidAt:o.paidAt,fulfillmentStatus:o.fulfillmentStatus,fulfillmentNote:o.fulfillmentNote,orderType:o.orderType,paymentStatus:o.paymentStatus,recipientId:o.recipientId}));
   return res.json({orders});
 });
 app.get('/api/owner/marketplace/orders',(req,res)=>{
   if(!req.session?.authenticated)return res.status(401).json({error:'Not authenticated.'});
   const config=loadConfig();if(!isConfiguredOwner(req.session.user?.id,config))return res.status(403).json({error:'Owner access only.'});
   return res.json({orders:marketplaceStore.listOrders(config)});
 });
 app.patch('/api/owner/marketplace/orders/:orderId',(req,res)=>{
   if(!req.session?.authenticated)return res.status(401).json({error:'Not authenticated.'});
   const config=loadConfig();if(!isConfiguredOwner(req.session.user?.id,config))return res.status(403).json({error:'Owner access only.'});
   try{const order=marketplaceStore.updateFulfillment(config,req.params.orderId,String(req.body?.status||''),String(req.body?.note||''));if(!order)return res.status(404).json({error:'Marketplace order not found.'});saveConfig(config);return res.json({success:true,order});}
   catch(error){return res.status(400).json({error:error.message||'Could not update order.'});}
 });
 app.post('/api/owner/marketplace/gift',async(req,res)=>{
   if(!req.session?.authenticated)return res.status(401).json({error:'Not authenticated.'});
   const config=loadConfig();if(!isConfiguredOwner(req.session.user?.id,config))return res.status(403).json({error:'Owner access only.'});
   try{
     const targetGuildId=String(req.body?.targetGuildId||'').trim(),recipientId=String(req.body?.recipientId||'').trim();
     const guild=client.guilds.cache.get(targetGuildId);if(!guild)return res.status(400).json({error:'Choose a server that SPIDEY BOT is currently in.'});
     let member;try{member=await guild.members.fetch(recipientId);}catch{return res.status(400).json({error:'That Discord user is not currently a member of the selected server.'});}
     const gift=marketplaceStore.createGiftOrder(config,{productId:req.body?.productId,recipientId,targetGuildId,recipientName:member.user?.tag||member.displayName,giftedBy:req.session.user.id,giftedByName:req.session.user.global_name||req.session.user.username,details:String(req.body?.details||'').slice(0,1500),note:String(req.body?.note||'Complimentary gift from SpideyBot.').slice(0,1000)});
     saveConfig(config);return res.status(201).json({success:true,order:gift});
   }catch(error){return res.status(400).json({error:error.message||'Could not create complimentary gift.'});}
 });

// PayPal webhooks are informational only; plan activation happens after the authenticated,
// server-to-server order capture above. Do not grant entitlements from unverified webhook data.
app.post('/api/paypal/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  console.log('[PayPal Webhook] Received a webhook notification; checkout capture remains the source of truth.');
  res.status(200).send('OK');
});

// Debug endpoint to check PayPal config
app.get('/api/paypal/debug', (req, res) => {
  res.json({
    mode: PAYPAL_MODE,
    apiBase: PAYPAL_API_BASE,
    hasClientId: !!PAYPAL_CLIENT_ID,
    hasClientSecret: !!PAYPAL_CLIENT_SECRET,
    clientIdLength: PAYPAL_CLIENT_ID?.length || 0,
    baseUrl: process.env.BASE_URL
  });
});

// ============== DASHBOARD DEBUG STATUS ==============
app.get('/api/dashboard-status', (req, res) => {
  if (!req.session.authenticated) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  res.json({
    user: req.session.user || null,
    guilds: req.session.guilds || [],
    selectedServerId: req.session.selectedServerId || null,
    serverCount: (req.session.guilds || []).length,
    env: {
      nodeEnv: process.env.NODE_ENV || 'development',
      version: require('./package.json').version || null
    }
  });
});

app.get('/status', (req, res) => {
  res.json({
    uptime: process.uptime(),
    botLoggedIn,
    hasToken: !!process.env.TOKEN,
    hasClientId: !!process.env.CLIENT_ID,
    hasClientSecret: !!process.env.CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    baseRedirectUri: BASE_REDIRECT_URI,
    nodeEnv: process.env.NODE_ENV || 'development',
    version: require('./package.json').version || null,
  });
});

// ============== IMAGE PROXY ENDPOINT (fallback for CDN images) ==============
app.get("/api/image", async (req, res) => {
  const imageUrl = req.query.url;
  if (!imageUrl) return res.status(400).json({ error: "No URL provided" });

  try {
    const response = await axios.get(imageUrl, {
      responseType: 'arraybuffer',
      timeout: 5000,
      headers: { 'User-Agent': 'SpideyBot/1.0' }
    });
    
    res.set('Content-Type', response.headers['content-type'] || 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(response.data);
  } catch (err) {
    console.warn(`⚠️ Image proxy failed for ${imageUrl}:`, err.message);
    res.status(502).json({ error: 'Failed to fetch image' });
  }
});

// ============== SERVER MANAGEMENT PAGE ==============
app.get("/dashboard/server/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.redirect("/login");
  const guildId = String(req.params.guildId);
  res.redirect("/dashboard.html?guildId=" + encodeURIComponent(guildId));
});

// ============== API: GET ROLE CATEGORIES (must be before :guildId) ==============
app.get("/api/config/role-categories", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  const guildId = req.query.guildId;
  if (!guildId) return res.status(400).json({ error: 'Missing guildId parameter' });
  if (!config.guilds[guildId]) return res.status(404).json({ error: 'Guild not found' });
  
  const data = config.guilds[guildId]?.roleCategories || {};
  
  // Filter out empty keys
  const filtered = {};
  Object.keys(data).forEach(key => {
    if (key && key.trim() !== '') {
      filtered[key] = data[key];
    }
  });
  
  console.log(`✅ Role Categories API - Guild: ${guildId}, Categories found:`, Object.keys(filtered).length, `(${Object.keys(filtered).join(', ')})`);
  res.json(filtered);
});

// ============== API: SAVE ROLE CATEGORIES (must be before :guildId) ==============
app.post("/api/config/role-categories", express.json(), (req, res) => {
  try {
    if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });

    console.log('📝 POST /api/config/role-categories received');
    console.log('   Query:', req.query);
    console.log('   Body:', req.body);

    const config = loadConfig();
    const guildId = req.query.guildId;
    
    console.log('   Using guildId:', guildId);
    
    if (!guildId) {
      console.error('❌ Role category save failed: No guild ID provided');
      return res.status(400).json({ success: false, error: "No guild found" });
    }

    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!config.guilds[guildId].roleCategories) config.guilds[guildId].roleCategories = {};

    const { categoryName, oldCategoryName, roles, channel, message } = req.body;
    
    if (!categoryName) {
      console.error('❌ Role category save failed: No category name provided');
      return res.status(400).json({ success: false, error: "Category name is required" });
    }

    if (!roles || !Array.isArray(roles) || roles.length === 0) {
      console.error('❌ Role category save failed: No roles provided');
      return res.status(400).json({ success: false, error: "At least one role is required" });
    }
    
    // Check tier limits for React Roles
    const limits = getTierLimits(guildId);
    const existingCategories = config.guilds[guildId].roleCategories || {};
    let totalRoles = 0;
    Object.values(existingCategories).forEach(cat => {
      if (cat.roles && Array.isArray(cat.roles)) {
        totalRoles += cat.roles.length;
      }
    });
    
    // For new categories, check if adding would exceed limit
    if (oldCategoryName !== categoryName) {
      const newRolesCount = roles.length;
      if (totalRoles + newRolesCount > limits.maxReactRoles) {
        return res.status(403).json({ 
          success: false, 
          error: "React role limit reached",
          upgradeRequired: true,
          currentLimit: limits.maxReactRoles,
          currentUsage: totalRoles,
          tier: getGuildTier(guildId)
        });
      }
    }
    
    if (oldCategoryName && oldCategoryName !== categoryName && config.guilds[guildId].roleCategories[oldCategoryName]) {
      delete config.guilds[guildId].roleCategories[oldCategoryName];
      console.log(`🔄 Renamed category: ${oldCategoryName} → ${categoryName}`);
    }

    config.guilds[guildId].roleCategories[categoryName] = {
      roles: roles || [],
      channel: channel || '',
      message: message || ''
    };
    
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ Role category saved: ${categoryName} (Guild: ${guildId})`);
    res.json({ success: true, message: "Role category saved successfully", categoryName, guildId });
  } catch (err) {
    console.error('❌ Error saving role category:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============== API ENDPOINTS ==============
// NOTE: /api/config/:guildId must be registered AFTER /api/config/tickets and
// /api/config/giveaways — otherwise Express treats "tickets"/"giveaways" as a guild id.

function resolveConfigGuildId(config, guildId) {
  if (!guildId) return null;
  if (config.guilds[guildId]) return guildId;
  return Object.keys(config.guilds).find(
    id => id === guildId || id.replace(/_/g, '') === String(guildId).replace(/_/g, '')
  ) || null;
}

function isActiveGiveaway(g) {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return false;
  const status = String(g.status || '').toLowerCase();
  return status === 'active' || status === 'open' || status === 'running';
}

function getActiveGiveawaysMap(giveawaysObj) {
  const all = giveawaysObj && typeof giveawaysObj === 'object' ? giveawaysObj : {};
  const active = {};
  for (const [key, g] of Object.entries(all)) {
    if (isActiveGiveaway(g)) active[key] = g;
  }
  return { all, active, activeCount: Object.keys(active).length };
}

// Get tickets config
app.get("/api/config/tickets", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({});
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No access" });

  const config = loadConfig();
  const ticketsObj = config.guilds[guildId]?.tickets || {};
  const settings = {
    category: ticketsObj.category || "",
    staffRoles: Array.isArray(ticketsObj.staffRoles) ? ticketsObj.staffRoles : []
  };
  const activeTickets = Object.fromEntries(
    Object.entries(ticketsObj).filter(([key, value]) => {
      if (key === "category" || key === "staffRoles") return false;
      return value && typeof value === "object" && !Array.isArray(value);
    })
  );
  res.json({ settings, activeTickets });
});

// Save ticket settings without overwriting active tickets
app.post("/api/config/tickets", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.status(400).json({ success: false, error: "No guildId provided" });

  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No access" });

  const category = req.body?.category || "";
  const staffRoles = Array.isArray(req.body?.staffRoles)
    ? req.body.staffRoles.filter(id => typeof id === "string" && id.trim())
    : [];

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: "Guild not found" });

  // Validate selected category if provided
  if (category) {
    const cat = guild.channels.cache.get(category);
    if (!cat || cat.type !== 4) {
      return res.status(400).json({ success: false, error: "Selected ticket category is invalid" });
    }
  }

  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  const existingTickets = config.guilds[guildId].tickets && typeof config.guilds[guildId].tickets === "object"
    ? config.guilds[guildId].tickets
    : {};

  config.guilds[guildId].tickets = {
    ...existingTickets,
    category,
    staffRoles
  };

  fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
  res.json({ success: true, settings: { category, staffRoles } });
});

// Get giveaways config (active list + counter for dashboard)
app.get("/api/config/giveaways", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ giveaways: {}, activeGiveaways: {}, activeCount: 0 });

  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No access" });

  const config = loadConfig();
  const resolvedId = resolveConfigGuildId(config, guildId);
  const giveawaysObj = resolvedId ? (config.guilds[resolvedId]?.giveaways || {}) : {};
  const { all, active, activeCount } = getActiveGiveawaysMap(giveawaysObj);

  res.json({
    giveaways: all,
    activeGiveaways: active,
    activeCount
  });
});

app.post("/api/config/:guildId", async (req, res, next) => {
  // Let named config endpoints (for example /api/config/server-messages?guildId=...)
  // handle their own query-string guildId and authorization. Without this guard,
  // Express treats "server-messages" as :guildId and returns "No access" here
  // before the dedicated POST handler registered below can run.
  const namedConfigRoutes = new Set([
    'settings', 'subscriptions', 'logging', 'server-guard', 'react-roles',
    'role-categories', 'server-messages', 'components', 'custom-commands',
    'recordings', 'reminders', 'leaderboards', 'invite-tracking',
    'message-counting', 'statistics-channels', 'xp-levels', 'social-notifs'
  ]);
  if (namedConfigRoutes.has(String(req.params.guildId || ''))) return next();

  const guildId = req.params.guildId;
  const testingGuildAccess = isSpideyTestingHost(req)
    && Boolean(client.guilds.cache.get(String(guildId)));
  if (!isSpideyTestingHost(req) && !req.session.authenticated) {
    return res.status(401).json({ success: false, error: "Not authenticated" });
  }
  const userGuilds = req.session.guilds || [];
  const sessionGuildAccess = userGuilds.some(g => String(g.id) === String(guildId));
  if (!(testingGuildAccess || sessionGuildAccess)) {
    return res.status(403).json({ success: false, error: "No access" });
  }

  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  const guildConfig = config.guilds[guildId];

  const policy = subscriptionManager.getGuildPlanPolicy(guildId);
  if (req.body && typeof req.body === 'object') {
    // Do not allow Free servers to turn on paid-only runtime features through legacy config APIs.
    for (const [key, feature] of [['musicSettings','music'], ['polls','polls'], ['pollSettings','polls'], ['emojiSettings','emojis']]) {
      if (!subscriptionManager.isPlanFeatureAllowed(guildId, feature) && Object.prototype.hasOwnProperty.call(req.body, key) && JSON.stringify(req.body[key]) !== JSON.stringify(guildConfig[key])) {
        return res.status(403).json({ success: false, error: feature[0].toUpperCase()+feature.slice(1)+' requires Premium or Pro for this server.', upgradeRequired: true, currentTier: policy.tier });
      }
    }
    // Level role rewards are capped server-side so Free servers cannot bypass dashboard controls.
    for (const key of ['xp-levels','levels']) {
      const section=req.body[key];
      const roles=section?.levelRoles;
      if (roles && typeof roles==='object' && !Array.isArray(roles)) {
        const currentRoles=guildConfig[key]?.levelRoles||{};
        const count=Object.keys(roles).filter(levelKey=>roles[levelKey]).length;
        const currentCount=Object.keys(currentRoles).filter(levelKey=>currentRoles[levelKey]).length;
        if(count>policy.levelRoleRewards) return res.status(403).json({success:false,error:'This server can configure '+policy.levelRoleRewards+' level role rewards on the '+policy.tier.toUpperCase()+' plan. Remove extra rewards before saving.',upgradeRequired:true,limit:policy.levelRoleRewards,currentTier:policy.tier});
      }
    }
    // Embed Messages: enforce saved-template counts on the server, not only in the UI.
    if (Array.isArray(req.body.embedTemplates) && req.body.embedTemplates.length > policy.embedMessages && req.body.embedTemplates.length > (Array.isArray(guildConfig.embedTemplates) ? guildConfig.embedTemplates.length : 0)) {
      return res.status(403).json({ success: false, error: 'This server can save '+policy.embedMessages+' embed messages on the '+policy.tier.toUpperCase()+' plan.', upgradeRequired: true, currentTier: policy.tier, limit: policy.embedMessages });
    }
    if (Array.isArray(req.body.embedTemplates) && !policy.embedStyling) {
      req.body.embedTemplates = req.body.embedTemplates.map(template => ({ ...template, color: '#5865f2', footer: '', image: '', thumbnail: '' }));
    }
    for (const [key, value] of Object.entries(req.body)) {
      if (/^(twitch|youtube|tiktok|kick|reddit|rss|podcast|instagram|xalerts)Alerts$/i.test(key) && Array.isArray(value) && value.length > policy.socialAccountsPerSection && value.length > (Array.isArray(guildConfig[key]) ? guildConfig[key].length : 0)) {
        return res.status(403).json({ success: false, error: 'This server can save '+policy.socialAccountsPerSection+' accounts per alert section on the '+policy.tier.toUpperCase()+' plan.', upgradeRequired: true, currentTier: policy.tier, limit: policy.socialAccountsPerSection });
      }
    }
    // Currency name and symbol are Premium/Pro customisation.
    if (!policy.economyCustomCurrency && req.body.economySettings && typeof req.body.economySettings === 'object') {
      const current = guildConfig.economySettings || {};
      req.body.economySettings = { ...req.body.economySettings, currencyName: 'Web Fluid', currencySymbol: '🕸️' };
    }
    if (!policy.economyCustomCurrency && req.body.economy && typeof req.body.economy === 'object') {
      const current = guildConfig.economy || {};
      req.body.economy = { ...req.body.economy, currency: 'Web Fluid' };
    }
    if (req.body.customCommands && typeof req.body.customCommands === 'object' && Array.isArray(req.body.customCommands.items) && req.body.customCommands.items.length > policy.customCommands && req.body.customCommands.items.length > (Array.isArray(guildConfig.customCommands?.items) ? guildConfig.customCommands.items.length : 0)) {
      return res.status(403).json({ success: false, error: 'This server can create '+policy.customCommands+' custom commands on the '+policy.tier.toUpperCase()+' plan.', upgradeRequired: true, limit: policy.customCommands, currentTier: policy.tier });
    }
    if (req.body.inviteTracker && typeof req.body.inviteTracker === 'object' && Array.isArray(req.body.inviteTracker.rewards) && req.body.inviteTracker.rewards.length > policy.inviteMilestones && req.body.inviteTracker.rewards.length > (Array.isArray(guildConfig.inviteTracker?.rewards) ? guildConfig.inviteTracker.rewards.length : 0)) {
      return res.status(403).json({ success: false, error: 'This server can configure '+policy.inviteMilestones+' invite milestone rewards on the '+policy.tier.toUpperCase()+' plan.', upgradeRequired: true, limit: policy.inviteMilestones, currentTier: policy.tier });
    }
    // Custom reminder behaviour and birthday events stay at their saved/default values on Free.
    if (!policy.reminderBehaviour) {
      for (const key of ['reminderSettings','remindersSettings','reminders']) {
        if (req.body[key] && typeof req.body[key] === 'object') {
          const current = guildConfig[key] || {};
          req.body[key] = { ...req.body[key] };
          for (const field of Object.keys(req.body[key])) {
            if (/behavio|repeat|recurr|scheduleMode|^dm$|allowMentions/i.test(field)) {
              const fallback = field === 'allowMentions' ? false : true;
              req.body[key][field] = current[field] ?? fallback;
            }
          }
        }
      }
    }
    if (!policy.birthdayCustomEvents) {
      for (const key of ['birthdaysSettings','birthdaySettings','birthdays']) {
        if (req.body[key] && typeof req.body[key] === 'object') {
          const current = guildConfig[key] || {};
          req.body[key] = { ...req.body[key] };
          for (const field of Object.keys(req.body[key])) if (/custom.?events?/i.test(field)) req.body[key][field] = current[field] ?? (field.toLowerCase().endsWith('text') ? '' : []);
        }
      }
    }
    // Cap achievement milestone definitions while allowing the free tier to earn them in-channel.
    for (const key of ['achievementSettings','achievements']) {
      if (req.body[key] && typeof req.body[key] === 'object') {
        const value = { ...req.body[key] };
        if (Array.isArray(value.messages)) value.messages = value.messages.slice(0, policy.achievementsMessages);
        if (Array.isArray(value.emojis)) value.emojis = value.emojis.slice(0, policy.achievementsEmoji);
        if (!policy.achievementAnnouncements) value.announcementChannelId = guildConfig[key]?.announcementChannelId || null;
        req.body[key] = value;
      }
    }
  }

  // Preserve active tickets when dashboard updates only ticket settings.
  if (req.body && typeof req.body === 'object' && req.body.tickets && typeof req.body.tickets === 'object') {
    const existingTickets = guildConfig.tickets && typeof guildConfig.tickets === 'object' ? guildConfig.tickets : {};
    const incomingTickets = req.body.tickets;
    req.body.tickets = { ...existingTickets, ...incomingTickets };
  }

  Object.assign(guildConfig, req.body);
  if (req.body && req.body.musicSettings && typeof req.body.musicSettings === 'object') {
    guildConfig.spideySuite = guildConfig.spideySuite || {};
    guildConfig.spideySuite.musicSettings = { ...(guildConfig.spideySuite.musicSettings || {}), ...req.body.musicSettings };
  }
  if (req.body && (req.body.economySettings || req.body.economy)) {
    guildConfig.spideySuite = guildConfig.spideySuite || {};
    const existingSuiteEconomy = guildConfig.spideySuite.economy || {};
    const incomingEconomy = req.body.economy && typeof req.body.economy === 'object'
      ? req.body.economy
      : {};
    const settings = guildConfig.economySettings || {};
    // The current dashboard economy panel saves its currency name as economy.currency.
    // Older settings panels use economySettings.currencyName. Keep both paths in sync
    // with the economy object read by slash/prefix commands, without replacing balances.
    const requestedCurrencyName = incomingEconomy.currencyName
      || incomingEconomy.currency
      || settings.currencyName
      || existingSuiteEconomy.currencyName
      || existingSuiteEconomy.currency
      || 'Web Fluid';
    const currencyName = policy.economyCustomCurrency
      ? (String(requestedCurrencyName).trim() || 'Web Fluid')
      : 'Web Fluid';
    const currencySymbol = policy.economyCustomCurrency
      ? (String(incomingEconomy.currencySymbol || settings.currencySymbol || existingSuiteEconomy.currencySymbol || '₵').trim() || '₵')
      : '₵';
    guildConfig.spideySuite.economy = {
      ...existingSuiteEconomy,
      ...incomingEconomy,
      currency: currencyName,
      currencyName,
      currencySymbol
    };
  }
  fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
  
  console.log('[CONFIG SAVE] Guild:', guildId, 'Data:', req.body);
  res.json({ success: true });
});

// Giveaway API
app.post("/api/giveaway/create", express.json(), async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ success: false, error: "No guild was selected" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === guildId);
  if (!hasAccess) return res.status(403).json({ success: false, error: "No admin permissions for this server" });
  const { prize, channel, duration, winners, format, message, embedTitle, embedDescription, emojiId, emojiName, emojiUrl } = req.body || {};
  if (!String(prize || "").trim()) return res.status(400).json({ success: false, error: "Prize required" });
  const minutes = Number(duration);
  const winnerCount = Number(winners || 1);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 525600) return res.status(400).json({ success: false, error: "Duration must be between 1 minute and 365 days" });
  if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 100) return res.status(400).json({ success: false, error: "Winner count must be between 1 and 100" });
  if (!/^https:\/\/\S+/i.test(String(emojiUrl || "")) && emojiUrl) return res.status(400).json({ success: false, error: "External emoji/image URL must use HTTPS" });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: "Bot is not connected to this server" });
  const target = guild.channels.cache.get(String(channel || ""));
  if (!target || !target.isTextBased() || typeof target.send !== "function") return res.status(400).json({ success: false, error: "Choose a valid text channel" });
  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  const tiers = getTierLimits(guildId);
  const giveaways = config.guilds[guildId].giveaways || {};
  const { activeCount } = getActiveGiveawaysMap(giveaways);
  if (tiers.maxGiveaways !== Infinity && activeCount >= tiers.maxGiveaways) return res.status(403).json({ success: false, error: `Giveaway limit reached (${tiers.maxGiveaways}). Upgrade for more!` });
  let chosenEmoji = null;
  if (emojiId) {
    chosenEmoji = guild.emojis.cache.get(String(emojiId)) || await guild.emojis.fetch(String(emojiId)).catch(() => null);
    if (!chosenEmoji) return res.status(400).json({ success: false, error: "That server emoji could not be found" });
  }
  const cleanPrize = String(prize).trim().slice(0, 200);
  const name = `${cleanPrize.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'giveaway'}_${Date.now().toString(36)}`;
  const endsAt = Date.now() + minutes * 60 * 1000;
  const selectedEmoji = chosenEmoji ? `<:${chosenEmoji.name}:${chosenEmoji.id}>` : "🎁";
  const giveaway = {
    prize: cleanPrize, channel: String(channel), channelId: String(channel), channelName: target.name,
    duration: minutes, winners: winnerCount, status: "active", endsAt,
    createdAt: new Date().toISOString(), entries: [],
    format: format === "text" ? "text" : "embed",
    message: String(message || "").slice(0, 4000),
    embedTitle: String(embedTitle || "").slice(0, 256),
    embedDescription: String(embedDescription || "").slice(0, 4000),
    emojiId: chosenEmoji?.id || null, emojiName: chosenEmoji?.name || null,
    emojiUrl: String(emojiUrl || "").trim()
  };
  const contentTemplate = giveaway.message || "A giveaway has started!";
  const content = contentTemplate.replace(/\{prize\}/gi, cleanPrize).replace(/\{winners\}/gi, String(winnerCount)).replace(/\{duration\}/gi, String(minutes));
  const embed = new EmbedBuilder().setColor("#9151ff")
    .setTitle(giveaway.embedTitle || "🎉 Giveaway!")
    .setDescription(`${giveaway.embedDescription || contentTemplate}\n\n**Prize:** ${cleanPrize}\n**Winners:** ${winnerCount}\n**Duration:** ${minutes} minutes\n\nReact with ${selectedEmoji} to enter!`)
    .setFooter({ text: "SPIDEY BOT • Ends: " + new Date(endsAt).toLocaleString() });
  if (giveaway.emojiUrl) embed.setThumbnail(giveaway.emojiUrl);
  const payload = giveaway.format === "text"
    ? { content: `${content}\n\n**Prize:** ${cleanPrize}\n**Winners:** ${winnerCount}\n**Duration:** ${minutes} minutes\nReact with ${selectedEmoji} to enter!${giveaway.emojiUrl ? "\n" + giveaway.emojiUrl : ""}` }
    : { embeds: [embed] };
  try {
    const posted = await target.send(payload);
    try { await posted.react(chosenEmoji || "🎁"); }
    catch (reactionError) {
      if (chosenEmoji) throw new Error("The giveaway was posted, but the bot could not add the selected server emoji reaction. Check its permissions.");
      throw reactionError;
    }
    giveaway.messageId = posted.id;
    giveaways[name] = giveaway;
    config.guilds[guildId].giveaways = giveaways;
    fs.writeFileSync("config.json", JSON.stringify(config, null, 2));
    const { active, activeCount: liveCount } = getActiveGiveawaysMap(giveaways);
    return res.json({ success: true, name, giveaway, activeGiveaways: active, activeCount: liveCount });
  } catch (err) {
    console.error("Giveaway post error:", err);
    return res.status(502).json({ success: false, error: err.message || "Discord could not post the giveaway" });
  }
});

app.post("/api/giveaway/end", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.status(400).json({ success: false, error: "No guild" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No admin permissions for this server" });
  
  const { name } = req.body;
  
  const config = loadConfig();
  const giveaways = config.guilds[guildId]?.giveaways || {};
  
  if (giveaways[name]) {
    const giveaway = giveaways[name];
    
    // Delete message in Discord if exists
    if (giveaway.messageId && giveaway.channelId) {
      const guild = client.guilds.cache.get(guildId);
      if (guild) {
        const ch = guild.channels.cache.get(giveaway.channelId);
        if (ch) {
          try {
            const msg = await ch.messages.fetch(giveaway.messageId);
            await msg.delete();
          } catch(e) {}
        }
      }
    }
    
    delete giveaways[name];
    config.guilds[guildId].giveaways = giveaways;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true });
  } else {
    res.json({ success: false, error: "Giveaway not found" });
  }
});

// Giveaway reaction handler
// Handled by modular giveaways handler

// Ticket API
app.post("/api/ticket/message", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, error: "No guild" });
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No admin permissions" });
  
  const { channel, title, description, buttonLabel } = req.body;
  
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.json({ success: false, error: "Guild not found" });
  
  const ch = guild.channels.cache.get(channel);
  if (!ch) return res.json({ success: false, error: "Channel not found" });
  
  try {
    const btn = new ButtonBuilder()
      .setCustomId('ticket_create')
      .setLabel(buttonLabel || '🎫 Open Ticket')
      .setStyle(ButtonStyle.Primary);
    
    const row = new ActionRowBuilder().addComponents(btn);
    
    await ch.send({
      embeds: [new EmbedBuilder()
        .setColor('#9151ff')
        .setTitle(title || 'Need Support?')
        .setDescription(description || 'Click the button below to create a ticket')
        .setFooter({ text: 'SPIDEY BOT Tickets' })
      ],
      components: [row]
    });
    
    res.json({ success: true });
  } catch(e) {
    res.json({ success: false, error: e.message });
  }
});

app.post("/api/ticket/close", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  const { ticketId } = req.body;
  
  const config = loadConfig();
  const tickets = config.guilds[guildId]?.tickets || {};
  
  if (tickets[ticketId]) {
    const ticket = tickets[ticketId];
    const guild = client.guilds.cache.get(guildId);
    
    // Delete channel if exists
    if (ticket.channelId) {
      const ch = guild.channels.cache.get(ticket.channelId);
      if (ch) ch.delete().catch(() => {});
    }
    
    delete tickets[ticketId];
    config.guilds[guildId].tickets = tickets;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true });
  } else {
    res.json({ success: false, error: "Ticket not found" });
  }
});

// Ticket button handler
// Handled by modular tickets handler

// Post leaderboard to channel
app.post("/api/leaderboard/post", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  const { type } = req.body;
  if (!guildId) return res.json({ success: false, error: "No guild" });
  
  const config = loadConfig();
  const lbConfig = config.guilds[guildId]?.leaderboards?.[type];
  if (!lbConfig?.enabled || !lbConfig.channel) {
    return res.json({ success: false, error: "Leaderboard not configured" });
  }
  
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.json({ success: false, error: "Guild not found" });
  
  const channel = guild.channels.cache.get(lbConfig.channel);
  if (!channel) return res.json({ success: false, error: "Channel not found" });
  
  const levels = config.guilds[guildId].levels || {};
  
  let sorted = [];
  if (type === 'xp') {
    sorted = Object.entries(levels)
      .filter(([k]) => !k.includes("_"))
      .map(([userId, level]) => ({ userId, xp: levels[userId + "_xp"] || 0, level }))
      .sort((a, b) => b.xp - a.xp)
      .slice(0, lbConfig.count || 10);
  } else if (type === 'gambling') {
    sorted = Object.entries(levels)
      .filter(([k]) => k.includes("_gamble"))
      .map(([k, v]) => ({ userId: k.replace("_gamble", ""), balance: v }))
      .sort((a, b) => b.balance - a.balance)
      .slice(0, lbConfig.count || 10);
  } else if (type === 'trivia') {
    sorted = Object.entries(levels)
      .filter(([k]) => k.includes("_trivia"))
      .map(([k, v]) => ({ userId: k.replace("_trivia", ""), score: v }))
      .sort((a, b) => b.score - a.score)
      .slice(0, lbConfig.count || 10);
  }
  
  const titles = { xp: "💎 XP Leaderboard", gambling: "🎰 Gambling Leaderboard", trivia: "❓ Trivia Leaderboard", combined: "🏆 Overall Leaderboard" };
  const embed = new EmbedBuilder()
    .setColor('#9151ff')
    .setTitle(titles[type] || "Leaderboard")
    .setDescription(sorted.length === 0 ? "No data yet!" : sorted.map((e, i) => {
      const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i+1}.`;
      const value = type === 'xp' ? `Level ${e.level} (${e.xp} XP)` : type === 'gambling' ? `${e.balance} coins` : `${e.score} pts`;
      return `${medal} <@${e.userId}> - ${value}`;
    }).join("\n"))
    .setFooter({ text: "SPIDEY BOT" })
    .setTimestamp();
  
  try {
    await channel.send({ embeds: [embed] });
    res.json({ success: true });
  } catch(e) {
    res.json({ success: false, error: e.message });
  }
});

app.post("/api/moderation/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });

  const { action, userId, reason } = req.body;
  console.log(`⚠️ Moderation: ${action} on user ${userId} - Reason: ${reason}`);
  res.json({ success: true, message: `${action} executed on user ${userId}` });
});

app.post("/api/economy/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });

  const { action, userId, amount } = req.body;
  console.log(`💰 Economy: ${action} ${amount} coins to user ${userId}`);
  res.json({ success: true, message: `Updated economy for user ${userId}` });
});

app.post("/api/commands/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });

  const guildId = req.params.guildId;
  const { name, response } = req.body;
  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  if (!config.guilds[guildId].customCommands) config.guilds[guildId].customCommands = {};

  config.guilds[guildId].customCommands[name] = response;
  fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
  console.log(`✨ Custom command created: ${name}`);
  addActivity(guildId, "💬", "Admin", `created custom command: ${name}`);
  res.json({ success: true });
});

// GET custom commands with RBAC
app.get("/api/bot-config/custom-commands", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ error: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ error: "No admin permissions" });
  
  try {
    const { CustomCommandsService } = require('./src/features/custom-commands/custom-commands.service.cjs');
    const service = new CustomCommandsService();
    const commands = await service.getAll(guildId);
    const tier = getGuildTier(guildId);
    const limits = getTierLimits(guildId);
    
    res.json({ 
      commands: commands.reduce((acc, cmd) => { acc[cmd.name] = cmd; return acc; }, {}), 
      maxCommands: limits.maxCustomCommands || 5,
      currentCount: commands.length,
      tier,
      canAddCustomCommands: limits.hasCustomCommands
    });
  } catch (err) {
    console.error('Error loading custom commands:', err);
    res.json({ commands: {}, maxCommands: 5, currentCount: 0, tier: 'free', canAddCustomCommands: true });
  }
});

// POST - Create or update custom command with RBAC
app.post("/api/bot-config/custom-commands/save", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ error: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ error: "No admin permissions" });
  
  try {
    const { CustomCommandsService } = require('./src/features/custom-commands/custom-commands.service.cjs');
    const service = new CustomCommandsService();
    const { name, response, allowedRoles, aliases } = req.body;
    if (!name || !response) return res.json({ error: "Name and response required" });
    
    const tier = getGuildTier(guildId);
    const limits = getTierLimits(guildId);
    const existing = await service.getAll(guildId);
    
    if (!existing.find(c => c.name === name) && existing.length >= (limits.maxCustomCommands || 5)) {
      return res.json({ error: `Command limit reached (${limits.maxCustomCommands || 5}). Upgrade to add more!` });
    }
    
    const command = await service.create(guildId, {
      name,
      response,
      enabled: true,
      allowedRoles: allowedRoles || [],
      cooldown: 0,
      aliases: aliases || [],
      description: '',
      category: 'general'
    });
    
    addActivity(guildId, "💬", "Admin", `saved custom command: ${name}`);
    res.json({ success: true, command });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST - Delete custom command
app.post("/api/bot-config/custom-commands/delete", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ error: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ error: "No admin permissions" });
  
  try {
    const { name } = req.body;
    if (!name) return res.json({ error: "Command name required" });
    
    const { CustomCommandsService } = require('./src/features/custom-commands/custom-commands.service.cjs');
    const service = new CustomCommandsService();
    const existing = await service.get(guildId, name);
    if (!existing) {
      return res.json({ error: "Command not found" });
    }
    
    await service.delete(guildId, name);
    addActivity(guildId, "💬", "Admin", `deleted custom command: ${name}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============== ADMIN PANEL CONFIG ENDPOINTS ==============
const adminConfigs = ['settings', 'subscriptions', 'logging', 'server-guard', 'react-roles', 'role-categories', 'server-messages', 'components', 'custom-commands', 'recordings', 'reminders', 'leaderboards', 'invite-tracking', 'message-counting', 'statistics-channels', 'xp-levels', 'social-notifs'];

// Validate access against the current Discord OAuth guild list when possible.
// A failed session-store write must not turn a successful Discord permission check into a 403.
async function hasFreshAdminGuildAccess(req, guildId) {
  const targetId = String(guildId || '');
  const userId = String(req.session?.user?.id || req.session?.user?.userId || '');
  const cachedGuilds = () => Array.isArray(req.session?.guilds) ? req.session.guilds : [];
  const allowed = (guilds) => guilds.some(g => String(g?.id || '') === targetId);

  // First use the live Discord bot guild/member data. This avoids relying on
  // incomplete OAuth session fields while still checking the actual user's
  // Administrator permission in the requested server.
  try {
    const guild = client.guilds.cache.get(targetId);
    if (guild && userId) {
      if (String(guild.ownerId) === userId) return true;
      let member = guild.members.cache.get(userId);
      if (!member) member = await guild.members.fetch(userId);
      if (member?.permissions?.has(PermissionFlagsBits.Administrator)) return true;
      console.warn('[admin-config] Bot verified user is not a guild administrator', {
        guildId: targetId, userId
      });
      return false;
    }
  } catch (err) {
    console.warn('[admin-config] Could not verify administrator via bot guild member', {
      guildId: targetId, userId, message: err.message
    });
  }

  // OAuth session fallback. Guild ID membership alone is only trusted when it
  // came from the current administrator-guild list.
  if (allowed(cachedGuilds())) return true;

  const accessToken = req.session?.accessToken || req.session?.access_token;
  if (!accessToken) {
    console.warn('[admin-config] Denied guild access: no live bot member verification or OAuth access token', {
      guildId: targetId,
      userId: userId || null,
      cachedGuildIds: cachedGuilds().map(g => String(g?.id || ''))
    });
    return false;
  }

  try {
    const response = await axios.get('https://discord.com/api/users/@me/guilds?with_counts=true', {
      headers: { Authorization: 'Bearer ' + accessToken },
      timeout: 12000
    });
    const adminGuilds = (response.data || []).filter(guild => {
      try { return (BigInt(guild.permissions || 0) & 8n) === 8n; }
      catch (_) { return false; }
    });
    req.session.guilds = adminGuilds;
    const hasAccess = allowed(adminGuilds);
    console.info('[admin-config] Refreshed Discord administrator permissions', {
      guildId: targetId, userId: userId || null,
      adminGuildCount: adminGuilds.length, hasAccess
    });
    req.session.save(err => {
      if (err) console.warn('[admin-config] Could not persist refreshed guild permissions:', err.message);
    });
    return hasAccess;
  } catch (err) {
    console.warn('[admin-config] Discord guild permission refresh failed', {
      guildId: targetId, userId: userId || null,
      status: err.response?.status || null, message: err.message
    });
    return false;
  }
}


/* Publish or refresh the member verification message for a server administrator. */
app.post('/api/verification/:guildId/post', async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: 'Not authenticated' });
  const guildId = String(req.params.guildId || '');
  if (!guildId || !(await hasFreshAdminGuildAccess(req, guildId))) {
    return res.status(403).json({ success: false, error: 'No administrator access to this server' });
  }
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: 'SPIDEY BOT is not connected to this server' });
  const config = loadConfig();
  const guildConfig = config.guilds?.[guildId];
  const verification = guildConfig?.verification;
  if (!verification?.enabled) return res.status(400).json({ success: false, error: 'Enable verification and save settings before publishing the message' });
  const channelId = String(verification.channelId || '');
  const verifiedRoleId = String(verification.verifiedRoleId || verification.roleId || '');
  if (!channelId || !verifiedRoleId) return res.status(400).json({ success: false, error: 'Choose a verification channel and verified role first' });
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
    return res.status(400).json({ success: false, error: 'The selected verification channel is missing or is not a text channel' });
  }
  const role = await guild.roles.fetch(verifiedRoleId).catch(() => null);
  if (!role || role.managed || role.id === guild.id) return res.status(400).json({ success: false, error: 'The selected verified role is unavailable or cannot be assigned' });
  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (!botMember || !channel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    return res.status(403).json({ success: false, error: 'I need View Channel, Send Messages and Embed Links permissions in the verification channel' });
  }
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || botMember.roles.highest.comparePositionTo(role) <= 0) {
    return res.status(403).json({ success: false, error: 'Give me Manage Roles and move my bot role above the verified role' });
  }
  const messageText = String(verification.message || 'Welcome! Please read the server rules, then click Verify below to unlock the rest of the server.').slice(0, 1800);
  const configuredButtonLabel = String(verification.buttonLabel || 'Verify').trim().slice(0, 80) || 'Verify';
  const buttonLabel = verification.method === 'dm_text' || verification.method === 'dm_image' ? 'Start verification in DM' : configuredButtonLabel;
  const embed = new EmbedBuilder()
    .setColor(0x6d3df5)
    .setTitle('Server Verification')
    .setDescription(messageText)
    .setFooter({ text: guild.name + ' · SPIDEY BOT' })
    .setTimestamp();
  const components = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('spidey_verify:' + guildId).setLabel(buttonLabel).setStyle(ButtonStyle.Success).setEmoji('✅')
  )];
  try {
    let posted = null;
    const previousMessageId = String(verification.messageId || '');
    if (previousMessageId) {
      const previousChannel = guild.channels.cache.get(String(verification.messageChannelId || channelId))
        || await guild.channels.fetch(String(verification.messageChannelId || channelId)).catch(() => null);
      if (previousChannel?.isTextBased?.()) {
        const previousMessage = await previousChannel.messages.fetch(previousMessageId).catch(() => null);
        if (previousMessage) {
          if (previousChannel.id === channel.id) {
            posted = await previousMessage.edit({ embeds: [embed], components });
          } else {
            await previousMessage.edit({ components: [] }).catch(() => {});
          }
        }
      }
    }
    if (!posted) posted = await channel.send({ embeds: [embed], components, allowedMentions: { parse: [] } });
    verification.messageId = posted.id;
    verification.messageChannelId = channel.id;
    guildConfig.verification = verification;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    return res.json({ success: true, channelId: channel.id, messageId: posted.id, updated: Boolean(previousMessageId && posted.id === previousMessageId) });
  } catch (error) {
    console.error('[VERIFICATION] Could not publish verification message:', error);
    return res.status(500).json({ success: false, error: 'Discord could not publish the verification message. Check the bot permissions and try again.' });
  }
});

// Full guild config blob (must be after named /api/config/* routes)
app.get("/api/config/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false });

  const guildId = req.params.guildId;
  const reserved = new Set(['tickets', 'giveaways', 'role-categories']);
  if (reserved.has(guildId)) {
    return res.status(400).json({ success: false, error: 'Use the dedicated config endpoint for this resource' });
  }

  const userGuilds = req.session.guilds || [];
  const hasAccess = userGuilds.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No access" });

  const config = loadConfig();
  res.json(config.guilds[guildId] || {});
});

const WELCOME_IMAGE_UPLOAD_ROOT = path.join(
  path.dirname(process.env.SPIDEYBOT_CONFIG_PATH || path.join(__dirname, 'config.json')),
  'welcome-image-uploads'
);
function welcomeImageUploadPath(guildId, fileId) {
  if (!/^[0-9]{5,25}$/.test(String(guildId || '')) || !/^[a-f0-9-]{36}$/i.test(String(fileId || ''))) return null;
  return path.join(WELCOME_IMAGE_UPLOAD_ROOT, String(guildId), String(fileId) + '.img');
}
function detectWelcomeImageMime(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}
async function authorizeWelcomeImageGuild(req, res, guildId) {
  if (!req.session?.authenticated) { res.status(401).json({ success: false, error: 'Not authenticated' }); return false; }
  const testingGuildAccess = isSpideyTestingHost(req) && Boolean(client.guilds.cache.get(String(guildId)));
  const sessionGuildAccess = await hasFreshAdminGuildAccess(req, guildId);
  if (!(testingGuildAccess || sessionGuildAccess)) { res.status(403).json({ success: false, error: 'Administrator access to this server is required.' }); return false; }
  if (subscriptionManager.getGuildPlanPolicy(guildId).tier !== 'pro') { res.status(403).json({ success: false, error: 'The Dynamic Image Builder requires Pro.' }); return false; }
  return true;
}
app.post('/api/welcome-image-builder/upload', async (req, res) => {
  const guildId = String(req.query.guildId || '');
  if (!await authorizeWelcomeImageGuild(req, res, guildId)) return;
  try {
    const dataUrl = String(req.body?.dataUrl || '');
    const match = dataUrl.match(new RegExp('^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$'));
    if (!match) return res.status(400).json({ success: false, error: 'Upload a valid PNG, JPG or WEBP image.' });
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 500 * 1024) return res.status(413).json({ success: false, error: 'Image uploads are limited to 500 KB.' });
    const mime = detectWelcomeImageMime(buffer);
    if (!mime || mime.split('/')[1] !== match[1]) return res.status(400).json({ success: false, error: 'Image content does not match its file type.' });
    await require('./services/welcome-image-renderer.cjs').validateImageBuffer(buffer);
    const fileId = crypto.randomUUID();
    const target = welcomeImageUploadPath(guildId, fileId);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buffer, { flag: 'wx', mode: 0o600 });
    return res.json({ success: true, fileId });
  } catch (error) {
    console.error('[WELCOME IMAGE] Upload failed:', error.message);
    return res.status(500).json({ success: false, error: 'Could not save the image. Please try again.' });
  }
});
app.get('/api/welcome-image-builder/uploads/:guildId/:fileId', async (req, res) => {
  const guildId = String(req.params.guildId || '');
  if (!await authorizeWelcomeImageGuild(req, res, guildId)) return;
  const target = welcomeImageUploadPath(guildId, req.params.fileId);
  if (!target) return res.status(400).end();
  try {
    const buffer = fs.readFileSync(target);
    const mime = detectWelcomeImageMime(buffer);
    if (!mime || buffer.length > 500 * 1024) return res.status(404).end();
    res.set('Content-Type', mime);
    res.set('Cache-Control', 'private, max-age=300');
    return res.send(buffer);
  } catch (_) {
    return res.status(404).end();
  }
});

adminConfigs.forEach(configName => {
  // GET endpoint to load config
  app.get(`/api/config/${configName}`, async (req, res) => {
    if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

    const guildId = req.query.guildId;
    if (!guildId) return res.json({});

    // Testing dashboard: allow only guilds the bot is actually connected to.
    // Production continues to require the guild in the authenticated OAuth session.
    const testingGuildAccess = isSpideyTestingHost(req)
      && Boolean(client.guilds.cache.get(String(guildId)));
    const sessionGuildAccess = await hasFreshAdminGuildAccess(req, guildId);
    if (!(testingGuildAccess || sessionGuildAccess)) {
      console.warn(`⚠️ Unauthorized config access attempt: ${req.session.user?.username} tried to access guild ${guildId}`);
      return res.status(403).json({ error: "You don't have admin permissions in this server" });
    }

    const config = loadConfig();
    const data = config.guilds[guildId]?.[configName] || {};
    res.json(data);
  });

  // POST endpoint to save config
  app.post(`/api/config/${configName}`, express.json(), async (req, res) => {
    if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

    const guildId = req.query.guildId;
    if (!guildId) return res.json({ success: false, error: "No guild found" });

    // Verify user has admin access to this guild
    // Testing-only bypass: trust only guilds the bot is currently connected to,
    // and only when the exact Railway testing hostname is used. Production keeps
    // the normal authenticated session guild membership check.
    const testingGuildAccess = isSpideyTestingHost(req)
      && Boolean(client.guilds.cache.get(String(guildId)));
    const sessionGuildAccess = await hasFreshAdminGuildAccess(req, guildId);
    const hasAccess = testingGuildAccess || sessionGuildAccess;
    if (!hasAccess) {
      console.warn(`⚠️ Unauthorized config save attempt: ${req.session.user?.username} tried to save config for guild ${guildId}`);
      return res.status(403).json({ error: "You don't have admin permissions in this server" });
    }

    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!config.guilds[guildId][configName]) config.guilds[guildId][configName] = {};
    const planForSave = subscriptionManager.getGuildPlanPolicy(guildId);
    const incoming = { ...(req.body || {}) };
    const existingPanelConfig = config.guilds[guildId][configName] || {};
    if (configName === 'invite-tracking') {
      for (const [key,value] of Object.entries(incoming)) {
        if (/milestone|reward/i.test(key) && Array.isArray(value) && value.length > planForSave.inviteMilestones) {
          return res.status(403).json({ success: false, error: 'This server can configure '+planForSave.inviteMilestones+' invite milestone rewards on the '+planForSave.tier.toUpperCase()+' plan.', upgradeRequired: true, limit: planForSave.inviteMilestones, currentTier: planForSave.tier });
        }
      }
    }
    if (configName === 'reminders' && !planForSave.reminderBehaviour) {
      for (const [key,value] of Object.entries(incoming)) {
        if (/behavio|repeat|recurr|scheduleMode/i.test(key)) incoming[key] = existingPanelConfig[key] ?? value;
      }
    }
    if (configName === 'birthdays' && !planForSave.birthdayCustomEvents) {
      for (const [key,value] of Object.entries(incoming)) {
        if (/custom.?events?/i.test(key)) incoming[key] = existingPanelConfig[key] ?? [];
      }
    }
    // The Advanced Welcome Designer is a Pro entitlement. Preserve any previously
    // saved Pro-only fields when a subscription expires or a lower-tier admin saves basics.
    if (configName === 'server-messages' && planForSave.tier !== 'pro') {
      // Banner image URLs are Pro-only; retain saved banners if the server downgrades.
      for (const key of ['welcomeImageTemplate','goodbyeImageTemplate']) {
        if (Object.prototype.hasOwnProperty.call(incoming, key)) {
          if (Object.prototype.hasOwnProperty.call(existingPanelConfig, key)) incoming[key] = existingPanelConfig[key];
          else delete incoming[key];
        }
      }
      for (const key of ['welcomeBanner','goodbyeBanner']) {
        if (Object.prototype.hasOwnProperty.call(incoming, key)) {
          if (Object.prototype.hasOwnProperty.call(existingPanelConfig, key)) incoming[key] = existingPanelConfig[key];
          else delete incoming[key];
        }
      }
      for (const key of ['welcomeEmbed','goodbyeEmbed']) {
        if (!incoming[key] || typeof incoming[key] !== 'object') continue;
        const previous = existingPanelConfig[key] && typeof existingPanelConfig[key] === 'object' ? existingPanelConfig[key] : {};
        const submitted = { ...incoming[key] };
        for (const advancedField of ['author','timestamp','fields']) {
          if (Object.prototype.hasOwnProperty.call(previous, advancedField)) submitted[advancedField] = previous[advancedField];
          else delete submitted[advancedField];
        }
        incoming[key] = submitted;
      }
    }
    Object.assign(config.guilds[guildId][configName], incoming);

    // Keep dashboard "server-messages" tab and runtime serverMessages in sync
    if (configName === 'server-messages') {
      if (!config.guilds[guildId].serverMessages) config.guilds[guildId].serverMessages = {};
      const body = req.body || {};
      const currentMessages = config.guilds[guildId].serverMessages;
      const legacyMessages = config.guilds[guildId]['server-messages'];
      Object.assign(currentMessages, {
        enableWelcome: body.welcomeEnabled ?? body.enableWelcome ?? currentMessages.enableWelcome,
        welcomeChannel: body.welcomeChannel !== undefined ? body.welcomeChannel : currentMessages.welcomeChannel,
        welcomeMessage: body.welcomeMessage !== undefined ? body.welcomeMessage : currentMessages.welcomeMessage,
        welcomeEmbed: body.welcomeEmbed !== undefined ? body.welcomeEmbed : currentMessages.welcomeEmbed,
        welcomeType: body.welcomeType !== undefined ? body.welcomeType : currentMessages.welcomeType,
        enableGoodbye: body.goodbyeEnabled ?? body.enableGoodbye ?? currentMessages.enableGoodbye,
        goodbyeChannel: body.goodbyeChannel !== undefined ? body.goodbyeChannel : currentMessages.goodbyeChannel,
        goodbyeMessage: body.goodbyeMessage !== undefined ? body.goodbyeMessage : currentMessages.goodbyeMessage,
        goodbyeEmbed: body.goodbyeEmbed !== undefined ? body.goodbyeEmbed : currentMessages.goodbyeEmbed,
        goodbyeType: body.goodbyeType !== undefined ? body.goodbyeType : currentMessages.goodbyeType,
        welcomeImageTemplate: planForSave.tier === 'pro' && body.welcomeImageTemplate !== undefined ? body.welcomeImageTemplate : currentMessages.welcomeImageTemplate,
        goodbyeImageTemplate: planForSave.tier === 'pro' && body.goodbyeImageTemplate !== undefined ? body.goodbyeImageTemplate : currentMessages.goodbyeImageTemplate
      });
      // Keep both persisted shapes canonical so an old alias cannot override a new toggle.
      if (body.welcomeEnabled !== undefined || body.enableWelcome !== undefined) {
        const enabled = body.welcomeEnabled ?? body.enableWelcome;
        currentMessages.enableWelcome = enabled;
        currentMessages.welcomeEnabled = enabled;
        legacyMessages.enableWelcome = enabled;
        legacyMessages.welcomeEnabled = enabled;
      }
      if (body.goodbyeEnabled !== undefined || body.enableGoodbye !== undefined) {
        const enabled = body.goodbyeEnabled ?? body.enableGoodbye;
        currentMessages.enableGoodbye = enabled;
        currentMessages.goodbyeEnabled = enabled;
        legacyMessages.enableGoodbye = enabled;
        legacyMessages.goodbyeEnabled = enabled;
      }
      if (body.welcomeChannel !== undefined) config.guilds[guildId].welcomeChannelId = body.welcomeChannel;
    }

    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ Config saved by ${req.session.user?.username}: ${configName} for guild ${guildId}`);
    res.json({ success: true, message: `${configName} saved successfully` });
  });
});

// ============== API: BOT CONFIG UPDATES ==============
app.post("/api/bot-config/prefix", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) {
    return res.status(403).json({ success: false, message: "You don't have admin permissions in this server" });
  }

  const { value } = req.body;
  if (!value || value.trim() === '') {
    return res.json({ success: false, message: "Prefix cannot be empty" });
  }

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    
    config.guilds[guildId].commandPrefix = value.trim();
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    console.log(`✅ Command prefix updated: ${value} (Guild: ${guildId})`);
    res.json({ success: true, message: "Command prefix updated successfully" });
  } catch (err) {
    console.error('❌ Error updating prefix:', err);
    res.json({ success: false, message: "Error updating prefix" });
  }
});

app.post("/api/bot-config/language", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) {
    return res.status(403).json({ success: false, message: "You don't have admin permissions in this server" });
  }

  const { value } = req.body;
  const validLanguages = ['English', 'Spanish', 'French', 'German', 'Portuguese'];
  
  if (!value || !validLanguages.includes(value)) {
    return res.json({ success: false, message: "Invalid language selection" });
  }

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    
    config.guilds[guildId].defaultLanguage = value;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    console.log(`✅ Default language updated: ${value} (Guild: ${guildId})`);
    res.json({ success: true, message: "Default language updated successfully" });
  } catch (err) {
    console.error('❌ Error updating language:', err);
    res.json({ success: false, message: "Error updating language" });
  }
});

app.post("/api/bot-config/roles", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) {
    return res.status(403).json({ success: false, message: "You don't have admin permissions in this server" });
  }

  const { adminRole, moderatorRole, membersRole, mutedRole } = req.body;

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    
    if (adminRole) config.guilds[guildId].adminRole = adminRole;
    if (moderatorRole) config.guilds[guildId].moderatorRole = moderatorRole;
    if (membersRole) config.guilds[guildId].membersRole = membersRole;
    if (mutedRole) config.guilds[guildId].mutedRole = mutedRole;
    
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    console.log(`✅ Roles updated (Guild: ${guildId})`, { adminRole, moderatorRole, membersRole, mutedRole });
    res.json({ success: true, message: "Roles updated successfully" });
  } catch (err) {
    console.error('❌ Error updating roles:', err);
    res.json({ success: false, message: "Error updating roles" });
  }
});

app.post("/api/bot-config/channels", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) {
    return res.status(403).json({ success: false, message: "You don't have admin permissions in this server" });
  }

  const { generalChannel, announcementsChannel, welcomeChannel } = req.body;

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    
    if (generalChannel) config.guilds[guildId].generalChannel = generalChannel;
    if (announcementsChannel) config.guilds[guildId].announcementsChannel = announcementsChannel;
    if (welcomeChannel) config.guilds[guildId].welcomeChannel = welcomeChannel;
    
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    console.log(`✅ Channels updated (Guild: ${guildId})`, { generalChannel, announcementsChannel, welcomeChannel });
    res.json({ success: true, message: "Channels updated successfully" });
  } catch (err) {
    console.error('❌ Error updating channels:', err);
    res.json({ success: false, message: "Error updating channels" });
  }
});

app.post("/api/bot-config/logging", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "You don't have admin permissions" });

  try {
    const { LoggingService } = require('./src/features/logging/logging.service.cjs');
    const service = new LoggingService();
    const config = service.setConfig(guildId, req.body);
    res.json(config);
  } catch (err) {
    console.error('❌ Error updating logging:', err);
    res.json({ success: false, message: "Error updating logging" });
  }
});

app.post("/api/bot-config/server-guard", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "You don't have admin permissions" });

  try {
    const { serverGuard, permissions, auditLog, backup } = req.body;
    
    if (serverGuard) {
      const { setServerGuardConfig } = require('./src/features/server-guard/server-guard.service.cjs');
      setServerGuardConfig(guildId, serverGuard);
    }
    if (permissions) {
      updateGuildConfig(guildId, { permissions });
    }
    if (auditLog) {
      updateGuildConfig(guildId, { auditLog });
    }
    if (backup) {
      updateGuildConfig(guildId, { backup });
    }
    
    console.log(`✅ All Server Guard settings updated (Guild: ${guildId})`);
    res.json({ success: true, message: "Server Guard updated successfully" });
  } catch (err) {
    console.error('❌ Error updating server guard:', err);
    res.json({ success: false, message: "Error updating server guard" });
  }
});

// ============== REACT ROLES API ENDPOINTS ==============
// Read live reaction-role settings and mappings for the selected server.
app.get("/api/subscription/policy", (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ success: false, error: "No guild found" });
  const testingGuildAccess = isSpideyTestingHost(req) && Boolean(client.guilds.cache.get(guildId));
  const hasAccess = req.session.guilds?.some(g => String(g.id) === guildId);
  if (!(testingGuildAccess || hasAccess)) return res.status(403).json({ success: false, error: "No access to this server" });
  const policy = subscriptionManager.getGuildPlanPolicy(guildId);
  const serialisable = Object.fromEntries(Object.entries(policy).map(([key,value]) => [key, value === Infinity ? null : value]));
  res.json({ success: true, policy: serialisable, entitlements: subscriptionManager.getGuildEntitlements(guildId) });
});

app.get("/api/bot-config/react-roles/settings", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.status(400).json({ success: false, error: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No admin permissions" });
  try {
    const service = require("./src/features/reaction-roles/reaction-roles.service.cjs");
    const config = service.getConfig(guildId);
    const policy = subscriptionManager.getGuildPlanPolicy(guildId);
    if (policy.tier === 'free') { config.dmConfirm = true; config.dmConfirmations = true; }
    res.json({ success: true, config, policy: Object.fromEntries(Object.entries(policy).map(([key,value]) => [key,value===Infinity?null:value])) });
  } catch (err) {
    res.status(500).json({ success: false, error: "Could not load reaction role settings" });
  }
});

// Save react role settings (allowMultiple, removeOnUnreact, dmConfirm)
app.post("/api/bot-config/react-roles/settings", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const service = require('./src/features/reaction-roles/reaction-roles.service.cjs');
    const body = req.body || {};
    const current = service.getConfig(guildId);
    const updated = { ...current };
    const policy = subscriptionManager.getGuildPlanPolicy(guildId);
    if (policy.tier === 'free' && (body.dmConfirm === false || body.dmConfirmations === false)) {
      return res.status(403).json({ success: false, error: "Turning off DM confirmations requires Premium or Pro for this server.", upgradeRequired: true, currentTier: policy.tier });
    }
    for (const key of ['allowMultiple', 'removeOnUnreact', 'enabled', 'language', 'updateNotifications', 'errorReporting']) {
      if (body[key] !== undefined) updated[key] = body[key];
    }
    if (body.notificationChannelId !== undefined) updated.notificationChannelId = body.notificationChannelId || null;
    if (typeof body.dmConfirm === 'boolean') {
      updated.dmConfirm = body.dmConfirm;
      updated.dmConfirmations = body.dmConfirm;
    }
    if (typeof body.dmConfirmations === 'boolean') updated.dmConfirmations = body.dmConfirmations;
    service.setConfig(guildId, updated);
    const saved = service.getConfig(guildId);
    if (typeof body.enabled === 'boolean' && saved.enabled !== body.enabled) {
      throw new Error('Reaction Roles enabled state did not persist');
    }
    console.log(`✅ React roles settings saved (Guild: ${guildId}; enabled: ${saved.enabled})`);
    res.json({ success: true, config: saved, message: "React roles settings saved" });
  } catch (err) {
    console.error('❌ Error saving react roles settings:', err);
    res.status(500).json({ success: false, error: err.message || "Error saving settings" });
  }
});

// Add a single reaction role entry (and bot adds the reaction to the message)
app.post("/api/bot-config/react-roles/add", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { channelId, messageId, emoji, roleId, requiredRoleIds } = req.body;
    if (!channelId || !messageId || !emoji || !roleId) return res.json({ success: false, error: "Missing fields" });
    
    // Parse requiredRoleIds from comma-separated string or array
    let requiredRoles = [];
    let requiredRoleNames = [];
    
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.json({ success: false, error: "Guild not found in bot cache" });
    
    if (requiredRoleIds) {
      const roleIdArray = typeof requiredRoleIds === 'string' 
        ? requiredRoleIds.split(',').filter(r => r.trim())
        : (Array.isArray(requiredRoleIds) ? requiredRoleIds.filter(r => r) : []);
      
      // Verify required roles exist and collect names
      for (const reqRoleId of roleIdArray) {
        const reqRole = guild.roles.cache.get(reqRoleId);
        if (!reqRole) {
          return res.json({ success: false, error: "Required role not found: " + reqRoleId });
        }
        requiredRoles.push(reqRoleId);
        requiredRoleNames.push(reqRole.name);
      }
    }
    if (!guild) return res.json({ success: false, error: "Guild not found in bot cache" });

    // Verify channel exists
    const channel = guild.channels.cache.get(channelId);
    if (!channel) return res.json({ success: false, error: "Channel not found" });

    // Verify message exists
    let message;
    try {
      message = await channel.messages.fetch(messageId);
    } catch (e) {
      return res.json({ success: false, error: "Could not find message with that ID in the selected channel" });
    }

    // Verify role exists
    const role = guild.roles.cache.get(roleId);
    if (!role) return res.json({ success: false, error: "Role not found" });
    
    // Enforce the shared per-server plan policy for dashboard-created reaction roles.
    const policy = subscriptionManager.getGuildPlanPolicy(guildId);
    const reactionRoleService = require('./src/features/reaction-roles/reaction-roles.service.cjs');
    const serviceEntries = reactionRoleService.getEntries(guildId);
    const sameMessageEntries = reactionRoleService.getEntriesForMessage(guildId, messageId);
    const alreadyMapped = serviceEntries.some(entry => String(entry.messageId) === String(messageId) && String(entry.emoji) === String(emoji));
    if (!alreadyMapped && serviceEntries.length >= policy.reactionRoles) return res.status(403).json({ success: false, error: "This server has reached its reaction-role mapping limit for the "+policy.tier.toUpperCase()+" plan.", upgradeRequired: true, currentTier: policy.tier });
    if (!alreadyMapped && sameMessageEntries.length >= policy.reactionsPerMessage) return res.status(403).json({ success: false, error: "This message has reached its reaction limit for the "+policy.tier.toUpperCase()+" plan.", upgradeRequired: true, currentTier: policy.tier });
    const limits = getTierLimits(guildId);
    const config = loadConfig();
    const guildConfig = config.guilds[guildId] || {};
    const roleCategories = guildConfig.roleCategories || {};
    let categoryRoleCount = 0;
    Object.values(roleCategories).forEach(cat => {
      if (cat.roles && Array.isArray(cat.roles)) categoryRoleCount += cat.roles.length;
    });
    const legacyEntryCount = Array.isArray(guildConfig.reactRoles?.entries) ? guildConfig.reactRoles.entries.length : 0;
    // Legacy config and the dedicated reaction-role service can represent the same entries;
    // use the larger count for those mirrors rather than counting them twice.
    const totalRoles = categoryRoleCount + Math.max(serviceEntries.length, legacyEntryCount);
    
    if (totalRoles >= limits.maxReactRoles) {
      return res.json({ 
        success: false, 
        error: "React role limit reached",
        upgradeRequired: true,
        currentLimit: limits.maxReactRoles,
        currentUsage: totalRoles,
        tier: getGuildTier(guildId)
      });
    }
    
    // Try to add the reaction and register it with the live reaction-role handler.
    try {
      await message.react(emoji);
      const reactionRoleService = require('./src/features/reaction-roles/reaction-roles.service.cjs');
      await reactionRoleService.addEntry(guildId, { channelId, messageId, emoji, roleId, description: role.name });
    } catch (e) {
      console.warn('Could not register reaction role:', e.message);
      return res.json({ success: false, error: e.message || "Could not add reaction. Check emoji and bot permissions." });
    }

    // Keep legacy dashboard config in sync for existing UI consumers.
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!config.guilds[guildId].reactRoles) config.guilds[guildId].reactRoles = { entries: [], allowMultiple: true, removeOnUnreact: true, dmConfirm: false };
    if (!Array.isArray(config.guilds[guildId].reactRoles.entries)) config.guilds[guildId].reactRoles.entries = [];

    // Check for duplicate
    const exists = config.guilds[guildId].reactRoles.entries.some(e => e.messageId === messageId && e.emoji === emoji);
    if (exists) return res.json({ success: false, error: "A reaction role with this emoji on this message already exists" });

    config.guilds[guildId].reactRoles.entries.push({
      channelId,
      channelName: channel.name,
      messageId,
      emoji,
      roleId,
      roleName: role.name,
      requiredRoleIds: requiredRoles,
      requiredRoleNames: requiredRoleNames,
      createdAt: new Date().toISOString()
    });

    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ React role added: ${emoji} → @${role.name} on message ${messageId}${requiredRoles.length ? ' (requires: ' + requiredRoleNames.join(', ') + ')' : ''} (Guild: ${guildId})`);
    addActivity(guildId, "🎭", "Admin", `added reaction role: ${emoji} → @${role.name}${requiredRoles.length ? ' (requires: ' + requiredRoleNames.join(', ') + ')' : ''}`);
    res.json({ success: true, message: "Reaction role added" });
  } catch (err) {
    console.error('❌ Error adding react role:', err);
    res.json({ success: false, message: "Error adding reaction role: " + err.message });
  }
});

// Remove a reaction role entry by index
app.post("/api/bot-config/react-roles/remove", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { index } = req.body;
    const config = loadConfig();
    const entries = config.guilds[guildId]?.reactRoles?.entries;
    if (!entries || index < 0 || index >= entries.length) return res.json({ success: false, message: "Invalid index" });

    const removed = entries.splice(index, 1)[0];
    const reactionRoleService = require('./src/features/reaction-roles/reaction-roles.service.cjs');
    reactionRoleService.removeEntry(guildId, removed.messageId, removed.emoji);

    // Try to remove the bot's reaction from the message
    try {
      const guild = client.guilds.cache.get(guildId);
      if (guild) {
        const channel = guild.channels.cache.get(removed.channelId);
        if (channel) {
          const message = await channel.messages.fetch(removed.messageId);
          if (message) {
            const reaction = message.reactions.cache.find(r => r.emoji.name === removed.emoji || r.emoji.toString() === removed.emoji);
            if (reaction) await reaction.users.remove(client.user.id).catch(() => {});
          }
        }
      }
    } catch (e) { console.warn('Could not remove bot reaction:', e.message); }

    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ React role removed: ${removed.emoji} → @${removed.roleName} (Guild: ${guildId})`);
    addActivity(guildId, "🎭", "Admin", `removed reaction role: ${removed.emoji} → @${removed.roleName}`);
    res.json({ success: true, message: "Reaction role removed" });
  } catch (err) {
    console.error('❌ Error removing react role:', err);
    res.json({ success: false, message: "Error removing reaction role" });
  }
});

// Post a new reaction role embed to a channel
app.post("/api/bot-config/react-roles/post", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { channelId, type = "embed", content, title, description, color, footer, image } = req.body;
    const policy = subscriptionManager.getGuildPlanPolicy(guildId);
    const canStyleEmbed = policy.embedStyling;
    if (!channelId) return res.json({ success: false, error: "Channel required" });
    if (type === "text" && !String(content || "").trim()) return res.json({ success: false, error: "Message text is required" });
    if (type !== "text" && !String(title || description || footer || image || "").trim()) return res.json({ success: false, error: "Add a title, description, footer or image to the embed" });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.json({ success: false, error: "Guild not found in bot cache" });

    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isTextBased?.() || !channel.send) return res.json({ success: false, error: "Select a text channel" });

    let payload;
    if (type === "text") {
      payload = { content: String(content).slice(0, 2000) };
    } else {
      const embed = new EmbedBuilder().setColor(canStyleEmbed && /^#?[0-9a-f]{6}$/i.test(String(color || "")) ? parseInt(String(color).replace("#", ""), 16) : 0x5865F2);
      if (title) embed.setTitle(String(title).slice(0, 256));
      if (description) embed.setDescription(String(description).slice(0, 4000));
      if (canStyleEmbed && footer) embed.setFooter({ text: String(footer).slice(0, 2048) });
      if (canStyleEmbed && image && /^https?:\/\//i.test(String(image))) embed.setImage(String(image));
      payload = { embeds: [embed] };
    }
    const msg = await channel.send(payload);
    console.log(`✅ React role message posted: ${msg.id} in #${channel.name} (Guild: ${guildId})`);
    addActivity(guildId, "📨", "Admin", `posted reaction role message in #${channel.name}`);
    res.json({ success: true, messageId: msg.id, message: "Message posted" });
  } catch (err) {
    console.error('❌ Error posting react role message:', err);
    res.json({ success: false, message: "Error posting message: " + err.message });
  }
});

// Verification message posting endpoint
app.post("/api/bot-config/verification/post", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  
  try {
    const { channelId, roleId, message } = req.body;
    if (!channelId) return res.json({ success: false, error: "Channel required" });
    if (!roleId) return res.json({ success: false, error: "Role required" });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.json({ success: false, error: "Guild not found in bot cache" });

    const channel = guild.channels.cache.get(channelId);
    if (!channel) return res.json({ success: false, error: "Channel not found" });

    const role = guild.roles.cache.get(roleId);
    if (!role) return res.json({ success: false, error: "Role not found" });

    // Create verification embed with button
    const embed = new EmbedBuilder()
      .setColor(0x00D4FF)
      .setTitle("🔐 Server Verification")
      .setDescription(message || "Welcome to the server! Click the button below to verify yourself and gain access.")
      .addFields(
        { name: "Role to receive", value: role.name, inline: true }
      )
      .setFooter({ text: 'SPIDEY BOT • Verification' })
      .setTimestamp();

    // Create button component
    const button = new ButtonBuilder()
      .setCustomId(`verify_${roleId}`)
      .setLabel("Verify")
      .setStyle(ButtonStyle.Success)
      .setEmoji("✅");

    const row = new ActionRowBuilder().addComponents(button);

    const msg = await channel.send({ embeds: [embed], components: [row] });
    
    // Save verification config
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    config.guilds[guildId].verification = { channelId, roleId, messageId: msg.id, message };
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    console.log(`✅ Verification message posted: ${msg.id} in #${channel.name} (Guild: ${guildId})`);
    addActivity(guildId, "🔐", "Admin", `posted verification message in #${channel.name}`);
    res.json({ success: true, messageId: msg.id, message: "Verification message posted" });
  } catch (err) {
    console.error('❌ Error posting verification message:', err);
    res.json({ success: false, message: "Error posting message: " + err.message });
  }
});

// Delete a role category from dashboard
app.post("/api/bot-config/role-category/delete", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { categoryName } = req.body;
    if (!categoryName) return res.json({ success: false, message: "Category name required" });
    const config = loadConfig();
    if (!config.guilds[guildId]) return res.json({ success: false, message: "Guild not found" });
    const categories = config.guilds[guildId].roleCategories || {};
    if (!categories[categoryName]) return res.json({ success: false, message: "Category not found" });
    delete categories[categoryName];
    config.guilds[guildId].roleCategories = categories;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ Category deleted from dashboard: ${categoryName} (Guild: ${guildId})`);
    addActivity(guildId, "🗑️", "Dashboard", `deleted category: ${categoryName}`);
    res.json({ success: true, message: "Category deleted" });
  } catch (err) {
    console.error('❌ Error deleting category:', err);
    res.json({ success: false, message: "Error deleting category" });
  }
});

// Setup category selector - posts embed with dropdown to a channel
app.post("/api/bot-config/setup-category", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, error: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, error: "No admin permissions" });
  try {
    const { categoryName, channelId } = req.body;
    if (!categoryName) return res.json({ success: false, error: "Category name required" });
    if (!channelId) return res.json({ success: false, error: "Channel required" });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.json({ success: false, error: "Guild not found in bot cache" });

    const channel = guild.channels.cache.get(channelId);
    if (!channel) return res.json({ success: false, error: "Channel not found" });

    const config = loadConfig();
    const categories = config.guilds[guildId]?.roleCategories || {};
    if (!categories[categoryName]) return res.json({ success: false, error: `Category "${categoryName}" doesn't exist` });

    const catData = Array.isArray(categories[categoryName]) ? { roles: categories[categoryName], banner: null } : categories[categoryName];
    if (!catData.roles || catData.roles.length === 0) return res.json({ success: false, error: "Category has no roles. Add roles first!" });

    const roleOptions = catData.roles.map(r => ({ label: `✨ ${r.name}`, value: r.id }));
    const colorMap = { gaming: 0xFF6B6B, streaming: 0x4ECDC4, platform: 0x45B7D1, community: 0x96CEB4, events: 0xFFBD39 };
    const embedColor = colorMap[categoryName.toLowerCase()] || 0x5865F2;

    const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
    const embed = new EmbedBuilder()
      .setColor(embedColor)
      .setTitle(`🎯 ${categoryName.toUpperCase()} ROLES`)
      .setDescription(`✨ Click below to select your ${categoryName.toLowerCase()} roles!\n\n*Choose multiple roles to add yourself to communities*`)
      .setFooter({ text: "SPIDEY BOT • Select roles to join communities" });

    if (catData.banner) embed.setImage(catData.banner);

    const selectMenu = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_${categoryName}`)
        .setPlaceholder(`🔍 Select ${categoryName.toLowerCase()} roles...`)
        .setMinValues(1)
        .setMaxValues(roleOptions.length)
        .addOptions(roleOptions)
    );

    await channel.send({ embeds: [embed], components: [selectMenu] });
    addActivity(guildId, "📂", "Dashboard", `posted category selector: ${categoryName} → #${channel.name}`);
    console.log(`✅ Category selector posted from dashboard: ${categoryName} → #${channel.name} (Guild: ${guildId})`);
    res.json({ success: true, message: `Category selector posted to #${channel.name}` });
  } catch (err) {
    console.error('❌ Error posting category selector:', err);
    res.json({ success: false, error: "Error posting: " + err.message });
  }
});

// Add a typed role (game / watchparty / platform) from dashboard
app.post("/api/bot-config/typed-role/add", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { type, roles, roleId, roleName } = req.body;
    const configKeyMap = { game: 'gameRoles', watchparty: 'watchPartyRoles', platform: 'platformRoles' };
    const configKey = configKeyMap[type];
    if (!configKey) return res.json({ success: false, error: "Invalid role type" });

    // Support both single role (legacy) and bulk roles array
    const toAdd = Array.isArray(roles) ? roles : (roleId && roleName ? [{ roleId, roleName }] : []);
    if (!toAdd.length) return res.json({ success: false, error: "No roles provided" });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.json({ success: false, error: "Guild not in bot cache" });

    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (!Array.isArray(config.guilds[guildId][configKey])) config.guilds[guildId][configKey] = [];

    let added = 0;
    const skipped = [];
    const typeNames = { game: 'gaming', watchparty: 'watch party', platform: 'platform' };

    for (const { roleId: rId, roleName: rName } of toAdd) {
      if (!rId || !rName) continue;
      const role = guild.roles.cache.get(rId);
      if (!role) { skipped.push(rName + ' (not found)'); continue; }
      if (config.guilds[guildId][configKey].some(r => (r.id || r) === rId)) { skipped.push(rName + ' (duplicate)'); continue; }
      config.guilds[guildId][configKey].push({ name: rName.replace(/@/g, ''), id: rId });
      added++;
    }

    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    console.log(`✅ Added ${added} ${typeNames[type]} role(s) (Guild: ${guildId})`);
    if (added > 0) addActivity(guildId, "➕", "Dashboard", `added ${added} ${typeNames[type]} role(s)`);
    const msg = added > 0 ? `Added ${added} role(s)` : 'No new roles added';
    res.json({ success: true, added, skipped, message: msg });
  } catch (err) {
    console.error('❌ Error adding typed role:', err);
    res.json({ success: false, message: "Error adding role" });
  }
});

// Remove a typed role (game / watchparty / platform) from dashboard
app.post("/api/bot-config/typed-role/remove", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "No admin permissions" });
  try {
    const { type, index } = req.body;
    const configKeyMap = { game: 'gameRoles', watchparty: 'watchPartyRoles', platform: 'platformRoles' };
    const configKey = configKeyMap[type];
    if (!configKey) return res.json({ success: false, message: "Invalid role type" });

    const config = loadConfig();
    const roles = config.guilds[guildId]?.[configKey];
    if (!roles || index < 0 || index >= roles.length) return res.json({ success: false, message: "Invalid index" });

    const removed = roles.splice(index, 1)[0];
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    const typeNames = { game: 'gaming', watchparty: 'watch party', platform: 'platform' };
    console.log(`✅ Removed ${typeNames[type]} role: ${removed.name || removed} (Guild: ${guildId})`);
    addActivity(guildId, "🗑️", "Dashboard", `removed ${typeNames[type]} role: ${removed.name || removed}`);
    res.json({ success: true, message: "Role removed" });
  } catch (err) {
    console.error('❌ Error removing typed role:', err);
    res.json({ success: false, message: "Error removing role" });
  }
});

app.post("/api/bot-config/anti-spam", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "You don't have admin permissions" });

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    const { enabled, messagesPerLimit, action } = req.body;
    config.guilds[guildId].antiSpam = { enabled, messagesPerLimit, action };
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true, message: "Anti-spam updated successfully" });
  } catch (err) {
    console.error('❌ Error updating anti-spam:', err);
    res.json({ success: false, message: "Error updating anti-spam" });
  }
});

app.post("/api/bot-config/raid", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "You don't have admin permissions" });

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    const { enabled, usersPerLimit, banRaidUsers } = req.body;
    config.guilds[guildId].raidProtection = { enabled, usersPerLimit, banRaidUsers };
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true, message: "Raid protection updated successfully" });
  } catch (err) {
    console.error('❌ Error updating raid protection:', err);
    res.json({ success: false, message: "Error updating raid protection" });
  }
});

app.post("/api/bot-config/permissions", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.query.guildId;
  if (!guildId) return res.json({ success: false, message: "No guild found" });
  const hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));
  if (!hasAccess) return res.status(403).json({ success: false, message: "You don't have admin permissions" });

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    const { membersOnly, adminsBypass, allowDM, confirmDangerous } = req.body;
    config.guilds[guildId].permissions = { membersOnly, adminsBypass, allowDM, confirmDangerous };
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true, message: "Permissions updated successfully" });
  } catch (err) {
    console.error('❌ Error updating permissions:', err);
    res.json({ success: false, message: "Error updating permissions" });
  }
});

app.post("/api/bot-config/messages", express.json(), (req, res) => {
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ success: false, error: "No guild found" });

  // The no-OAuth testing dashboard is permitted only when explicitly enabled on
  // the isolated test deployment. Never enable this bypass in production.
  const testDashboardAccess =
    process.env.RAILWAY_ENVIRONMENT_NAME === "testing" &&
    process.env.SPIDEY_TESTING_NO_AUTH === "true" &&
    client.guilds.cache.has(guildId);

  if (!testDashboardAccess && !req.session?.authenticated) {
    return res.status(401).json({ success: false, error: "Not authenticated" });
  }

  const sessionHasGuild = req.session?.guilds?.some(g => String(g.id) === guildId);
  if (!testDashboardAccess && !sessionHasGuild) {
    return res.status(403).json({ success: false, error: "You don't have admin permissions" });
  }

  try {
    const config = loadConfig();
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    const { enableWelcome, welcomeMessage, enableGoodbye, goodbyeMessage } = req.body;
    config.guilds[guildId].serverMessages = { enableWelcome, welcomeMessage, enableGoodbye, goodbyeMessage };
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    res.json({ success: true, message: "Server messages updated successfully" });
  } catch (err) {
    console.error('❌ Error updating messages:', err);
    res.json({ success: false, message: "Error updating messages" });
  }
});

// ============== API: POST CATEGORY TO DISCORD CHANNEL ==============
app.post("/api/post-category", express.json(), async (req, res) => {
  try {
    if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });

    const guildId = req.query.guildId;
    const { categoryName, channelId } = req.body;

    console.log('🔵 POST /api/post-category:', { categoryName, channelId, guildId });

    if (!guildId || !categoryName || !channelId) {
      return res.status(400).json({ success: false, error: "Missing required fields" });
    }

    const config = loadConfig();
    const category = config.guilds[guildId]?.roleCategories?.[categoryName];

    if (!category) {
      return res.status(404).json({ success: false, error: "Category not found" });
    }

    // Get Discord guild and channel
    const guild = client.guilds.cache.get(guildId);
    if (!guild) {
      return res.status(400).json({ success: false, error: "Guild not found" });
    }

    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isSendable?.()) {
      return res.status(400).json({ success: false, error: "Channel not found or not sendable" });
    }

    // Create embed with role selection buttons
    const embed = new EmbedBuilder()
      .setColor("#00d4ff")
      .setTitle(`${categoryName}`)
      .setDescription(category.message || "Select roles below:")
      .setFooter({ text: "React with the button below to claim a role" });

    const buttons = new ActionRowBuilder();
    category.roles.forEach((role, index) => {
      const cleanRole = role.replace('@', '');
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`role_${categoryName}_${index}`)
          .setLabel(cleanRole)
          .setStyle(ButtonStyle.Primary)
      );
    });

    // Send message with buttons
    const message = await channel.send({
      embeds: [embed],
      components: buttons.components.length > 0 ? [buttons] : []
    });

    console.log(`✅ Category posted to channel ${channelId}: ${message.id}`);
    res.json({ success: true, messageId: message.id, categoryName });
  } catch (err) {
    console.error('❌ Error posting category:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// (Duplicate /api/config/:guildId POST removed — handled above)

// ============== REAL-TIME DASHBOARD API ==============
app.get("/api/dashboard/stats", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  const targetGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  
  if (!targetGuild) return res.json({ status: "offline", members: 0, commands: 66, activity: 0, prefix: "/" });

  const config = getGuildConfig(targetGuild.id);
  const activities = config.activities || [];
  
  res.json({
    status: "online",
    members: targetGuild.memberCount,
    commands: 66,
    activity: activities.length,
    prefix: config.prefix || "/"
  });
});

app.get("/api/dashboard/analytics", (req, res) => {
  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ growth: [], topCommands: [] });

  const config = getGuildConfig(firstGuild.id);
  const levels = config.levels || {};
  const economy = config.economy || {};

  const activeUsers = Object.keys(levels).filter(k => !k.includes("_")).length;
  const retention = {
    veryActive: Math.floor(activeUsers * 0.45),
    active: Math.floor(activeUsers * 0.35),
    inactive: Math.floor(activeUsers * 0.20)
  };

  res.json({
    avgOnline: firstGuild.memberCount,
    dailyMessages: Math.floor(Math.random() * 5000) + 5000,
    avgSession: "2h 45m",
    newMembers: Math.floor(Math.random() * 150) + 100,
    retention: retention,
    growth: [30, 40, 50, 65, 75, 85, 95, 100],
    topCommands: [
      { name: "play", uses: 234 },
      { name: "say", uses: 156 },
      { name: "info", uses: 98 },
      { name: "invite", uses: 87 }
    ]
  });
});

app.get("/api/dashboard/members", (req, res) => {
  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ members: [] });

  const config = getGuildConfig(firstGuild.id);
  const levels = config.levels || {};

  const memberXP = Object.keys(levels)
    .filter(k => !k.includes("_"))
    .map(userId => {
      const xp = levels[userId] || 0;
      const level = Math.floor(xp / 500) + 1;
      return { userId, xp, level };
    })
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 5);

  const members = memberXP.map((m, i) => ({
    rank: i + 1,
    userId: m.userId,
    level: m.level,
    xp: m.xp
  }));

  res.json({ members });
});

// Combined Leaderboard - ALL members with XP
app.get("/api/dashboard/combined-leaderboard", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  
  const guildId = req.query.guildId;
  const guild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  if (!guild) return res.json({ members: [] });

  const config = loadConfig();
  const guildConfig = config.guilds[guild.id] || {};
  const levels = guildConfig.levels || {};
  
   // Get all members from guild
   const xpLevelConfig = guildConfig['xp-levels'] || {};
   const xpPerLevel = xpLevelConfig.xpPerLevel || guildConfig.xpSettings?.perLevel || 500;
   const membersList = [];
   guild.members.cache.forEach(member => {
     if (member.user.bot) return; // Skip bots
     
     const userId = member.id;
     const xp = levels[userId + "_xp"] || 0;
     const level = Math.floor(xp / xpPerLevel);
     
     membersList.push({
       userId,
       username: member.user.username,
       displayName: member.displayName,
       avatar: member.user.displayAvatarURL(),
       xp,
       level,
       isAdmin: member.permissions.has(PermissionFlagsBits.Administrator)
     });
   });
  
  // Sort by XP descending
  membersList.sort((a, b) => b.xp - a.xp);
  
  res.json({ members: membersList });
});

// Admin: Set user XP
app.post("/api/admin/set-xp", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  
  const { guildId, userId, newXp } = req.body;
  if (!guildId || !userId || newXp === undefined) {
    return res.status(400).json({ success: false, error: "Missing required fields" });
  }
  
  // Verify user is admin in the guild
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: "Guild not found" });
  
  try {
    const member = await guild.members.fetch(req.session.user.id);
    if (!member.permissions.has(PermissionFlagsBits.Administrator)) {
      return res.status(403).json({ success: false, error: "Admin access required" });
    }
  } catch(e) {
    return res.status(403).json({ success: false, error: "Failed to verify permissions" });
  }
  
  try {
     const config = loadConfig();
     const guild = client.guilds.cache.get(guildId);
     if (!guild) return res.status(404).json({ success: false, error: "Guild not found" });
     const guildConfig = config.guilds[guildId];
     if (!guildConfig) return res.status(404).json({ success: false, error: "Guild not found" });
     
     const levels = guildConfig.levels || {};
     const xpLevelConfig = guildConfig['xp-levels'] || {};
     const xpPerLevel = xpLevelConfig.xpPerLevel || guildConfig.xpSettings?.perLevel || 500;
     const oldXp = levels[userId + "_xp"] || 0;
     const newLevel = Math.floor(newXp / xpPerLevel);
     
    
    // Update XP
    levels[userId + "_xp"] = newXp;
    guildConfig.levels = levels;
    
    // Log the change
    const adminName = req.session.user?.username || 'Unknown';
    console.log(`[XP OVERRIDE] Guild: ${guild.name} (${guildId}), User: ${userId}, Old XP: ${oldXp}, New XP: ${newXp}, By: ${adminName}`);
    
    // Also log to a file for audit
    const logEntry = `[${new Date().toISOString()}] Guild: ${guild.name} (${guildId}), Admin: ${adminName}, Target: ${userId}, Old XP: ${oldXp}, New XP: ${newXp}\n`;
    try { fs.appendFileSync('xp_overrides.log', logEntry); } catch(e) {}
    
    // Save config
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2));
    
    res.json({ success: true, xp: newXp, level: newLevel, oldXp });
  } catch (e) {
    console.error('XP override error:', e);
    res.status(500).json({ success: false, error: "Server error" });
  }
});

app.get("/api/dashboard/activity", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.query.guildId;
  console.log('📥 /api/dashboard/activity request, guildId:', guildId);
  const firstGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  if (!firstGuild) {
    console.log('⚠️ No guild found for activity API');
    return res.json({ activities: [] });
  }

  const config = loadConfig();
  const activities = config.guilds[firstGuild.id]?.activities || [];
  console.log(`📤 Returning ${activities.length} activities for guild ${firstGuild.id}`);

  res.json({ activities });
});

app.get("/api/dashboard/growth", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ growth: [] });

  const growth = [150, 185, 245, 310, 385, 480, 620, 785, 950, 1120, 1350, 1620, 1890, 2150];

  res.json({ 
    growth,
    labels: ["Week 1", "Week 2", "Week 3", "Week 4", "Week 5", "Week 6", "Week 7", "Week 8", "Week 9", "Week 10", "Week 11", "Week 12", "Week 13", "Week 14"]
  });
});

app.get("/api/dashboard/active-members", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ active: [] });

  const config = getGuildConfig(firstGuild.id);
  const levels = config.levels || {};
  const userIds = Object.keys(levels).filter(k => !k.includes("_"));

  const activeCount = Math.floor(userIds.length * 0.65);
  const active = [
    Math.floor(activeCount * 0.45),
    Math.floor(activeCount * 0.52),
    Math.floor(activeCount * 0.48),
    Math.floor(activeCount * 0.61),
    Math.floor(activeCount * 0.58),
    Math.floor(activeCount * 0.72),
    Math.floor(activeCount * 0.68)
  ];

  res.json({ 
    active,
    labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  });
});


function twitchRedirectUri() {
  return String(process.env.TWITCH_REDIRECT_URI || "https://spidey-bot.com/auth/twitch/callback").trim();
}
app.get("/auth/twitch/connect", (req, res) => {
  if (!req.session?.authenticated) return res.redirect("/login");
  const guildId = String(req.query.guildId || ""), profileId = String(req.query.profileId || "");
  if (!guildId || !profileId || !(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).send("You do not have administrator access to this server.");
  const profile = socialStatistics.getProfile(guildId, profileId);
  if (!profile || profile.platform !== "twitch" || profile.metric !== "followers") return res.status(404).send("Twitch follower counter not found.");
  if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) return res.status(503).send("Twitch API credentials are missing from Railway Variables.");
  const state = crypto.randomBytes(32).toString("hex");
  req.session.twitchOAuthState = { state, guildId, profileId, expiresAt: Date.now() + 10 * 60 * 1000 };
  const params = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, redirect_uri: twitchRedirectUri(), response_type: "code", scope: "moderator:read:followers", state });
  return res.redirect("https://id.twitch.tv/oauth2/authorize?" + params.toString());
});
app.get("/auth/twitch/callback", async (req, res) => {
  const pending = req.session?.twitchOAuthState;
  delete req.session.twitchOAuthState;
  if (req.query.error) return res.status(400).send("Twitch authorisation was cancelled or denied. Return to Social Statistics and try Connect Twitch again.");
  if (!req.query.code || !req.query.state || !pending || pending.state !== String(req.query.state) || pending.expiresAt < Date.now()) return res.status(400).send("Twitch authorisation expired or failed state validation. Start Connect Twitch again.");
  try {
    const tokenResponse = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, code: String(req.query.code), grant_type: "authorization_code", redirect_uri: twitchRedirectUri() }),
      signal: AbortSignal.timeout(15000)
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenData.access_token || !tokenData.refresh_token) throw new Error(tokenData.message || tokenData.error_description || "Twitch token exchange failed.");
    const headers = { "Client-Id": process.env.TWITCH_CLIENT_ID, Authorization: "Bearer " + tokenData.access_token };
    const identityResponse = await fetch("https://api.twitch.tv/helix/users", { headers, signal: AbortSignal.timeout(12000) });
    const identityData = await identityResponse.json().catch(() => ({}));
    const identity = identityData.data?.[0];
    if (!identityResponse.ok || !identity) throw new Error("Twitch could not identify the account that authorised access.");
    const profile = socialStatistics.getProfile(pending.guildId, pending.profileId);
    if (!profile || profile.platform !== "twitch") throw new Error("The Twitch counter no longer exists.");
    const appTokenResponse = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(12000)
    });
    const appTokenData = await appTokenResponse.json().catch(() => ({}));
    if (!appTokenResponse.ok || !appTokenData.access_token) throw new Error("Could not look up the target Twitch channel.");
    const targetResponse = await fetch("https://api.twitch.tv/helix/users?login=" + encodeURIComponent(profile.handle), {
      headers: { "Client-Id": process.env.TWITCH_CLIENT_ID, Authorization: "Bearer " + appTokenData.access_token },
      signal: AbortSignal.timeout(12000)
    });
    const targetData = await targetResponse.json().catch(() => ({}));
    const broadcaster = targetData.data?.[0];
    if (!targetResponse.ok || !broadcaster) throw new Error("The Twitch channel @" + profile.handle + " could not be found.");
    const checkResponse = await fetch("https://api.twitch.tv/helix/channels/followers?broadcaster_id=" + encodeURIComponent(broadcaster.id) + "&first=1", { headers, signal: AbortSignal.timeout(12000) });
    const checkData = await checkResponse.json().catch(() => ({}));
    if (!checkResponse.ok || typeof checkData.total !== "number") throw new Error("This Twitch account is not authorised to read @" + profile.handle + "'s followers. Sign in as that broadcaster or one of their moderators, and approve moderator:read:followers.");
    socialStatistics.saveTwitchAuth(pending.guildId, pending.profileId, {
      accessToken: tokenData.access_token, refreshToken: tokenData.refresh_token,
      expiresAt: Date.now() + Number(tokenData.expires_in || 0) * 1000,
      authorisedUserId: identity.id, authorisedLogin: identity.login,
      broadcasterId: broadcaster.id, broadcasterLogin: broadcaster.login
    });
    await socialStatistics.refreshProfile(pending.guildId,pending.profileId,client);
    const destination = "/?guildId=" + encodeURIComponent(pending.guildId);
    return res.send("<!doctype html><html><head><meta charset=\"utf-8\"><title>Twitch connected</title><style>body{background:#100d19;color:#fff;font:16px Arial;display:grid;place-items:center;min-height:100vh;margin:0}.box{max-width:520px;padding:32px;border:1px solid #51416f;border-radius:16px;background:#1b1726}a{color:#b99aff}</style></head><body><main class=\"box\"><h1>Twitch connected</h1><p>@" + String(profile.handle).replace(/[&<>"]/g, "") + " follower access was authorised successfully.</p><p><a href=\"" + destination + "\">Return to SpideyBot dashboard</a></p></main></body></html>");
  } catch (error) {
    console.error("[twitch-oauth] callback failed:", error.message);
    return res.status(400).send("Twitch could not authorise this counter: " + String(error.message || "Unknown error").replace(/[&<>"]/g, "") + " Return to Social Statistics and try again.");
  }
});

app.get("/api/dashboard/social-statistics", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  const guild=client.guilds.cache.get(guildId);
  const rawProfiles=socialStatistics.list(guildId);
  if(rawProfiles.some(profile=>profile.channelId)) {
    try {
      await statisticsCategory.ensure(guild);
      for(const profile of rawProfiles) {
        const channel=profile.channelId?guild.channels.cache.get(profile.channelId)||await guild.channels.fetch(profile.channelId).catch(()=>null):null;
        if(channel) await statisticsCategory.syncChannel(guild,channel);
      }
    } catch(error) {
      return res.status(403).json({error:error.message||"Could not prepare the Statistics category. Check SPIDEY BOT's Manage Channels and Manage Roles permissions."});
    }
  }
  const gc=getGuildConfig(guildId),raw=String(gc.tier||"free").toLowerCase(),tier=raw!=="free"&&gc.tierEndDate&&Number(gc.tierEndDate)<=Date.now()?"free":(["premium","pro"].includes(raw)?raw:"free"),profiles=socialStatistics.list(guildId).map(profile=>({...profile,channelName:guild?.channels.cache.get(profile.channelId)?.name||null}));
  return res.json({profiles,platforms:socialStatistics.PLATFORMS.map(id=>({id,name:socialStatistics.PLATFORM_LABELS[id]})),metricOptions:socialStatistics.METRIC_OPTIONS,tier,limit:socialStatistics.getCounterLimit(tier),used:profiles.length,statisticsAccess:guild?statisticsCategory.describe(guild):null});
});

app.post("/api/dashboard/social-statistics", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.body?.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  try {
    const action = String(req.body?.action || "");
    if (action === "add") {
      const gc=getGuildConfig(guildId),raw=String(gc.tier||"free").toLowerCase(),tier=raw!=="free"&&gc.tierEndDate&&Number(gc.tierEndDate)<=Date.now()?"free":(["premium","pro"].includes(raw)?raw:"free");
      const guild=client.guilds.cache.get(guildId);
      if(!guild) return res.status(404).json({error:"SPIDEY BOT is not connected to this server."});
      const botMember=guild.members.me || await guild.members.fetchMe().catch(()=>null);
      if(!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) return res.status(403).json({error:"SPIDEY BOT needs Manage Channels permission to create and update social counter channels."});
      const profile=socialStatistics.add(guildId,req.body?.platform,req.body?.handle,req.body?.metric,req.body?.label,tier);
      let channel=null;
      try {
        const checked=await socialStatistics.refreshProfile(guildId,profile.id);
        if(checked.status!=="connected") throw new Error(checked.error||"The platform did not return this statistic.");
        const metricValue=checked.metrics?.[checked.metric];
        const awaitingTwitchAuthorisation=checked.platform==="twitch"&&checked.metric==="followers"&&metricValue==null;
        if(metricValue==null&&!awaitingTwitchAuthorisation) throw new Error(checked.metrics?.followersUnavailable||"The platform did not return the selected statistic.");
        if(!awaitingTwitchAuthorisation) {
          const displayValue=typeof metricValue==="boolean"?(metricValue?"LIVE":"OFFLINE"):typeof metricValue==="number"?metricValue.toLocaleString("en-US"):String(metricValue);
          const { category } = await statisticsCategory.ensure(guild);
          channel=await guild.channels.create({name:(checked.label+": "+displayValue).slice(0,100),type:ChannelType.GuildVoice,parent:category.id,reason:"SPIDEY BOT social platform statistics counter"});
          await statisticsCategory.syncChannel(guild,channel);
          socialStatistics.setChannelId(guildId,profile.id,channel.id);
        }
        const saved=socialStatistics.list(guildId).find(item=>item.id===profile.id);
        return res.status(201).json({success:true,profile:{...saved,channelName:channel?.name||null},profiles:socialStatistics.list(guildId).map(item=>({...item,channelName:guild.channels.cache.get(item.channelId)?.name||null}))});
      } catch(error) {
        if(channel) await channel.delete("Cleanup after failed social counter setup").catch(()=>{});
        socialStatistics.remove(guildId,profile.id);
        throw error;
      }
    }
    if (action === "remove") {
      const profile=socialStatistics.getProfile(guildId,String(req.body?.profileId||""));
      if (!profile || !socialStatistics.remove(guildId,profile.id)) return res.status(404).json({ error: "Social profile not found" });
      if(profile.channelId) {
        const channel=await client.guilds.cache.get(guildId)?.channels.fetch(profile.channelId).catch(()=>null);
        if(channel) await channel.delete("Social platform statistics counter removed").catch(error=>console.warn("[social-statistics] Could not delete counter channel:",error.message));
      }
      const guild=client.guilds.cache.get(guildId);
      return res.json({ success: true, profiles: socialStatistics.list(guildId).map(item=>({...item,channelName:guild?.channels.cache.get(item.channelId)?.name||null})) });
    }
    if (action === "refresh") {
      const profiles = await socialStatistics.refresh(guildId,client);
      return res.json({ success: true, profiles: profiles.map(profile=>({...profile,channelName:client.guilds.cache.get(guildId)?.channels.cache.get(profile.channelId)?.name||null})) });
    }
    return res.status(400).json({ error: "Choose add, remove, or refresh." });
  } catch (error) {
    return res.status(400).json({ error: error.message || "Could not update social statistics." });
  }
});

app.get("/api/dashboard/statistics-category", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  const hasCounters = serverStatChannels.list(guildId).length > 0 || socialStatistics.list(guildId).some(profile => profile.channelId);
  if (hasCounters) await statisticsCategory.ensure(guild);
  return res.json({ success: true, configured: hasCounters, ...statisticsCategory.describe(guild) });
});
app.post("/api/dashboard/statistics-category", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.body?.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  try {
    await statisticsCategory.configure(guild, req.body?.roleId);
    return res.json({ success: true, ...statisticsCategory.describe(guild) });
  } catch (error) {
    return res.status(400).json({ error: error.message || "Could not update Statistics access." });
  }
});

app.get("/api/dashboard/statistics", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.query.guildId;
  const targetGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  
  if (!targetGuild) return res.json({ memberCount: 0, activeMembers: 0, verifiedMembers: 0, botCount: 0 });

  const config = getGuildConfig(targetGuild.id);
  const levels = config.levels || {};
  const userIds = Object.keys(levels).filter(k => !k.includes("_"));

  const memberCount = targetGuild.memberCount;
  const activeMembers = Math.max(userIds.length, Math.floor(memberCount * 0.1));
  const verifiedMembers = Math.floor(memberCount * 0.85);
  const botCount = targetGuild.members.cache.filter(m => m.user.bot).size || Math.floor(memberCount * 0.05);

  res.json({
    memberCount,
    activeMembers,
    verifiedMembers,
    botCount
  });
});

app.get("/api/dashboard/log-statistics", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.query.guildId;
  const targetGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  
  if (!targetGuild) return res.json({ totalLogs: 0, modActions: 0, membersJoined: 0, levelUps: 0 });

  const config = loadConfig();
  const activities = config.guilds[targetGuild.id]?.activities || [];
  
  const totalLogs = activities.length;
  const modActions = activities.filter(a => ['🛡️', '🔨', '🚫', '✂️', '⛔'].includes(a.icon)).length;
  const membersJoined = activities.filter(a => a.action?.includes('joined')).length;
  const levelUps = activities.filter(a => a.action?.includes('leveled up')).length;

  res.json({
    totalLogs,
    modActions,
    membersJoined,
    levelUps
  });
});

app.get("/api/dashboard/top-members", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ members: [] });

  const config = getGuildConfig(firstGuild.id);
  const levels = config.levels || {};
  const xpLevelConfig = config['xp-levels'] || {};
  const xpPerLevel = xpLevelConfig.xpPerLevel || config.xpSettings?.perLevel || 500;

  const memberXP = Object.keys(levels)
    .filter(k => !k.includes("_"))
    .map(userId => {
      const xp = levels[userId] || 0;
      const level = Math.floor(xp / xpPerLevel);
      return { userId, xp, level };
    })
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 10);

  const members = memberXP.map((m, i) => ({
    rank: i + 1,
    userId: m.userId,
    level: m.level,
    xp: m.xp,
    username: `User#${m.userId.slice(0, 4)}`
  }));

  res.json({ members });
});

// ============== CREATOR ONLY APIS ==============

// Get all servers the bot is in (filtered to only admin-accessible servers)
app.get("/api/creator/servers", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const ADMIN_PERMISSION = BigInt(8);

  try {
    // Always fetch fresh guild list from Discord using stored access token
    let userGuilds = req.session.guilds || [];

    if (req.session.accessToken) {
      try {
        const guildsRes = await axios.get("https://discord.com/api/users/@me/guilds", {
          headers: { Authorization: `Bearer ${req.session.accessToken}` }
        });
        // Filter to admin-only guilds and update session
        userGuilds = guildsRes.data.filter(guild => {
          const permissions = BigInt(guild.permissions || 0);
          return (permissions & ADMIN_PERMISSION) === ADMIN_PERMISSION;
        });
        req.session.guilds = userGuilds;
        console.log(`📡 Refreshed guild list from Discord: ${userGuilds.length} admin guilds`);
      } catch (discordErr) {
        console.warn(`⚠️ Could not refresh guilds from Discord (token may be expired), using cached data: ${discordErr.message}`);
        // Fall back to session-stored guilds
      }
    }

    console.log(`📡 User has ${userGuilds.length} admin guilds`);
    console.log(`📡 Bot is in ${client.guilds.cache.size} guilds`);

    // Get IDs of user's admin guilds
    const adminGuildIds = userGuilds.map(guild => guild.id);

    console.log(`📡 Admin guild IDs: ${adminGuildIds.join(', ')}`);
    console.log(`📡 Bot guild IDs: ${client.guilds.cache.map(g => g.id).join(', ')}`);

    // Get bot's servers where user is admin — the intersection
    const servers = client.guilds.cache
      .filter(guild => adminGuildIds.includes(guild.id))
      .map(guild => {
        let iconUrl = null;
        let iconProxyUrl = null;
        if (guild.icon) {
          const isAnimated = guild.icon.startsWith('a_');
          const ext = isAnimated ? 'gif' : 'png';
          iconUrl = `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${ext}?size=128`;
          iconProxyUrl = `/api/image?url=${encodeURIComponent(iconUrl)}`;
        }
        return {
          id: guild.id,
          name: guild.name,
          icon: iconUrl,
          iconProxy: iconProxyUrl,
          memberCount: guild.memberCount
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    console.log(`📡 Returning ${servers.length} servers to dashboard`);
    res.json({ servers });
  } catch (err) {
    console.error('❌ Error in /api/creator/servers:', err);
    res.status(500).json({ error: 'Failed to load servers' });
  }
});

// Get all channels in a guild
app.get("/api/channels/:guildId", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    await guild.channels.fetch();
  } catch (e) {
    console.warn("[api/channels] fetch failed:", e.message);
  }

  const channels = guild.channels.cache
    .filter(channel => channel.isTextBased?.() && !channel.isThread?.())
    .map(channel => ({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parentId
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({ channels });
});

// Bot Manager: search server bots and remove selected bot accounts.
app.get("/api/bot-manager/:guildId/bots", async (req, res) => {
  try {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Guild not found" });
    const access = await getDashboardGuildAccess(req, guild);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!access.member.permissions.has(PermissionFlagsBits.KickMembers)) return res.status(403).json({ error: "You need Kick Members permission to manage bots." });
    let fetchedMembers;
    try { fetchedMembers = await guild.members.fetch(); }
    catch (fetchError) {
      console.error("[Bot Manager] full member fetch failed:", fetchError);
      return res.status(503).json({ error: "Discord could not provide the full member list. Confirm Server Members Intent is enabled in the Discord Developer Portal and SpideyBot can access server members, then refresh." });
    }
    const bots = fetchedMembers.filter(member => member.user.bot && member.id !== client.user.id)
      .map(member => ({ id: member.id, username: member.user.username, displayName: member.displayName, avatar: member.user.displayAvatarURL({ extension: "png", size: 64 }) }))
      .sort((a,b) => a.displayName.localeCompare(b.displayName));
    return res.json({ bots });
  } catch (error) {
    console.error("[Bot Manager] bot list failed:", error);
    return res.status(500).json({ error: "Could not load bots in this server." });
  }
});

app.post("/api/bot-manager/:guildId/remove-bot", async (req, res) => {
  try {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Guild not found" });
    const access = await getDashboardGuildAccess(req, guild);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!access.member.permissions.has(PermissionFlagsBits.KickMembers)) return res.status(403).json({ error: "You need Kick Members permission to remove bots." });
    const botId = String(req.body?.botId || "");
    if (!/^\d{17,20}$/.test(botId)) return res.status(400).json({ error: "Select a valid bot account." });
    if (botId === client.user.id) return res.status(400).json({ error: "SpideyBot cannot remove itself." });
    const target = await guild.members.fetch(botId).catch(() => null);
    if (!target || !target.user.bot) return res.status(404).json({ error: "That bot is not a member of this server." });
    const botMember = guild.members.me || await guild.members.fetch(client.user.id);
    if (!botMember.permissions.has(PermissionFlagsBits.KickMembers)) return res.status(403).json({ error: "SpideyBot needs Kick Members permission." });
    if (!target.kickable) return res.status(403).json({ error: "Discord will not allow SpideyBot to remove this bot. Check role hierarchy and permissions." });
    await target.kick("Removed manually using SpideyBot Bot Manager");
    return res.json({ success: true, removedBotId: botId, message: "Bot removed from this Discord server." });
  } catch (error) {
    console.error("[Bot Manager] remove bot failed:", error);
    return res.status(500).json({ error: "Could not remove that bot. Check Discord permissions and role hierarchy." });
  }
});

// Bot Manager: search members and assign a selected manageable role.
app.get("/api/bot-manager/:guildId/members", async (req, res) => {
  try {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Guild not found" });
    const access = await getDashboardGuildAccess(req, guild);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const query = String(req.query.q || "").trim().toLowerCase();
    if (query.length < 2) return res.json({ members: [] });
    let matches;
    try {
      // Use Discord's targeted member-search endpoint instead of downloading every
      // member in the server for each keystroke.
      matches = await guild.members.search({ query, limit: 20 });
    } catch (searchError) {
      console.error('[Bot Manager] targeted member search failed:', searchError);
      return res.status(503).json({ error: 'Discord member search is unavailable. Enable Server Members Intent for SpideyBot in the Discord Developer Portal, then restart the bot.' });
    }
    const members = matches.filter(member => !member.user.bot).map(member => ({ id: member.id, username: member.user.username, displayName: member.displayName, avatar: member.user.displayAvatarURL({ extension: "png", size: 64 }) }));
    return res.json({ members });
  } catch (error) {
    console.error("[Bot Manager] member search failed:", error);
    return res.status(500).json({ error: "Could not search server members." });
  }
});

app.post("/api/bot-manager/:guildId/give-role", async (req, res) => {
  try {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Guild not found" });
    const access = await getDashboardGuildAccess(req, guild);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!access.member.permissions.has(PermissionFlagsBits.ManageRoles)) return res.status(403).json({ error: "You need Manage Roles permission." });
    const memberId = String(req.body?.memberId || "");
    const roleId = String(req.body?.roleId || "");
    const member = await guild.members.fetch(memberId).catch(() => null);
    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!member || member.user.bot) return res.status(404).json({ error: "Select a valid server member." });
    if (!role || role.id === guild.id || role.managed) return res.status(400).json({ error: "That role cannot be assigned manually." });
    const botMember = guild.members.me || await guild.members.fetch(client.user.id);
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) return res.status(403).json({ error: "SpideyBot needs Manage Roles permission." });
    if (!role.editable) return res.status(403).json({ error: "SpideyBot's highest role must be above the selected role." });
    if (access.member.id !== guild.ownerId && role.position >= access.member.roles.highest.position) return res.status(403).json({ error: "You cannot assign a role at or above your highest role." });
    await member.roles.add(role, "Role assigned manually using SpideyBot Role Giver");
    return res.json({ success: true, memberId, roleId, message: "Role assigned successfully." });
  } catch (error) {
    console.error("[Bot Manager] role assignment failed:", error);
    return res.status(500).json({ error: "Could not assign the role. Check role hierarchy and permissions." });
  }
});

// Get the current server roles for dashboard role pickers.
app.get("/api/guild/:guildId/roles", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });
  if (!req.session?.guilds?.some(g => String(g.id) === String(guild.id))) {
    return res.status(403).json({ error: "You do not have access to this server." });
  }

  try {
    // Do not rely on the startup cache: fetch the live role collection before
    // returning it so the moderation picker never opens with a stale/empty list.
    await guild.roles.fetch();
    const roles = guild.roles.cache
      .filter(role => role.id !== guild.id && role.name !== "@everyone")
      .map(role => ({
        id: role.id,
        name: role.name,
        color: role.hexColor,
        managed: Boolean(role.managed),
        position: Number(role.position) || 0
      }))
      .sort((a, b) => b.position - a.position);

    return res.json({ roles });
  } catch (error) {
    console.error("[Dashboard] Could not load server roles:", error);
    return res.status(502).json({ error: "Discord roles could not be loaded. Please refresh and try again." });
  }
});

// Discord server emoji manager for the dashboard
async function getDashboardGuildAccess(req, guild) {
  if (!req.session?.authenticated || !req.session?.guilds?.some(g => g.id === guild.id)) return { ok: false, status: 403, error: "No access to this guild" };
  // The isolated test dashboard intentionally uses a synthetic admin session instead of OAuth.
  if (typeof isSpideyTestingHost === "function" && isSpideyTestingHost(req)) {
    return { ok: true, member: { permissions: { has: () => true } } };
  }
  const userId = req.session.user?.id || req.session.passport?.user?.id;
  if (!userId) return { ok: false, status: 403, error: "Could not verify the signed-in Discord member" };
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return { ok: false, status: 403, error: "You must be a member of this Discord server" };
  return { ok: true, member };
}

app.get("/api/guild/:guildId/emojis", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  try {
    const fetched = await guild.emojis.fetch();
    const emojis = [...fetched.values()].map(emoji => ({
      id: emoji.id, name: emoji.name, url: emoji.imageURL({ size: 128 }),
      animated: emoji.animated, managed: emoji.managed
    })).sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ emojis, count: emojis.length });
  } catch (err) {
    console.error("[dashboard emojis list]", err.message);
    return res.status(502).json({ error: "Could not fetch server emojis. Check the bot's server access." });
  }
});

app.post("/api/guild/:guildId/emojis", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  const emojiPolicy = subscriptionManager.getGuildPlanPolicy(guild.id);
  if (!emojiPolicy.emojis) return res.status(403).json({ success: false, error: "Server emoji management requires Premium or Pro for this server.", upgradeRequired: true, currentTier: emojiPolicy.tier });
  if (!access.member.permissions.has(PermissionFlagsBits.ManageGuildExpressions) && !access.member.permissions.has(PermissionFlagsBits.Administrator)) return res.status(403).json({ error: "You need Manage Expressions permission to add server emojis" });
  const name = String(req.body?.name || "").trim();
  const image = String(req.body?.image || "");
  if (!/^[A-Za-z0-9_]{2,32}$/.test(name)) return res.status(400).json({ error: "Emoji name must be 2–32 letters, numbers or underscores" });
  const match = image.match(/^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return res.status(400).json({ error: "Upload a valid PNG, JPG, GIF or WebP image" });
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 256 * 1024) return res.status(413).json({ error: "Emoji image must be between 1 byte and 256 KB" });
  const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions)) {
    return res.status(403).json({ error: "SPIDEY BOT needs Manage Expressions permission in this server" });
  }
  try {
    const emoji = await guild.emojis.create({ attachment: buffer, name, reason: "Added from the SPIDEY BOT dashboard" });
    return res.status(201).json({ success: true, emoji: { id: emoji.id, name: emoji.name, url: emoji.imageURL({ size: 128 }), animated: emoji.animated } });
  } catch (err) {
    console.error("[dashboard emoji create]", err.message);
    const status = /maximum number|maximum.*emoji|limit/i.test(err.message) ? 409 : 400;
    return res.status(status).json({ error: "Discord could not create this emoji. Check the server emoji limit, image format, and bot permissions." });
  }
});

app.delete("/api/guild/:guildId/emojis/:emojiId", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  const emojiPolicy = subscriptionManager.getGuildPlanPolicy(guild.id);
  if (!emojiPolicy.emojis) return res.status(403).json({ success: false, error: "Server emoji management requires Premium or Pro for this server.", upgradeRequired: true, currentTier: emojiPolicy.tier });
  if (!access.member.permissions.has(PermissionFlagsBits.ManageGuildExpressions) && !access.member.permissions.has(PermissionFlagsBits.Administrator)) return res.status(403).json({ error: "You need Manage Expressions permission to delete server emojis" });
  const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions)) return res.status(403).json({ error: "SPIDEY BOT needs Manage Expressions permission" });
  try {
    const emoji = await guild.emojis.fetch(req.params.emojiId);
    if (emoji.managed) return res.status(403).json({ error: "This emoji is managed by an integration and cannot be deleted by the bot" });
    await emoji.delete("Deleted from the SPIDEY BOT dashboard");
    return res.json({ success: true });
  } catch (err) {
    console.error("[dashboard emoji delete]", err.message);
    return res.status(400).json({ error: "Discord could not delete this emoji. Check permissions and that the emoji still exists." });
  }
});

// Per-server embed message counters. Counts are persisted in config.json for the testing/production deployment.
function getEmbedMessageStats(config, guildId) {
  const stats = config.global_configs?.embedMessageStats?.[guildId] || {};
  return {
    templatesCreated: Math.max(0, Number(stats.templatesCreated) || 0),
    embedsSent: Math.max(0, Number(stats.embedsSent) || 0)
  };
}
app.get("/api/guild/:guildId/embeds/stats", (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = req.params.guildId;
  if (!client.guilds.cache.has(guildId)) return res.status(404).json({ error: "The bot cannot find this server." });
  const config = loadConfig();
  const guildConfig = config.guilds?.[guildId] || {};
  res.json({ ...getEmbedMessageStats(config, guildId), savedTemplates: Array.isArray(guildConfig.embedTemplates) ? guildConfig.embedTemplates.length : 0 });
});
app.post("/api/guild/:guildId/embeds/template-created", express.json(), (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.params.guildId;
  if (!client.guilds.cache.has(guildId)) return res.status(404).json({ success: false, error: "The bot cannot find this server." });
  try {
    const config = loadConfig();
    config.global_configs ||= {};
    config.global_configs.embedMessageStats ||= {};
    const stats = config.global_configs.embedMessageStats[guildId] ||= { templatesCreated: 0, embedsSent: 0 };
    stats.templatesCreated = Math.max(0, Number(stats.templatesCreated) || 0) + 1;
    stats.updatedAt = new Date().toISOString();
    saveConfig(config);
    return res.json({ success: true, ...getEmbedMessageStats(config, guildId) });
  } catch (err) {
    console.error("[dashboard embeds stats] Could not record template:", err.message);
    return res.status(500).json({ success: false, error: "Could not update embed statistics." });
  }
});

// Publish an embed built in the dashboard to a selected server channel.
app.post("/api/guild/:guildId/embeds/send", express.json(), async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.params.guildId;
  const { channelId, embed: requestedEmbed } = req.body || {};
  if (!channelId || !requestedEmbed || typeof requestedEmbed !== "object") {
    return res.status(400).json({ success: false, error: "Choose a channel and provide an embed." });
  }
  const embedPolicy = subscriptionManager.getGuildPlanPolicy(guildId);
  const embed = embedPolicy.embedStyling ? requestedEmbed : { ...requestedEmbed, color: '#5865f2', footer: '', image: '', thumbnail: '' };
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: "The bot cannot find this server." });

  try {
    const member = req.session.user?.id ? await guild.members.fetch(req.session.user.id) : null;
    if (!member || !(member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild))) {
      return res.status(403).json({ success: false, error: "You need Manage Server permission to publish embeds." });
    }
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased?.() || !channel.send) {
      return res.status(400).json({ success: false, error: "Select a valid text channel." });
    }
    const botMember = guild.members.me;
    const perms = botMember ? channel.permissionsFor(botMember) : null;
    if (!perms?.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks)) {
      return res.status(403).json({ success: false, error: "The bot needs Send Messages and Embed Links permissions in that channel." });
    }

    const title = typeof embed.title === "string" ? embed.title.trim() : "";
    const description = typeof embed.description === "string" ? embed.description : "";
    const author = typeof embed.author === "string" ? embed.author.trim() : "";
    const footer = typeof embed.footer === "string" ? embed.footer.trim() : "";
    const url = typeof embed.url === "string" ? embed.url.trim() : "";
    const image = typeof embed.image === "string" ? embed.image.trim() : "";
    const thumbnail = typeof embed.thumbnail === "string" ? embed.thumbnail.trim() : "";
    const fields = Array.isArray(embed.fields) ? embed.fields.slice(0, 25).map(field => ({
      name: String(field.name || "").trim().slice(0, 256) || "\u200b",
      value: String(field.value || "").trim().slice(0, 1024) || "\u200b",
      inline: !!field.inline
    })).filter(field => field.name !== "\u200b" || field.value !== "\u200b") : [];
    const validUrl = value => !value || /^https?:\/\//i.test(value);
    if (!validUrl(url) || !validUrl(image) || !validUrl(thumbnail)) {
      return res.status(400).json({ success: false, error: "URLs must start with http:// or https://." });
    }
    if (title.length > 256 || description.length > 4096 || author.length > 256 || footer.length > 2048) {
      return res.status(400).json({ success: false, error: "The embed exceeds Discord's character limits." });
    }
    if (!title && !description && !fields.length && !image && !thumbnail && !author && !footer) {
      return res.status(400).json({ success: false, error: "Add content to the embed before publishing." });
    }

    const color = /^#[0-9a-f]{6}$/i.test(String(embed.color || "")) ? parseInt(String(embed.color).slice(1), 16) : 0x5865F2;
    const builder = new EmbedBuilder().setColor(color);
    if (title) builder.setTitle(title);
    if (description) builder.setDescription(description);
    if (url) builder.setURL(url);
    if (author) builder.setAuthor({ name: author });
    if (footer) builder.setFooter({ text: footer });
    if (image) builder.setImage(image);
    if (thumbnail) builder.setThumbnail(thumbnail);
    if (embed.timestamp) builder.setTimestamp();
    if (fields.length) builder.addFields(fields);
    const message = await channel.send({ embeds: [builder] });
    try {
      const config = loadConfig();
      config.global_configs ||= {};
      config.global_configs.embedMessageStats ||= {};
      const stats = config.global_configs.embedMessageStats[guildId] ||= { templatesCreated: 0, embedsSent: 0 };
      stats.embedsSent = Math.max(0, Number(stats.embedsSent) || 0) + 1;
      stats.updatedAt = new Date().toISOString();
      saveConfig(config);
    } catch (statsErr) {
      console.error("[dashboard embeds stats] Could not record sent embed:", statsErr.message);
    }
    return res.json({ success: true, messageId: message.id, channelId: channel.id, channelName: channel.name });
  } catch (err) {
    console.error("[dashboard embeds publish] Failed:", err.message);
    return res.status(500).json({ success: false, error: "Could not publish the embed. Check the bot's channel permissions and try again." });
  }
});

// Get channels in a guild for dashboard selectors
app.get("/api/guild/:guildId/channels", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    await guild.channels.fetch();
  } catch (e) {
    console.warn("[api/guild/channels] fetch failed:", e.message);
  }

  const textChannels = guild.channels.cache
    .filter(ch => ch.isTextBased?.() && !ch.isThread?.() && ch.type !== ChannelType.GuildCategory)
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: 'text'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
    
  const categories = guild.channels.cache
    .filter(ch => ch.type === ChannelType.GuildCategory)
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: 'category'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({ channels: [...categories, ...textChannels] });
});

// Combined resources endpoint for dashboard dropdowns (with optional forced refresh)
app.get("/api/guild/:guildId/dashboard-resources", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Primary access check from OAuth session guild list
  let hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));

  // Fallback access check when session guild cache is stale
  if (!hasAccess && req.session.user?.id) {
    try {
      const member = await guild.members.fetch(req.session.user.id);
      hasAccess = !!member && (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild));
    } catch (e) {
      hasAccess = false;
    }
  }
  if (!hasAccess) return res.status(403).json({ error: "No access to this guild" });

  // Always refresh to prevent stale/empty cache payloads
  try {
    await Promise.allSettled([
      guild.channels.fetch(),
      guild.roles.fetch()
    ]);
  } catch (e) {
    console.warn("[dashboard-resources] refresh failed:", e.message);
  }

  const botMember = guild.members.me || guild.members.cache.get(client.user?.id);
  const canViewChannels = !!botMember?.permissions?.has(PermissionFlagsBits.ViewChannel);
  const canViewRoles = !!botMember;

  const channels = guild.channels.cache
    .filter(ch => {
      if (ch.type === ChannelType.GuildCategory) return true;
      return ch.isTextBased?.() && !ch.isThread?.();
    })
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: ch.type === ChannelType.GuildCategory ? 'category' : 'text'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const roles = guild.roles.cache
    .filter(role => role.name !== "@everyone")
    .map(role => ({
      id: role.id,
      name: role.name,
      color: role.hexColor,
      position: role.position
    }))
    .sort((a, b) => b.position - a.position);

  const textCount = channels.filter(ch => ch.type === 'text').length;
  const categoryCount = channels.filter(ch => ch.type === 'category').length;

  res.json({
    channels,
    roles,
    meta: {
      channelCount: channels.length,
      textChannelCount: textCount,
      categoryCount,
      roleCount: roles.length
    },
    permissions: {
      canViewChannels,
      canViewRoles
    },
    error: channels.length === 0
      ? (canViewChannels
        ? "No channels returned from Discord. Re-invite the bot with View Channels permission."
        : "Bot is missing View Channels permission in this server.")
      : null
  });
});

// Get all roles in a guild
app.get("/api/roles/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  const roles = guild.roles.cache
    .filter(role => role.name !== '@everyone')
    .map(role => ({
      id: role.id,
      name: role.name,
      color: role.color,
      position: role.position
    }))
    .sort((a, b) => b.position - a.position);

  res.json({ roles });
});

// Get creator settings (bot nickname, timezone)
app.get("/api/creator/settings", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  const creatorSettings = config.creator || {
    botNickname: "SPIDEY BOT",
    timezone: "GMT"
  };

  res.json(creatorSettings);
});

// Save creator settings
app.post("/api/creator/settings", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  config.creator = config.creator || {};
  config.creator.botNickname = req.body.botNickname || "SPIDEY BOT";
  config.creator.timezone = req.body.timezone || "GMT";

  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
  res.json({ success: true, settings: config.creator });
});

// Get member statistics by role for graphs (with caching to avoid rate limits)

// Get admin and mod members for dashboard management panel
app.get("/api/staff-members/:guildId", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Ensure members are fetched
  if (guild.members.cache.size <= 1) {
    try { await guild.members.fetch(); } catch (e) { console.warn('Failed to fetch members:', e.message); }
  }

  const members = guild.members.cache;
  const botMember = guild.members.me;

  // Get admins (non-bot members with Administrator permission)
  const admins = members
    .filter(m => !m.user.bot && m.permissions.has('Administrator'))
    .map(m => {
      const adminRoles = m.roles.cache.filter(r => r.permissions.has('Administrator') && r.name !== '@everyone');
      return {
        id: m.user.id,
        username: m.user.username,
        displayName: m.displayName,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64` : null,
        isOwner: m.id === guild.ownerId,
        roles: adminRoles.map(r => ({ id: r.id, name: r.name, position: r.position })),
        canRevoke: m.id !== guild.ownerId && botMember && botMember.roles.highest.position > m.roles.highest.position
      };
    })
    .sort((a, b) => (a.isOwner ? -1 : b.isOwner ? 1 : a.displayName.localeCompare(b.displayName)));

  // Get mods (non-bot, non-admin members with mod-like perms)
  const mods = members
    .filter(m => {
      if (m.user.bot) return false;
      if (m.permissions.has('Administrator')) return false;
      return m.permissions.has('ModerateMembers') ||
             m.permissions.has('KickMembers') ||
             m.permissions.has('BanMembers') ||
             m.permissions.has('ManageMessages') ||
             m.roles.cache.some(r => r.name.toLowerCase().includes('mod') || r.name.toLowerCase().includes('staff'));
    })
    .map(m => {
      const modRoles = m.roles.cache.filter(r => {
        if (r.name === '@everyone') return false;
        return r.permissions.has('ModerateMembers') ||
               r.permissions.has('KickMembers') ||
               r.permissions.has('BanMembers') ||
               r.permissions.has('ManageMessages') ||
               r.name.toLowerCase().includes('mod') ||
               r.name.toLowerCase().includes('staff');
      });
      return {
        id: m.user.id,
        username: m.user.username,
        displayName: m.displayName,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64` : null,
        roles: modRoles.map(r => ({ id: r.id, name: r.name, position: r.position })),
        canRevoke: botMember && botMember.roles.highest.position > m.roles.highest.position
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  res.json({ admins, mods, ownerId: guild.ownerId });
});

// Revoke a role from a member (remove admin/mod role)
app.post("/api/revoke-role/:guildId", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const { memberId, roleId } = req.body;

  if (!memberId || !roleId) return res.status(400).json({ error: "Missing memberId or roleId" });

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    const member = await guild.members.fetch(memberId);
    if (!member) return res.status(404).json({ error: "Member not found" });

    // Safety: can't revoke roles from the server owner
    if (member.id === guild.ownerId) {
      return res.status(403).json({ error: "Cannot revoke roles from the server owner" });
    }

    const botMember = guild.members.me;
    if (!botMember || botMember.roles.highest.position <= member.roles.highest.position) {
      return res.status(403).json({ error: "Bot's role is not high enough to manage this member" });
    }

    const role = guild.roles.cache.get(roleId);
    if (!role) return res.status(404).json({ error: "Role not found" });

    if (!member.roles.cache.has(roleId)) {
      return res.status(400).json({ error: "Member does not have this role" });
    }

    await member.roles.remove(roleId, `Revoked via dashboard by ${req.session.user.username}`);
    
    // Clear the member stats cache so numbers update
    setCachedMemberStats(guildId, null);

    console.log(`✅ Role "${role.name}" removed from ${member.user.username} by dashboard user ${req.session.user.username}`);
    res.json({ success: true, message: `Removed role "${role.name}" from ${member.displayName}` });
  } catch (err) {
    console.error(`❌ Failed to revoke role: ${err.message}`);
    res.status(500).json({ error: `Failed to revoke role: ${err.message}` });
  }
});

app.get("/api/dashboard/server-statistics", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  try {
    try { await guild.members.fetch(); } catch (error) { console.warn("[server-statistics] Could not fetch all guild members:", error.message); }
    const members = guild.members.cache;
    let administrators = 0, moderators = 0;
    for (const member of members.values()) {
      if (member.user.bot) continue;
      const permissions = member.permissions;
      if (permissions.has(PermissionFlagsBits.Administrator)) administrators += 1;
      else if (permissions.has(PermissionFlagsBits.ModerateMembers) || permissions.has(PermissionFlagsBits.KickMembers) || permissions.has(PermissionFlagsBits.BanMembers) || permissions.has(PermissionFlagsBits.ManageMessages) || permissions.has(PermissionFlagsBits.ManageChannels)) moderators += 1;
    }
    const tracked = serverStatistics.getGuildStats(guildId);
    res.json({ serverName: guild.name, memberCount: guild.memberCount ?? members.size, messages: tracked.messages, moderators, administrators, joinLabels: tracked.joinLabels, joinsThisMonth: tracked.joinsThisMonth, trackingNote: "Message and join tracking starts when this statistics tracker is deployed. Older history is not available." });
  } catch (error) {
    console.error("[server-statistics] statistics endpoint failed:", error);
    res.status(500).json({ error: "Could not load server statistics" });
  }
});


app.get("/api/dashboard/advanced-analytics", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) return res.status(403).json({ error: "You do not have administrator access to this server" });
  if (!subscriptionManager.checkEntitlement(guildId, "analytics")) return res.status(403).json({ error: "Advanced Analytics requires the SpideyBot Pro plan.", requiredTier: "pro", currentTier: subscriptionManager.getGuildTier(guildId), upgradeUrl: "/premium" });
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  try {
    const tracked = serverStatistics.getGuildStats(guildId);
    const total = values => (Array.isArray(values) ? values : []).reduce((sum, value) => sum + Number(value || 0), 0);
    res.json({
      serverName: guild.name,
      memberCount: guild.memberCount ?? guild.members.cache.size,
      messagesThisMonth: tracked.messagesThisMonth,
      joinsThisMonth: tracked.joinsThisMonth,
      leavesThisMonth: tracked.leavesThisMonth,
      joinLabels: tracked.joinLabels,
      messagesThisMonthTotal: total(tracked.messagesThisMonth),
      joinsThisMonthTotal: total(tracked.joinsThisMonth),
      leavesThisMonthTotal: total(tracked.leavesThisMonth),
      trackingSince: tracked.trackingSince
    });
  } catch (error) {
    console.error("[server-statistics] advanced analytics endpoint failed:", error);
    res.status(500).json({ error: "Could not load advanced analytics" });
  }
});

app.get("/api/dashboard/stat-channel-counters", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.query.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) {
    return res.status(403).json({ error: "You do not have administrator access to this server" });
  }
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  const planPolicy = subscriptionManager.getGuildPlanPolicy(guildId);
  const tier = String(planPolicy?.tier || getGuildConfig(guildId)?.tier || "free").toLowerCase();
  const limit = tier === "pro" ? 20 : tier === "premium" ? 10 : 5;
  const savedCounters = serverStatChannels.list(guildId);
  if (savedCounters.length) {
    try {
      await statisticsCategory.ensure(guild);
      for (const item of savedCounters) {
        const channel = guild.channels.cache.get(item.channelId) || await guild.channels.fetch(item.channelId).catch(() => null);
        if (channel) await statisticsCategory.syncChannel(guild, channel);
      }
    } catch (error) {
      return res.status(403).json({ error: error.message || "Could not prepare the Statistics category. Check SPIDEY BOT's Manage Channels and Manage Roles permissions." });
    }
  }
  res.json({ tier, limit, counters: savedCounters.map(item => ({
    ...item,
    channelName: guild.channels.cache.get(item.channelId)?.name || "Missing channel",
    roleName: item.roleId ? (guild.roles.cache.get(item.roleId)?.name || "Missing role") : null
  })), channels: guild.channels.cache.filter(channel => typeof channel.setName === "function").map(channel => ({ id: channel.id, name: channel.name })), roles: guild.roles.cache.filter(role => role.id !== guild.id).map(role => ({ id: role.id, name: role.name })), statisticsAccess: statisticsCategory.describe(guild) });
});

app.post("/api/dashboard/stat-channel-counters", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = String(req.body?.guildId || "");
  if (!guildId) return res.status(400).json({ error: "Missing guildId" });
  if (!(req.session.guilds || []).some(g => String(g.id) === guildId)) {
    return res.status(403).json({ error: "You do not have administrator access to this server" });
  }
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "SPIDEY BOT is not connected to this server" });
  const planPolicy = subscriptionManager.getGuildPlanPolicy(guildId);
  const tier = String(planPolicy?.tier || getGuildConfig(guildId)?.tier || "free").toLowerCase();
  const limit = tier === "pro" ? 20 : tier === "premium" ? 10 : 5;
  try {
    if (req.body?.action === "remove") {
      if (!serverStatChannels.remove(guildId, String(req.body.counterId || ""))) return res.status(404).json({ error: "Counter not found" });
      return res.json({ success: true, counters: serverStatChannels.list(guildId) });
    }
    if (serverStatChannels.list(guildId).length >= limit) {
      return res.status(403).json({ error: "Your " + tier.toUpperCase() + " plan allows up to " + limit + " configured statistics counters. Upgrade your plan for more counters.", upgradeRequired: true, tier, limit });
    }
    const createChannel = req.body?.createChannel === true;
    let channelId = String(req.body?.channelId || "");
    const metric = String(req.body?.metric || "");
    const label = String(req.body?.label || "").trim();
    const roleId = req.body?.roleId ? String(req.body.roleId) : null;
    const allowedMetrics = new Set(["members", "humans", "bots", "channels", "online", "boosters", "peakOnline", "roleMembers"]);
    if (!allowedMetrics.has(metric) || (!createChannel && !channelId)) return res.status(400).json({ error: "Choose a channel setup and valid counter type." });
    if (metric === "roleMembers" && (!roleId || !guild.roles.cache.has(roleId))) return res.status(400).json({ error: "Choose a valid server role for this counter." });
    let channel = null;
    let createdChannel = false;
    if (createChannel) {
      const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
      if (!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) return res.status(403).json({ error: "SPIDEY BOT needs Manage Channels permission to create a channel." });
      const role = metric === "roleMembers" ? guild.roles.cache.get(roleId) : null;
      const baseName = role ? role.name : (label || ({members:"members",humans:"human-members",bots:"bot-accounts",channels:"server-channels",online:"online-members",boosters:"nitro-boosters",peakOnline:"peak-online"}[metric] || "statistics"));
      const safeName = String(baseName).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,90) || "statistics";
      const { category } = await statisticsCategory.ensure(guild);
      channel = await guild.channels.create({ name: safeName, type: ChannelType.GuildVoice, parent: category.id, reason: "SPIDEY BOT live statistics counter created from dashboard" });
      await statisticsCategory.syncChannel(guild, channel);
      channelId = channel.id;
      createdChannel = true;
    } else {
      channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    }
    try {
      if (!channel || typeof channel.setName !== "function") return res.status(400).json({ error: "Choose a text or voice channel that SPIDEY BOT can rename." });
      const botPermissions = channel.permissionsFor(client.user);
      if (botPermissions && !botPermissions.has(PermissionFlagsBits.ManageChannels)) return res.status(403).json({ error: "SPIDEY BOT needs Manage Channels permission for that channel." });
      await statisticsCategory.syncChannel(guild, channel);
      const counter = serverStatChannels.add(guildId, { channelId, metric, label, roleId });
      await serverStatChannels.refreshGuild(client, guildId);
      return res.json({ success: true, createdChannel: createdChannel ? { id: channel.id, name: channel.name } : null, counter, counters: serverStatChannels.list(guildId) });
    } catch (error) {
      if (createdChannel && channel) await channel.delete("Cleanup after failed SPIDEY BOT statistics counter setup").catch(() => {});
      throw error;
    }
  } catch (error) {
    return res.status(400).json({ error: error.message || "Could not save the statistics counter." });
  }
});

app.get("/api/dashboard/statistics", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.query.guildId;
  const targetGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  
  if (!targetGuild) return res.json({ memberCount: 0, activeMembers: 0, verifiedMembers: 0, botCount: 0 });

  const config = getGuildConfig(targetGuild.id);
  const levels = config.levels || {};
  const userIds = Object.keys(levels).filter(k => !k.includes("_"));

  const memberCount = targetGuild.memberCount;
  const activeMembers = Math.max(userIds.length, Math.floor(memberCount * 0.1));
  const verifiedMembers = Math.floor(memberCount * 0.85);
  const botCount = targetGuild.members.cache.filter(m => m.user.bot).size || Math.floor(memberCount * 0.05);

  res.json({
    memberCount,
    activeMembers,
    verifiedMembers,
    botCount
  });
});

app.get("/api/dashboard/log-statistics", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.query.guildId;
  const targetGuild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  
  if (!targetGuild) return res.json({ totalLogs: 0, modActions: 0, membersJoined: 0, levelUps: 0 });

  const config = loadConfig();
  const activities = config.guilds[targetGuild.id]?.activities || [];
  
  const totalLogs = activities.length;
  const modActions = activities.filter(a => ['🛡️', '🔨', '🚫', '✂️', '⛔'].includes(a.icon)).length;
  const membersJoined = activities.filter(a => a.action?.includes('joined')).length;
  const levelUps = activities.filter(a => a.action?.includes('leveled up')).length;

  res.json({
    totalLogs,
    modActions,
    membersJoined,
    levelUps
  });
});

app.get("/api/dashboard/top-members", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const firstGuild = client.guilds.cache.first();
  if (!firstGuild) return res.json({ members: [] });

  const config = getGuildConfig(firstGuild.id);
  const levels = config.levels || {};
  const xpLevelConfig = config['xp-levels'] || {};
  const xpPerLevel = xpLevelConfig.xpPerLevel || config.xpSettings?.perLevel || 500;

  const memberXP = Object.keys(levels)
    .filter(k => !k.includes("_"))
    .map(userId => {
      const xp = levels[userId] || 0;
      const level = Math.floor(xp / xpPerLevel);
      return { userId, xp, level };
    })
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 10);

  const members = memberXP.map((m, i) => ({
    rank: i + 1,
    userId: m.userId,
    level: m.level,
    xp: m.xp,
    username: `User#${m.userId.slice(0, 4)}`
  }));

  res.json({ members });
});

// ============== CREATOR ONLY APIS ==============

// Get all servers the bot is in (filtered to only admin-accessible servers)
app.get("/api/creator/servers", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const ADMIN_PERMISSION = BigInt(8);

  try {
    // Always fetch fresh guild list from Discord using stored access token
    let userGuilds = req.session.guilds || [];

    if (req.session.accessToken) {
      try {
        const guildsRes = await axios.get("https://discord.com/api/users/@me/guilds", {
          headers: { Authorization: `Bearer ${req.session.accessToken}` }
        });
        // Filter to admin-only guilds and update session
        userGuilds = guildsRes.data.filter(guild => {
          const permissions = BigInt(guild.permissions || 0);
          return (permissions & ADMIN_PERMISSION) === ADMIN_PERMISSION;
        });
        req.session.guilds = userGuilds;
        console.log(`📡 Refreshed guild list from Discord: ${userGuilds.length} admin guilds`);
      } catch (discordErr) {
        console.warn(`⚠️ Could not refresh guilds from Discord (token may be expired), using cached data: ${discordErr.message}`);
        // Fall back to session-stored guilds
      }
    }

    console.log(`📡 User has ${userGuilds.length} admin guilds`);
    console.log(`📡 Bot is in ${client.guilds.cache.size} guilds`);

    // Get IDs of user's admin guilds
    const adminGuildIds = userGuilds.map(guild => guild.id);

    console.log(`📡 Admin guild IDs: ${adminGuildIds.join(', ')}`);
    console.log(`📡 Bot guild IDs: ${client.guilds.cache.map(g => g.id).join(', ')}`);

    // Get bot's servers where user is admin — the intersection
    const servers = client.guilds.cache
      .filter(guild => adminGuildIds.includes(guild.id))
      .map(guild => {
        let iconUrl = null;
        let iconProxyUrl = null;
        if (guild.icon) {
          const isAnimated = guild.icon.startsWith('a_');
          const ext = isAnimated ? 'gif' : 'png';
          iconUrl = `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${ext}?size=128`;
          iconProxyUrl = `/api/image?url=${encodeURIComponent(iconUrl)}`;
        }
        return {
          id: guild.id,
          name: guild.name,
          icon: iconUrl,
          iconProxy: iconProxyUrl,
          memberCount: guild.memberCount
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    console.log(`📡 Returning ${servers.length} servers to dashboard`);
    res.json({ servers });
  } catch (err) {
    console.error('❌ Error in /api/creator/servers:', err);
    res.status(500).json({ error: 'Failed to load servers' });
  }
});

// Get all channels in a guild
app.get("/api/channels/:guildId", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    await guild.channels.fetch();
  } catch (e) {
    console.warn("[api/channels] fetch failed:", e.message);
  }

  const channels = guild.channels.cache
    .filter(channel => channel.isTextBased?.() && !channel.isThread?.())
    .map(channel => ({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parentId
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({ channels });
});

// Get the current server roles for dashboard role pickers.
app.get("/api/guild/:guildId/roles", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });
  if (!req.session?.guilds?.some(g => String(g.id) === String(guild.id))) {
    return res.status(403).json({ error: "You do not have access to this server." });
  }

  try {
    // Do not rely on the startup cache: fetch the live role collection before
    // returning it so the moderation picker never opens with a stale/empty list.
    await guild.roles.fetch();
    const roles = guild.roles.cache
      .filter(role => role.id !== guild.id && role.name !== "@everyone")
      .map(role => ({
        id: role.id,
        name: role.name,
        color: role.hexColor,
        managed: Boolean(role.managed),
        position: Number(role.position) || 0
      }))
      .sort((a, b) => b.position - a.position);

    return res.json({ roles });
  } catch (error) {
    console.error("[Dashboard] Could not load server roles:", error);
    return res.status(502).json({ error: "Discord roles could not be loaded. Please refresh and try again." });
  }
});

// Discord server emoji manager for the dashboard
async function getDashboardGuildAccess(req, guild) {
  if (!req.session?.authenticated || !req.session?.guilds?.some(g => g.id === guild.id)) return { ok: false, status: 403, error: "No access to this guild" };
  // The isolated test dashboard intentionally uses a synthetic admin session instead of OAuth.
  if (typeof isSpideyTestingHost === "function" && isSpideyTestingHost(req)) {
    return { ok: true, member: { permissions: { has: () => true } } };
  }
  const userId = req.session.user?.id || req.session.passport?.user?.id;
  if (!userId) return { ok: false, status: 403, error: "Could not verify the signed-in Discord member" };
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return { ok: false, status: 403, error: "You must be a member of this Discord server" };
  return { ok: true, member };
}

app.get("/api/guild/:guildId/emojis", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  try {
    const fetched = await guild.emojis.fetch();
    const emojis = [...fetched.values()].map(emoji => ({
      id: emoji.id, name: emoji.name, url: emoji.imageURL({ size: 128 }),
      animated: emoji.animated, managed: emoji.managed
    })).sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ emojis, count: emojis.length });
  } catch (err) {
    console.error("[dashboard emojis list]", err.message);
    return res.status(502).json({ error: "Could not fetch server emojis. Check the bot's server access." });
  }
});

app.post("/api/guild/:guildId/emojis", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  const emojiPolicy = subscriptionManager.getGuildPlanPolicy(guild.id);
  if (!emojiPolicy.emojis) return res.status(403).json({ success: false, error: "Server emoji management requires Premium or Pro for this server.", upgradeRequired: true, currentTier: emojiPolicy.tier });
  if (!access.member.permissions.has(PermissionFlagsBits.ManageGuildExpressions) && !access.member.permissions.has(PermissionFlagsBits.Administrator)) return res.status(403).json({ error: "You need Manage Expressions permission to add server emojis" });
  const name = String(req.body?.name || "").trim();
  const image = String(req.body?.image || "");
  if (!/^[A-Za-z0-9_]{2,32}$/.test(name)) return res.status(400).json({ error: "Emoji name must be 2–32 letters, numbers or underscores" });
  const match = image.match(/^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return res.status(400).json({ error: "Upload a valid PNG, JPG, GIF or WebP image" });
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 256 * 1024) return res.status(413).json({ error: "Emoji image must be between 1 byte and 256 KB" });
  const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions)) {
    return res.status(403).json({ error: "SPIDEY BOT needs Manage Expressions permission in this server" });
  }
  try {
    const emoji = await guild.emojis.create({ attachment: buffer, name, reason: "Added from the SPIDEY BOT dashboard" });
    return res.status(201).json({ success: true, emoji: { id: emoji.id, name: emoji.name, url: emoji.imageURL({ size: 128 }), animated: emoji.animated } });
  } catch (err) {
    console.error("[dashboard emoji create]", err.message);
    const status = /maximum number|maximum.*emoji|limit/i.test(err.message) ? 409 : 400;
    return res.status(status).json({ error: "Discord could not create this emoji. Check the server emoji limit, image format, and bot permissions." });
  }
});

app.delete("/api/guild/:guildId/emojis/:emojiId", async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found or bot is not connected" });
  const access = await getDashboardGuildAccess(req, guild);
  if (!access.ok) return res.status(access.status).json({ error: access.error });
  const emojiPolicy = subscriptionManager.getGuildPlanPolicy(guild.id);
  if (!emojiPolicy.emojis) return res.status(403).json({ success: false, error: "Server emoji management requires Premium or Pro for this server.", upgradeRequired: true, currentTier: emojiPolicy.tier });
  if (!access.member.permissions.has(PermissionFlagsBits.ManageGuildExpressions) && !access.member.permissions.has(PermissionFlagsBits.Administrator)) return res.status(403).json({ error: "You need Manage Expressions permission to delete server emojis" });
  const botMember = guild.members.me || await guild.members.fetch(client.user.id).catch(() => null);
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageGuildExpressions)) return res.status(403).json({ error: "SPIDEY BOT needs Manage Expressions permission" });
  try {
    const emoji = await guild.emojis.fetch(req.params.emojiId);
    if (emoji.managed) return res.status(403).json({ error: "This emoji is managed by an integration and cannot be deleted by the bot" });
    await emoji.delete("Deleted from the SPIDEY BOT dashboard");
    return res.json({ success: true });
  } catch (err) {
    console.error("[dashboard emoji delete]", err.message);
    return res.status(400).json({ error: "Discord could not delete this emoji. Check permissions and that the emoji still exists." });
  }
});

// Per-server embed message counters. Counts are persisted in config.json for the testing/production deployment.
function getEmbedMessageStats(config, guildId) {
  const stats = config.global_configs?.embedMessageStats?.[guildId] || {};
  return {
    templatesCreated: Math.max(0, Number(stats.templatesCreated) || 0),
    embedsSent: Math.max(0, Number(stats.embedsSent) || 0)
  };
}
app.get("/api/guild/:guildId/embeds/stats", (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ error: "Not authenticated" });
  const guildId = req.params.guildId;
  if (!client.guilds.cache.has(guildId)) return res.status(404).json({ error: "The bot cannot find this server." });
  const config = loadConfig();
  const guildConfig = config.guilds?.[guildId] || {};
  res.json({ ...getEmbedMessageStats(config, guildId), savedTemplates: Array.isArray(guildConfig.embedTemplates) ? guildConfig.embedTemplates.length : 0 });
});
app.post("/api/guild/:guildId/embeds/template-created", express.json(), (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.params.guildId;
  if (!client.guilds.cache.has(guildId)) return res.status(404).json({ success: false, error: "The bot cannot find this server." });
  try {
    const config = loadConfig();
    config.global_configs ||= {};
    config.global_configs.embedMessageStats ||= {};
    const stats = config.global_configs.embedMessageStats[guildId] ||= { templatesCreated: 0, embedsSent: 0 };
    stats.templatesCreated = Math.max(0, Number(stats.templatesCreated) || 0) + 1;
    stats.updatedAt = new Date().toISOString();
    saveConfig(config);
    return res.json({ success: true, ...getEmbedMessageStats(config, guildId) });
  } catch (err) {
    console.error("[dashboard embeds stats] Could not record template:", err.message);
    return res.status(500).json({ success: false, error: "Could not update embed statistics." });
  }
});

// Publish an embed built in the dashboard to a selected server channel.
app.post("/api/guild/:guildId/embeds/send", express.json(), async (req, res) => {
  if (!req.session?.authenticated) return res.status(401).json({ success: false, error: "Not authenticated" });
  const guildId = req.params.guildId;
  const { channelId, embed: requestedEmbed } = req.body || {};
  if (!channelId || !requestedEmbed || typeof requestedEmbed !== "object") {
    return res.status(400).json({ success: false, error: "Choose a channel and provide an embed." });
  }
  const embedPolicy = subscriptionManager.getGuildPlanPolicy(guildId);
  const embed = embedPolicy.embedStyling ? requestedEmbed : { ...requestedEmbed, color: '#5865f2', footer: '', image: '', thumbnail: '' };
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: "The bot cannot find this server." });

  try {
    const member = req.session.user?.id ? await guild.members.fetch(req.session.user.id) : null;
    if (!member || !(member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild))) {
      return res.status(403).json({ success: false, error: "You need Manage Server permission to publish embeds." });
    }
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased?.() || !channel.send) {
      return res.status(400).json({ success: false, error: "Select a valid text channel." });
    }
    const botMember = guild.members.me;
    const perms = botMember ? channel.permissionsFor(botMember) : null;
    if (!perms?.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks)) {
      return res.status(403).json({ success: false, error: "The bot needs Send Messages and Embed Links permissions in that channel." });
    }

    const title = typeof embed.title === "string" ? embed.title.trim() : "";
    const description = typeof embed.description === "string" ? embed.description : "";
    const author = typeof embed.author === "string" ? embed.author.trim() : "";
    const footer = typeof embed.footer === "string" ? embed.footer.trim() : "";
    const url = typeof embed.url === "string" ? embed.url.trim() : "";
    const image = typeof embed.image === "string" ? embed.image.trim() : "";
    const thumbnail = typeof embed.thumbnail === "string" ? embed.thumbnail.trim() : "";
    const fields = Array.isArray(embed.fields) ? embed.fields.slice(0, 25).map(field => ({
      name: String(field.name || "").trim().slice(0, 256) || "\u200b",
      value: String(field.value || "").trim().slice(0, 1024) || "\u200b",
      inline: !!field.inline
    })).filter(field => field.name !== "\u200b" || field.value !== "\u200b") : [];
    const validUrl = value => !value || /^https?:\/\//i.test(value);
    if (!validUrl(url) || !validUrl(image) || !validUrl(thumbnail)) {
      return res.status(400).json({ success: false, error: "URLs must start with http:// or https://." });
    }
    if (title.length > 256 || description.length > 4096 || author.length > 256 || footer.length > 2048) {
      return res.status(400).json({ success: false, error: "The embed exceeds Discord's character limits." });
    }
    if (!title && !description && !fields.length && !image && !thumbnail && !author && !footer) {
      return res.status(400).json({ success: false, error: "Add content to the embed before publishing." });
    }

    const color = /^#[0-9a-f]{6}$/i.test(String(embed.color || "")) ? parseInt(String(embed.color).slice(1), 16) : 0x5865F2;
    const builder = new EmbedBuilder().setColor(color);
    if (title) builder.setTitle(title);
    if (description) builder.setDescription(description);
    if (url) builder.setURL(url);
    if (author) builder.setAuthor({ name: author });
    if (footer) builder.setFooter({ text: footer });
    if (image) builder.setImage(image);
    if (thumbnail) builder.setThumbnail(thumbnail);
    if (embed.timestamp) builder.setTimestamp();
    if (fields.length) builder.addFields(fields);
    const message = await channel.send({ embeds: [builder] });
    try {
      const config = loadConfig();
      config.global_configs ||= {};
      config.global_configs.embedMessageStats ||= {};
      const stats = config.global_configs.embedMessageStats[guildId] ||= { templatesCreated: 0, embedsSent: 0 };
      stats.embedsSent = Math.max(0, Number(stats.embedsSent) || 0) + 1;
      stats.updatedAt = new Date().toISOString();
      saveConfig(config);
    } catch (statsErr) {
      console.error("[dashboard embeds stats] Could not record sent embed:", statsErr.message);
    }
    return res.json({ success: true, messageId: message.id, channelId: channel.id, channelName: channel.name });
  } catch (err) {
    console.error("[dashboard embeds publish] Failed:", err.message);
    return res.status(500).json({ success: false, error: "Could not publish the embed. Check the bot's channel permissions and try again." });
  }
});

// Get channels in a guild for dashboard selectors
app.get("/api/guild/:guildId/channels", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    await guild.channels.fetch();
  } catch (e) {
    console.warn("[api/guild/channels] fetch failed:", e.message);
  }

  const textChannels = guild.channels.cache
    .filter(ch => ch.isTextBased?.() && !ch.isThread?.() && ch.type !== ChannelType.GuildCategory)
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: 'text'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
    
  const categories = guild.channels.cache
    .filter(ch => ch.type === ChannelType.GuildCategory)
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: 'category'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({ channels: [...categories, ...textChannels] });
});

// Combined resources endpoint for dashboard dropdowns (with optional forced refresh)
app.get("/api/guild/:guildId/dashboard-resources", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Primary access check from OAuth session guild list
  let hasAccess = req.session.guilds?.some(g => String(g.id) === String(guildId));

  // Fallback access check when session guild cache is stale
  if (!hasAccess && req.session.user?.id) {
    try {
      const member = await guild.members.fetch(req.session.user.id);
      hasAccess = !!member && (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild));
    } catch (e) {
      hasAccess = false;
    }
  }
  if (!hasAccess) return res.status(403).json({ error: "No access to this guild" });

  // Always refresh to prevent stale/empty cache payloads
  try {
    await Promise.allSettled([
      guild.channels.fetch(),
      guild.roles.fetch()
    ]);
  } catch (e) {
    console.warn("[dashboard-resources] refresh failed:", e.message);
  }

  const botMember = guild.members.me || guild.members.cache.get(client.user?.id);
  const canViewChannels = !!botMember?.permissions?.has(PermissionFlagsBits.ViewChannel);
  const canViewRoles = !!botMember;

  const channels = guild.channels.cache
    .filter(ch => {
      if (ch.type === ChannelType.GuildCategory) return true;
      return ch.isTextBased?.() && !ch.isThread?.();
    })
    .map(ch => ({
      id: ch.id,
      name: ch.name,
      type: ch.type === ChannelType.GuildCategory ? 'category' : 'text'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const roles = guild.roles.cache
    .filter(role => role.name !== "@everyone")
    .map(role => ({
      id: role.id,
      name: role.name,
      color: role.hexColor,
      position: role.position
    }))
    .sort((a, b) => b.position - a.position);

  const textCount = channels.filter(ch => ch.type === 'text').length;
  const categoryCount = channels.filter(ch => ch.type === 'category').length;

  res.json({
    channels,
    roles,
    meta: {
      channelCount: channels.length,
      textChannelCount: textCount,
      categoryCount,
      roleCount: roles.length
    },
    permissions: {
      canViewChannels,
      canViewRoles
    },
    error: channels.length === 0
      ? (canViewChannels
        ? "No channels returned from Discord. Re-invite the bot with View Channels permission."
        : "Bot is missing View Channels permission in this server.")
      : null
  });
});

// Get all roles in a guild
app.get("/api/roles/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guild = client.guilds.cache.get(req.params.guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  const roles = guild.roles.cache
    .filter(role => role.name !== '@everyone')
    .map(role => ({
      id: role.id,
      name: role.name,
      color: role.color,
      position: role.position
    }))
    .sort((a, b) => b.position - a.position);

  res.json({ roles });
});

// Get creator settings (bot nickname, timezone)
app.get("/api/creator/settings", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  const creatorSettings = config.creator || {
    botNickname: "SPIDEY BOT",
    timezone: "GMT"
  };

  res.json(creatorSettings);
});

// Save creator settings
app.post("/api/creator/settings", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  config.creator = config.creator || {};
  config.creator.botNickname = req.body.botNickname || "SPIDEY BOT";
  config.creator.timezone = req.body.timezone || "GMT";

  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
  res.json({ success: true, settings: config.creator });
});

// Get member statistics by role for graphs (with caching to avoid rate limits)

// Get admin and mod members for dashboard management panel
app.get("/api/staff-members/:guildId", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Ensure members are fetched
  if (guild.members.cache.size <= 1) {
    try { await guild.members.fetch(); } catch (e) { console.warn('Failed to fetch members:', e.message); }
  }

  const members = guild.members.cache;
  const botMember = guild.members.me;

  // Get admins (non-bot members with Administrator permission)
  const admins = members
    .filter(m => !m.user.bot && m.permissions.has('Administrator'))
    .map(m => {
      const adminRoles = m.roles.cache.filter(r => r.permissions.has('Administrator') && r.name !== '@everyone');
      return {
        id: m.user.id,
        username: m.user.username,
        displayName: m.displayName,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64` : null,
        isOwner: m.id === guild.ownerId,
        roles: adminRoles.map(r => ({ id: r.id, name: r.name, position: r.position })),
        canRevoke: m.id !== guild.ownerId && botMember && botMember.roles.highest.position > m.roles.highest.position
      };
    })
    .sort((a, b) => (a.isOwner ? -1 : b.isOwner ? 1 : a.displayName.localeCompare(b.displayName)));

  // Get mods (non-bot, non-admin members with mod-like perms)
  const mods = members
    .filter(m => {
      if (m.user.bot) return false;
      if (m.permissions.has('Administrator')) return false;
      return m.permissions.has('ModerateMembers') ||
             m.permissions.has('KickMembers') ||
             m.permissions.has('BanMembers') ||
             m.permissions.has('ManageMessages') ||
             m.roles.cache.some(r => r.name.toLowerCase().includes('mod') || r.name.toLowerCase().includes('staff'));
    })
    .map(m => {
      const modRoles = m.roles.cache.filter(r => {
        if (r.name === '@everyone') return false;
        return r.permissions.has('ModerateMembers') ||
               r.permissions.has('KickMembers') ||
               r.permissions.has('BanMembers') ||
               r.permissions.has('ManageMessages') ||
               r.name.toLowerCase().includes('mod') ||
               r.name.toLowerCase().includes('staff');
      });
      return {
        id: m.user.id,
        username: m.user.username,
        displayName: m.displayName,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64` : null,
        roles: modRoles.map(r => ({ id: r.id, name: r.name, position: r.position })),
        canRevoke: botMember && botMember.roles.highest.position > m.roles.highest.position
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  res.json({ admins, mods, ownerId: guild.ownerId });
});

// Revoke a role from a member (remove admin/mod role)
app.post("/api/revoke-role/:guildId", express.json(), async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const { memberId, roleId } = req.body;

  if (!memberId || !roleId) return res.status(400).json({ error: "Missing memberId or roleId" });

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  try {
    const member = await guild.members.fetch(memberId);
    if (!member) return res.status(404).json({ error: "Member not found" });

    // Safety: can't revoke roles from the server owner
    if (member.id === guild.ownerId) {
      return res.status(403).json({ error: "Cannot revoke roles from the server owner" });
    }

    const botMember = guild.members.me;
    if (!botMember || botMember.roles.highest.position <= member.roles.highest.position) {
      return res.status(403).json({ error: "Bot's role is not high enough to manage this member" });
    }

    const role = guild.roles.cache.get(roleId);
    if (!role) return res.status(404).json({ error: "Role not found" });

    if (!member.roles.cache.has(roleId)) {
      return res.status(400).json({ error: "Member does not have this role" });
    }

    await member.roles.remove(roleId, `Revoked via dashboard by ${req.session.user.username}`);
    
    // Clear the member stats cache so numbers update
    setCachedMemberStats(guildId, null);

    console.log(`✅ Role "${role.name}" removed from ${member.user.username} by dashboard user ${req.session.user.username}`);
    res.json({ success: true, message: `Removed role "${role.name}" from ${member.displayName}` });
  } catch (err) {
    console.error(`❌ Failed to revoke role: ${err.message}`);
    res.status(500).json({ error: `Failed to revoke role: ${err.message}` });
  }
});


app.get("/api/member-stats/:guildId", async (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const guildId = req.params.guildId;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Check cache first
  const cached = getCachedMemberStats(guildId);
  if (cached) {
    console.log(`📊 Using cached member stats for guild ${guildId}`);
    return res.json(cached);
  }

  // Use the Gateway-maintained member cache. Full guild member fetches use
  // Discord Gateway opcode 8 and can be rate-limited if repeated from dashboard
  // polling. The startup pre-fetch populates this cache; avoid fetching it again
  // from every cache miss/request.
  const members = guild.members.cache;
  
  // Count non-bot members (humans)
  const humans = members.filter(m => !m.user.bot);
  
  // Verified = members who have passed Discord's membership screening / have roles beyond @everyone
  const verified = humans.filter(m => !m.pending && m.roles.cache.size > 1).size;
  
  // Admins = members with Administrator permission (excluding bots)
  const admins = members.filter(m => !m.user.bot && m.permissions.has('Administrator')).size;
  
  // Moderators = members with mod-like permissions but not full admin (excluding bots)
  const mods = members.filter(m => {
    if (m.user.bot) return false;
    if (m.permissions.has('Administrator')) return false; // Don't double-count admins
    return m.permissions.has('ModerateMembers') || 
           m.permissions.has('KickMembers') || 
           m.permissions.has('BanMembers') || 
           m.permissions.has('ManageMessages') ||
           m.roles.cache.some(r => r.name.toLowerCase().includes('mod') || r.name.toLowerCase().includes('staff'));
  }).size;
  
  const stats = {
    total: members.size,
    members: humans.size,
    verified: verified,
    bots: members.filter(m => m.user.bot).size,
    admins: admins,
    mods: mods,
    roles: guild.roles.cache.map(r => ({ id: r.id, name: r.name, count: r.members.size }))
  };

  // Cache the stats
  setCachedMemberStats(guildId, stats);
  
  // Do not trigger a second full member fetch here. Stats are calculated from
  // the cached members above and refreshed from Gateway events/startup sync.

  res.json(stats);
});

// Get member events (joins, leaves, boosts)
app.get("/api/member-events/:guildId", (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const config = loadConfig();
  const guildId = req.params.guildId;
  const events = config.guilds[guildId]?.memberEvents || [];
  
  res.json({ events });
});

// ============== QUICK SETUP ENDPOINTS ==============
app.post("/api/quick-setup/:setupType", express.json(), (req, res) => {
  if (!req.session.authenticated) return res.status(401).json({ error: "Not authenticated" });

  const setupType = req.params.setupType;
  const guildId = req.query.guildId || req.body.guildId;
  const guild = client.guilds.cache.get(guildId);
  
  if (!guild) return res.status(404).json({ error: "Guild not found" });

  // Get the default text channel to post messages
  const channel = guild.channels.cache.find(c => c.isTextBased() && c.permissionsFor(guild.members.me).has('SendMessages'));
  if (!channel) return res.status(400).json({ error: "No suitable channel found to post message" });

  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

  try {
    switch(setupType) {
      case 'gaming':
        const gamingEmbed = new EmbedBuilder()
          .setColor(0x00D4FF)
          .setTitle("🎮 GAMING ROLE SELECTION")
          .setDescription("✨ Choose the games you play and join gaming communities!\n\n*Click the button below to see available gaming roles*")
          .addFields({ name: "What's this?", value: "Get roles for your favorite games and find other players!" })
          .setFooter({ text: "SPIDEY BOT • Gaming Community" });

        const gamingButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("claim_roles")
            .setLabel("🎮 SELECT GAMING ROLES")
            .setStyle(ButtonStyle.Primary)
            .setEmoji("🎯")
        );
        channel.send({ embeds: [gamingEmbed], components: [gamingButton] });
        return res.json({ success: true, message: "Gaming roles selector posted to #" + channel.name });

      case 'watchparty':
        const watchEmbed = new EmbedBuilder()
          .setColor(0x4ECDC4)
          .setTitle("🎬 WATCH PARTY ROLE SELECTION")
          .setDescription("✨ Join watch parties and stream together!\n\n*Click the button below to see available watch party roles*")
          .addFields({ name: "What's this?", value: "Get notified about watch parties and join streams with your community!" })
          .setFooter({ text: "SPIDEY BOT • Watch Party Community" });

        const watchButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("claim_watchparty")
            .setLabel("🎬 SELECT WATCH PARTY ROLES")
            .setStyle(ButtonStyle.Primary)
            .setEmoji("📺")
        );
        channel.send({ embeds: [watchEmbed], components: [watchButton] });
        return res.json({ success: true, message: "Watch party selector posted to #" + channel.name });

      case 'platform':
        const platformEmbed = new EmbedBuilder()
          .setColor(0x45B7D1)
          .setTitle("💻 PLATFORM ROLE SELECTION")
          .setDescription("✨ Select your gaming platforms!\n\n*Click the button below to see available platform roles*")
          .addFields({ name: "What's this?", value: "Tell everyone what platforms you game on and find crossplay buddies!" })
          .setFooter({ text: "SPIDEY BOT • Platform Community" });

        const platformButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("claim_platform")
            .setLabel("💻 SELECT PLATFORM ROLES")
            .setStyle(ButtonStyle.Primary)
            .setEmoji("🖥️")
        );
        channel.send({ embeds: [platformEmbed], components: [platformButton] });
        return res.json({ success: true, message: "Platform selector posted to #" + channel.name });

      case 'removeRoles':
        const removeEmbed = new EmbedBuilder()
          .setColor(0xED4245)
          .setTitle("🗑️ REMOVE ROLES")
          .setDescription("❌ Remove roles you no longer want!\n\n*Click the button below to manage your roles*")
          .addFields({ name: "What's this?", value: "Deselect roles and remove yourself from communities!" })
          .setFooter({ text: "SPIDEY BOT • Role Management" });

        const removeButton = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("remove_all_roles")
            .setLabel("🗑️ REMOVE ROLES")
            .setStyle(ButtonStyle.Danger)
            .setEmoji("❌")
        );
        channel.send({ embeds: [removeEmbed], components: [removeButton] });
        return res.json({ success: true, message: "Remove roles message posted to #" + channel.name });

      case 'levelRoles':
        // Create 100 level roles with gradient colors
        const guildConfig = loadConfig().guilds[guildId] || {};
        const levelRoles = {};
        let created = 0;

        const botRole = guild.members.me?.roles.highest;
        
        // Color gradient function
        const colorGradient = (level) => {
          const hue = (level / 100) * 360;
          const h = hue / 60;
          const c = 255;
          const x = c * (1 - Math.abs((h % 2) - 1));
          let r = 0, g = 0, b = 0;
          if (h >= 0 && h < 1) [r, g, b] = [c, x, 0];
          else if (h >= 1 && h < 2) [r, g, b] = [x, c, 0];
          else if (h >= 2 && h < 3) [r, g, b] = [0, c, x];
          else if (h >= 3 && h < 4) [r, g, b] = [0, x, c];
          else if (h >= 4 && h < 5) [r, g, b] = [x, 0, c];
          else [r, g, b] = [c, 0, x];
          return (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b);
        };

        // Numbered emoji function
        const getNumberedEmoji = (num) => {
          const numbers = ['0️⃣','1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣'];
          if (num < 10) return numbers[num];
          const tens = Math.floor(num / 10);
          const ones = num % 10;
          return numbers[tens] + numbers[ones];
        };

        // Post initial status message
        const levelStatusEmbed = new EmbedBuilder()
          .setColor(0x00D4FF)
          .setTitle("🎖️ Creating Level Roles (1-100)")
          .setDescription("⏳ This may take a few moments...\n\nCreating roles with gradient colors...");
        
        channel.send({ embeds: [levelStatusEmbed] }).catch(() => {});

        // Create roles asynchronously
        (async () => {
          try {
            for (let level = 1; level <= 100; level++) {
              try {
                const emoji = getNumberedEmoji(level);
                const roleName = `${emoji} Level ${level}`;

                const role = await guild.roles.create({
                  name: roleName,
                  color: colorGradient(level),
                  position: botRole ? botRole.position - 1 : 1
                });

                levelRoles[`level_${level}`] = role.id;
                created++;

                if (created % 20 === 0) {
                  console.log(`✅ Created ${created}/100 level roles`);
                }
              } catch (err) {
                console.error(`Failed to create level ${level} role: ${err.message}`);
              }
            }

            // Save to config
            const config = loadConfig();
            if (!config.guilds[guildId]) config.guilds[guildId] = {};
            config.guilds[guildId].levelRoles = levelRoles;
            fs.writeFileSync('config.json', JSON.stringify(config, null, 2));

            // Post completion message
            const completedEmbed = new EmbedBuilder()
              .setColor(0x00D4FF)
              .setTitle("✅ Level Roles Created")
              .setDescription(`Successfully created **${created}/100** level roles with gradient colors!\n\nMembers will display their level badge next to their name as they level up.`);
            
            channel.send({ embeds: [completedEmbed] }).catch(() => {});
          } catch (err) {
            console.error('Error creating level roles:', err);
            const errorEmbed = new EmbedBuilder()
              .setColor(0xED4245)
              .setTitle("❌ Error Creating Roles")
              .setDescription(`Failed to create all roles. Created: ${created}/100`);
            channel.send({ embeds: [errorEmbed] }).catch(() => {});
          }
        })();

        return res.json({ success: true, message: `Starting to create 100 level roles... (will create ${created} roles)` });

      default:
        return res.status(400).json({ error: "Unknown setup type" });
    }
  } catch (err) {
    console.error('Quick setup error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============== MODULAR FEATURE ROUTES ==============
const featuresRouter = createFeaturesRouter(client);
app.use('/api/features', featuresRouter);

const PORT = process.env.PORT || 5000;

// Health endpoint for Railway deployment checks. Keep this lightweight and
// independent of Discord readiness so Railway can verify the HTTP process.
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'spidey-bot',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Health/status endpoint
console.log('🔧 Registering /status endpoint');
app.get('/status', (req, res) => {
  res.json({
    uptime: process.uptime(),
    port: PORT,
    env: process.env.NODE_ENV || 'development',
    botLoggedIn,
    discordUser: client.user ? client.user.tag : null,
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Web server listening on port ${PORT}`);
});

// ============== ERROR & DISCONNECT HANDLERS (KEEP BOT ONLINE) ==============
// Handle client errors
client.on('error', err => {
  console.error('❌ Discord client error:', err);
});

// Handle disconnections and attempt auto-reconnect
client.on('disconnect', () => {
  console.warn('⚠️  Bot disconnected from Discord. Attempting to reconnect...');
  setTimeout(() => {
    if (!client.isReady()) {
      client.login(token).catch(err => console.error('Reconnection failed:', err));
    }
  }, 5000);
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err);
  // Don't exit - keep process alive
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  // Don't exit - keep process alive
});

// ============== REGISTER MODULAR FEATURE HANDLERS ==============
client.once('clientReady', () => {
  console.log('🔧 Running backward compatibility migration...');
  
  try {
    const config = loadConfig();
    let hasChanges = false;
    
    for (const [guildId, guildConfig] of Object.entries(config.guilds || {})) {
      const updates = {};
      
      if (guildConfig.welcomeChannelId && !guildConfig.serverMessages?.welcomeChannel) {
        updates.serverMessages = { ...guildConfig.serverMessages, welcomeChannel: guildConfig.welcomeChannelId };
        hasChanges = true;
      }
      if (guildConfig.welcomeMessage && !guildConfig.serverMessages?.welcomeMessage) {
        updates.serverMessages = { ...(updates.serverMessages || guildConfig.serverMessages), welcomeMessage: guildConfig.welcomeMessage };
        hasChanges = true;
      }
      if (guildConfig.customCommands && Object.keys(guildConfig.customCommands).length > 0 && !guildConfig.customCommandsData) {
        const customCommandsData = {};
        for (const [name, response] of Object.entries(guildConfig.customCommands)) {
          customCommandsData[name] = {
            name,
            response: typeof response === 'string' ? response : response.response || '',
            enabled: true,
            allowedRoles: [],
            cooldown: 0,
            aliases: [],
            description: '',
            category: 'general',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastUsedAt: null,
            useCount: 0
          };
        }
        updates.customCommandsData = customCommandsData;
        hasChanges = true;
      }
      if ((guildConfig.antiSpam || guildConfig.linkScanning || guildConfig.rateLimiting || guildConfig.profanityFilterEnabled || guildConfig.badWords || guildConfig.antiNuke || guildConfig.joinGate || guildConfig.raidProtection) && !guildConfig.serverGuard) {
        updates.serverGuard = {
          antiSpam: guildConfig.antiSpam || { enabled: true, messagesPerLimit: 5, action: 'warn' },
          linkScanning: guildConfig.linkScanning || { enabled: true, detectPhishing: true, blockScamSites: true, malwareDetection: true },
          rateLimiting: guildConfig.rateLimiting || { enabled: true, requestsPerMin: 100, dosProtection: true, action: 'throttle' },
          profanityFilter: { enabled: guildConfig.profanityFilterEnabled || false, action: 'delete' },
          badWords: guildConfig.badWords || [],
          antiNuke: guildConfig.antiNuke || { enabled: true, mode: 'monitor', maxActions: 10 },
          joinGate: guildConfig.joinGate || { enabled: true, accountAgeCheck: true, minAccountAge: 3, suspiciousAvatars: true, usernameAnalysis: true },
          raidProtection: guildConfig.raidProtection || { enabled: true, usersPerLimit: 10, banRaidUsers: false }
        };
        hasChanges = true;
      }
      
      if (Object.keys(updates).length > 0) {
        config.guilds[guildId] = { ...guildConfig, ...updates };
      }
    }
    
    if (hasChanges) {
      saveConfig(config);
      console.log('✅ Backward compatibility migration completed');
    } else {
      console.log('✅ No migration needed');
    }
  } catch (err) {
    console.error('❌ Migration error:', err.message);
  }

  console.log('🔧 Registering unified command/event handlers...');
  try { registerSpideyHandlers(client); console.log('✅ Core command/event handlers registered'); } catch (err) { console.error('❌ Failed to register core command/event handlers:', err.message); }
  try { automationRuntime.register(client); console.log('✅ Pro Automation Builder event handlers registered'); } catch (err) { console.error('❌ Failed to register automation handlers:', err.message); }


});

// ============== LOGIN (single attempt — avoid duplicate gateway sessions) ==============
let discordLoginStarted = false;
if (token && typeof token === 'string' && token.length > 0) {
  if (!discordLoginStarted) {
    discordLoginStarted = true;
    client.login(token).catch(err => {
      console.error('❌ Discord login error:', err);
      discordLoginStarted = false;
      console.log('⏰ Retrying login in 10 seconds...');
      setTimeout(() => {
        if (!client.isReady() && !discordLoginStarted) {
          discordLoginStarted = true;
          client.login(token).catch(e => {
            discordLoginStarted = false;
            console.error('Second login attempt failed:', e);
          });
        }
      }, 10000);
    });
  }
} else {
  console.log('⚠️  No Discord `TOKEN` provided — skipping bot login. Web server remains available.');
}
