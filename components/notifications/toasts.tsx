"use client";

/* Spatial notifications — transient toast stack, top-center. Kinds map to the
   HUD palette; clicking a toast dismisses it. */

import { useNotificationStore, type NotificationKind } from "@/stores/notifications";

export function Toasts() {
  const items = useNotificationStore((s) => s.items);
  const dismiss = useNotificationStore((s) => s.dismiss);
  if (items.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {items.map((n) => (
        <button
          key={n.id}
          className={`toast toast-${n.kind}`}
          onClick={() => dismiss(n.id)}
          title="dismiss"
        >
          <span className="toast-title">{n.title}</span>
          {n.message && <span className="toast-message">{n.message}</span>}
        </button>
      ))}
    </div>
  );
}