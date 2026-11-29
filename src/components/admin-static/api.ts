import { asset } from "@/lib/asset";
import type { CatalogData, SnapshotProduct } from "@/lib/catalog-data";
import type { ProductLabel } from "@/lib/product-label";

// Клієнт API адмінки (deploy/hosting/api/admin.php). Вхід — cookie сесії, яку ставить сервер.

export type Flags = { sale?: boolean; new?: boolean; popular?: boolean };
export type Override = {
  hidden?: boolean;
  replacedBy?: string;
  flags?: Flags;
  label?: ProductLabel;
  name?: string;
  description?: string;
  netWeight?: string;
  images?: string[];
  updatedAt?: string;
  updatedBy?: string;
};
export type AdminUser = { login: string; name: string; role: "owner" | "manager"; createdAt: string | null; lastLoginAt: string | null };
export type MeResponse = { user: AdminUser | null; setupNeeded: boolean; setupAvailable: boolean };
// sources: UUID товару з іншої бази 1С → її назва (Interfood); товарів основної 1С тут немає
export type ListResponse = { catalog: CatalogData; overrides: Record<string, Override>; sources: Record<string, string> };
export type HistoryEntry = { time: string; login: string; name: string; action: string; sku?: string; product?: string; changes?: string[] };

export class AdminError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const ENDPOINT = asset("/api/admin.php");

async function send<T>(init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, { method: "POST", credentials: "same-origin", cache: "no-store", ...init });
  } catch {
    throw new AdminError("Немає зв'язку з сервером. Перевірте інтернет і спробуйте ще раз.", 0);
  }
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new AdminError(body?.message ?? `Помилка сервера (${res.status})`, res.status);
  return body;
}

export function adminCall<T = object>(action: string, data: Record<string, unknown> = {}) {
  return send<T>({ headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...data }) });
}

// Фото зменшується в браузері (до 2000 px, JPEG) — так воно пролізе в ліміт завантаження хостингу,
// а остаточну обробку (білий фон, 1500 px) робить сервер.
export async function uploadPhoto(externalId: string, file: File): Promise<string> {
  const blob = await shrink(file).catch(() => file);
  const form = new FormData();
  form.append("action", "upload");
  form.append("externalId", externalId);
  form.append("file", blob, "photo.jpg");
  const { url } = await send<{ url: string }>({ body: form });
  return url;
}

async function shrink(file: File, max = 2000): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", 0.9));
}

// Те саме, що apply_overrides у api/lib/catalog.php, для одного товару (попередній перегляд, список)
export function applyOverride(p: SnapshotProduct, o: Override | undefined): SnapshotProduct {
  if (!o) return p;
  const name = o.name ?? p.name;
  const images = (o.images ? o.images.map((url) => ({ url, alt: name })) : p.images).map((i) => ({ ...i, alt: name }));
  const out = {
    ...p,
    name,
    description: o.description ?? p.description,
    netWeight: o.netWeight ?? p.netWeight,
    isSale: o.flags?.sale ?? p.isSale,
    isNew: o.flags?.new ?? p.isNew,
    isPopular: o.flags?.popular ?? p.isPopular,
    images,
    label: o.label ?? null,
  };
  return out as SnapshotProduct;
}

export function formatTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("uk-UA", { dateStyle: "short", timeStyle: "short" });
}
