"use strict";
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");
const admin = require("firebase-admin");
const { z } = require("zod");

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: (process.env.ALLOWED_ORIGINS || "https://spidey-bot.com").split(",").map(x => x.trim()), credentials: false }));
app.use(express.json({ limit: "32kb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: "draft-8", legacyHeaders: false }));

const port = Number(process.env.PORT || 8080);
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000
}) : null;

let firebaseReady = false;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const credentials = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    admin.initializeApp({ credential: admin.credential.cert(credentials) });
    firebaseReady = true;
  }
} catch (error) {
  console.error("[together] Firebase configuration is invalid:", error.message);
}

app.get("/public-config", (_req, res) => {
  try {
    const firebase = process.env.FIREBASE_WEB_CONFIG ? JSON.parse(process.env.FIREBASE_WEB_CONFIG) : null;
    if (!firebase || !firebase.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) {
      return res.status(503).json({ error: "Together sign-in is not configured yet." });
    }
    res.set("Cache-Control", "public, max-age=300");
    res.json({ firebase });
  } catch {
    res.status(503).json({ error: "Together sign-in configuration is invalid." });
  }
});

app.get("/health", async (_req, res) => {
  let database = "not_configured";
  if (pool) {
    try { await pool.query("SELECT 1"); database = "ok"; }
    catch { database = "unavailable"; }
  }
  res.status(database === "unavailable" ? 503 : 200).json({
    service: "together-api",
    status: database === "unavailable" ? "degraded" : "ok",
    database,
    authentication: firebaseReady ? "configured" : "not_configured"
  });
});

async function requireReady(_req, res, next) {
  if (!pool || !firebaseReady) return res.status(503).json({ error: "Together API is not configured yet." });
  next();
}
async function requireUser(req, res, next) {
  try {
    const header = req.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).json({ error: "Sign-in required." });
    req.user = await admin.auth().verifyIdToken(match[1], true);
    if (!req.user.email_verified) return res.status(403).json({ error: "Please verify your email address before using Together." });
    next();
  } catch {
    return res.status(401).json({ error: "Your session is invalid or has expired." });
  }
}
app.use("/v1", requireReady, requireUser);

app.get("/v1/me", async (req, res, next) => {
  try {
    const result = await pool.query(
      "INSERT INTO together.accounts(firebase_uid, email) VALUES($1,$2) ON CONFLICT(firebase_uid) DO UPDATE SET email=EXCLUDED.email, updated_at=now() RETURNING id, display_name, created_at",
      [req.user.uid, req.user.email || null]
    );
    res.json({ account: result.rows[0] });
  } catch (error) { next(error); }
});

