/**
 * Supporting-stats bars sit directly under the main chart, so their plot area has to start and end on the
 * same pixels as the main chart's. These classes cancel the supporting card's own padding, then reproduce
 * the main card's right padding, the stats chart's own px-2, and SimpleChart's axis widths and margins (yAxisWidth 26, right margin 8,
 * second axis 70 on desktop / 30 on mobile). Keep them in step with the SimpleChart props in
 * NbaStatsChart / NblStatsChart. This file must stay under components/ so Tailwind sees the classes.
 */
export function supportingPlotClass(opts: {
  /** Main chart currently draws its right-hand axis. */
  hasSecondAxis: boolean;
  /** NBL only: with advanced filters open the main card drops its right padding and both cards shift. */
  tight?: boolean;
}): string {
  const { hasSecondAxis, tight = false } = opts;
  if (tight) {
    return `lg:-ml-3 lg:-mr-6 xl:-ml-4 xl:-mr-7 pl-2 sm:pl-[34px] ${hasSecondAxis ? 'pr-[38px] sm:pr-[78px]' : 'pr-2 sm:pr-[10px]'}`;
  }
  return `lg:-mx-3 xl:-mx-4 pl-2 sm:pl-[34px] ${
    hasSecondAxis ? 'pr-[38px] sm:pr-[86px] md:pr-[90px] lg:pr-[94px]' : 'pr-2 sm:pr-5 md:pr-6 lg:pr-7'
  }`;
}

/** Same rule SimpleChart uses to decide whether the right-hand axis is drawn. */
export function secondAxisIsDrawn(
  filter: string | null | undefined,
  data: Array<{ value: number | null }> | null | undefined
): boolean {
  return Boolean(filter && data?.some((d) => d.value != null && Number.isFinite(d.value)));
}
