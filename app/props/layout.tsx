import type { Metadata } from 'next';
import { BootPropsHandoff } from '@/components/BootPropsHandoff';
import { ToolsUpdateAnnouncement } from '@/components/props/ToolsUpdateAnnouncement';
import { CombinedPropsPrefetch } from './CombinedPropsPrefetch';

export const metadata: Metadata = {
  title: {
    absolute: 'Player Props | StatTrackr',
  },
};

export default function PropsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#050d1a] text-white">
      <link rel="preload" href="/api/props/combined" as="fetch" crossOrigin="use-credentials" />
      <CombinedPropsPrefetch />
      {children}
      <BootPropsHandoff />
      <ToolsUpdateAnnouncement />
    </div>
  );
}
