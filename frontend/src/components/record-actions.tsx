import Link from "next/link";
import { Icon } from "@/components/ui-icons";

export function EditLink({ href, label = "Edit record" }: { href: string; label?: string }) {
  return (
    <Link href={href} className="ui-icon-button" aria-label={label} title={label}>
      <Icon name="pencil" width="17" height="17" />
    </Link>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <Link href={href} className="ui-back-link">
        <Icon name="chevron-left" width="17" height="17" />
        Back to {children}
      </Link>
    </div>
  );
}
