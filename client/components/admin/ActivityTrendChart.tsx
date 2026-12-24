interface TrendChartProps<T extends { date: string }> {
  data: T[];
  series: Array<{ key: string; label: string; color: string }>;
  label: string;
  emptyLabel: string;
  languageCode: string;
}

const WIDTH = 640;
const HEIGHT = 170;
const PAD_X = 16;
const PAD_Y = 14;

export function ActivityTrendChart<T extends { date: string }>({
  data,
  series,
  label,
  emptyLabel,
  languageCode,
}: TrendChartProps<T>) {
  const valueAt = (point: T, key: string) =>
    Number((point as any)[key] ?? 0);
  const hasValues = data.some((point) =>
    series.some((item) => valueAt(point, item.key) > 0),
  );
  if (!data.length || !hasValues) {
    return (
      <p className="flex h-40 items-center justify-center text-sm text-muted-foreground">
        {emptyLabel}
      </p>
    );
  }

  const max = Math.max(
    1,
    ...data.flatMap((point) =>
      series.map((item) => valueAt(point, item.key)),
    ),
  );
  const innerWidth = WIDTH - PAD_X * 2;
  const innerHeight = HEIGHT - PAD_Y * 2;
  const step = data.length > 1 ? innerWidth / (data.length - 1) : 0;
  const xFor = (index: number) =>
    data.length > 1 ? PAD_X + index * step : WIDTH / 2;
  const yFor = (value: number) =>
    PAD_Y + innerHeight - (value / max) * innerHeight;

  const dateFormatter = new Intl.DateTimeFormat(languageCode, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const formatDate = (value: string | undefined) => {
    const parsed = Date.parse(`${value ?? ""}T00:00:00Z`);
    return Number.isFinite(parsed) ? dateFormatter.format(parsed) : "";
  };

  return (
    <div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-40 w-full overflow-visible"
        role="img"
        aria-label={label}
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = PAD_Y + innerHeight * fraction;
          return (
            <line
              key={fraction}
              x1={PAD_X}
              x2={WIDTH - PAD_X}
              y1={y}
              y2={y}
              className="stroke-border"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}
        {series.map((item) => {
          const points = data
            .map((point, index) => {
              const value = valueAt(point, item.key);
              return `${xFor(index).toFixed(1)},${yFor(value).toFixed(1)}`;
            })
            .join(" ");
          return (
            <g key={item.key}>
              <polyline
                points={points}
                fill="none"
                stroke={item.color}
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {data.length <= 31 &&
                data.map((point, index) => (
                  <circle
                    key={`${item.key}-${index}`}
                    cx={xFor(index)}
                    cy={yFor(valueAt(point, item.key))}
                    r="2.5"
                    fill={item.color}
                  />
                ))}
            </g>
          );
        })}
        <text
          x={PAD_X}
          y={HEIGHT - 1}
          textAnchor="start"
          className="fill-muted-foreground text-[10px]"
        >
          {formatDate(data[0]?.date)}
        </text>
        {data.length > 2 && (
          <text
            x={WIDTH / 2}
            y={HEIGHT - 1}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {formatDate(data[Math.floor(data.length / 2)]?.date)}
          </text>
        )}
        <text
          x={WIDTH - PAD_X}
          y={HEIGHT - 1}
          textAnchor="end"
          className="fill-muted-foreground text-[10px]"
        >
          {formatDate(data[data.length - 1]?.date)}
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}
