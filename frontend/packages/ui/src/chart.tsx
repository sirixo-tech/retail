"use client";

import { useEffect, useRef } from "react";
import type { ECharts, EChartsCoreOption } from "echarts";

export const chartSeries = ["#1F7A4D", "#44403C", "#1E3A5F", "#92400E", "#57534E", "#5346E0"];

export function Chart({ option, height = 280 }: { option: EChartsCoreOption; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const latestOptionRef = useRef<EChartsCoreOption>(option);
  latestOptionRef.current = option;

  useEffect(() => {
    let cancelled = false;

    void import("echarts").then((echarts) => {
      if (!ref.current || cancelled) return;
      const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
      chartRef.current = chart;
      chart.setOption(latestOptionRef.current, true);
      chart.resize();
    });

    const onResize = () => chartRef.current?.resize();
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.setOption(option, true);
  }, [option]);

  useEffect(() => {
    chartRef.current?.resize();
  }, [height]);

  return <div ref={ref} style={{ height }} />;
}
