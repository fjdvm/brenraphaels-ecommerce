import Link from "next/link";
import { LogOut, User } from "lucide-react";

import { signOut } from "@/app/actions";
import { AccountMenu, MobileAccountMenu } from "@/components/shared/account-menu";
import { SignOutButton } from "@/components/shared/sign-out-button";
import { Button } from "@/components/ui/button";
import { CartLink } from "@/components/shared/cart-link";
import { NotificationBell } from "@/components/shared/notification-bell";
import { initialsOf } from "@/lib/customer/initials";
import type { Visitor } from "@/lib/customer/visitor";

export function SessionNav({
  className, visitor, showCart = true, unreadNotifications = 0, cartCount,
}: { className?: string; visitor: Visitor; showCart?: boolean; unreadNotifications?: number; cartCount?: number }) {
  const initials = visitor.state === "customer" ? initialsOf(visitor.customer.fullName) : "";
  const signOutButton = (
    <SignOutButton
      action={signOut}
      icon={<LogOut aria-hidden className="size-[18px]" strokeWidth={1.5} />}
      className={
        showCart
          ? "flex w-full items-center gap-3 px-5 py-2.5 text-left font-normal hover:bg-surface-container-low hover:no-underline"
          : "flex items-center gap-3 py-2.5 text-left text-sm font-semibold text-on-surface-variant hover:no-underline"
      }
    />
  );
  // Without the cart, this is the foot of the small-screen menu: full-width calls to action, as on Careers.
  if (!showCart && visitor.state !== "customer") {
    const cta = "justify-center whitespace-nowrap px-6";
    return (
      <div className={className}>
        {visitor.state === "signed-out" ? (
          <>
            <Button asChild variant="pill" size="pill-lg" className={cta}>
              <Link href="/signin">Sign in</Link>
            </Button>
            <Button asChild variant="pill-outline" size="pill-lg" className={cta}>
              <Link href="/signup">Create an account</Link>
            </Button>
          </>
        ) : (
          <Button asChild variant="pill-outline" size="pill-lg" className={cta}>
            <Link href="/profile">Finish your profile</Link>
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className={className}>
      {showCart && (
        <CartLink className="hover:text-primary" size={20} customerCount={cartCount} />
      )}
      {visitor.state === "needs-details" ? (
        <>
          <Link href="/profile" aria-label="Profile" className="hover:text-primary">
            <User size={20} />
          </Link>
        </>
      ) : visitor.state === "signed-out" ? (
        <Link
          href="/signin"
          className="hover:text-primary hover:underline hover:underline-offset-4"
        >
          Sign in
        </Link>
      ) : (
        <>
          {showCart && (
            <NotificationBell className="flex items-center hover:text-primary" unread={unreadNotifications} />
          )}
          {showCart ? (
            <AccountMenu initials={initials} firstName={visitor.customer.firstName} signOut={signOutButton} />
          ) : (
            <MobileAccountMenu initials={initials} firstName={visitor.customer.firstName} signOut={signOutButton} />
          )}
        </>
      )}
    </div>
  );
}
