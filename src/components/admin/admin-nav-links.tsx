"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { adminModules } from "./modules";

const links: { label: string; href: string; icon: IconName }[] = [
  { label: "Home", href: "/admin", icon: "home" },
  ...adminModules,
];

/** Home plus one link per module, for the navy sidebar. A module stays highlighted on its inner pages. */
export function AdminNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return links.map((link) => {
    const active =
      link.href === "/admin" ? pathname === link.href : pathname === link.href || pathname.startsWith(`${link.href}/`);
    return (
      <Link
        key={link.href}
        href={link.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-lg border-l-[3px] px-3 py-2 text-[15px] no-underline transition-colors",
          active
            ? "border-gold bg-navy-soft font-semibold text-white hover:text-white"
            : "border-transparent text-fog hover:bg-white/5 hover:text-white",
        )}
      >
        <Icon name={link.icon} size={20} className={active ? "shrink-0 text-gold" : "shrink-0"} />
        {link.label}
      </Link>
    );
  });
}
