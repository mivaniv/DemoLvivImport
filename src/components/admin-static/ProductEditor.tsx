"use client";

import { ArrowLeft, ArrowRight, ImagePlus, Trash2, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdminError, adminCall, applyOverride, formatTime, uploadPhoto, type Override } from "@/components/admin-static/api";
import { Field, GhostButton, PrimaryButton, Segmented, inputClass } from "@/components/admin-static/controls";
import { ProductCard } from "@/components/product/ProductCard";
import { asset } from "@/lib/asset";
import { cardOf, type CatalogData, type SnapshotProduct } from "@/lib/catalog-data";
import { LABEL_COLOR_NAMES, LABEL_STYLES, type LabelColor } from "@/lib/product-label";

type Tri = "1c" | "yes" | "no";
type FlagKey = "sale" | "new" | "popular";
const FLAGS: { key: FlagKey; title: string; field: "isSale" | "isNew" | "isPopular" }[] = [
  { key: "sale", title: "Акція (Sale)", field: "isSale" },
  { key: "new", title: "Новинка (New)", field: "isNew" },
  { key: "popular", title: "Хіт (Top)", field: "isPopular" },
];

type Draft = {
  hidden: boolean;
  replacedBy: string;
  flags: Record<FlagKey, Tri>;
  labelText: string;
  labelColor: LabelColor;
  name: string | null;
  description: string | null;
  netWeight: string | null;
  images: string[] | null;
};

const toTri = (v: boolean | undefined): Tri => (v === true ? "yes" : v === false ? "no" : "1c");
const fromTri = (v: Tri) => (v === "yes" ? true : v === "no" ? false : null);

function draftOf(o: Override | undefined): Draft {
  return {
    hidden: o?.hidden ?? false,
    replacedBy: o?.replacedBy ?? "",
    flags: { sale: toTri(o?.flags?.sale), new: toTri(o?.flags?.new), popular: toTri(o?.flags?.popular) },
    labelText: o?.label?.text ?? "",
    labelColor: o?.label?.color ?? "red",
    name: o?.name ?? null,
    description: o?.description ?? null,
    netWeight: o?.netWeight ?? null,
    images: o?.images ?? null,
  };
}

function overrideOf(d: Draft): Override {
  const flags: Override["flags"] = {};
  for (const f of FLAGS) {
    const v = fromTri(d.flags[f.key]);
    if (v !== null) flags[f.key] = v;
  }
  return {
    ...(d.hidden && { hidden: true, ...(d.replacedBy && { replacedBy: d.replacedBy }) }),
    ...(Object.keys(flags).length && { flags }),
    ...(d.labelText.trim() && { label: { text: d.labelText.trim(), color: d.labelColor } }),
    ...(d.name !== null && { name: d.name }),
    ...(d.description !== null && { description: d.description }),
    ...(d.netWeight !== null && { netWeight: d.netWeight }),
    ...(d.images !== null && { images: d.images }),
  };
}

type Props = {
  catalog: CatalogData;
  product: SnapshotProduct;
  override: Override | undefined;
  source?: string; // назва іншої бази 1С (Interfood); немає — основна 1С
  onSaved: (o: Override | null) => void;
  onClose: () => void;
  onAuthLost: () => void;
};

