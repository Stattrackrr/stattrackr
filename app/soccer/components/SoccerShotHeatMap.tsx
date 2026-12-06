'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { XGSTATS_PITCH } from '@/lib/soccer/xgstats/zones';

/** [x metres, y metres from goal line] */
export type SoccerHeatPoint = [number, number];

const SCALE = 10;
const VIEW_W = XGSTATS_PITCH.width * SCALE;
const VIEW_H = Math.round(XGSTATS_PITCH.chartDepth * SCALE);
const S = SCALE;

const GRID_W = 136;
const GRID_H = 105;
const CELL = VIEW_W / GRID_W;
const SIGMA_M = 2.4;
const GAMMA = 1.15;

const RAMP: Array<[number, [number, number, number]]> = [
  [0, [0, 0, 4]],
  [0.12, [27, 12, 65]],
  [0.25, [74, 12, 107]],
  [0.38, [120, 28, 109]],
  [0.5, [165, 44, 96]],
  [0.62, [207, 68, 70]],
  [0.74, [237, 105, 37]],
  [0.86, [251, 155, 6]],
  [0.94, [247, 209, 61]],
  [1, [252, 255, 164]],
];
const RAMP_CSS = `linear-gradient(90deg, ${RAMP.map(([t, [r, g, b]]) => `rgb(${r},${g},${b}) ${t * 100}%`).join(', ')})`;

function rampColor(t: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i += 1) {
    const [t1, c1] = RAMP[i]!;
    const [t0, c0] = RAMP[i - 1]!;
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0 || 1);
      return [0, 1, 2].map((j) => Math.round(c0[j]! + (c1[j]! - c0[j]!) * k)) as [
        number,
        number,
        number,
      ];
    }
  }
  return RAMP[RAMP.length - 1]![1];
}

function toView(point: SoccerHeatPoint): { x: number; y: number } {
  return { x: point[0] * S, y: point[1] * S };
}

function densityImage(points: SoccerHeatPoint[]): string | null {
  if (typeof document === 'undefined' || points.length === 0) return null;
  const grid = new Float32Array(GRID_W * GRID_H);
  const sigmaPx = SIGMA_M * S;
  const reach = Math.ceil((sigmaPx * 3) / CELL);
  const twoSigma2 = 2 * sigmaPx * sigmaPx;
  for (const point of points) {
    const { x, y } = toView(point);
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let gy = Math.max(0, cy - reach); gy <= Math.min(GRID_H - 1, cy + reach); gy += 1) {
      const dy = (gy + 0.5) * CELL - y;
      for (let gx = Math.max(0, cx - reach); gx <= Math.min(GRID_W - 1, cx + reach); gx += 1) {
        const dx = (gx + 0.5) * CELL - x;
        grid[gy * GRID_W + gx] += Math.exp(-(dx * dx + dy * dy) / twoSigma2);
      }
    }
  }
  let max = 0;
  for (const v of grid) if (v > max) max = v;
  if (max <= 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(GRID_W, GRID_H);
  for (let i = 0; i < grid.length; i += 1) {
    const [r, g, b] = rampColor(Math.pow(grid[i]! / max, GAMMA));
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

function PitchLines({ stroke }: { stroke: string }) {
  const { box, sixYard } = XGSTATS_PITCH;
  const goalW = 7.32 * S;
  const goalX = (VIEW_W - goalW) / 2;
  return (
    <g fill="none" stroke={stroke} strokeWidth={1.5}>
      <rect x={0.75} y={0.75} width={VIEW_W - 1.5} height={VIEW_H - 1.5} rx={15} />
      <rect x={box.x * S} y={box.y * S} width={box.w * S} height={box.h * S} />
      <rect x={sixYard.x * S} y={sixYard.y * S} width={sixYard.w * S} height={sixYard.h * S} />
      <circle cx={34 * S} cy={11 * S} r={2.2} fill={stroke} stroke="none" />
      <path d={`M ${27 * S} ${16.5 * S} A ${9.15 * S} ${9.15 * S} 0 0 0 ${41 * S} ${16.5 * S}`} />
      <rect x={goalX} y={-0.9 * S} width={goalW} height={0.9 * S} />
    </g>
  );
}

export function SoccerShotHeatMap({
  points,
  isDark,
  locked = false,
  clipId,
  label = 'Shot frequency',
  countLabel = 'shots',
}: {
  points: SoccerHeatPoint[];
  isDark: boolean;
  locked?: boolean;
  clipId: string;
  label?: string;
  countLabel?: string;
}) {
  const [image, setImage] = useState<string | null>(null);
  const visible = useMemo(() => (locked ? [] : points), [points, locked]);

  useEffect(() => {
    setImage(densityImage(visible));
  }, [visible]);

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full"
        style={{ height: 'auto', width: '100%' }}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <clipPath id={`${clipId}-heat`}>
            <rect x="0" y="0" width={VIEW_W} height={VIEW_H} rx="15" ry="15" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId}-heat)`}>
          <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="#000004" />
          {image ? (
            <image href={image} x="0" y="0" width={VIEW_W} height={VIEW_H} preserveAspectRatio="none" />
          ) : null}
          <PitchLines stroke="rgba(190,190,200,0.55)" />
          {locked ? (
            <text
              x={VIEW_W / 2}
              y={VIEW_H / 2}
              textAnchor="middle"
              fill="#fff"
              fontSize={36}
              fontWeight="bold"
              stroke="#000"
              strokeWidth={0.5}
            >
              TBD
            </text>
          ) : null}
        </g>
      </svg>
      <div className="mt-2 flex items-center gap-2 text-sm font-medium flex-wrap justify-center">
        <span className={isDark ? 'text-gray-300' : 'text-gray-700'}>{label}</span>
        <div className="flex flex-col items-stretch">
          <div className="h-3 w-32 rounded-sm" style={{ background: RAMP_CSS }} />
          <div className="flex justify-between text-[10px] leading-tight text-gray-500 dark:text-gray-400">
            <span>lower</span>
            <span>higher</span>
          </div>
        </div>
        {!locked && visible.length > 0 ? (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {visible.length} {countLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
