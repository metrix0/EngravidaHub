// components/ui/KpiCard.tsx
import type { ReactNode } from "react";
import { HelpCircle } from "lucide-react";
import Card from "./Card";
import InfoTooltip from "./InfoTooltip";

type KpiCardColor = "brand" | "green" | "blue" | "orange" | "purple" | "pink";

type KpiCardProps = {
    icon: ReactNode;
    label: string;
    currentValue: number | null;
    previousValue?: number | null;
    suffix?: string;
    formatter?: (value: number) => string;
    color?: KpiCardColor;
    positiveDirection?: "up" | "down";
    tooltipText?: string | null;
    tooltipWidthClassName?: string;
    unavailableLabel?: string;
    freeWidth?: boolean;
    projectionText?: string | null;
    valueAddon?: ReactNode;
    embedded?: boolean;
};

const colorClasses: Record<KpiCardColor, string> = {
    brand: "bg-brand-soft text-brand",
    green: "bg-green-soft text-green",
    blue: "bg-blue-soft text-blue",
    orange: "bg-orange-soft text-orange",
    purple: "bg-purple-soft text-purple",
    pink: "bg-pink-soft text-pink",
};

export default function KpiCard({
    icon,
    label,
    currentValue,
    previousValue = null,
    suffix = "",
    formatter,
    color = "brand",
    positiveDirection = "up",
    tooltipText = null,
    tooltipWidthClassName,
    unavailableLabel = "—",
    freeWidth = false,
    projectionText = null,
    valueAddon = null,
    embedded = false,
}: KpiCardProps) {
    const formattedValue =
        currentValue === null
            ? unavailableLabel
            : formatter
              ? formatter(currentValue)
              : `${currentValue}${suffix}`;
    const trend = getTrend({
        currentValue,
        previousValue,
        positiveDirection,
    });

    const Container = embedded ? "div" : Card;
    return (
        <Container className={freeWidth ? "h-full w-max min-w-[285px]" : "h-full"}>
            <div
                className={
                    freeWidth
                        ? "flex h-full w-max items-center gap-5"
                        : "flex h-full min-w-0 items-center gap-5"
                }
            >
                <div className="flex h-full items-center">
                    <div
                        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full ${colorClasses[color]}`}
                    >
                        {icon}
                    </div>
                </div>

                <div className={freeWidth ? "flex-none" : "min-w-0 flex-1"}>
                    <div className="flex min-w-0 items-center gap-1 text-xs font-medium leading-tight text-muted">
                        <span className="min-w-0 truncate" title={label}>
                            {label}
                        </span>
                        {tooltipText ? (
                            <InfoTooltip
                                text={tooltipText}
                                portal
                                fitContent
                                widthClassName={tooltipWidthClassName}
                            >
                                <HelpCircle
                                    size={13}
                                    className="shrink-0 text-slate-400"
                                />
                            </InfoTooltip>
                        ) : null}
                    </div>

                    {valueAddon ? (
                        <div className="mt-1 flex items-baseline gap-2 whitespace-nowrap">
                            <span className="text-3xl font-bold tracking-tight text-text">
                                {formattedValue}
                            </span>
                            <span className="text-sm font-semibold text-slate-400">
                                {valueAddon}
                            </span>
                        </div>
                    ) : (
                        <div className="mt-1 whitespace-nowrap text-3xl font-bold tracking-tight text-text">
                            {formattedValue}
                        </div>
                    )}

                    {projectionText ? (
                        <div
                            className="mt-2 truncate text-xs font-semibold leading-tight text-emerald-700"
                            title={projectionText}
                            aria-label={projectionText}
                        >
                            {projectionText}
                        </div>
                    ) : null}

                    {trend && (
                        <div
                            className={`mt-2 text-xs font-medium leading-tight ${
                                trend.isPositive ? "text-green" : "text-red"
                            }`}
                        >
                            {trend.label}
                        </div>
                    )}
                </div>
            </div>
        </Container>
    );
}

function getTrend({
    currentValue,
    previousValue,
    positiveDirection,
}: {
    currentValue: number | null;
    previousValue: number | null;
    positiveDirection: "up" | "down";
}) {
    if (
        currentValue === null ||
        previousValue === null ||
        previousValue === 0
    ) {
        return null;
    }

    const difference = currentValue - previousValue;
    if (difference === 0) return null;

    const percentageChange = (difference / previousValue) * 100;
    if (Math.abs(percentageChange) < 0.1) return null;

    const wentUp = difference > 0;
    const isPositive = positiveDirection === "up" ? wentUp : !wentUp;
    const arrow = wentUp ? "↑" : "↓";
    const formattedChange = Math.abs(percentageChange).toLocaleString("pt-BR", {
        minimumFractionDigits: Math.abs(percentageChange) < 1 ? 1 : 0,
        maximumFractionDigits: 1,
    });

    return {
        isPositive,
        label: `${arrow} ${formattedChange}% vs. período anterior`,
    };
}

export const __uiDemo = {
    element: (
        <KpiCard
            icon={<span>✓</span>}
            label="Resolução real"
            currentValue={78}
            previousValue={72}
            suffix="%"
            color="green"
        />
    ),
    code: `<KpiCard currentValue={78} previousValue={72} suffix="%" />`,
};
