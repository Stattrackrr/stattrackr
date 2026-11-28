import { notFound } from 'next/navigation';

/**
 * Local subscription-toggle tooling. Blocked in production builds.
 * Billing columns are also protected by profiles_protect_sensitive_columns trigger.
 */
export default function AdminDevToolsLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }
  return children;
}
