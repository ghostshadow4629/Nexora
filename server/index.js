
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { randomBytes, createHash } from "crypto";

import { pool, initDb } from "./db.js";
import {
  makeToken,
  requireAuth,
  requireAdmin
} from "./auth.js";

const app = express();
const PORT = process.env.PORT || 10000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));

app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false
}));

// ======================================================
// HELPERS
// ======================================================

function hashPairingCode(code) {
  return createHash("sha256")
    .update(String(code).trim().toUpperCase())
    .digest("hex");
}

const ALLOWED_DEVICE_PERMISSIONS = [
  "device_info",
  "connection_status"
];

// ======================================================
// HEALTH CHECK
// ======================================================

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Nexora"
  });
});

// ======================================================
// ACCOUNT REGISTRATION
// ======================================================

app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body.name || "")
      .trim()
      .slice(0, 80);

    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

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

    const configuredAdminEmail = String(
      process.env.ADMIN_EMAIL || ""
    ).trim().toLowerCase();

    const role = configuredAdminEmail === email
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

  } catch (error) {
    console.error("Register:", error);

    res.status(500).json({
      error: "Could not create account. Please try again."
    });
  }
});

// ======================================================
// ACCOUNT LOGIN
// ======================================================

app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

    const password = String(req.body.password || "");

    const result = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    const user = result.rows[0];

    if (
      !user ||
      !(await bcrypt.compare(password, user.password_hash))
    ) {
      return res.status(401).json({
        error: "Email or password is incorrect."
      });
    }

    const configuredAdminEmail = String(
      process.env.ADMIN_EMAIL || ""
    ).trim().toLowerCase();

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

  } catch (error) {
    console.error("Login:", error);

    res.status(500).json({
      error: "Unable to log in right now."
    });
  }
});

// ======================================================
// CURRENT USER
// ======================================================

app.get("/api/me", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id,name,email,role,created_at
       FROM users
       WHERE id=$1`,
      [req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "Account not found."
      });
    }

    res.json({
      user: result.rows[0]
    });

  } catch (error) {
    console.error("Current user:", error);

    res.status(500).json({
      error: "Could not load your account."
    });
  }
});

// ======================================================
// EXISTING DEVICE REGISTRATION — USER CONSENT
// ======================================================

app.post("/api/devices/register", requireAuth, async (req, res) => {
  try {
    const deviceKey = String(req.body.deviceKey || "").trim();

    const deviceName = String(req.body.deviceName || "")
      .trim()
      .slice(0, 120);

    const deviceType = String(req.body.deviceType || "")
      .trim()
      .slice(0, 40);

    const operatingSystem = String(req.body.operatingSystem || "")
      .trim()
      .slice(0, 100);

    const browser = String(req.body.browser || "")
      .trim()
      .slice(0, 100);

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
       RETURNING id,device_name,device_type,operating_system,
                 browser,consent_at,last_seen`,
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

  } catch (error) {
    console.error("Device registration:", error);

    res.status(500).json({
      error: "Could not register this device."
    });
  }
});

// ======================================================
// USER: LIST THEIR OWN REGISTERED DEVICES
// ======================================================

app.get("/api/devices/me", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id,device_key,device_name,device_type,
              operating_system,browser,consent_at,
              last_seen,revoked_at
       FROM registered_devices
       WHERE user_id=$1
       ORDER BY last_seen DESC`,
      [req.user.id]
    );

    res.json({
      devices: result.rows
    });

  } catch (error) {
    console.error("My devices:", error);

    res.status(500).json({
      error: "Could not load your devices."
    });
  }
});

// ======================================================
// USER: WITHDRAW DEVICE CONSENT
// ======================================================

app.delete("/api/devices/:id", requireAuth, async (req, res) => {
  try {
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

    res.json({
      ok: true
    });

  } catch (error) {
    console.error("Device removal:", error);

    res.status(500).json({
      error: "Could not remove device registration."
    });
  }
});

// ======================================================
// ADMIN: VIEW ALL CONSENTED DEVICES
// ======================================================

app.get(
  "/api/admin/devices",
  requireAuth,
  requireAdmin,
  async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT d.id,d.device_name,d.device_type,
                d.operating_system,d.browser,d.consent_at,
                d.last_seen,d.revoked_at,
                u.name AS user_name,
                u.email AS user_email
         FROM registered_devices d
         JOIN users u ON u.id=d.user_id
         ORDER BY d.last_seen DESC`
      );

      res.json({
        devices: result.rows
      });

    } catch (error) {
      console.error("Admin devices:", error);

      res.status(500).json({
        error: "Could not load registered devices."
      });
    }
  }
);

