import { useId, useMemo, useRef, useState } from 'react';

interface Point {
  date: string;
  received: number;
  approved: number;
}

const RECEIVED = '#4f46e5';
const APPROVED = '#0d9488';
const W = 720;
const H = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 36 };
const dayFmt = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * Actividad diaria: área "recibidas" con degradado tornasol y línea
 * "aprobadas". Leyenda + etiquetas directas, cursor con tooltip y tabla
 * equivalente para lectores de pantalla. Un solo eje.
 */
export function ActivityChart({ data }: { data: Point[] }) {
  const gid = useId().replace(/:/g, '');
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const { x, y, max, ticks } = useMemo(() => {
    const maxV = Math.max(1, ...data.map((d) => Math.max(d.received, d.approved)));
    const niceMax = maxV <= 4 ? 4 : Math.ceil(maxV / 4) * 4;
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;
    return {
      max: niceMax,
      x: (i: number) => PAD.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW),
      y: (v: number) => PAD.top + innerH - (v / niceMax) * innerH,
      ticks: [0, niceMax / 4, niceMax / 2, (3 * niceMax) / 4, niceMax],
    };
  }, [data]);

  if (data.length === 0) return null;
  const line = (key: 'received' | 'approved') => data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(' ');
  const area = `${line('received')} L${x(data.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  const last = data.length - 1;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (data.length - 1));
    setHover(Math.min(last, Math.max(0, i)));
  };
  const h = hover !== null ? data[hover] : null;

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-sm text-ink-soft" aria-hidden>
        <span className="inline-flex items-center gap-2"><span className="h-2.5 w-4 rounded-sm" style={{ background: RECEIVED }} />Recibidas</span>
        <span className="inline-flex items-center gap-2"><span className="h-0.5 w-4" style={{ background: APPROVED }} />Aprobadas</span>
      </div>
      <div className="relative">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none" role="img" aria-label="Gráfica de solicitudes recibidas y aprobadas por día" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          <defs>
            <linearGradient id={`${gid}-iris`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#22c3ee" />
              <stop offset="45%" stopColor="#4f46e5" />
              <stop offset="80%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#c9b8ff" />
            </linearGradient>
            <linearGradient id={`${gid}-fade`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0.02" />
            </linearGradient>
            <mask id={`${gid}-mask`}>
              <rect x="0" y="0" width={W} height={H} fill={`url(#${gid}-fade)`} />
            </mask>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="#e7e8f2" strokeDasharray={t === 0 ? undefined : '3 4'} />
              <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#5f6580">{t}</text>
            </g>
          ))}
          {data.map((d, i) =>
            i % labelEvery === 0 || i === last ? (
              <text key={d.date} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#5f6580">{dayFmt.format(new Date(`${d.date}T00:00:00Z`))}</text>
            ) : null,
          )}
          <path d={area} fill={`url(#${gid}-iris)`} mask={`url(#${gid}-mask)`} />
          <path d={line('received')} fill="none" stroke={RECEIVED} strokeWidth="2" strokeLinejoin="round" />
          <path d={line('approved')} fill="none" stroke={APPROVED} strokeWidth="2" strokeLinejoin="round" />
          {h && hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(0)} stroke="#9aa0b8" />
              <circle cx={x(hover)} cy={y(h.received)} r="5" fill={RECEIVED} stroke="#fff" strokeWidth="2" />
              <circle cx={x(hover)} cy={y(h.approved)} r="5" fill={APPROVED} stroke="#fff" strokeWidth="2" />
            </g>
          )}
          <text x={W - PAD.right} y={PAD.top - 4} textAnchor="end" fontSize="11" fill="#5f6580">máx. {max}</text>
        </svg>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute top-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-pop"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? '-110%' : '10%'})` }}
          >
            <p className="font-semibold text-ink">{dayFmt.format(new Date(`${h.date}T00:00:00Z`))}</p>
            <p className="flex items-center gap-1.5 text-ink-soft"><span className="size-2 rounded-full" style={{ background: RECEIVED }} />Recibidas: <b className="text-ink">{h.received}</b></p>
            <p className="flex items-center gap-1.5 text-ink-soft"><span className="size-2 rounded-full" style={{ background: APPROVED }} />Aprobadas: <b className="text-ink">{h.approved}</b></p>
          </div>
        )}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-brand-700">Ver datos en tabla</summary>
        <div className="mt-2 max-h-60 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ink-muted"><tr><th scope="col" className="py-1">Día</th><th scope="col" className="py-1 text-right">Recibidas</th><th scope="col" className="py-1 text-right">Aprobadas</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-t border-line"><td className="py-1">{dayFmt.format(new Date(`${d.date}T00:00:00Z`))}</td><td className="py-1 text-right tabular-nums">{d.received}</td><td className="py-1 text-right tabular-nums">{d.approved}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
