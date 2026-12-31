"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ClockIcon, PackageIcon, ReceiptIcon } from "./Icons";

const NAV_ITEMS = [
  { href: "/", label: "Billing", icon: ReceiptIcon },
  { href: "/products", label: "Products", icon: PackageIcon },
  { href: "/history", label: "History", icon: ClockIcon },
] as const;

export function NavBar() {
  const pathname = usePathname();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return (
    <>
      <header className="sticky top-0 z-30 bg-card/95 backdrop-blur border-b border-line">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Link href="/" className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-brand text-white grid place-items-center shrink-0 font-bold text-lg leading-none">
                ₹
              </span>
              <span className="font-bold text-base tracking-tight text-ink truncate">
                Kirana Voice
              </span>
            </Link>
            {offline && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-soft text-brand-dark border border-brand/20 shrink-0">
                Offline
              </span>
            )}
          </div>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-1 bg-paper p-1 rounded-xl border border-line shrink-0"
          >
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    active
                      ? "bg-card text-brand shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <nav
        aria-label="Primary"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-card/95 backdrop-blur border-t border-line bottom-tabbar"
      >
        <div className="grid grid-cols-3 h-14 max-w-2xl mx-auto">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? "text-brand" : "text-muted"
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 h-0.5 w-8 rounded-full bg-brand" />
                )}
                <Icon className="w-6 h-6" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
