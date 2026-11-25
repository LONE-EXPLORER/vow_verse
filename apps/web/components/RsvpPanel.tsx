"use client";

import { useMemo, useState } from "react";
import { api, type RsvpRow } from "@/lib/api";
import {
  filterRsvps,
  summarizeRsvps,
  type RsvpFilter,
} from "@/lib/studio-helpers";

export interface RsvpPanelProps {
  siteId: string;
  rsvps: RsvpRow[];
  onRefresh?: () => Promise<void> | void;
  onClose?: () => void;
  busy?: boolean;
}

export function RsvpPanel({
  siteId,
  rsvps,
  onRefresh,
  onClose,
  busy = false,
}: RsvpPanelProps) {
  const [filter, setFilter] = useState<RsvpFilter>("all");
  const [query, setQuery] = useState("");

  const summary = useMemo(() => summarizeRsvps(rsvps), [rsvps]);
  const visible = useMemo(
    () => filterRsvps(rsvps, filter, query),
    [rsvps, filter, query],
  );

  return (
    <div className="rsvp-table-wrap">
      <div className="rsvp-summary-grid" aria-label="RSVP summary">
        <div className="rsvp-stat">
          <span>Responses</span>
          <strong>{summary.total}</strong>
        </div>
        <div className="rsvp-stat">
          <span>Attending</span>
          <strong>{summary.attendingCount}</strong>
        </div>
        <div className="rsvp-stat">
          <span>Declined</span>
          <strong>{summary.declinedCount}</strong>
        </div>
        <div className="rsvp-stat">
          <span>Total Guests</span>
          <strong>{summary.totalGuests}</strong>
        </div>
      </div>

      <div className="rsvp-filter-bar">
        <div className="btn-row" role="group" aria-label="Filter RSVPs">
          {(["all", "attending", "declined"] as RsvpFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              className={filter === key ? "btn btn-xs" : "btn-ghost btn-xs"}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {key === "all"
                ? `All (${summary.total})`
                : key === "attending"
                  ? `Attending (${summary.attendingCount})`
                  : `Declined (${summary.declinedCount})`}
            </button>
          ))}
        </div>

        <div className="btn-row">
          <input
            type="search"
            className="rsvp-search"
            aria-label="Search guests"
            placeholder="Search guest name, email, note…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {onRefresh && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              disabled={busy}
              onClick={() => onRefresh()}
            >
              {busy ? "Refreshing…" : "Refresh"}
            </button>
          )}
          <a href={api.csvUrl(siteId)} className="btn-ghost btn-xs">
            Export CSV
          </a>
          {onClose && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={onClose}
            >
              Hide
            </button>
          )}
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Attending</th>
            <th>Guests</th>
            <th>Message</th>
          </tr>
        </thead>
        <tbody>
          {visible.length === 0 && (
            <tr>
              <td colSpan={5} className="muted">
                {rsvps.length === 0
                  ? "No RSVPs received yet."
                  : "No matching guests for the current filter."}
              </td>
            </tr>
          )}
          {visible.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td className="muted">{r.email ?? "—"}</td>
              <td>{r.attending ? "Yes" : "No"}</td>
              <td>{r.attending ? r.guestCount : 0}</td>
              <td>{r.message ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
