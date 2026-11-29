"use client";

import { useEffect, useState } from "react";
import { AdminError, adminCall, formatTime, type HistoryEntry } from "@/components/admin-static/api";

export function HistoryTab({ onAuthLost }: { onAuthLost: () => void }) {
  const [rows, setRows] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    adminCall<{ history: HistoryEntry[] }>("history").then(
      (r) => setRows(r.history),
      (e) => (e instanceof AdminError && e.status === 401 ? onAuthLost() : setError(e instanceof AdminError ? e.message : "Не вдалося завантажити історію")),
    );
  }, [onAuthLost]);

  if (error) return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!rows) return <p className="text-sm text-muted">Завантаження…</p>;
  if (!rows.length) return <p className="text-sm text-muted">Змін ще не було.</p>;

  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="bg-canvas text-left text-xs uppercase text-muted">
          <tr>
            <th className="px-3 py-2">Коли</th>
            <th className="px-3 py-2">Хто</th>
            <th className="px-3 py-2">Товар</th>
            <th className="px-3 py-2">Що змінено</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="whitespace-nowrap px-3 py-2 text-muted">{formatTime(r.time)}</td>
              <td className="px-3 py-2">{r.name}</td>
              <td className="px-3 py-2">
                {r.product ? (
                  <>
                    {r.product} <span className="text-xs text-muted">{r.sku}</span>
                  </>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
              <td className="px-3 py-2">{(r.changes ?? []).join("; ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
