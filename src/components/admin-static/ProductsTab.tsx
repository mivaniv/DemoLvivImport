"use client";

import { Search } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { ProductEditor } from "@/components/admin-static/ProductEditor";
import { AdminError, adminCall, applyOverride, type ListResponse, type Override } from "@/components/admin-static/api";
import { GhostButton, Segmented, inputClass } from "@/components/admin-static/controls";
import { Pill } from "@/components/admin/ui";
import { Badges } from "@/components/product/Badges";
import { asset } from "@/lib/asset";

type Mode = "all" | "changed" | "hidden" | "label" | "onorder";
const MODES: { value: Mode; label: string }[] = [
  { value: "all", label: "Усі" },
  { value: "changed", label: "Змінені" },
  { value: "hidden", label: "Приховані" },
  { value: "label", label: "З личкою" },
  { value: "onorder", label: "Під замовлення" },
];
const PAGE = 50;

export function ProductsTab({ onAuthLost }: { onAuthLost: () => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<Mode>("all");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    adminCall<ListResponse>("list").then(
      (r) => setData({ catalog: r.catalog, overrides: r.overrides ?? {} }),
      (e) => {
        if (e instanceof AdminError && e.status === 401) onAuthLost();
        else setError(e instanceof AdminError ? e.message : "Не вдалося завантажити товари");
      },
    );
  }, [onAuthLost]);

  const categories = useMemo(() => new Map((data?.catalog.categories ?? []).map((c) => [c.id, c.name])), [data]);

  const rows = useMemo(() => {
    if (!data) return [];
    const words = q.toLocaleLowerCase("uk").trim().split(/\s+/).filter(Boolean);
    return data.catalog.products.filter((p) => {
      const o = data.overrides[p.externalId];
      if (mode === "changed" && !o) return false;
      if (mode === "hidden" && !o?.hidden) return false;
      if (mode === "label" && !o?.label) return false;
      if (mode === "onorder" && p.inStock) return false;
      const hay = [p.name, o?.name, p.sku, p.barcode].filter(Boolean).join(" ").toLocaleLowerCase("uk");
      return words.every((w) => hay.includes(w));
    });
  }, [data, q, mode]);

  if (error) return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Завантаження товарів…</p>;

  const counts = {
    changed: Object.keys(data.overrides).length,
    hidden: Object.values(data.overrides).filter((o) => o.hidden).length,
  };
  const current = editing ? data.catalog.products.find((p) => p.externalId === editing) : undefined;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            className={`${inputClass} pl-9`}
            placeholder="Назва, код 1С або штрихкод"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(PAGE);
            }}
          />
        </div>
        <Segmented
          value={mode}
          options={MODES}
          onChange={(m) => {
            setMode(m);
            setLimit(PAGE);
          }}
        />
      </div>
      <p className="mt-3 text-xs text-muted">
        Знайдено {rows.length} з {data.catalog.products.length} · змінено {counts.changed} · приховано {counts.hidden}. Зміни видно на сайті одразу після «Зберегти» і
        зберігаються після щоденного оновлення з 1С.
      </p>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-canvas text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Товар</th>
              <th className="px-3 py-2">Позначки</th>
              <th className="px-3 py-2">Стан</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((p) => {
              const o = data.overrides[p.externalId];
              const eff = applyOverride(p, o);
              const img = eff.images[0]?.url;
              return (
                <tr key={p.externalId} className={`border-t border-line ${o?.hidden ? "bg-slate-50 text-muted" : ""}`}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <div className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-canvas">
                        {img && <Image src={asset(img)} alt="" fill unoptimized sizes="48px" className="object-contain" />}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug">{eff.name}</p>
                        <p className="text-xs text-muted">
                          {p.sku} · {categories.get(p.categoryId ?? -1) ?? "без категорії"}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Badges isPopular={eff.isPopular} isNew={eff.isNew} isSale={eff.isSale} label={eff.label} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {o?.hidden && <Pill tone="red">Приховано</Pill>}
                      {o && !o.hidden && <Pill tone="brand">Змінено</Pill>}
                      {!p.inStock && <Pill tone="amber">Під замовлення</Pill>}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <GhostButton onClick={() => setEditing(p.externalId)}>Редагувати</GhostButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-6 text-center text-sm text-muted">Нічого не знайдено</p>}
      </div>
      {rows.length > limit && (
        <div className="mt-4 text-center">
          <GhostButton onClick={() => setLimit(limit + PAGE)}>Показати ще ({rows.length - limit})</GhostButton>
        </div>
      )}

      {current && (
        <ProductEditor
          key={current.externalId}
          catalog={data.catalog}
          product={current}
          override={data.overrides[current.externalId]}
          onAuthLost={onAuthLost}
          onClose={() => setEditing(null)}
          onSaved={(o: Override | null) => {
            const overrides = { ...data.overrides };
            if (o) overrides[current.externalId] = o;
            else delete overrides[current.externalId];
            setData({ ...data, overrides });
          }}
        />
      )}
    </div>
  );
}
