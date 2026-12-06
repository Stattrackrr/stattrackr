'use client';

type SoccerShellPlaceholderProps = {
  title: string;
  subtitle?: string;
  isDark: boolean;
  className?: string;
  minHeightClass?: string;
};

/** Empty module chrome — keeps NBA sizing while data modules are rebuilt. */
export function SoccerShellPlaceholder({
  title,
  subtitle = 'Shell only — AF module coming next',
  isDark,
  className = '',
  minHeightClass = 'min-h-[120px]',
}: SoccerShellPlaceholderProps) {
  return (
    <div
      className={`flex ${minHeightClass} w-full flex-col items-center justify-center gap-1 px-3 py-6 text-center ${className}`}
    >
      <p className={`text-sm font-semibold ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>{title}</p>
      <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{subtitle}</p>
    </div>
  );
}
