import { memo } from "react";
import { G, Line, Text as SvgText } from "react-native-svg";

import { type Colors, F } from "@/theme";

/** What both EQ charts take: the mouse one (eq-curve.tsx, Windows) and the finger one (eq-curve.native.tsx, Android). */
export type EqCurveProps = {
  bands: string[];
  gains: number[];
  /** dB either side of 0 */
  max: number;
  /** a preset is playing: the curve (your Custom) shows faded */
  faded: boolean;
  /** shown, not edited (the built-in Game EQ) */
  readOnly?: boolean;
  /** once per gesture or key press, when the curve should be sent */
  onCommit: (gains: number[]) => void;
  /** each dB a drag moves a point (the phone's haptic tick) */
  onStep?: () => void;
  /** a point was touched: the phone's stepper then adjusts that band */
  onPick?: (band: number) => void;
  /** phones: drawn at this height and its real width, so labels and points keep their size (otherwise the 600 × 240
   * drawing scales to fit, as in the Windows app) */
  height?: number;
};

export const T = 24;
export const B = 36; // room for the band labels

export const signed = (g: number) => (g > 0 ? `+${g}` : g < 0 ? `−${-g}` : "0"); // a real minus sign

/** The chart's fixed parts: the 0 and ±max lines, a line per band, and every label. Memoised, so a drag step leaves
 * them alone (they were most of what each step re-rendered). */
export const Grid = memo(function Grid({ W, H, L, R, IN, max, bands, c }: { W: number; H: number; L: number; R: number; IN: number; max: number; bands: string[]; c: Colors }) {
  const x = (i: number) => L + IN + (i * (W - L - R - 2 * IN)) / (bands.length - 1);
  const y = (g: number) => T + ((max - g) * (H - T - B)) / (2 * max);
  return (
    <G>
      {[-max, 0, max].map((g) => (
        <G key={g}>
          <Line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke={g === 0 ? c.ink2 : c.hair} strokeWidth={1} strokeDasharray={g === 0 ? "3 4" : undefined} />
          <SvgText x={L - 8} y={y(g) + 4} textAnchor="end" fontFamily={F.regular} fontSize={11} fill={c.ink2}>
            {signed(g)}
          </SvgText>
        </G>
      ))}
      {bands.map((name, i) => (
        <G key={name}>
          <Line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke={c.hair} strokeWidth={1} />
          <SvgText x={x(i)} y={H - 12} textAnchor="middle" fontFamily={F.regular} fontSize={11} fill={c.ink2}>
            {name}
          </SvgText>
        </G>
      ))}
    </G>
  );
});

/** A point's radius: bigger in the finger, a little bigger on a phone. */
export const pointRadius = (on: boolean, phone: boolean) => (on ? 11 : phone ? 9 : 8);

/** Where a point's value label sits (its baseline): a cut's goes below its point, clear of the 0 line; near the bottom
 * it goes above, clear of the band names. */
export const labelY = (g: number, py: number, r: number, floor: number) => {
  "worklet";
  return g < 0 && py + 18 <= floor ? py + r + 16 : py - r - 6;
};

/** A point's value, beside it (none at 0). */
export const PointLabel = memo(function PointLabel({ px, py, g, on, r, floor, c }: { px: number; py: number; g: number; on: boolean; r: number; floor: number; c: Colors }) {
  if (g === 0 && !on) return null;
  return (
    <SvgText x={px} y={labelY(g, py, r, floor)} textAnchor="middle" fontFamily={F.semibold} fontSize={on ? 13 : 11} fill={on ? c.signalInk : c.ink}>
      {signed(g)}
    </SvgText>
  );
});
