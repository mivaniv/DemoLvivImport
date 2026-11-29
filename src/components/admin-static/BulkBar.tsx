"use client";

import { useState } from "react";
import { AdminError, adminCall, type Override } from "@/components/admin-static/api";
import { GhostButton, inputClass } from "@/components/admin-static/controls";
import { LABEL_COLOR_NAMES, type LabelColor, type ProductLabel } from "@/lib/product-label";

// Масові зміни вибраних товарів (дія bulk у api/admin.php): позначки, личка, приховати/показати, «усе як у 1С».

export type BulkPatch = {
  flags?: { sale?: boolean | null; new?: boolean | null; popular?: boolean | null };
  label?: ProductLabel | null;
  hidden?: boolean;
  reset?: true;
};
type BulkResponse = { overrides: Record<string, Override | null>; changed: number };

const FLAGS = [
  { key: "sale", title: "Акція" },
  { key: "new", title: "Новинка" },
  { key: "popular", title: "Хіт" },
] as const;
const COLORS = Object.keys(LABEL_COLOR_NAMES) as LabelColor[];
const smallInput = inputClass.replace("h-10 w-full", "h-8");

export function BulkBar({
  ids,
  onClear,
  onApplied,
  onAuthLost,
}: {
  ids: string[];
  onClear: () => void;
  onApplied: (overrides: Record<string, Override | null>) => void;
  onAuthLost: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [labelText, setLabelText] = useState("");
  const [labelColor, setLabelColor] = useState<LabelColor>("red");

  async function apply(patch: BulkPatch) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await adminCall<BulkResponse>("bulk", { externalIds: ids, patch });
      onApplied(r.overrides);
      setMessage({ ok: true, text: r.changed ? `Збережено: змінено ${r.changed} з ${ids.length}` : "Нічого не змінилось — у вибраних товарів уже так" });
    } catch (e) {
      if (e instanceof AdminError && e.status === 401) onAuthLost();
      else setMessage({ ok: false, text: e instanceof AdminError ? e.message : "Не вдалося зберегти" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="region" aria-label="Масові зміни" className="sticky bottom-0 z-20 mt-4 rounded-2xl border border-brand-200 bg-white p-4 shadow-[0_-8px_24px_rgba(15,23,42,0.08)]">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-bold">Вибрано {ids.length}</p>
        <GhostButton onClick={onClear} disabled={busy}>
          Зняти вибір
        </GhostButton>
        {busy && <p className="text-sm text-muted">Збереження…</p>}
        {!busy && message && <p className={`text-sm ${message.ok ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
        {FLAGS.map((f) => (
          <div key={f.key}>
            <p className="mb-1 text-xs font-semibold text-muted">{f.title}</p>
            <div className="flex gap-1">
              <GhostButton disabled={busy} onClick={() => apply({ flags: { [f.key]: true } })}>
                Так
              </GhostButton>
              <GhostButton disabled={busy} onClick={() => apply({ flags: { [f.key]: false } })}>
                Ні
              </GhostButton>
              <GhostButton disabled={busy} onClick={() => apply({ flags: { [f.key]: null } })}>
                Як у 1С
              </GhostButton>
            </div>
          </div>
        ))}

        <div>
          <p className="mb-1 text-xs font-semibold text-muted">Власна личка</p>
          <div className="flex flex-wrap gap-1">
            <input
              aria-label="Текст лички"
              className={`${smallInput} w-28`}
              maxLength={20}
              placeholder="-20%"
              value={labelText}
              onChange={(e) => setLabelText(e.target.value)}
            />
            <select
              aria-label="Колір лички"
              className={`${smallInput} w-auto py-0`}
              value={labelColor}
              onChange={(e) => setLabelColor(e.target.value as LabelColor)}
            >
              {COLORS.map((c) => (
                <option key={c} value={c}>
                  {LABEL_COLOR_NAMES[c]}
                </option>
              ))}
            </select>
            <GhostButton disabled={busy || !labelText.trim()} onClick={() => apply({ label: { text: labelText.trim(), color: labelColor } })}>
              Поставити
            </GhostButton>
            <GhostButton disabled={busy} onClick={() => apply({ label: null })}>
              Прибрати личку
            </GhostButton>
          </div>
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold text-muted">На сайті</p>
          <div className="flex gap-1">
            <GhostButton disabled={busy} onClick={() => apply({ hidden: true })}>
              Сховати
            </GhostButton>
            <GhostButton disabled={busy} onClick={() => apply({ hidden: false })}>
              Показати
            </GhostButton>
            <GhostButton
              tone="danger"
              disabled={busy}
              onClick={() => {
                if (confirm(`Прибрати всі правки (лички, тексти, фото, приховування) у ${ids.length} вибраних товарів і повернути як у 1С?`)) void apply({ reset: true });
              }}
            >
              Усе як у 1С
            </GhostButton>
          </div>
        </div>
      </div>
    </div>
  );
}
