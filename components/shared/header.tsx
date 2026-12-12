"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Briefcase,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  House,
  Menu,
  Search,
  ShoppingBag,
  type LucideIcon,
} from "lucide-react";

import { SearchOverlay, prefetchSearchResults } from "@/components/features/catalog/search-overlay";
import { MenuDrawer, menuButtonClass } from "@/components/shared/menu-drawer";


/** Pages that open on a full-bleed photo; their header floats over it until the visitor scrolls. */
const transparentHeaderPaths = new Set(["/"]);

export function hasTransparentHeader(pathname: string, scrolled: boolean) {
  return transparentHeaderPaths.has(pathname) && !scrolled;
}

/** The Philippine flag, drawn rather than typed as an emoji, which some systems show as plain "PH". */
function PhilippineFlag() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 16"
      className="h-3.5 w-[21px] shrink-0 rounded-[2px]"
    >
      <rect width="24" height="8" fill="#0038a8" />
      <rect y="8" width="24" height="8" fill="#ce1126" />
      <path d="M0 0v16l13.9-8z" fill="#fff" />
      <circle cx="4.2" cy="8" r="1.7" fill="#fcd116" />
    </svg>
  );
}

const aboutLinks = [
  { href: "/journey", label: "Our Journey" },
  { href: "/about", label: "Our Story" },
  { href: "/vision-mission", label: "Our Vision and Mission" },
];

type NavLink = { href: string; label: string; newTab?: boolean };
/** `icon` marks the row in the small-screen menu; the desktop bar shows the label alone. */
type NavItem = (NavLink | { label: string; children: NavLink[] }) & { icon: LucideIcon };

const links: NavItem[] = [
  { href: "/", label: "Home", icon: House },
  { href: "/products", label: "Shop", icon: ShoppingBag },
  { label: "About Us", children: aboutLinks, icon: BookOpen },
  { href: "/faq", label: "FAQ", icon: CircleHelp },
  { href: "/careers", label: "Careers", newTab: true, icon: Briefcase },
];

const drawerRowClass =
  "flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] tracking-[0.35px] text-ink transition hover:bg-lavender";

/** The shop's name and logo, at the top of the header and of the small-screen menu. */
function Brand({ light = false }: { light?: boolean }) {
  return (
    <>
      <Image
        src="/logo.jpeg"
        alt="Bren Raphael's Ube Jam & Halaya"
        width={42}
        height={42}
        className="h-11 w-11 rounded-[14px] object-cover"
      />
      <span>
        <strong
          className={`block font-serif text-lg leading-tight transition-colors duration-300 ${light ? "text-white" : "text-primary"}`}
        >
          Bren Raphael&apos;s
        </strong>
        <small
          className={`block text-[10px] font-medium uppercase tracking-[.18em] transition-colors duration-300 ${light ? "text-primary-fixed-dim" : "text-on-surface-variant/70"}`}
        >
          Ube Jam &amp; Halaya
        </small>
      </span>
    </>
  );
}

