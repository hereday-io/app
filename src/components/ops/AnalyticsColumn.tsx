import { Eye, Megaphone, Navigation, QrCode, TrendingUp, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { useEventAnalytics } from '@/hooks/useEventAnalytics';

const chartConfig: ChartConfig = {
  count: { label: 'Views', color: 'hsl(var(--primary))' },
};

function formatDay(day: string): string {
  return new Date(day + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const AnalyticsColumn = ({
  analytics,
  loading,
  error,
  onRetry,
}: {
  analytics: ReturnType<typeof useEventAnalytics>['data'];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) => {
  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }
  if (!analytics) {
    if (!error) return null;
    return (
      <div className="rounded-xl border border-border bg-card p-5 text-center">
        <p className="text-sm font-medium text-foreground">{error}</p>
        <p className="text-xs text-muted-foreground mt-1">Your public map isn't affected. Try again in a moment.</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  const chartData = analytics.views_by_day.map((d) => ({ day: formatDay(d.day), count: d.count }));

  return (
    <>
      {error && (
        <p className="text-xs text-muted-foreground mb-2" role="status">
          {error}. Showing the last numbers we loaded.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <StatCard
          icon={Eye}
          iconBg="bg-primary/10"
          iconColor="text-primary"
          label="Views"
          value={analytics.views_total}
          sub={`${analytics.views_runner} runner · ${analytics.views_spectator} spectator`}
        />
        <StatCard
          icon={Users}
          iconBg="bg-emerald-500/10"
          iconColor="text-emerald-500"
          label="Subscribers"
          value={analytics.subscribers_total}
          sub="Active emails"
        />
        <StatCard
          icon={QrCode}
          iconBg="bg-violet-500/10"
          iconColor="text-violet-500"
          label="QR Shares"
          value={analytics.qr_generated}
          sub={`${analytics.qr_downloaded} downloaded`}
        />
        <StatCard
          icon={Navigation}
          iconBg="bg-amber-500/10"
          iconColor="text-amber-500"
          label="Tracking"
          value={analytics.tracking_sessions}
          sub={`${analytics.tracking_runners} runners`}
        />
      </div>

      {chartData.length > 1 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-xs font-medium text-muted-foreground">Views over time</span>
            </div>
            <ChartContainer config={chartConfig} className="h-[140px] w-full">
              <AreaChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="opsViewsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  allowDecimals={false}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  fill="url(#opsViewsFill)"
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {analytics.sponsors.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Megaphone className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-medium text-muted-foreground">Sponsors</span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                {analytics.sponsors.length} sponsor{analytics.sponsors.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="space-y-2.5">
              {analytics.sponsors.map((s) => (
                <div
                  key={s.poi_id}
                  className="flex items-center gap-3 rounded-lg border border-border/60 px-2.5 py-2"
                >
                  <div
                    className="w-9 h-9 rounded-md bg-white border flex items-center justify-center overflow-hidden shrink-0"
                    style={{ borderColor: `${s.brand_color ?? '#2563eb'}40` }}
                  >
                    {s.logo_url ? (
                      <img src={s.logo_url} alt="" className="max-w-[85%] max-h-[85%] object-contain" />
                    ) : (
                      <Megaphone className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-foreground truncate">{s.title}</p>
                    <p className="text-[10.5px] text-muted-foreground font-display">
                      <span className="font-semibold text-foreground">{s.impressions}</span> impr ·{' '}
                      <span className="font-semibold text-foreground">{s.clicks}</span> clicks
                      {s.promo_copies > 0 && (
                        <>
                          {' · '}
                          <span className="font-semibold text-foreground">{s.promo_copies}</span> copies
                        </>
                      )}
                    </p>
                  </div>
                  {s.impressions > 0 && (
                    <div className="text-right shrink-0">
                      <div className="text-[9.5px] text-muted-foreground uppercase tracking-wider font-display font-semibold">
                        CTR
                      </div>
                      <div className="text-[12px] font-display font-bold text-foreground">
                        {Math.round((s.clicks / s.impressions) * 100)}%
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
};

const StatCard = ({
  icon: Icon,
  iconBg,
  iconColor,
  label,
  value,
  sub,
}: {
  icon: typeof Eye;
  iconBg: string;
  iconColor: string;
  label: string;
  value: number;
  sub: string;
}) => (
  <Card>
    <CardContent className="p-4">
      <div className="flex items-center gap-2 mb-2">
        <div className={`h-7 w-7 rounded-lg flex items-center justify-center ${iconBg}`}>
          <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
        </div>
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="text-3xl font-display font-bold text-foreground">{value}</div>
      <p className="text-[10px] text-muted-foreground mt-1.5 truncate">{sub}</p>
    </CardContent>
  </Card>
);

export default AnalyticsColumn;
