"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { ModuleNavItem } from "@/modules/types";

type NavModule = { department: string; name: string; nav: ModuleNavItem[] };

const STORAGE_KEY = "sidebar-groups";

/** The best match wins, so /administration/members/123 lights up "Members", not "Overview". */
function activeHref(pathname: string, modules: NavModule[]): string | undefined {
  let best: string | undefined;
  for (const m of modules)
    for (const item of m.nav)
      if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && item.href.length > (best?.length ?? 0))
        best = item.href;
  return best;
}

/**
 * Department navigation for the dark sidebar. Each department folds away; the one holding the current page starts
 * open and the rest start closed, and what the user opens or closes is remembered in this browser. Collapses behind a
 * Menu button on small screens.
 */
export function SidebarNav({ modules }: { modules: NavModule[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Departments the user has opened (true) or closed (false); the rest follow the current page.
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const active = activeHref(pathname, modules);
  const activeDepartment = modules.find((m) => m.nav.some((item) => item.href === active))?.department;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
      if (saved && typeof saved === "object") setGroups(saved);
    } catch {
      // A damaged value just means starting afresh.
    }
  }, []);

  // Arriving on a page in a closed department opens it, so the current page is never hidden.
  useEffect(() => {
    if (!activeDepartment) return;
    setGroups((g) => {
      if (g[activeDepartment] !== false) return g;
      const next = { ...g, [activeDepartment]: true };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, [activeDepartment]);

  function toggle(department: string, isOpen: boolean) {
    setGroups((g) => {
      const next = { ...g, [department]: !isOpen };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="absolute right-4 top-4 rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-neutral-200 md:hidden"
      >
        {open ? "Close" : "Menu"}
      </button>
      <nav className={`${open ? "block" : "hidden"} space-y-3 px-3 pb-6 md:block`}>
        <Link
          href="/"
          onClick={() => setOpen(false)}
          className={`mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ${
            pathname === "/" ? "bg-ink-700 font-medium text-brand" : "text-neutral-300 hover:bg-ink-800 hover:text-white"
          }`}
        >
          Home
        </Link>
        {modules.map((m) => {
          const isOpen = groups[m.department] ?? m.department === activeDepartment;
          const listId = `nav-${m.department}`;
          return (
            <div key={m.department}>
              <button
                type="button"
                onClick={() => toggle(m.department, isOpen)}
                aria-expanded={isOpen}
                aria-controls={listId}
                className={`flex w-full items-center justify-between rounded-md px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-[0.14em] transition-colors hover:text-neutral-200 ${
                  m.department === activeDepartment ? "text-neutral-300" : "text-neutral-500"
                }`}
              >
                <span>{m.name}</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`}
                >
                  <path
                    fillRule="evenodd"
                    d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.17 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
              <ul id={listId} hidden={!isOpen} className="mt-1 space-y-0.5">
                {m.nav.map((item, i) => {
                  const isActive = item.href === active;
                  const heading = item.section && item.section !== m.nav[i - 1]?.section ? item.section : null;
                  return (
                    <li key={item.href}>
                      {heading && (
                        <p className={`px-3 pb-1 text-[10px] font-medium uppercase tracking-[0.16em] text-neutral-500/80 ${i > 0 ? "pt-3" : ""}`}>
                          {heading}
                        </p>
                      )}
                      <Link
                        href={item.href}
                        onClick={() => setOpen(false)}
                        aria-current={isActive ? "page" : undefined}
                        className={`relative block rounded-lg px-3 py-2 text-sm transition-colors ${
                          isActive
                            ? "bg-ink-700 font-medium text-brand before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-brand"
                            : "text-neutral-300 hover:bg-ink-800 hover:text-white"
                        }`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </>
  );
}
