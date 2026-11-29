"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminError, adminCall, formatTime, type AdminUser } from "@/components/admin-static/api";
import { Field, GhostButton, PrimaryButton, inputClass } from "@/components/admin-static/controls";
import { Pill } from "@/components/admin/ui";

export function UsersTab({ me, onAuthLost }: { me: AdminUser; onAuthLost: () => void }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
      {me.role === "owner" ? <Users me={me} onAuthLost={onAuthLost} /> : <div />}
      <PasswordForm onAuthLost={onAuthLost} />
    </div>
  );
}

const EMPTY = { login: "", name: "", role: "manager" as AdminUser["role"], password: "" };

function Users({ me, onAuthLost }: { me: AdminUser; onAuthLost: () => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (e: unknown) => (e instanceof AdminError && e.status === 401 ? onAuthLost() : setMessage({ ok: false, text: e instanceof AdminError ? e.message : "Помилка" })),
    [onAuthLost],
  );

  useEffect(() => {
    adminCall<{ users: AdminUser[] }>("users").then((r) => setUsers(r.users), fail);
  }, [fail]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="text-lg font-bold">Менеджери</h2>
      <p className="mt-1 text-sm text-muted">Кожен входить під своїм логіном — в історії змін видно, хто що змінив. Власник може додавати менеджерів.</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-xs uppercase text-muted">
            <tr>
              <th className="py-2">Ім&apos;я</th>
              <th className="py-2">Логін</th>
              <th className="py-2">Роль</th>
              <th className="py-2">Останній вхід</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(users ?? []).map((u) => (
              <tr key={u.login} className="border-t border-line">
                <td className="py-2 font-semibold">{u.name}</td>
                <td className="py-2">{u.login}</td>
                <td className="py-2">{u.role === "owner" ? <Pill tone="brand">власник</Pill> : <Pill>менеджер</Pill>}</td>
                <td className="py-2 text-muted">{formatTime(u.lastLoginAt)}</td>
                <td className="py-2 text-right">
                  <div className="flex justify-end gap-1.5">
                    <GhostButton
                      onClick={() => {
                        setForm({ login: u.login, name: u.name, role: u.role, password: "" });
                        setEditing(true);
                        setMessage(null);
                      }}
                    >
                      Змінити
                    </GhostButton>
                    {u.login !== me.login && (
                      <GhostButton
                        tone="danger"
                        onClick={async () => {
                          if (!confirm(`Видалити користувача ${u.name} (${u.login})?`)) return;
                          try {
                            setUsers((await adminCall<{ users: AdminUser[] }>("user-delete", { login: u.login })).users);
                          } catch (e) {
                            fail(e);
                          }
                        }}
                      >
                        Видалити
                      </GhostButton>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        className="mt-6 grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMessage(null);
          try {
            setUsers((await adminCall<{ users: AdminUser[] }>("user-save", form)).users);
            setMessage({ ok: true, text: editing ? "Збережено" : `Додано ${form.name}. Передайте логін і пароль менеджеру особисто.` });
            setForm(EMPTY);
            setEditing(false);
          } catch (err) {
            fail(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h3 className="font-bold sm:col-span-2">{editing ? `Змінити: ${form.login}` : "Додати менеджера"}</h3>
        <Field label="Ім'я">
          <input className={inputClass} value={form.name} onChange={set("name")} required />
        </Field>
        <Field label="Логін" hint="латиницею">
          <input className={inputClass} value={form.login} onChange={set("login")} required disabled={editing} autoComplete="off" />
        </Field>
        <Field label="Роль">
          <select className={inputClass} value={form.role} onChange={set("role")}>
            <option value="manager">Менеджер — товари й історія</option>
            <option value="owner">Власник — ще й менеджери</option>
          </select>
        </Field>
        <Field label={editing ? "Новий пароль" : "Пароль"} hint={editing ? "порожнє — не змінювати" : "щонайменше 8 символів"}>
          <input className={inputClass} type="password" value={form.password} onChange={set("password")} required={!editing} minLength={8} autoComplete="new-password" />
        </Field>
        {message && <p className={`text-sm sm:col-span-2 ${message.ok ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <PrimaryButton type="submit" disabled={busy}>{editing ? "Зберегти" : "Додати"}</PrimaryButton>
          {editing && (
            <GhostButton
              className="h-10"
              onClick={() => {
                setForm(EMPTY);
                setEditing(false);
              }}
            >
              Скасувати
            </GhostButton>
          )}
        </div>
      </form>
    </section>
  );
}

function PasswordForm({ onAuthLost }: { onAuthLost: () => void }) {
  const [form, setForm] = useState({ current: "", password: "", repeat: "" });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <form
      className="space-y-3 self-start rounded-2xl border border-line bg-white p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (form.password !== form.repeat) return setMessage({ ok: false, text: "Паролі не збігаються" });
        try {
          await adminCall("password", { current: form.current, password: form.password });
          setForm({ current: "", password: "", repeat: "" });
          setMessage({ ok: true, text: "Пароль змінено" });
        } catch (err) {
          if (err instanceof AdminError && err.status === 401) return onAuthLost();
          setMessage({ ok: false, text: err instanceof AdminError ? err.message : "Не вдалося змінити пароль" });
        }
      }}
    >
      <h2 className="text-lg font-bold">Мій пароль</h2>
      <Field label="Поточний пароль">
        <input className={inputClass} type="password" value={form.current} onChange={set("current")} required autoComplete="current-password" />
      </Field>
      <Field label="Новий пароль" hint="щонайменше 8 символів">
        <input className={inputClass} type="password" value={form.password} onChange={set("password")} required minLength={8} autoComplete="new-password" />
      </Field>
      <Field label="Ще раз">
        <input className={inputClass} type="password" value={form.repeat} onChange={set("repeat")} required autoComplete="new-password" />
      </Field>
      {message && <p className={`text-sm ${message.ok ? "text-emerald-700" : "text-red-600"}`}>{message.text}</p>}
      <PrimaryButton type="submit">Змінити пароль</PrimaryButton>
    </form>
  );
}
