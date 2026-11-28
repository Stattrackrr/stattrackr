import { notFound } from 'next/navigation';

/**
 * Dev-only premium self-grant UI. Never ship reachable in production.
 */
export default function DevAdminLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }
  return children;
}
