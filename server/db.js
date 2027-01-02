
import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes("localhost")
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
  idleTimeoutMillis: 30000
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS notes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS chats (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS registered_devices (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_key TEXT NOT NULL,
      device_name VARCHAR(120) NOT NULL,
      device_type VARCHAR(40) NOT NULL,
      operating_system VARCHAR(100),
      browser VARCHAR(100),
      consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ,
      UNIQUE(user_id, device_key)
    );

    -- NEXORA CONTROL: pairing invitations
    CREATE TABLE IF NOT EXISTS control_pairing_codes (
      id SERIAL PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      created_by_admin INTEGER NOT NULL REFERENCES users(id),
      claimed_by_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      claimed_at TIMESTAMPTZ,
      approved_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- NEXORA CONTROL: explicitly approved devices
    CREATE TABLE IF NOT EXISTS control_devices (
      id SERIAL PRIMARY KEY,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pairing_id INTEGER UNIQUE REFERENCES control_pairing_codes(id) ON DELETE SET NULL,
      device_name VARCHAR(120) NOT NULL,
      device_type VARCHAR(40) NOT NULL,
      operating_system VARCHAR(100),
      browser VARCHAR(100),
      status VARCHAR(20) NOT NULL DEFAULT 'connected'
        CHECK (status IN ('connected', 'disconnected', 'revoked')),
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      paired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ
    );

    -- NEXORA CONTROL: security and activity history
    CREATE TABLE IF NOT EXISTS control_audit_logs (
      id SERIAL PRIMARY KEY,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      device_id INTEGER REFERENCES control_devices(id) ON DELETE SET NULL,
      action VARCHAR(80) NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_control_pairing_expiry
      ON control_pairing_codes(expires_at);

    CREATE INDEX IF NOT EXISTS idx_control_devices_owner
      ON control_devices(owner_user_id);

    CREATE INDEX IF NOT EXISTS idx_control_devices_status
      ON control_devices(status);

    CREATE INDEX IF NOT EXISTS idx_control_audit_created
      ON control_audit_logs(created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_control_audit_device
      ON control_audit_logs(device_id);
  `);
}
