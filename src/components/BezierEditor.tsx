import React, { useRef, useState } from 'react';
import { CubicBezier } from '../types/kinetic';
import { bezierToAeEase, clamp } from '../utils/kineticEngine';

interface BezierEditorProps {
  value: CubicBezier;
  onChange: (next: CubicBezier) => void;
}

const CURVE_QUICK: { label: string; bezier: CubicBezier }[] = [
  { label: 'Smooth', bezier: [0.16, 1, 0.3, 1] },
  { label: 'Snappy', bezier: [0.12, 0.98, 0.2, 1] },
  { label: 'Balanced', bezier: [0.42, 0, 0.22, 1] },
  { label: 'Overshoot', bezier: [0.22, 1.35, 0.36, 1] },
];

export const BezierEditor: React.FC<BezierEditorProps> = ({ value, onChange }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<'p1' | 'p2' | null>(null);

  const [x1, y1, x2, y2] = value;
  const ae = bezierToAeEase(value);

  // Coordinate space with padding so overshoot curves (y > 1 or y < 0) stay visible
  const W = 200;
  const H = 128;
  const padX = 18;
  const padTop = 26;
  const padBottom = 18;
  const innerW = W - padX * 2;
  const innerH = H - padTop - padBottom;

  const toSvgX = (nx: number) => padX + nx * innerW;
  const toSvgY = (ny: number) => padTop + (1 - ny) * innerH;

  const updateFromPointer = (clientX: number, clientY: number, handle: 'p1' | 'p2') => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const py = ((clientY - rect.top) / rect.height) * H;
    const nx = Number(clamp((px - padX) / innerW, 0.02, 0.98).toFixed(2));
    const ny = Number(clamp(1 - (py - padTop) / innerH, -0.35, 1.45).toFixed(2));

    if (handle === 'p1') {
      onChange([nx, ny, x2, y2]);
    } else {
      onChange([x1, y1, nx, ny]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY, dragging);
  };

  const handlePointerUp = () => {
    setDragging(null);
  };

  const startX = toSvgX(0);
  const startY = toSvgY(0);
  const endX = toSvgX(1);
  const endY = toSvgY(1);
  const cp1X = toSvgX(x1);
  const cp1Y = toSvgY(y1);
  const cp2X = toSvgX(x2);
  const cp2Y = toSvgY(y2);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#a2a3a8]">
        <span className="font-medium text-[#ececee]">Кривая скорости</span>
        <span className="font-mono tabular-nums">
          Out {ae.outInfluence}% · In {ae.inInfluence}%
        </span>
      </div>

      <div className="rounded-[9px] bg-[#131416] border border-white/[0.08] p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[128px] select-none touch-none"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          {/* Subtle grid */}
          <rect
            x={padX}
            y={padTop}
            width={innerW}
            height={innerH}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          <line x1={padX} y1={toSvgY(0.5)} x2={endX} y2={toSvgY(0.5)} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
          <line x1={toSvgX(0.5)} y1={padTop} x2={toSvgX(0.5)} y2={startY} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />

          {/* Diagonal linear guide */}
          <line x1={startX} y1={startY} x2={endX} y2={endY} stroke="rgba(255,255,255,0.1)" strokeWidth="1" strokeDasharray="2 3" />

          {/* Handle stems */}
          <line x1={startX} y1={startY} x2={cp1X} y2={cp1Y} stroke="#1473e6" strokeWidth="1.25" opacity="0.8" />
          <line x1={endX} y1={endY} x2={cp2X} y2={cp2Y} stroke="#f59e0b" strokeWidth="1.25" opacity="0.8" />

          {/* Main curve */}
          <path
            d={`M ${startX} ${startY} C ${cp1X} ${cp1Y}, ${cp2X} ${cp2Y}, ${endX} ${endY}`}
            fill="none"
            stroke="#ececee"
            strokeWidth="2.2"
            strokeLinecap="round"
          />

          {/* Anchor endpoints */}
          <circle cx={startX} cy={startY} r="3" fill="#a2a3a8" />
          <circle cx={endX} cy={endY} r="3" fill="#a2a3a8" />

          {/* Draggable handle P1 */}
          <circle
            cx={cp1X}
            cy={cp1Y}
            r="6.5"
            fill="#232427"
            stroke="#1473e6"
            strokeWidth="2"
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging('p1');
            }}
          />

          {/* Draggable handle P2 */}
          <circle
            cx={cp2X}
            cy={cp2Y}
            r="6.5"
            fill="#232427"
            stroke="#f59e0b"
            strokeWidth="2"
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging('p2');
            }}
          />
        </svg>

        <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-[#a2a3a8]">
          <span>
            cubic-bezier({x1}, {y1}, {x2}, {y2})
          </span>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1">
        {CURVE_QUICK.map((c) => {
          const isActive =
            Math.abs(c.bezier[0] - x1) < 0.01 &&
            Math.abs(c.bezier[1] - y1) < 0.01 &&
            Math.abs(c.bezier[2] - x2) < 0.01 &&
            Math.abs(c.bezier[3] - y2) < 0.01;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => onChange([...c.bezier] as CubicBezier)}
              className={`py-1.5 text-[11px] font-medium rounded-[7px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#2680eb]/20 text-[#ececee] border-[#2680eb]'
                  : 'bg-[#2c2d31] text-[#a2a3a8] border-transparent hover:text-[#ececee] hover:bg-[#3a3b40]'
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