app.patch("/v1/me", async (req, res, next) => {
  const parsed = z.object({ displayName: z.string().trim().min(1).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a name between 1 and 60 characters." });
  try {
    const result = await pool.query(
      `INSERT INTO together.accounts(firebase_uid, email, display_name)
       VALUES($1,$2,$3)
       ON CONFLICT(firebase_uid) DO UPDATE
       SET email=EXCLUDED.email, display_name=EXCLUDED.display_name, updated_at=now()
       RETURNING id, display_name, created_at`,
      [req.user.uid, req.user.email || null, parsed.data.displayName]
    );
    res.json({ account: result.rows[0] });
  } catch (error) { next(error); }
});

app.post("/v1/me/profile", async (req, res, next) => {
  const parsed = z.object({ displayName: z.string().trim().min(1).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a name between 1 and 60 characters." });
  try {
    const result = await pool.query(
      `INSERT INTO together.accounts(firebase_uid, email, display_name)
       VALUES($1,$2,$3)
       ON CONFLICT(firebase_uid) DO UPDATE
       SET email=EXCLUDED.email, display_name=EXCLUDED.display_name, updated_at=now()
       RETURNING id, display_name, created_at`,
      [req.user.uid, req.user.email || null, parsed.data.displayName]
    );
    res.json({ account: result.rows[0] });
  } catch (error) { next(error); }
});

app.get("/v1/circles", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.name, m.role, m.status
       FROM together.circle_members m JOIN together.circles c ON c.id=m.circle_id
       JOIN together.accounts a ON a.id=m.account_id
       WHERE a.firebase_uid=$1 AND m.status='active' ORDER BY c.created_at`,
      [req.user.uid]
    );
    res.json({ circles: result.rows });
  } catch (error) { next(error); }
});

app.post("/v1/location/sharing", async (req, res, next) => {
  const parsed = z.object({ circleId: z.string().uuid(), enabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid sharing settings." });
  try {
    const { circleId, enabled } = parsed.data;
    const membership = await pool.query(
      `SELECT m.id FROM together.circle_members m
       JOIN together.accounts a ON a.id=m.account_id
       WHERE a.firebase_uid=$1 AND m.circle_id=$2 AND m.status='active' AND m.role <> 'child'`,
      [req.user.uid, circleId]
    );
    if (!membership.rowCount) return res.status(403).json({ error: "Only an adult member can change their own sharing setting." });
    await pool.query(
      `INSERT INTO together.sharing_preferences(member_id, location_enabled, updated_at)
       VALUES($1,$2,now()) ON CONFLICT(member_id) DO UPDATE SET location_enabled=EXCLUDED.location_enabled, updated_at=now()`,
      [membership.rows[0].id, enabled]
    );
    await pool.query(
      "INSERT INTO together.audit_events(actor_uid, event_type, circle_id, metadata) VALUES($1,$2,$3,$4)",
      [req.user.uid, enabled ? "location_sharing_enabled" : "location_sharing_disabled", circleId, JSON.stringify({ source: "member_control" })]
    );
    res.json({ sharingEnabled: enabled });
  } catch (error) { next(error); }
});

app.post("/v1/location/update", async (req, res, next) => {
  const schema = z.object({
    circleId: z.string().uuid(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().positive().max(100000),
    source: z.enum(["gps", "wifi", "cellular", "fused"]),
    capturedAt: z.string().datetime()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Location payload is invalid." });
  try {
    const v = parsed.data;
    const member = await pool.query(
      `SELECT m.id FROM together.circle_members m
       JOIN together.accounts a ON a.id=m.account_id
       JOIN together.sharing_preferences p ON p.member_id=m.id AND p.location_enabled=true
       WHERE a.firebase_uid=$1 AND m.circle_id=$2 AND m.status='active' AND m.role <> 'child'`,
      [req.user.uid, v.circleId]
    );
    if (!member.rowCount) return res.status(403).json({ error: "Location sharing is not enabled for this account and circle." });
    await pool.query(
      `INSERT INTO together.location_updates(member_id, circle_id, latitude, longitude, accuracy_m, source, captured_at)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [member.rows[0].id, v.circleId, v.latitude, v.longitude, v.accuracyMeters, v.source, v.capturedAt]
    );
    res.status(202).json({ accepted: true });
  } catch (error) { next(error); }
});

app.get("/v1/circles/:circleId/locations", async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.circleId).success) return res.status(400).json({ error: "Invalid circle." });
  try {
    const result = await pool.query(
      `SELECT a.display_name, l.latitude, l.longitude, l.accuracy_m AS "accuracyMeters",
        l.source, l.captured_at AS "capturedAt"
       FROM together.location_updates l
       JOIN together.circle_members m ON m.id=l.member_id AND m.circle_id=l.circle_id AND m.status='active'
       JOIN together.accounts a ON a.id=m.account_id
       JOIN together.accounts viewer ON viewer.firebase_uid=$2
       JOIN together.circle_members vm ON vm.account_id=viewer.id AND vm.circle_id=l.circle_id AND vm.status='active'
       JOIN together.sharing_preferences p ON p.member_id=m.id AND p.location_enabled=true
       WHERE l.circle_id=$1 AND l.captured_at > now() - interval '24 hours'
       ORDER BY l.captured_at DESC`,
      [req.params.circleId, req.user.uid]
    );
    res.json({ locations: result.rows });
  } catch (error) { next(error); }
});

app.use((error, _req, res, _next) => {
  console.error("[together] request failed:", error.message);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});
app.listen(port, "0.0.0.0", () => console.log(`[together] API listening on ${port}`));
