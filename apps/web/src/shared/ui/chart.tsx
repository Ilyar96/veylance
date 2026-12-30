'use client';

import * as React from 'react';
import { cn } from 'cn';
import { ResponsiveContainer, Tooltip } from 'recharts';

export function ChartContainer({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  children: React.ComponentProps<typeof ResponsiveContainer>['children'];
}) {
  return (
    <div
      data-slot="chart"
      className={cn(
        'flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:outline-hidden',
        className,
      )}
      {...props}
    >
      <ResponsiveContainer initialDimension={{ width: 320, height: 200 }}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export const ChartTooltip = Tooltip;