export function ProductEditor({ catalog, product, override, source, onSaved, onClose, onAuthLost }: Props) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(override));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setMessage(null);
  };

  const preview = useMemo(() => applyOverride(product, overrideOf(draft)), [product, draft]);
  const images = draft.images ?? product.images.map((i) => i.url);
  const replacement = draft.replacedBy ? catalog.products.find((p) => p.slug === draft.replacedBy) : undefined;
  const candidates = useMemo(() => {
    const words = search.toLocaleLowerCase("uk").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return catalog.products
      .filter((p) => p.externalId !== product.externalId && words.every((w) => `${p.name} ${p.sku}`.toLocaleLowerCase("uk").includes(w)))
      .slice(0, 8);
  }, [search, catalog, product]);

  const fail = (e: unknown, fallback: string) => {
    if (e instanceof AdminError && e.status === 401) return onAuthLost();
    setMessage({ ok: false, text: e instanceof AdminError ? e.message : fallback });
  };

  async function save(next: Override) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await adminCall<{ override: Override | null; changes: string[] }>("save", { externalId: product.externalId, override: next });
      onSaved(r.override);
      setDraft(draftOf(r.override ?? undefined));
      setMessage({ ok: true, text: r.changes.length ? `Збережено: ${r.changes.join(", ")}` : "Збережено (змін немає)" });
    } catch (e) {
      fail(e, "Не вдалося зберегти");
    } finally {
      setBusy(false);
    }
  }

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setMessage(null);
    try {
      const urls: string[] = [];
      for (const f of Array.from(files).slice(0, 10)) urls.push(await uploadPhoto(product.externalId, f));
      set("images", [...images, ...urls].slice(0, 10));
      setMessage({ ok: true, text: "Фото завантажено — натисніть «Зберегти», щоб вони з'явились на сайті" });
    } catch (e) {
      fail(e, "Не вдалося завантажити фото");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const move = (i: number, dir: -1 | 1) => {
    const list = [...images];
    [list[i], list[i + dir]] = [list[i + dir], list[i]];
    set("images", list);
  };

  const textField = (key: "name" | "description" | "netWeight", label: string, multiline = false) => {
    const base = (product[key] ?? "") as string;
    const value = draft[key] ?? base;
    const changed = draft[key] !== null;
    const props = {
      className: `${inputClass} ${multiline ? "h-40 py-2" : ""}`,
      value,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, e.target.value === base ? null : e.target.value),
    };
    return (
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">
            {label} {changed && <span className="ml-1 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">змінено</span>}
          </span>
          {changed && <GhostButton onClick={() => set(key, null)}>Як у 1С</GhostButton>}
        </div>
        {multiline ? <textarea {...props} /> : <input {...props} />}
        {changed && <p className="mt-1 line-clamp-2 text-xs text-muted">У 1С: {base || "—"}</p>}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-navy-900/40" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Редагування: ${product.name}`}>
      <div className="h-full w-full max-w-5xl overflow-y-auto bg-canvas p-4 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold leading-snug">{preview.name}</h2>
            <p className="text-sm text-muted">
              {source && <span className="mr-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">{source}</span>}
              Код 1С {product.sku} · штрихкод {product.barcode ?? "—"} · {product.inStock ? "в наявності" : "під замовлення"}
              {override?.updatedAt && ` · змінено ${formatTime(override.updatedAt)} (${override.updatedBy})`}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-white" aria-label="Закрити">
            <X className="size-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_280px]">
          <div className="space-y-5">
            <section className="rounded-2xl border border-line bg-white p-5">
              <h3 className="font-bold">Показ на сайті</h3>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.hidden} onChange={(e) => set("hidden", e.target.checked)} className="size-4 accent-red-600" />
                <span className="font-semibold">Сховати з сайту</span>
                <span className="text-muted">(дублікат, застарілий товар)</span>
              </label>
              {draft.hidden && (
                <div className="mt-3 rounded-xl bg-canvas p-3">
                  <p className="text-sm">
                    Куди вести відвідувачів зі сторінки цього товару:{" "}
                    {replacement ? <b>{replacement.name}</b> : <span className="text-muted">нікуди — «товар не знайдено»</span>}
                    {replacement && (
                      <button type="button" className="ml-2 text-xs font-semibold text-red-600" onClick={() => set("replacedBy", "")}>
                        прибрати
                      </button>
                    )}
                  </p>
                  <input className={`${inputClass} mt-2`} placeholder="Знайти товар-заміну за назвою чи кодом" value={search} onChange={(e) => setSearch(e.target.value)} />
                  {candidates.length > 0 && (
                    <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-white">
                      {candidates.map((p) => (
                        <li key={p.externalId}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left text-sm hover:bg-brand-50"
                            onClick={() => {
                              set("replacedBy", p.slug);
                              setSearch("");
                            }}
                          >
                            {p.name} <span className="text-xs text-muted">{p.sku}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-line bg-white p-5">
              <h3 className="font-bold">Лички й позначки</h3>
              <div className="mt-3 space-y-2">
                {FLAGS.map((f) => (
                  <div key={f.key} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{f.title}</span>
                    <Segmented
                      value={draft.flags[f.key]}
                      onChange={(v) => set("flags", { ...draft.flags, [f.key]: v })}
                      options={[
                        { value: "1c", label: `Як у 1С (${product[f.field] ? "так" : "ні"})` },
                        { value: "yes", label: "Так" },
                        { value: "no", label: "Ні" },
                      ]}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
                <Field label="Власна личка" hint="до 20 символів, напр. -20% або Сезон">
                  <input className={inputClass} maxLength={20} value={draft.labelText} onChange={(e) => set("labelText", e.target.value)} />
                </Field>
                <div>
                  <span className="mb-1 block text-sm font-semibold">Колір</span>
                  <div className="flex h-10 items-center gap-1.5">
                    {(Object.keys(LABEL_STYLES) as LabelColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        title={LABEL_COLOR_NAMES[c]}
                        aria-label={LABEL_COLOR_NAMES[c]}
                        onClick={() => set("labelColor", c)}
                        className={`size-8 rounded-full ${LABEL_STYLES[c]} ${draft.labelColor === c ? "ring-2 ring-brand-600 ring-offset-2" : ""}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-line bg-white p-5">
              <h3 className="font-bold">Тексти</h3>
              {textField("name", "Назва")}
              {textField("netWeight", "Вага / фасування")}
              {textField("description", "Опис", true)}
            </section>

            <section className="rounded-2xl border border-line bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">
                  Фото {draft.images !== null && <span className="ml-1 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">змінено</span>}
                </h3>
                <div className="flex gap-2">
                  {draft.images !== null && <GhostButton onClick={() => set("images", null)}>Фото з 1С</GhostButton>}
                  <GhostButton onClick={() => fileRef.current?.click()} disabled={uploading || images.length >= 10}>
                    <ImagePlus className="size-4" /> {uploading ? "Завантаження…" : "Додати фото"}
                  </GhostButton>
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => addPhotos(e.target.files)} />
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {images.map((url, i) => (
                  <div key={url} className="rounded-xl border border-line p-2">
                    <div className="relative aspect-square overflow-hidden rounded-lg bg-canvas">
                      <Image src={asset(url)} alt="" fill unoptimized sizes="160px" className="object-contain" />
                      {i === 0 && <span className="absolute left-1 top-1 rounded bg-navy-800 px-1.5 py-0.5 text-[10px] font-bold text-white">Головне</span>}
                    </div>
                    <div className="mt-2 flex justify-between">
                      <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1 hover:bg-canvas disabled:opacity-30" aria-label="Ліворуч">
                        <ArrowLeft className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => set("images", images.filter((u) => u !== url))}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                        aria-label="Прибрати фото"
                      >
                        <Trash2 className="size-4" />
                      </button>
                      <button type="button" disabled={i === images.length - 1} onClick={() => move(i, 1)} className="rounded p-1 hover:bg-canvas disabled:opacity-30" aria-label="Праворуч">
                        <ArrowRight className="size-4" />
                      </button>
                    </div>
                  </div>
                ))}
                {images.length === 0 && <p className="col-span-full text-sm text-muted">Фото немає — на сайті буде заглушка.</p>}
              </div>
            </section>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-0 lg:self-start">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase text-muted">Як виглядатиме в каталозі</p>
              <div className={`pointer-events-none ${draft.hidden ? "opacity-40" : ""}`}>
                <ProductCard product={cardOf(catalog, preview)} variant="compact" />
              </div>
              {draft.hidden && <p className="mt-2 text-sm font-semibold text-red-600">Прихований — на сайті не показується</p>}
            </div>
            {message && <p className={`rounded-xl p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{message.text}</p>}
            <PrimaryButton className="w-full" disabled={busy || uploading} onClick={() => save(overrideOf(draft))}>
              {busy ? "Збереження…" : "Зберегти"}
            </PrimaryButton>
            {override && (
              <GhostButton
                tone="danger"
                className="w-full"
                disabled={busy}
                onClick={() => {
                  if (confirm("Прибрати всі зміни цього товару й показувати його так, як у 1С?")) void save({});
                }}
              >
                Усе як у 1С
              </GhostButton>
            )}
            <a href={`/product/${product.slug}/`} target="_blank" rel="noreferrer" className="block text-center text-sm font-semibold text-brand-600">
              Відкрити товар на сайті ↗
            </a>
          </aside>
        </div>
      </div>
    </div>
  );
}