// ======================================================
// ADMIN: REMOVE A REGISTERED DEVICE
// ======================================================

app.delete(
  "/api/admin/devices/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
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

      res.json({
        ok: true
      });

    } catch (error) {
      console.error("Admin device removal:", error);

      res.status(500).json({
        error: "Could not remove device registration."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — ADMIN CREATES PAIRING CODE
// ======================================================

app.post(
  "/api/control/pairings",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const code = randomBytes(8)
        .toString("hex")
        .toUpperCase();

      const codeHash = hashPairingCode(code);

      await pool.query(
        `INSERT INTO control_pairing_codes
         (code_hash,created_by_admin,expires_at)
         VALUES($1,$2,NOW() + INTERVAL '10 minutes')`,
        [codeHash, req.admin.id]
      );

      await pool.query(
        `INSERT INTO control_audit_logs
         (actor_user_id,action,details)
         VALUES($1,$2,$3)`,
        [
          req.admin.id,
          "pairing_code_created",
          JSON.stringify({
            expiresInMinutes: 10
          })
        ]
      );

      res.status(201).json({
        ok: true,
        code,
        expiresInMinutes: 10
      });

    } catch (error) {
      console.error("Pairing creation:", error);

      res.status(500).json({
        error: "Could not create a pairing code."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — OWNER PREVIEWS PAIRING CODE
// ======================================================

app.get(
  "/api/control/pairings/:code",
  requireAuth,
  async (req, res) => {
    try {
      const code = String(req.params.code || "")
        .trim()
        .toUpperCase();

      if (!/^[A-F0-9]{16}$/.test(code)) {
        return res.status(400).json({
          error: "Invalid pairing code."
        });
      }

      const result = await pool.query(
        `SELECT id,expires_at,created_at
         FROM control_pairing_codes
         WHERE code_hash=$1
           AND expires_at > NOW()
           AND claimed_at IS NULL
           AND revoked_at IS NULL`,
        [hashPairingCode(code)]
      );

      if (!result.rowCount) {
        return res.status(404).json({
          error: "This pairing code is invalid, expired or already used."
        });
      }

      res.json({
        valid: true,
        expiresAt: result.rows[0].expires_at,
        permissionsAvailable: ALLOWED_DEVICE_PERMISSIONS
      });

    } catch (error) {
      console.error("Pairing preview:", error);

      res.status(500).json({
        error: "Could not check this pairing code."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — DEVICE OWNER APPROVES PAIRING
// ======================================================

app.post(
  "/api/control/pairings/:code/approve",
  requireAuth,
  async (req, res) => {
    let client;

    try {
      const code = String(req.params.code || "")
        .trim()
        .toUpperCase();

      if (!/^[A-F0-9]{16}$/.test(code)) {
        return res.status(400).json({
          error: "Invalid pairing code."
        });
      }

      const deviceName = String(req.body.deviceName || "")
        .trim()
        .slice(0, 120);

      const deviceType = String(req.body.deviceType || "")
        .trim()
        .slice(0, 40);

      const operatingSystem = String(req.body.operatingSystem || "")
        .trim()
        .slice(0, 100);

      const browser = String(req.body.browser || "")
        .trim()
        .slice(0, 100);

      if (!deviceName || !deviceType) {
        return res.status(400).json({
          error: "Device name and type are required."
        });
      }

      const requested = Array.isArray(req.body.permissions)
        ? req.body.permissions
        : [];

      const permissions = [
        ...new Set(
          requested.filter(permission =>
            ALLOWED_DEVICE_PERMISSIONS.includes(permission)
          )
        )
      ];

      client = await pool.connect();

      await client.query("BEGIN");

      const pairing = await client.query(
        `SELECT id
         FROM control_pairing_codes
         WHERE code_hash=$1
           AND expires_at > NOW()
           AND claimed_at IS NULL
           AND revoked_at IS NULL
         FOR UPDATE`,
        [hashPairingCode(code)]
      );

      if (!pairing.rowCount) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "This pairing code is invalid, expired or already used."
        });
      }

      const pairingId = pairing.rows[0].id;

      const inserted = await client.query(
        `INSERT INTO control_devices
         (owner_user_id,pairing_id,device_name,device_type,
          operating_system,browser,permissions,status,last_seen)
         VALUES($1,$2,$3,$4,$5,$6,$7,'connected',NOW())
         RETURNING id,device_name,device_type,operating_system,
                   browser,permissions,status,paired_at,last_seen`,
        [
          req.user.id,
          pairingId,
          deviceName,
          deviceType,
          operatingSystem,
          browser,
          JSON.stringify(permissions)
        ]
      );

      await client.query(
        `UPDATE control_pairing_codes
         SET claimed_by_user=$1,
             claimed_at=NOW(),
             approved_at=NOW()
         WHERE id=$2`,
        [req.user.id, pairingId]
      );

      await client.query(
        `INSERT INTO control_audit_logs
         (actor_user_id,device_id,action,details)
         VALUES($1,$2,$3,$4)`,
        [
          req.user.id,
          inserted.rows[0].id,
          "device_pairing_approved",
          JSON.stringify({ permissions })
        ]
      );

      await client.query("COMMIT");

      res.status(201).json({
        ok: true,
        device: inserted.rows[0]
      });

    } catch (error) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error("Pairing approval:", error);

      res.status(500).json({
        error: "Could not approve this device pairing."
      });

    } finally {
      if (client) {
        client.release();
      }
    }
  }
);

// ======================================================
// NEXORA CONTROL — ADMIN VIEWS PAIRED DEVICES
// ======================================================

app.get(
  "/api/control/devices",
  requireAuth,
  requireAdmin,
  async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT d.id,d.owner_user_id,d.device_name,
                d.device_type,d.operating_system,d.browser,
                d.status,d.permissions,d.paired_at,
                d.last_seen,d.revoked_at,
                u.name AS owner_name,
                u.email AS owner_email
         FROM control_devices d
         JOIN users u ON u.id=d.owner_user_id
         ORDER BY d.paired_at DESC`
      );

      res.json({
        devices: result.rows
      });

    } catch (error) {
      console.error("Control devices:", error);

      res.status(500).json({
        error: "Could not load paired devices."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — OWNER REVOKES THEIR DEVICE
// ======================================================

app.delete(
  "/api/control/devices/:id",
  requireAuth,
  async (req, res) => {
    try {
      const result = await pool.query(
        `UPDATE control_devices
         SET status='revoked',
             revoked_at=NOW()
         WHERE id=$1
           AND owner_user_id=$2
           AND status <> 'revoked'
         RETURNING id`,
        [req.params.id, req.user.id]
      );

      if (!result.rowCount) {
        return res.status(404).json({
          error: "Paired device not found."
        });
      }

      await pool.query(
        `INSERT INTO control_audit_logs
         (actor_user_id,device_id,action)
         VALUES($1,$2,$3)`,
        [
          req.user.id,
          result.rows[0].id,
          "device_access_revoked_by_owner"
        ]
      );

      res.json({
        ok: true
      });

    } catch (error) {
      console.error("Owner revocation:", error);

      res.status(500).json({
        error: "Could not revoke device access."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — ADMIN REVOKES A PAIRED DEVICE
// ======================================================

app.delete(
  "/api/control/admin/devices/:id",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `UPDATE control_devices
         SET status='revoked',
             revoked_at=NOW()
         WHERE id=$1
           AND status <> 'revoked'
         RETURNING id`,
        [req.params.id]
      );

      if (!result.rowCount) {
        return res.status(404).json({
          error: "Paired device not found."
        });
      }

      await pool.query(
        `INSERT INTO control_audit_logs
         (actor_user_id,device_id,action)
         VALUES($1,$2,$3)`,
        [
          req.admin.id,
          result.rows[0].id,
          "device_access_revoked_by_admin"
        ]
      );

      res.json({
        ok: true
      });

    } catch (error) {
      console.error("Admin revocation:", error);

      res.status(500).json({
        error: "Could not revoke device access."
      });
    }
  }
);

// ======================================================
// NEXORA CONTROL — ADMIN SECURITY LOGS
// ======================================================

app.get(
  "/api/control/logs",
  requireAuth,
  requireAdmin,
  async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT l.id,l.action,l.details,l.created_at,
                u.name AS actor_name,
                u.email AS actor_email,
                d.device_name
         FROM control_audit_logs l
         LEFT JOIN users u ON u.id=l.actor_user_id
         LEFT JOIN control_devices d ON d.id=l.device_id
         ORDER BY l.created_at DESC
         LIMIT 200`
      );

      res.json({
        logs: result.rows
      });

    } catch (error) {
      console.error("Control logs:", error);

      res.status(500).json({
        error: "Could not load security logs."
      });
    }
  }
);

// ======================================================
// NOTES
// ======================================================

app.get("/api/notes", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id,title,body,created_at,updated_at
       FROM notes
       WHERE user_id=$1
       ORDER BY updated_at DESC`,
      [req.user.id]
    );

    res.json({
      notes: result.rows
    });

  } catch (error) {
    console.error("Notes:", error);

    res.status(500).json({
      error: "Could not load notes."
    });
  }
});

app.post("/api/notes", requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "")
      .trim()
      .slice(0, 160);

    const body = String(req.body.body || "")
      .slice(0, 20000);

    if (!title) {
      return res.status(400).json({
        error: "A note title is required."
      });
    }

    const result = await pool.query(
      `INSERT INTO notes(user_id,title,body)
       VALUES($1,$2,$3)
       RETURNING id,title,body,created_at,updated_at`,
      [req.user.id, title, body]
    );

    res.status(201).json({
      note: result.rows[0]
    });

  } catch (error) {
    console.error("Create note:", error);

    res.status(500).json({
      error: "Could not create note."
    });
  }
});

app.put("/api/notes/:id", requireAuth, async (req, res) => {
  try {
    const title = String(req.body.title || "")
      .trim()
      .slice(0, 160);

    const body = String(req.body.body || "")
      .slice(0, 20000);

    if (!title) {
      return res.status(400).json({
        error: "A note title is required."
      });
    }

    const result = await pool.query(
      `UPDATE notes
       SET title=$1,body=$2,updated_at=NOW()
       WHERE id=$3 AND user_id=$4
       RETURNING id,title,body,created_at,updated_at`,
      [title, body, req.params.id, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "Note not found."
      });
    }

    res.json({
      note: result.rows[0]
    });

  } catch (error) {
    console.error("Update note:", error);

    res.status(500).json({
      error: "Could not update note."
    });
  }
});

app.delete("/api/notes/:id", requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM notes WHERE id=$1 AND user_id=$2 RETURNING id",
      [req.params.id, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "Note not found."
      });
    }

    res.json({
      ok: true
    });

  } catch (error) {
    console.error("Delete note:", error);

    res.status(500).json({
      error: "Could not delete note."
    });
  }
});

// ======================================================
// AI ASSISTANT — OPENROUTER
// ======================================================

app.post("/api/ai/chat", requireAuth, async (req, res) => {
  const prompt = String(req.body.message || "")
    .trim()
    .slice(0, 6000);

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
            {
              role: "user",
              content: prompt
            }
          ]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error?.message ||
        `AI provider returned ${response.status}`
      );
    }

    const answer =
      data.choices?.[0]?.message?.content ||
      "I couldn't generate a response.";

    await pool.query(
      "INSERT INTO chats(user_id,prompt,answer) VALUES($1,$2,$3)",
      [req.user.id, prompt, answer]
    );

    res.json({
      answer
    });

  } catch (error) {
    console.error("AI:", error.message);

    res.status(502).json({
      error: "The AI service could not respond. Check your API key and try again."
    });
  }
});

// ======================================================
// ADMIN OVERVIEW
// ======================================================

app.get(
  "/api/admin/overview",
  requireAuth,
  requireAdmin,
  async (_req, res) => {
    try {
      const [users, notes, chats, latest] = await Promise.all([
        pool.query("SELECT COUNT(*)::int AS count FROM users"),
        pool.query("SELECT COUNT(*)::int AS count FROM notes"),
        pool.query("SELECT COUNT(*)::int AS count FROM chats"),
        pool.query(
          `SELECT id,name,email,role,created_at
           FROM users
           ORDER BY created_at DESC
           LIMIT 12`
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

    } catch (error) {
      console.error("Admin overview:", error);

      res.status(500).json({
        error: "Could not load admin overview."
      });
    }
  }
);

// ======================================================
// FRONTEND
// ======================================================

app.use(express.static(path.join(__dirname, "../dist")));

app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "../dist/index.html")
  );
});

// ======================================================
// START SERVER
// ======================================================

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Nexora listening on ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
