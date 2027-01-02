import React, { useEffect, useState } from "react";

const API = "/api";

async function controlRequest(path, token, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "The request could not be completed.");
  }

  return data;
}

function dateText(value) {
  if (!value) return "Not available";

  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : date.toLocaleString();
}

function permissionText(permission) {
  const names = {
    device_info: "Device information",
    connection_status: "Connection status"
  };

  return names[permission] || permission;
}

export default function NexoraControl({ token, user }) {
  const [devices, setDevices] = useState([]);
  const [logs, setLogs] = useState([]);
  const [code, setCode] = useState("");
  const [codeExpiry, setCodeExpiry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadControlData() {
    setLoading(true);
    setError("");

    try {
      const [deviceData, logData] = await Promise.all([
        controlRequest("/control/devices", token),
        controlRequest("/control/logs", token)
      ]);

      setDevices(deviceData.devices || []);
      setLogs(logData.logs || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user?.role === "admin" && token) {
      loadControlData();
    }
  }, [token, user?.role]);

  async function createPairingCode() {
    setCreating(true);
    setError("");
    setNotice("");
    setCode("");
    setCodeExpiry(null);

    try {
      const data = await controlRequest(
        "/control/pairings",
        token,
        { method: "POST" }
      );

      setCode(data.code);
      setCodeExpiry(data.expiresInMinutes || 10);
      setNotice("Pairing code created. Share it only with the device owner.");
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function revokeDevice(device) {
    const confirmed = window.confirm(
      `Revoke Nexora pairing for ${device.device_name}?`
    );

    if (!confirmed) return;

    setError("");
    setNotice("");

    try {
      await controlRequest(
        `/control/admin/devices/${device.id}`,
        token,
        { method: "DELETE" }
      );

      setNotice(`Access revoked for ${device.device_name}.`);
      await loadControlData();
    } catch (err) {
      setError(err.message);
    }
  }

  if (user?.role !== "admin") {
    return (
      <div className="panel">
        <h2>Access denied</h2>
        <p className="muted">
          NEXORA CONTROL is available to administrators only.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="page-heading">
        <span className="eyebrow">ADMINISTRATOR ONLY</span>
        <h1>NEXORA CONTROL</h1>
        <p className="muted">
          Manage approved device pairings and review security activity.
        </p>
      </div>

      {error && (
        <div className="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className="success-message">
          {notice}
        </div>
      )}

      <section className="panel users-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">DEVICE PAIRING</span>
            <h2>Pair a device</h2>
            <p className="muted">
              Create a one-use code for a device owner to approve.
            </p>
          </div>

          <button
            className="primary"
            onClick={createPairingCode}
            disabled={creating}
          >
            {creating ? "Creating..." : "Generate pairing code"}
          </button>
        </div>

        {code && (
          <div
            className="panel"
            style={{
              marginTop: "20px",
              padding: "22px",
              textAlign: "center"
            }}
          >
            <span className="eyebrow">TEMPORARY PAIRING CODE</span>

            <div
              style={{
                fontSize: "clamp(25px, 6vw, 38px)",
                fontWeight: 700,
                letterSpacing: "5px",
                margin: "18px 0",
                overflowWrap: "anywhere"
              }}
            >
              {code}
            </div>

            <button
              className="secondary"
              onClick={() => {
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(code)
                    .then(() => setNotice("Pairing code copied."))
                    .catch(() => setNotice("Please copy the code manually."));
                } else {
                  setNotice("Please copy the code manually.");
                }
              }}
            >
              Copy code
            </button>

            <p className="muted small" style={{ marginTop: "12px" }}>
              Expires in approximately {codeExpiry} minutes. It can only be
              used once. The device owner must sign in and approve the pairing.
            </p>
          </div>
        )}

        <p className="muted small" style={{ marginTop: "16px" }}>
          Pairing currently records device information and connection-status
          permission only. It does not enable remote screen access, remote
          control, camera, microphone or file access.
        </p>
      </section>

      <section className="panel users-panel" style={{ marginTop: "22px" }}>
        <div className="section-heading">
          <div>
            <span className="eyebrow">APPROVED DEVICES</span>
            <h2>Paired devices</h2>
            <p className="muted">
              Devices whose owners have approved a Nexora pairing.
            </p>
          </div>

          <button
            className="secondary"
            onClick={loadControlData}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading paired devices...</p>
        ) : devices.length === 0 ? (
          <div className="empty-state">
            <h3>No paired devices yet.</h3>
            <p>Generate a pairing code to get started.</p>
          </div>
        ) : (
          <div className="user-table">
            {devices.map(device => (
              <div className="user-row" key={device.id}>
                <span className="member-cell">
                  <i>
                    {(device.owner_name || "?")[0].toUpperCase()}
                  </i>
                  <span>
                    <b>{device.owner_name || "Unknown owner"}</b>
                    <small>{device.owner_email || "No email available"}</small>
                  </span>
                </span>

                <span>
                  <b>{device.device_name}</b>
                  <small>
                    {device.device_type} · {device.operating_system || "Unknown OS"}
                  </small>
                  <small>{device.browser || "Unknown browser"}</small>
                </span>

                <span>
                  <b>
                    {device.status === "revoked" ? "Revoked" : "Paired"}
                  </b>
                  <small>Paired: {dateText(device.paired_at)}</small>
                  <small>Last recorded: {dateText(device.last_seen)}</small>
                </span>

                <span>
                  <small>
                    {(device.permissions || []).length
                      ? device.permissions.map(permissionText).join(", ")
                      : "No permissions selected"}
                  </small>
                </span>

                {device.status !== "revoked" && (
                  <button
                    className="secondary"
                    onClick={() => revokeDevice(device)}
                  >
                    Revoke access
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel users-panel" style={{ marginTop: "22px" }}>
        <div className="section-heading">
          <div>
            <span className="eyebrow">SECURITY</span>
            <h2>Activity logs</h2>
            <p className="muted">
              Recent pairing and access-revocation events.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading security logs...</p>
        ) : logs.length === 0 ? (
          <p className="muted">No security events recorded yet.</p>
        ) : (
          <div className="user-table">
            {logs.map(log => (
              <div className="user-row" key={log.id}>
                <span>
                  <b>{String(log.action || "Activity").replaceAll("_", " ")}</b>
                  <small>{log.device_name || "Nexora account activity"}</small>
                </span>

                <span>
                  {log.actor_name || "Unknown user"}
                  <small>{log.actor_email || ""}</small>
                </span>

                <span>{dateText(log.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
