"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { BulkBar } from "@/components/admin-static/BulkBar";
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
const MAIN_BASE = "\u0000main"; // фільтр «Основна 1С» (не збігається з назвою жодної бази)

type SortKey = "name" | "brand" | "badges";
type Sort = { key: SortKey; dir: 1 | -1 } | null;
const collator = new Intl.Collator("uk", { sensitivity: "base", numeric: true });

// Вага позначок для сортування: власна личка > Акція > Новинка > Хіт
function badgeWeight(p: { label?: unknown; isSale: boolean; isNew: boolean; isPopular: boolean }) {
  return (p.label ? 8 : 0) + (p.isSale ? 4 : 0) + (p.isNew ? 2 : 0) + (p.isPopular ? 1 : 0);
}

export function ProductsTab({ onAuthLost }: { onAuthLost: () => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<Mode>("all");
  const [base, setBase] = useState(""); // "" — усі бази 1С, MAIN_BASE — основна, інакше назва бази (Interfood)
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    adminCall<ListResponse>("list").then(
      (r) => setData({ catalog: r.catalog, overrides: r.overrides ?? {}, sources: r.sources ?? {} }),
      (e) => {
        if (e instanceof AdminError && e.status === 401) onAuthLost();
        else setError(e instanceof AdminError ? e.message : "Не вдалося завантажити товари");
      },
    );
  }, [onAuthLost]);

  const categories = useMemo(() => new Map((data?.catalog.categories ?? []).map((c) => [c.id, c.name])), [data]);

  const brands = useMemo(() => new Map((data?.catalog.brands ?? []).map((b) => [b.id, b.name])), [data]);

  const rows = useMemo(() => {
    if (!data) return [];
    const words = q.toLocaleLowerCase("uk").trim().split(/\s+/).filter(Boolean);
    const found = data.catalog.products
      .filter((p) => {
        const o = data.overrides[p.externalId];
        if (mode === "changed" && !o) return false;
        if (mode === "hidden" && !o?.hidden) return false;
        if (mode === "label" && !o?.label) return false;
        if (mode === "onorder" && p.inStock) return false;
        const source = data.sources[p.externalId];
        if (base && (base === MAIN_BASE ? source : source !== base)) return false;
        const brand = p.brandId ? brands.get(p.brandId) : undefined;
        const hay = [p.name, o?.name, p.sku, p.barcode, brand, source].filter(Boolean).join(" ").toLocaleLowerCase("uk");
        return words.every((w) => hay.includes(w));
      })
      .map((p) => {
        const o = data.overrides[p.externalId];
        return { p, o, eff: applyOverride(p, o), brand: p.brandId ? brands.get(p.brandId) : undefined };
      });
    if (!sort) return found;
    type Row = (typeof found)[number];
    const byName = (a: Row, b: Row) => collator.compare(a.eff.name, b.eff.name);
    return found.sort((a, b) => {
      if (sort.key === "name") return sort.dir * byName(a, b);
      if (sort.key === "brand") {
        // без виробника — завжди в кінці
        if (!a.brand !== !b.brand) return a.brand ? -1 : 1;
        return sort.dir * collator.compare(a.brand ?? "", b.brand ?? "") || byName(a, b);
      }
      return sort.dir * (badgeWeight(a.eff) - badgeWeight(b.eff)) || byName(a, b);
    });
  }, [data, q, mode, base, sort, brands]);

  // Інші бази 1С і скільки в них товарів (Interfood: 34)
  const baseCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const name of Object.values(data?.sources ?? {})) m.set(name, (m.get(name) ?? 0) + 1);
    return m;
  }, [data]);

  if (error) return <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Завантаження товарів…</p>;

  const counts = {
    changed: Object.keys(data.overrides).length,
    hidden: Object.values(data.overrides).filter((o) => o.hidden).length,
  };
  const current = editing ? data.catalog.products.find((p) => p.externalId === editing) : undefined;
  const allFound = rows.length > 0 && rows.every((r) => selected.has(r.p.externalId));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const sortBy = (key: SortKey) => {
    // зростання → спадання → порядок 1С
    setSort((s) => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
    setLimit(PAGE);
  };
  const sortHeader = (key: SortKey, title: string) => {
    const Icon = sort?.key !== key ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
    return (
      <th className="px-3 py-2" aria-sort={sort?.key !== key ? "none" : sort.dir === 1 ? "ascending" : "descending"}>
        <button type="button" onClick={() => sortBy(key)} className={`inline-flex items-center gap-1 uppercase hover:text-ink ${sort?.key === key ? "text-ink" : ""}`}>
          {title} <Icon className="size-3.5" />
        </button>
      </th>
    );
  };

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
        {baseCounts.size > 0 && (
          <Segmented
            value={base}
            options={[
              { value: "", label: "Усі бази 1С" },
              { value: MAIN_BASE, label: "Основна 1С" },
              ...[...baseCounts.keys()].map((name) => ({ value: name, label: name })),
            ]}
            onChange={(b) => {
              setBase(b);
              setLimit(PAGE);
            }}
          />
        )}
      </div>
      <p className="mt-3 text-xs text-muted">
        Знайдено {rows.length} з {data.catalog.products.length} · змінено {counts.changed} · приховано {counts.hidden}
        {[...baseCounts].map(([name, n]) => ` · з ${name} ${n}`).join("")}. Зміни видно на сайті одразу після «Зберегти» і
        зберігаються після щоденного оновлення з 1С.
      </p>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-canvas text-left text-xs uppercase text-muted">
            <tr>
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  className="size-4 accent-brand-600"
                  aria-label="Вибрати всі знайдені"
                  title="Вибрати всі знайдені"
                  checked={allFound}
                  disabled={rows.length === 0}
                  onChange={() =>
                    setSelected((s) => {
                      const n = new Set(s);
                      for (const r of rows) {
                        if (allFound) n.delete(r.p.externalId);
                        else n.add(r.p.externalId);
                      }
                      return n;
                    })
                  }
                />
              </th>
              {sortHeader("name", "Товар")}
              {sortHeader("brand", "Виробник")}
              {sortHeader("badges", "Позначки")}
              <th className="px-3 py-2">Стан</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map(({ p, o, eff, brand }) => {
              const img = eff.images[0]?.url;
              const isSelected = selected.has(p.externalId);
              return (
                <tr key={p.externalId} className={`border-t border-line ${isSelected ? "bg-brand-50" : o?.hidden ? "bg-slate-50 text-muted" : ""}`}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand-600"
                      aria-label={`Вибрати ${eff.name}`}
                      checked={isSelected}
                      onChange={() => toggle(p.externalId)}
                    />
                  </td>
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
                  <td className="px-3 py-2 text-sm">{brand ?? <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2">
                    <Badges isPopular={eff.isPopular} isNew={eff.isNew} isSale={eff.isSale} label={eff.label} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {data.sources[p.externalId] && <Pill tone="emerald">{data.sources[p.externalId]}</Pill>}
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

      {selected.size > 0 && (
        <BulkBar
          ids={[...selected]}
          onClear={() => setSelected(new Set())}
          onAuthLost={onAuthLost}
          onApplied={(changed) => {
            const overrides = { ...data.overrides };
            for (const [id, o] of Object.entries(changed)) {
              if (o) overrides[id] = o;
              else delete overrides[id];
            }
            setData({ ...data, overrides });
          }}
        />
      )}

      {current && (
        <ProductEditor
          key={current.externalId}
          catalog={data.catalog}
          product={current}
          override={data.overrides[current.externalId]}
          source={data.sources[current.externalId]}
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
