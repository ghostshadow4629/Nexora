import { randomBytes, createHash } from "crypto";
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { pool, initDb } from "./db.js";
import { makeToken, requireAuth, requireAdmin } from "./auth.js";

const app = express();
const PORT = process.env.PORT || 10000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
function hashPairingCode(code) {
  return createHash("sha256")
    .update(String(code).trim().toUpperCase())
    .digest("hex");
}

const ALLOWED_DEVICE_PERMISSIONS = [
  "device_info",
  "connection_status"
];
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));

app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false
}));

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, service: "Nexora" })
);

// ACCOUNT REGISTRATION
app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim().slice(0, 80);
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (
      name.length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 8
    ) {
      return res.status(400).json({
        error: "Enter a name, valid email and password of at least 8 characters."
      });
    }

    const exists = await pool.query(
      "SELECT id FROM users WHERE email=$1",
      [email]
    );

    if (exists.rowCount) {
      return res.status(409).json({
        error: "An account with that email already exists."
      });
    }

    const hash = await bcrypt.hash(password, 12);
    const role = process.env.ADMIN_EMAIL?.toLowerCase() === email
      ? "admin"
      : "user";

    const result = await pool.query(
      `INSERT INTO users(name,email,password_hash,role)
       VALUES($1,$2,$3,$4)
       RETURNING id,name,email,role,created_at`,
      [name, email, hash, role]
    );

    const user = result.rows[0];

    res.status(201).json({
      token: makeToken(user),
      user
    });
  } catch (e) {
    console.error("register:", e);
    res.status(500).json({
      error: "Could not create account. Please try again."
    });
  }
});

// ACCOUNT LOGIN
app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const result = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({
        error: "Email or password is incorrect."
      });
    }
const configuredAdminEmail = String(process.env.ADMIN_EMAIL || "")
  .trim()
  .toLowerCase();

if (configuredAdminEmail && email === configuredAdminEmail) {
  await pool.query(
    "UPDATE users SET role='admin' WHERE id=$1",
    [user.id]
  );

  user.role = "admin";
}
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    res.json({
      token: makeToken(safeUser),
      user: safeUser
    });
  } catch (e) {
    console.error("login:", e);
    res.status(500).json({
      error: "Unable to log in right now."
    });
  }
});

// CURRENT USER
app.get("/api/me", requireAuth, async (req, res) => {
  const r = await pool.query(
    "SELECT id,name,email,role,created_at FROM users WHERE id=$1",
    [req.user.id]
  );

  if (!r.rowCount) {
    return res.status(404).json({ error: "Account not found." });
  }

  res.json({ user: r.rows[0] });
});

// REGISTER A DEVICE — ONLY AFTER USER CONSENT
app.post("/api/devices/register", requireAuth, async (req, res) => {
  try {
    const deviceKey = String(req.body.deviceKey || "").trim();
    const deviceName = String(req.body.deviceName || "").trim().slice(0, 120);
    const deviceType = String(req.body.deviceType || "").trim().slice(0, 40);
    const operatingSystem = String(req.body.operatingSystem || "").trim().slice(0, 100);
    const browser = String(req.body.browser || "").trim().slice(0, 100);

    if (
      deviceKey.length < 16 ||
      deviceKey.length > 100 ||
      !deviceName ||
      !deviceType
    ) {
      return res.status(400).json({
        error: "Valid device information is required."
      });
    }

    const result = await pool.query(
      `INSERT INTO registered_devices
       (user_id,device_key,device_name,device_type,operating_system,browser)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(user_id,device_key)
       DO UPDATE SET
         device_name=EXCLUDED.device_name,
         device_type=EXCLUDED.device_type,
         operating_system=EXCLUDED.operating_system,
         browser=EXCLUDED.browser,
         consent_at=NOW(),
         last_seen=NOW(),
         revoked_at=NULL
       RETURNING id,device_name,device_type,operating_system,browser,consent_at,last_seen`,
      [
        req.user.id,
        deviceKey,
        deviceName,
        deviceType,
        operatingSystem,
        browser
      ]
    );

    res.status(201).json({
      ok: true,
      device: result.rows[0]
    });
  } catch (e) {
    console.error("device registration:", e);
    res.status(500).json({
      error: "Could not register this device."
    });
  }
});

// LIST THE SIGNED-IN USER'S OWN DEVICES
app.get("/api/devices/me", requireAuth, async (req, res) => {
  const result = await pool.query(
    `SELECT id,device_key,device_name,device_type,operating_system,browser,
            consent_at,last_seen,revoked_at
     FROM registered_devices
     WHERE user_id=$1
     ORDER BY last_seen DESC`,
    [req.user.id]
  );

  res.json({ devices: result.rows });
});

// USER WITHDRAWS CONSENT FOR THEIR DEVICE
app.delete("/api/devices/:id", requireAuth, async (req, res) => {
  const result = await pool.query(
    `DELETE FROM registered_devices
     WHERE id=$1 AND user_id=$2
     RETURNING id`,
    [req.params.id, req.user.id]
  );

  if (!result.rowCount) {
    return res.status(404).json({
      error: "Device registration not found."
    });
  }

  res.json({ ok: true });
});