/** The About Us menu: opens on hover (or click, for touch and keyboard), closes on Escape or a click away. */
function AboutMenu({ label, items }: { label: string; items: NavLink[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") setOpen(false);
      } else if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div
      ref={ref}
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 transition hover:text-primary"
      >
        {label}
        <ChevronDown
          size={14}
          className={open ? "rotate-180 transition" : "transition"}
        />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-10 pt-3">
          <div className="header-popover min-w-56 overflow-hidden border border-outline-variant/60 bg-surface py-2 text-on-surface shadow-lg">
            {items.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="block px-5 py-2.5 hover:bg-surface-container-low hover:text-primary"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The About Us group in the small-screen menu: a row that expands its links beneath it. */
function MobileAboutMenu({ label, icon: Icon, items }: { label: string; icon: LucideIcon; items: NavLink[] }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className={drawerRowClass}>
        <Icon aria-hidden className="size-5" />
        <span className="flex-1">{label}</span>
        <ChevronDown aria-hidden className={`size-4 text-muted transition ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="block py-2.5 pl-12 pr-4 text-sm tracking-[0.35px] text-body transition hover:bg-lavender hover:text-primary">
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function Header({
  freeShippingAmount,
  desktopSession,
  mobileBell,
  mobileCart,
  mobileSession,
}: {
  /** The amount in the banner, as text, read from the shop's saved threshold. */
  freeShippingAmount: ReactNode;
  desktopSession: ReactNode;
  mobileBell?: ReactNode;
  mobileCart: ReactNode;
  mobileSession: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searching, setSearching] = useState(false);
  const pathname = usePathname();
  const floating = transparentHeaderPaths.has(pathname);
  const transparent = hasTransparentHeader(pathname, scrolled) && !open;

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <>
    <div
      data-theme="dark"
      className="flex items-center justify-center gap-2.5 bg-tertiary px-5 py-2.5 text-center text-xs tracking-wide text-white"
    >
      <PhilippineFlag />
      <p>
        Free Shipping on orders over {freeShippingAmount}
        <Link
          href="/products"
          className="ml-2 font-bold uppercase underline underline-offset-2"
        >
          Shop now
        </Link>
      </p>
    </div>
    <header
      data-theme={transparent ? "dark" : undefined}
      className={`sticky top-0 z-20 border-b transition-colors duration-300 ${
        floating ? "-mb-[89px]" : ""
      } ${
        transparent
          ? "border-transparent bg-transparent text-white"
          : "border-outline-variant/60 bg-surface text-on-surface"
      }`}
    >
      <div className="flex h-[88px] items-center px-5 sm:px-10">
        <Link href="/" className="flex items-center gap-3 md:w-80">
          <Brand light={transparent} />
        </Link>
        <nav className="header-links hidden flex-1 items-center justify-center gap-9 text-[15px] md:flex">
          {links.map((link) =>
            "children" in link ? (
              <AboutMenu
                key={link.label}
                label={link.label}
                items={link.children}
              />
            ) : (
              <Link
                key={link.href}
                href={link.href}
                {...(link.newTab && { target: "_blank", rel: "noopener noreferrer" })}
                className="transition hover:text-primary"
              >
                {link.label}
              </Link>
            ),
          )}
        </nav>
        <div className="header-links hidden items-center justify-end gap-5 text-[15px] md:flex md:w-80">
          <button
            type="button"
            aria-label="Search the shop"
            onClick={() => setSearching(true)}
            onPointerEnter={() => void prefetchSearchResults().catch(() => undefined)}
            onFocus={() => void prefetchSearchResults().catch(() => undefined)}
            className="hover:text-primary"
          >
            <Search size={20} />
          </button>
          {desktopSession}
        </div>
        <div
          className={`ml-auto flex items-center gap-1 md:hidden ${transparent ? "text-white" : "text-primary"}`}
        >
          <div onClick={() => setOpen(false)} className="flex">
            {mobileBell}
          </div>
          <button
            type="button"
            aria-label="Search the shop"
            onClick={() => {
              setOpen(false);
              setSearching(true);
            }}
            className="p-2"
          >
            <Search />
          </button>
          <div onClick={() => setOpen(false)} className="flex">
            {mobileCart}
          </div>
          <button
            type="button"
            className={`${menuButtonClass} ml-1`}
            aria-label="Open menu"
            aria-controls="shop-header-menu"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <Menu aria-hidden className="size-5" />
          </button>
        </div>
      </div>
    </header>
    <MenuDrawer id="shop-header-menu" label="Shop menu" open={open} onOpenChange={setOpen} hideFrom="md">
      <div className="flex flex-1 flex-col">
        <Link href="/" className="flex items-center gap-3 px-5 pb-6 pr-20 pt-5">
          <Brand />
        </Link>
        <nav aria-label="Shop" className="flex-1 px-3">
          <ul className="flex flex-col gap-1">
            {links.map((link) => (
              <li key={link.label}>
                {"children" in link ? (
                  <MobileAboutMenu label={link.label} icon={link.icon} items={link.children} />
                ) : (
                  <Link
                    href={link.href}
                    {...(link.newTab && { target: "_blank", rel: "noopener noreferrer" })}
                    className={drawerRowClass}
                  >
                    <link.icon aria-hidden className="size-5" />
                    <span className="flex-1">{link.label}</span>
                    <ChevronRight aria-hidden className="size-4 text-muted" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t border-line p-5">{mobileSession}</div>
      </div>
    </MenuDrawer>
    <SearchOverlay open={searching} onOpenChange={setSearching} />
    </>
  );
}
