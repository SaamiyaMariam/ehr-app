"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/billing", label: "Billing" },
  { href: "/billing/claims", label: "Claims" },
  { href: "/billing/claim-history", label: "Claim History" },
  { href: "/billing/payments", label: "Payments" },
  { href: "/billing/insurance-payments", label: "Insurance Payments" },
  { href: "/billing/statements", label: "Statements" },
  { href: "/billing/reports/insurance-aging", label: "Insurance Aging" },
  { href: "/billing/reports/patient-aging", label: "Patient Aging" },
  { href: "/billing/reports/collections", label: "Collections" },
];

// Navigation below the app header for practice-wide billing pages.
export default function BillingNav() {
  const pathname = usePathname();

  return (
    <div className="border-b bg-slate-100">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <nav aria-label="Billing" className="billing-tabs">
          {links.map((link) => {
            const active = pathname === link.href || (link.href !== "/billing" && pathname.startsWith(`${link.href}/`));

            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className="billing-tab"
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
