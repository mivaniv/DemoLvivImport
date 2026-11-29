import type { Metadata } from "next";
import { AdminApp } from "@/components/admin-static/AdminApp";

// Адмінка менеджерів статичної версії (лише в статичній збірці; повна версія має свою — page.server.tsx).
export const metadata: Metadata = {
  title: "Адмінка",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminApp />;
}
