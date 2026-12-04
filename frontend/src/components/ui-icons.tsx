import type { SVGProps } from "react";

export type IconName = "pencil" | "chevron-left" | "billing" | "patients" | "users" | "payers" | "codes" | "settings" | "plus";

const paths: Record<IconName, React.ReactNode> = {
  pencil: <><path d="m16 3 5 5M4 16l-1 5 5-1L20.5 7.5a3.5 3.5 0 0 0-5-5Z" /><path d="m13.5 5.5 5 5" /></>,
  "chevron-left": <path d="m14 6-6 6 6 6" />,
  billing: <><path d="M6 3h12a1 1 0 0 1 1 1v17l-3-2-4 2-4-2-3 2V4a1 1 0 0 1 1-1Z" /><path d="M9 7h6M9 11h6M9 15h3" /></>,
  patients: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v2M16 17h4M18 15v4" /></>,
  users: <><circle cx="9" cy="8" r="3" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 4v2" /></>,
  payers: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  codes: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h3M8 16h5M16 11v6M14 13h4" /></>,
  settings: <><path d="m9 3-1 3-3 1-2 4 2 3v4l4 2 3-1 3 1 4-2v-4l2-3-2-4-3-1-1-3Z" /><circle cx="12" cy="12" r="3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
};

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}
