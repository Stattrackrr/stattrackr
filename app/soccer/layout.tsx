import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Soccer',
  description: 'Soccer player stats, game logs, and props analysis.',
};

export default function SoccerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
