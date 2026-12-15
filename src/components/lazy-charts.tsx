"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { EquityCurve as EquityCurveType } from "./equity-curve";

type CurveProps = ComponentProps<typeof EquityCurveType>;

const Inner = dynamic(() => import("./equity-curve").then((m) => m.EquityCurve), {
  ssr: false,
  loading: () => <div className="skel skel--fill" role="status" aria-label="Loading the chart" />,
});

/** The equity curve is loaded after the first paint. Its box is reserved up front, so nothing jumps when it arrives. */
export function EquityCurve(props: CurveProps) {
  return (
    <div style={{ height: props.height ?? 300 }}>
      <Inner {...props} />
    </div>
  );
}
