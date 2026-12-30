interface SparklineProps {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
}

export function Sparkline({
  values,
  color = '#38bdf8',
  width = 88,
  height = 24,
}: SparklineProps) {
  if (values.length === 0) {
    return (
      <svg width={width} height={height} className="opacity-40" aria-hidden="true">
        <line x1="0" y1={height / 2} x2={width} y2={height / 2} stroke="#475569" strokeWidth="1" strokeDasharray="3 3" />
      </svg>
    );
  }

  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = Math.max(max - min, 1);
  const pad = 2;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;

  const points = values
    .map((val, idx) => {
      const x = values.length > 1 ? pad + idx * step : width / 2;
      const y = height - pad - ((val - min) / range) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const lastVal = values[values.length - 1] ?? 0;
  const lastX = values.length > 1 ? pad + (values.length - 1) * step : width / 2;
  const lastY = height - pad - ((lastVal - min) / range) * (height - pad * 2);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {values.length === 1 && (
        <line
          x1={pad}
          y1={lastY}
          x2={width - pad}
          y2={lastY}
          stroke={color}
          strokeOpacity="0.35"
          strokeWidth="1.2"
          strokeDasharray="3 3"
        />
      )}
      {values.length > 1 && (
        <polyline fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" points={points} />
      )}
      <circle cx={lastX} cy={lastY} r="2.2" fill={color} />
    </svg>
  );
}
