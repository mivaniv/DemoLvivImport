"use client";

import { LogOut } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { HistoryTab } from "@/components/admin-static/HistoryTab";
import { ProductsTab } from "@/components/admin-static/ProductsTab";
import { UsersTab } from "@/components/admin-static/UsersTab";
import { AdminError, adminCall, type MeResponse } from "@/components/admin-static/api";
import { Field, PrimaryButton, inputClass } from "@/components/admin-static/controls";

// Адмінка менеджерів статичної версії: товари (лички, приховування, тексти, фото), історія змін, менеджери.
// Сервер — deploy/hosting/api/admin.php; сторінка /admin/ закрита від пошуковиків.

type Tab = "products" | "history" | "users";

export function AdminApp() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("products");

  const refresh = useCallback(
    () =>
      adminCall<MeResponse>("me").then(
        (r) => {
          setMe(r);
          setError("");
          setTab("products"); // після входу чи виходу — завжди з товарів
        },
        (e) => setError(e instanceof AdminError ? e.message : "Не вдалося відкрити адмінку"),
      ),
    [],
  );

  useEffect(() => {
    adminCall<MeResponse>("me").then(setMe, (e) => setError(e instanceof AdminError ? e.message : "Не вдалося відкрити адмінку"));
  }, []);

  // Будь-який запит отримав 401 (сесія скінчилась) — назад до входу
  const onAuthLost = useCallback(() => setMe((m) => (m ? { ...m, user: null } : m)), []);

  if (error) return <Shell><p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p></Shell>;
  if (!me) return <Shell><p className="text-sm text-muted">Завантаження…</p></Shell>;
  if (!me.user && me.setupNeeded) return <Shell><SetupForm available={me.setupAvailable} onDone={refresh} /></Shell>;
  if (!me.user) return <Shell><LoginForm onDone={refresh} /></Shell>;

  const user = me.user;
  const tabs: { id: Tab; label: string }[] = [
    { id: "products", label: "Товари" },
    { id: "history", label: "Історія змін" },
    { id: "users", label: user.role === "owner" ? "Менеджери і пароль" : "Мій пароль" },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Адмінка</h1>
          <p className="text-sm text-muted">
            {user.name} · {user.role === "owner" ? "власник" : "менеджер"}
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await adminCall("logout").catch(() => null);
            void refresh();
          }}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-semibold hover:border-brand-200"
        >
          <LogOut className="size-4" /> Вийти
        </button>
      </div>
      <div className="mt-5 flex flex-wrap gap-1.5 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`-mb-px rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold ${tab === t.id ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-ink"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="mt-5">
        {tab === "products" && <ProductsTab onAuthLost={onAuthLost} />}
        {tab === "history" && <HistoryTab onAuthLost={onAuthLost} />}
        {tab === "users" && <UsersTab me={user} onAuthLost={onAuthLost} />}
      </div>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-extrabold">Адмінка LvivImport</h1>
      <div className="mt-6 rounded-2xl border border-line bg-white p-6">{children}</div>
    </div>
  );
}

function LoginForm({ onDone }: { onDone: () => void }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await adminCall("login", { login, password });
          onDone();
        } catch (err) {
          setError(err instanceof AdminError ? err.message : "Не вдалося увійти");
        } finally {
          setBusy(false);
        }
      }}
      className="space-y-4"
    >
      <h2 className="text-lg font-bold">Вхід</h2>
      <Field label="Логін">
        <input className={inputClass} name="login" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required />
      </Field>
      <Field label="Пароль">
        <input className={inputClass} name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <PrimaryButton type="submit" disabled={busy}>{busy ? "Вхід…" : "Увійти"}</PrimaryButton>
    </form>
  );
}

function SetupForm({ available, onDone }: { available: boolean; onDone: () => void }) {
  const [form, setForm] = useState({ code: "", login: "", name: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!available) {
    return (
      <p className="text-sm text-muted">
        Адмінку ще не налаштовано. Додайте в GitHub секрет <b>ADMIN_SETUP_CODE</b> (Settings → Environments → production) і залийте сайт ще раз —
        тоді тут можна буде створити першого власника.
      </p>
    );
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await adminCall("setup", form);
          onDone();
        } catch (err) {
          setError(err instanceof AdminError ? err.message : "Не вдалося створити власника");
        } finally {
          setBusy(false);
        }
      }}
      className="space-y-4"
    >
      <h2 className="text-lg font-bold">Перший вхід</h2>
      <p className="text-sm text-muted">Створіть обліковий запис власника. Код налаштування — значення секрету ADMIN_SETUP_CODE у GitHub.</p>
      <Field label="Код налаштування">
        <input className={inputClass} type="password" autoComplete="off" value={form.code} onChange={set("code")} required />
      </Field>
      <Field label="Ваше ім'я">
        <input className={inputClass} value={form.name} onChange={set("name")} required />
      </Field>
      <Field label="Логін" hint="латиницею, напр. mykola">
        <input className={inputClass} autoComplete="username" value={form.login} onChange={set("login")} required />
      </Field>
      <Field label="Пароль" hint="щонайменше 8 символів">
        <input className={inputClass} type="password" autoComplete="new-password" value={form.password} onChange={set("password")} required minLength={8} />
      </Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <PrimaryButton type="submit" disabled={busy}>{busy ? "Створення…" : "Створити й увійти"}</PrimaryButton>
    </form>
  );
}

