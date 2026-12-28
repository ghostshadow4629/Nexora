
import React, { useEffect, useState } from "react";

export default function TrackingWorkspace({ user }) {
  const storageKey = `nexora_tracking_${user?.id || user?.email || "personal"}`;

  const [data, setData] = useState({
    enabled: true,
    events: [],
    devices: []
  });

  const [tab, setTab] = useState("overview");
  const [activity, setActivity] = useState({ title: "", details: "" });
  const [device, setDevice] = useState({
    name: "",
    type: "Phone",
    notes: ""
  });

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (saved) {
        setData({
          enabled: saved.enabled !== false,
          events: Array.isArray(saved.events) ? saved.events : [],
          devices: Array.isArray(saved.devices) ? saved.devices : []
        });
      }
    } catch {
      console.error("Could not load tracking records.");
    }
  }, [storageKey]);

  function save(next) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setData(next);
    } catch {
      alert("Unable to save. Browser storage may be full.");
    }
  }

  function addActivity(e) {
    e.preventDefault();
    if (!activity.title.trim() || !data.enabled) return;

    save({
      ...data,
      events: [{
        id: Date.now(),
        title: activity.title.trim(),
        details: activity.details.trim(),
        date: new Date().toISOString()
      }, ...data.events]
    });

    setActivity({ title: "", details: "" });
  }

  function addDevice(e) {
    e.preventDefault();
    if (!device.name.trim() || !data.enabled) return;

    save({
      ...data,
      devices: [{
        id: Date.now(),
        name: device.name.trim(),
        type: device.type,
        notes: device.notes.trim(),
        date: new Date().toISOString()
      }, ...data.devices]
    });

    setDevice({ name: "", type: "Phone", notes: "" });
  }

  function deleteAll() {
    if (window.confirm("Delete all your tracking records?")) {
      save({ ...data, events: [], devices: [] });
    }
  }

  const tabs = [
    ["overview", "Overview"],
    ["activity", "My activity"],
    ["devices", "My devices"],
    ["timeline", "Timeline"],
    ["privacy", "Privacy"]
  ];

  return (
    <section className="tracking-workspace">
      <div className="page-heading">
        <span className="eyebrow">YOUR PERSONAL RECORD</span>
        <h1>Tracking Workspace</h1>
        <p className="muted">
          Your activity and device inventory, managed by you.
        </p>
      </div>

      <div className="panel tracking-status">
        <div>
          <strong>
            {data.enabled ? "Personal records active" : "Personal records paused"}
          </strong>
          <p className="muted small">
            Only information you manually enter is recorded.
          </p>
        </div>

        <button
          className="tracking-button"
          onClick={() => save({ ...data, enabled: !data.enabled })}
        >
          {data.enabled ? "Pause records" : "Resume records"}
        </button>
      </div>

      <div className="tracking-tabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <div className="tracking-stats">
            <div className="panel tracking-stat">
              <span>Activity entries</span>
              <strong>{data.events.length}</strong>
            </div>
            <div className="panel tracking-stat">
              <span>Registered devices</span>
              <strong>{data.devices.length}</strong>
            </div>
            <div className="panel tracking-stat">
              <span>Status</span>
              <strong>{data.enabled ? "Active" : "Paused"}</strong>
            </div>
          </div>

          <div className="panel tracking-panel">
            <h2>Recent activity</h2>
            {data.events.slice(0, 5).map(item => (
              <div className="tracking-entry" key={item.id}>
                <div>
                  <b>{item.title}</b>
                  <small>{new Date(item.date).toLocaleString()}</small>
                </div>
              </div>
            ))}
            {!data.events.length && (
              <p className="muted">No activity recorded yet.</p>
            )}
          </div>

          <div className="panel tracking-panel">
            <h2>My devices</h2>
            {data.devices.map(item => (
              <div className="tracking-entry" key={item.id}>
                <div>
                  <b>{item.name}</b>
                  <small>{item.type}</small>
                </div>
              </div>
            ))}
            {!data.devices.length && (
              <p className="muted">No devices registered yet.</p>
            )}
          </div>
        </>
      )}

      {tab === "activity" && (
        <div className="panel tracking-panel">
          <h2>Add personal activity</h2>

          <form onSubmit={addActivity} className="tracking-form">
            <label>
              Activity title
              <input
                value={activity.title}
                onChange={e => setActivity({
                  ...activity,
                  title: e.target.value
                })}
                placeholder="e.g. Worked on Nexora"
                required
                maxLength="100"
              />
            </label>

            <label>
              Details
              <textarea
                value={activity.details}
                onChange={e => setActivity({
                  ...activity,
                  details: e.target.value
                })}
                placeholder="Optional details"
                rows="3"
              />
            </label>

            <button className="primary" disabled={!data.enabled}>
              Save activity
            </button>
          </form>

          <h2>Activity history</h2>

          {data.events.map(item => (
            <div className="tracking-entry" key={item.id}>
              <div>
                <b>{item.title}</b>
                <small>{new Date(item.date).toLocaleString()}</small>
                <p>{item.details}</p>
              </div>
              <button
                onClick={() => save({
                  ...data,
                  events: data.events.filter(x => x.id !== item.id)
                })}
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "devices" && (
        <div className="panel tracking-panel">
          <h2>Register a device</h2>

          <form onSubmit={addDevice} className="tracking-form">
            <label>
              Device name
              <input
                value={device.name}
                onChange={e => setDevice({
                  ...device,
                  name: e.target.value
                })}
                placeholder="e.g. My iPad"
                required
              />
            </label>

            <label>
              Device type
              <select
                value={device.type}
                onChange={e => setDevice({
                  ...device,
                  type: e.target.value
                })}
              >
                <option>Phone</option>
                <option>Tablet</option>
                <option>Computer</option>
                <option>Wearable</option>
                <option>Other</option>
              </select>
            </label>

            <label>
              Notes
              <textarea
                rows="3"
                value={device.notes}
                onChange={e => setDevice({
                  ...device,
                  notes: e.target.value
                })}
                placeholder="Optional notes"
              />
            </label>

            <button className="primary" disabled={!data.enabled}>
              Register device
            </button>
          </form>

          <h2>Registered devices</h2>

          {data.devices.map(item => (
            <div className="tracking-entry" key={item.id}>
              <div>
                <b>{item.name}</b>
                <small>{item.type}</small>
                <p>{item.notes}</p>
              </div>
              <button
                onClick={() => save({
                  ...data,
                  devices: data.devices.filter(x => x.id !== item.id)
                })}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "timeline" && (
        <div className="panel tracking-panel">
          <h2>Your timeline</h2>
          {[...data.events]
            .sort((a, b) => new Date(b.date) - new Date(a.date))
            .map(item => (
              <div className="tracking-entry" key={item.id}>
                <div>
                  <b>{item.title}</b>
                  <small>{new Date(item.date).toLocaleString()}</small>
                  <p>{item.details}</p>
                </div>
              </div>
            ))}
          {!data.events.length && (
            <p className="muted">Your timeline is empty.</p>
          )}
        </div>
      )}

      {tab === "privacy" && (
        <div className="panel tracking-panel">
          <h2>Privacy controls</h2>

          <p>
            This workspace only stores information you enter manually.
            It does not access GPS, camera, microphone, contacts or
            background device activity.
          </p>

          <p>
            Records are stored in this browser on this device.
            They are not currently synchronised across devices.
          </p>

          <button
            className="tracking-button"
            onClick={() => save({
              ...data,
              enabled: !data.enabled
            })}
          >
            {data.enabled ? "Pause records" : "Resume records"}
          </button>

          <button className="tracking-delete" onClick={deleteAll}>
            Delete all records
          </button>
        </div>
      )}
    </section>
  );
}