// ADMIN: VIEW ALL CONSENTED DEVICES
app.get("/api/admin/devices", requireAuth, requireAdmin, async (_req, res) => {
  const result = await pool.query(
    `SELECT d.id,d.device_name,d.device_type,d.operating_system,
            d.browser,d.consent_at,d.last_seen,d.revoked_at,
            u.name AS user_name,u.email AS user_email
     FROM registered_devices d
     JOIN users u ON u.id=d.user_id
     ORDER BY d.last_seen DESC`
  );

  res.json({ devices: result.rows });
});

// ADMIN: REMOVE A DEVICE REGISTRATION
app.delete("/api/admin/devices/:id", requireAuth, requireAdmin, async (req, res) => {
  const result = await pool.query(
    `DELETE FROM registered_devices
     WHERE id=$1
     RETURNING id`,
    [req.params.id]
  );

  if (!result.rowCount) {
    return res.status(404).json({
      error: "Device registration not found."
    });
  }

  res.json({ ok: true });
});

// NOTES
app.get("/api/notes", requireAuth, async (req, res) => {
  const r = await pool.query(
    `SELECT id,title,body,created_at,updated_at
     FROM notes WHERE user_id=$1 ORDER BY updated_at DESC`,
    [req.user.id]
  );

  res.json({ notes: r.rows });
});

app.post("/api/notes", requireAuth, async (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 160);
  const body = String(req.body.body || "").slice(0, 20000);

  if (!title) {
    return res.status(400).json({
      error: "A note title is required."
    });
  }

  const r = await pool.query(
    `INSERT INTO notes(user_id,title,body)
     VALUES($1,$2,$3)
     RETURNING id,title,body,created_at,updated_at`,
    [req.user.id, title, body]
  );

  res.status(201).json({ note: r.rows[0] });
});

app.put("/api/notes/:id", requireAuth, async (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 160);
  const body = String(req.body.body || "").slice(0, 20000);

  const r = await pool.query(
    `UPDATE notes SET title=$1,body=$2,updated_at=NOW()
     WHERE id=$3 AND user_id=$4
     RETURNING id,title,body,created_at,updated_at`,
    [title, body, req.params.id, req.user.id]
  );

  if (!r.rowCount) {
    return res.status(404).json({ error: "Note not found." });
  }

  res.json({ note: r.rows[0] });
});

app.delete("/api/notes/:id", requireAuth, async (req, res) => {
  const r = await pool.query(
    "DELETE FROM notes WHERE id=$1 AND user_id=$2",
    [req.params.id, req.user.id]
  );

  if (!r.rowCount) {
    return res.status(404).json({ error: "Note not found." });
  }

  res.json({ ok: true });
});

// AI ASSISTANT
app.post("/api/ai/chat", requireAuth, async (req, res) => {
  const prompt = String(req.body.message || "").trim().slice(0, 6000);

  if (!prompt) {
    return res.status(400).json({
      error: "Write a message first."
    });
  }

  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(503).json({
      error: "AI is not configured yet. Add OPENROUTER_API_KEY in Render Environment settings."
    });
  }

  try {
    const response = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://nexora.onrender.com",
          "X-Title": "Nexora"
        },
        body: JSON.stringify({
          model: process.env.OPENROUTER_MODEL || "openrouter/free",
          messages: [
            {
              role: "system",
              content: "You are Nexora's helpful, clear and friendly AI assistant."
            },
            { role: "user", content: prompt }
          ]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || `AI provider returned ${response.status}`);
    }

    const answer = data.choices?.[0]?.message?.content ||
      "I couldn't generate a response.";

    await pool.query(
      "INSERT INTO chats(user_id,prompt,answer) VALUES($1,$2,$3)",
      [req.user.id, prompt, answer]
    );

    res.json({ answer });
  } catch (e) {
    console.error("AI:", e.message);
    res.status(502).json({
      error: "The AI service could not respond. Check your API key and try again."
    });
  }
});

// ADMIN OVERVIEW
app.get("/api/admin/overview", requireAuth, requireAdmin, async (_req, res) => {
  const [users, notes, chats, latest] = await Promise.all([
    pool.query("SELECT COUNT(*)::int AS count FROM users"),
    pool.query("SELECT COUNT(*)::int AS count FROM notes"),
    pool.query("SELECT COUNT(*)::int AS count FROM chats"),
    pool.query(
      `SELECT id,name,email,role,created_at
       FROM users ORDER BY created_at DESC LIMIT 12`
    )
  ]);

  res.json({
    stats: {
      users: users.rows[0].count,
      notes: notes.rows[0].count,
      chats: chats.rows[0].count
    },
    latestUsers: latest.rows
  });
});

// FRONTEND
app.use(express.static(path.join(__dirname, "../dist")));

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../dist/index.html"));
});

initDb()
  .then(() => {
    app.listen(PORT, () => console.log(`Nexora listening on ${PORT}`));
  })
  .catch(e => {
    console.error("Database initialization failed:", e);
    process.exit(1);
  });
