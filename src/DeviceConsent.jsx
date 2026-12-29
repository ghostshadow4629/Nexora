
import React, { useEffect, useState } from "react";

const API = "/api";

function getDeviceInfo() {
  const ua = navigator.userAgent || "";

  let deviceType = "Desktop";
  if (/iPad|Tablet/i.test(ua)) deviceType = "Tablet";
  else if (/iPhone|Android.*Mobile|Mobile/i.test(ua)) deviceType = "Mobile";

  let operatingSystem = "Unknown";
  if (/iPhone|iPad|iPod/i.test(ua)) operatingSystem = "iOS / iPadOS";
  else if (/Android/i.test(ua)) operatingSystem = "Android";
  else if (/Windows/i.test(ua)) operatingSystem = "Windows";
  else if (/Mac OS|Macintosh/i.test(ua)) operatingSystem = "macOS";
  else if (/Linux/i.test(ua)) operatingSystem = "Linux";

  let browser = "Unknown browser";
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/CriOS/i.test(ua)) browser = "Chrome on iOS";
  else if (/FxiOS/i.test(ua)) browser = "Firefox on iOS";
  else if (/Chrome/i.test(ua)) browser = "Google Chrome";
  else if (/Firefox/i.test(ua)) browser = "Mozilla Firefox";
  else if (/Safari/i.test(ua)) browser = "Safari";

  let deviceName = deviceType;
  if (deviceType === "Mobile" && operatingSystem === "iOS / iPadOS") {
    deviceName = "iPhone";
  } else if (deviceType === "Tablet" && operatingSystem === "iOS / iPadOS") {
    deviceName = "iPad";
  } else {
    deviceName = `${operatingSystem} ${deviceType}`;
  }

  return {
    deviceType,
    operatingSystem,
    browser,
    deviceName
  };
}

async function apiRequest(path, token, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }

  return data;
}

export default function DeviceConsent({ token }) {
  const [consent, setConsent] = useState(
    localStorage.getItem("nexora_device_consent") || ""
  );
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (consent === "yes" && token) {
      loadDevices();
    }
  }, [consent, token]);

  async function loadDevices() {
    try {
      const result = await apiRequest("/devices/me", token);
      setDevices(result.devices || []);
    } catch (e) {
      setError(e.message);
    }
  }

  async function registerDevice() {
    setLoading(true);
    setError("");
    setSuccess("");

    try {
      let deviceKey = localStorage.getItem("nexora_device_key");

      if (!deviceKey) {
        deviceKey = window.crypto?.randomUUID?.();

        if (!deviceKey) {
          throw new Error("Your browser cannot create a secure device ID.");
        }

        localStorage.setItem("nexora_device_key", deviceKey);
      }

      const info = getDeviceInfo();

      await apiRequest("/devices/register", token, {
        method: "POST",
        body: JSON.stringify({
          deviceKey,
          ...info
        })
      });

      localStorage.setItem("nexora_device_consent", "yes");
      setConsent("yes");
      setSuccess("Your device has been registered successfully.");
      await loadDevices();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function withdrawConsent() {
    if (!window.confirm(
      "Withdraw consent and remove this browser's registered device?"
    )) return;

    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const key = localStorage.getItem("nexora_device_key");

      const device = devices.find(d =>
        d.device_key === key
      );

      // If the device isn't in the returned list, remove consent locally.
      if (device) {
        await apiRequest(`/devices/${device.id}`, token, {
          method: "DELETE"
        });
      }

      localStorage.removeItem("nexora_device_consent");
      localStorage.removeItem("nexora_device_key");

      setConsent("");
      setDevices([]);
      setSuccess("Your device registration has been removed.");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="device-consent panel">
      <div className="page-heading">
        <span className="eyebrow">DEVICE PRIVACY</span>
        <h1>Registered Devices</h1>
        <p className="muted">
          Choose whether Nexora can register this browser or device
          when you sign in.
        </p>
      </div>

      {error && <div className="alert">{error}</div>}
      {success && <div className="success-message">{success}</div>}

      {consent !== "yes" ? (
        <div className="device-consent-card">
          <h2>Register this device?</h2>
          <p>
            If you agree, Nexora will save this device's general type,
            operating system, browser and registration time to your account.
          </p>
          <p>
            This information can be viewed by authorised Nexora
            administrators. You can withdraw consent later.
          </p>

          <button
            className="primary"
            disabled={loading}
            onClick={registerDevice}
          >
            {loading ? "Registering..." : "I agree — register my device"}
          </button>

          <p className="muted small">
            You can decline and continue using Nexora without registering
            this device.
          </p>
        </div>
      ) : (
        <div className="device-consent-card">
          <h2>Device registration is enabled</h2>
          <p>
            You have agreed to register this browser with Nexora.
          </p>

          {devices.map(device => (
            <div className="device-entry" key={device.id}>
              <strong>{device.device_name}</strong>
              <p>{device.device_type} · {device.operating_system}</p>
              <p>{device.browser}</p>
              <small>
                Last seen: {new Date(device.last_seen).toLocaleString()}
              </small>
            </div>
          ))}

          <button
            className="secondary"
            disabled={loading}
            onClick={withdrawConsent}
          >
            {loading ? "Please wait..." : "Withdraw consent and remove device"}
          </button>
        </div>
      )}
    </section>
  );
}
