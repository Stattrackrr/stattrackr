/**
 * Loading shell for AI picks — matches compact record strip + underline tabs + dense rows.
 */

function bone(className: string) {
  return `animate-pulse rounded bg-[#222B3D] ${className}`;
}

function PickRowSkeleton() {
  return (
    <article className="rounded-lg border border-[#222B3D] bg-[#121927] px-3 py-2.5 sm:px-4" aria-hidden>
      <div className="flex flex-col gap-2.5 md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(7.5rem,0.7fr)_minmax(3.5rem,0.35fr)_minmax(0,1fr)_auto] md:items-center md:gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className={bone('h-4 w-40')} />
          <div className={bone('h-3.5 w-28')} />
          <div className={bone('h-3 w-52')} />
        </div>
        <div className="space-y-1">
          <div className={bone('h-6 w-14')} />
          <div className={bone('h-3 w-16')} />
        </div>
        <div className={bone('h-4 w-10')} />
        <div className="flex gap-2">
          <div className={bone('h-3 w-10')} />
          <div className={bone('h-3 w-10')} />
          <div className={bone('h-3 w-10')} />
        </div>
        <div className="flex items-center gap-2 md:flex-col md:items-end">
          <div className={bone('h-3 w-16')} />
          <div className={bone('h-7 w-7 !rounded-lg')} />
        </div>
      </div>
    </article>
  );
}

export function AiPicksFeedSkeleton({ cardCount = 6 }: { cardCount?: number }) {
  return (
    <div className="flex min-h-full flex-col gap-2" aria-busy="true" aria-label="Loading AI picks">
      <div className="-mx-5 -mt-4 space-y-3 border-b border-[#222B3D] bg-[#0B101B]/95 px-5 pb-3 pt-4 sm:sticky sm:-top-4">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          {['Units', 'ROI', 'Record', 'Pending'].map((label) => (
            <div key={label} className="min-w-0">
              <span className="mr-1.5 text-xs text-[#8E98AD]">{label}</span>
              <span className={bone('inline-block h-4 w-10 align-middle')} />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex items-end gap-4 border-b border-[#222B3D]">
            {['Pending', 'Resulted'].map((label, i) => (
              <div
                key={label}
                className={`-mb-px border-b-2 pb-2 text-sm font-medium ${
                  i === 0 ? 'border-[#8B5CF6] text-[#F1F3F8]' : 'border-transparent text-[#8E98AD]'
                }`}
              >
                {label}
                <span className="ml-1.5 inline-block">
                  <span className={bone('inline-block h-3 w-4 align-middle')} />
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className={bone('h-7 w-16 !rounded-lg')} />
            ))}
            <div className={bone('h-7 w-28 !rounded-lg')} />
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="px-1 py-1.5 text-xs font-medium text-[#8E98AD]">
          <span className={bone('inline-block h-3 w-28')} />
        </div>
        {Array.from({ length: cardCount }, (_, i) => (
          <PickRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
