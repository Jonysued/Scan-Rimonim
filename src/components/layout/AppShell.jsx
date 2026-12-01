import React from "react";
import { Link, useLocation } from "react-router-dom";
import { Home, LayoutGrid, Camera, BarChart3, Settings2, GitCompare, LogOut } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";

const NAV = [
  { to: "/", label: "Inicio", icon: Home, match: (p) => p === "/" },
  { to: "/lotes", label: "Lotes", icon: LayoutGrid, match: (p) => p.startsWith("/lotes") || p.startsWith("/bloque/") },
  { to: "/nueva-sesion", label: "Muestrear", icon: Camera, center: true, match: (p) => p.startsWith("/nueva-sesion") },
  { to: "/muestras", label: "Muestras", icon: BarChart3, match: (p) => p.startsWith("/muestras") || p.startsWith("/sesion/") },
  { to: "/comparar", label: "Comparar", icon: GitCompare, match: (p) => p.startsWith("/comparar"), desktopOnly: true },
  { to: "/admin", label: "Ajustes", icon: Settings2, admin: true, match: (p) => p.startsWith("/admin") },
];

function BrandMark() {
  return <svg viewBox="0 0 32 32" className="w-8 h-8 text-[#7A1426]" aria-hidden="true"><path fill="currentColor" d="M11 8 8 3l6 3 2-5 2 5 6-3-3 5c5 2 8 6 8 11 0 7-5 12-13 12S3 26 3 19c0-5 3-9 8-11Z"/><path d="M9 14c-2 3-2 7 0 10" stroke="white" strokeWidth="2" fill="none" strokeLinecap="round"/></svg>;
}

// Sin señal, Muestrear abre la captura sin conexión del teléfono; con señal usa el flujo nuevo.
const openOffline = (to) => (event) => {
  if (to === "/nueva-sesion" && navigator.onLine === false && window.scanOfflineAvailable && window.ReactNativeWebView) {
    event.preventDefault();
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: "offline-open" }));
  }
};

export default function AppShell({ children, hideNav = false }) {
  const { pathname } = useLocation();
  const { user, logout } = useAuth();
  const role = user?.role;
  const items = NAV.filter((n) => (!n.admin || role === "admin") && (!n.center || role !== "lector"));
  const mobile = items.filter((n) => !n.desktopOnly);
  return (
    <div className="scan-app min-h-screen bg-[#FAF7F5] text-[#2A1A1D]">
      <aside className="hidden md:flex md:w-60 md:flex-col h-screen fixed top-0 left-0 border-r border-[#EFE4E1] bg-white">
        <div className="px-6 py-7 flex items-center gap-2.5">
          <BrandMark />
          <div>
            <p className="font-display font-bold text-[16px] tracking-tight">Scan Rimonim</p>
            <p className="text-[11px] text-[#6E5A5D] -mt-0.5">Muestreo de precisión</p>
          </div>
        </div>
        <nav className="flex-1 px-3 space-y-1 mt-2" aria-label="Navegación principal">
          {items.map(({ to, label, icon: Icon, match, center }) => {
            const active = match(pathname);
            return (
              <Link key={to} to={to} onClick={openOffline(to)} aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors ${center ? "bg-[#7A1426] text-white font-semibold my-2 hover:bg-[#631020]" : active ? "bg-[#F6ECEE] text-[#7A1426] font-semibold" : "text-[#5C4A4D] hover:bg-[#FAF5F3]"}`}>
                <Icon className="w-4 h-4" />{label}
              </Link>
            );
          })}
        </nav>
        <button onClick={logout} className="px-6 py-5 text-sm text-left text-[#6E5A5D] flex items-center gap-2 hover:text-[#7A1426]"><LogOut className="w-4 h-4" />Cerrar sesión</button>
      </aside>

      <div className="md:ml-60 min-h-screen min-w-0">
        <main className={hideNav ? "" : "pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-10"}>{children}</main>
        {!hideNav && (
          <nav aria-label="Navegación principal" className="md:hidden fixed bottom-0 inset-x-0 z-20 bg-white border-t border-[#EFE4E1] flex justify-around items-end px-2 pt-2 pb-[calc(.6rem+env(safe-area-inset-bottom))]">
            {mobile.map(({ to, label, icon: Icon, match, center }) => {
              const active = match(pathname);
              if (center) return (
                <Link key={to} to={to} onClick={openOffline(to)} aria-label="Nueva muestra" aria-current={active ? "page" : undefined}
                  className="-mt-8 w-16 h-16 rounded-full bg-[#7A1426] text-white flex items-center justify-center shadow-[0_6px_16px_rgba(122,20,38,.35)] active:scale-95 transition-transform">
                  <Camera className="w-7 h-7" />
                </Link>
              );
              return (
                <Link key={to} to={to} aria-current={active ? "page" : undefined}
                  className={`flex flex-col items-center gap-0.5 min-w-14 min-h-11 justify-end text-[11px] ${active ? "text-[#7A1426] font-semibold" : "text-[#6E5A5D]"}`}>
                  <Icon className="w-6 h-6" />{label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}
