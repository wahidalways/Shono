import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedProps, useAnimatedStyle, useDerivedValue, useSharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";

import { type Colors, F, useColors } from "@/theme";
import { smoothPath } from "@/utils/eq-path";

import { B, type EqCurveProps, Grid, labelY, PointLabel, pointRadius, signed, T } from "./eq-chart";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** The drawing's size and margins, in drawing units; `scale` turns them into the view's points. */
type Geo = { W: number; H: number; L: number; R: number; IN: number; n: number; max: number; scale: number };

const bandX = (geo: Geo, i: number) => {
  "worklet";
  return geo.L + geo.IN + (i * (geo.W - geo.L - geo.R - 2 * geo.IN)) / (geo.n - 1);
};
const gainY = (geo: Geo, g: number) => {
  "worklet";
  return T + ((geo.max - g) * (geo.H - T - B)) / (2 * geo.max);
};

/**
 * The Custom EQ as one curve, for a finger (Android). The drag runs on the UI thread (react-native-gesture-handler and
 * Reanimated): it takes the touch at the finger's first movement, so the page's scroll view can't take it over (with
 * React Native's JS touches it often did, the page scrolling instead), and the point, curve and fill follow the finger
 * every frame without React (each dB step re-rendered the whole chart, 40-48 ms a step on a Xiaomi Pad 6, and the
 * point jumped a dB at a time). React hears of a drag only as it starts and ends, and the label each dB.
 *
 * A frame of a drag redraws only what moves: the curve (worked out once, for the line and the fill) and the point in
 * the finger, which is its own circle over the others. The other points are plain circles that React draws.
 */
export function EqCurve({ bands, gains, max, faded, readOnly, onCommit, onStep, onPick, height }: EqCurveProps) {
  const c = useColors();
  const fillId = `eqfill${useId().replace(/[^a-zA-Z0-9]/g, "")}`; // one per chart
  const [width, setWidth] = useState(0);
  const H = height ?? 240;
  const n = bands.length;
  const geo = useMemo<Geo>(() => {
    const W = height ? Math.max(width, 1) : 600;
    return {
      W,
      H,
      // phones: slimmer margins, so the bands sit as far apart as the width allows (a finger picks the nearest one)
      L: height ? 34 : 44, // room for the dB labels
      R: height ? 6 : 20,
      IN: height ? 12 : 16, // the first point clears the dB labels
      n,
      max,
      scale: width / W || 1,
    };
  }, [width, height, H, n, max]);
  const dB = (H - T - B) / (2 * max); // one dB, in drawing units

  const [focused, setFocused] = useState<number>();
  const [active, setActive] = useState<number>(); // the band in the finger, as React draws it

  const drawn = useSharedValue(gains); // the page's curve (and a drag's result until the page has it)
  const band = useSharedValue(-1); // the band in the finger, or -1
  const live = useSharedValue(0); // its gain, between whole dBs while the finger moves
  const held = useSharedValue(-1); // the band the moving circle shows: from the touch until React draws the result
  const from = useSharedValue(0); // its gain when the finger landed
  const step = useSharedValue(0); // the whole dB it shows now
  const latest = useRef(gains); // for the drag's end, which may come after the page has moved on
  const showLabel = useRef<(v: number | null) => void>(undefined);
  useEffect(() => {
    latest.current = gains;
    drawn.set(gains); // the page's curve (during a drag, the band in the finger is drawn from `live`)
    // a drag's end: React has drawn the result (the page's new curve, or the old one if it kept it), so the static
    // point shows it, and the moving one and its label go
    if (active === undefined) {
      held.set(-1);
      showLabel.current?.(null);
    }
  }, [active, gains, drawn, held]);

  const begin = (b: number, v: number) => {
    setFocused(b);
    setActive(b);
    showLabel.current?.(v);
  };
  const stepped = (v: number) => {
    showLabel.current?.(v);
    onStep?.();
  };
  const end = (b: number, v: number, start: number) => {
    setActive(undefined);
    onPick?.(b); // on lifting, with the curve: the page around re-renders once per touch
    if (v !== start) onCommit(latest.current.map((g, i) => (i === b ? v : g)));
  };

  const drag = usePanGesture({
    enabled: !readOnly,
    // active at the finger's first movement, long before the page's scroll view would take it (its touch slop, ~8
    // dp); from then on the page can't scroll this touch. (Activating by hand as the finger lands did nothing: the
    // gesture hadn't begun yet, and the page took the drag.) A tap only picks the point.
    minDistance: 0,
    onBegin: (e) => {
      "worklet";
      if (band.get() >= 0) return; // one finger, one band
      const vx = e.x / geo.scale;
      let b = 0;
      for (let i = 1; i < geo.n; i++) if (Math.abs(bandX(geo, i) - vx) < Math.abs(bandX(geo, b) - vx)) b = i;
      const g = drawn.get()[b];
      band.set(b);
      held.set(b);
      live.set(g);
      from.set(g);
      step.set(g);
      scheduleOnRN(begin, b, g);
    },
    // the point moves by as much as the finger does, so grabbing it a little off doesn't change it
    onUpdate: (e) => {
      "worklet";
      if (band.get() < 0) return;
      const v = Math.max(-geo.max, Math.min(geo.max, from.get() - e.translationY / geo.scale / dB));
      live.set(v);
      const whole = Math.round(v) || 0; // never −0
      if (whole !== step.get()) {
        step.set(whole);
        scheduleOnRN(stepped, whole);
      }
    },
    onFinalize: () => {
      "worklet";
      const b = band.get();
      if (b < 0) return;
      const v = step.get();
      // it settles on the whole dB the label showed, and the curve keeps it until the page's new one comes
      live.set(v);
      const next = drawn.get().slice();
      next[b] = v;
      drawn.set(next);
      band.set(-1);
      scheduleOnRN(end, b, v, from.get());
    },
  });

  // the curve, once a frame, for both the line and the fill
  const curve = useDerivedValue(() => {
    const b = band.get();
    const g = drawn.get();
    const v = live.get();
    return smoothPath(g.map((gain, i) => [bandX(geo, i), gainY(geo, i === b ? v : gain)] as [number, number]));
  });
  const curveProps = useAnimatedProps(() => ({ d: curve.get() }));
  const areaProps = useAnimatedProps(() => {
    const zero = gainY(geo, 0);
    return { d: `${curve.get()} L ${bandX(geo, geo.n - 1)} ${zero} L ${bandX(geo, 0)} ${zero} Z` };
  });

  const key = (dir: 1 | -1) => {
    const b = focused ?? 0;
    const v = Math.max(-max, Math.min(max, gains[b] + dir));
    if (v !== gains[b]) onCommit(gains.map((g, i) => (i === b ? v : g)));
  };
  const b = focused ?? 0;
  const phone = !!height;
  const floor = H - B;
  const r = pointRadius(false, phone);
  const view = `0 0 ${geo.W} ${H}`;

  return (
    <View style={height ? { width: "100%", height } : s.wrap} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {(!height || width > 0) && (
        // three layers: react-native-svg redraws a whole <Svg> when any part of it changes, so the parts that move in a
        // drag (the curve, its fill and the point in the finger) have one to themselves, and a frame of a drag leaves
        // the grid, its labels and the other points alone (they were most of each frame's drawing)
        <>
          <Svg style={StyleSheet.absoluteFill} viewBox={view}>
            <Grid W={geo.W} H={H} L={geo.L} R={geo.R} IN={geo.IN} max={max} bands={bands} c={c} />
          </Svg>
          <Svg style={StyleSheet.absoluteFill} viewBox={view} opacity={faded ? 0.35 : 1}>
            <Defs>
              {/* the accent, strongest at the chart's top and bottom, fading out at the 0 line: boosts and cuts glow */}
              <LinearGradient id={fillId} x1="0" y1={T} x2="0" y2={floor} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor={c.signal} stopOpacity={0.34} />
                <Stop offset="0.5" stopColor={c.signal} stopOpacity={0.03} />
                <Stop offset="1" stopColor={c.signal} stopOpacity={0.34} />
              </LinearGradient>
            </Defs>
            <AnimatedPath animatedProps={areaProps} fill={`url(#${fillId})`} />
            <AnimatedPath animatedProps={curveProps} fill="none" stroke={c.signal} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            <MovingPoint held={held} live={live} geo={geo} c={c} />
          </Svg>
          <Svg style={StyleSheet.absoluteFill} viewBox={view} opacity={faded ? 0.35 : 1}>
            {gains.map((g, i) =>
              // the one in the finger is drawn by MovingPoint, its label by DragLabel
              i === active ? null : (
                <G key={i}>
                  <Circle cx={bandX(geo, i)} cy={gainY(geo, g)} r={r} fill={c.surface} stroke={c.signal} strokeWidth={focused === i ? 4 : 2.5} />
                  <PointLabel px={bandX(geo, i)} py={gainY(geo, g)} g={g} on={false} r={r} floor={floor} c={c} />
                </G>
              ),
            )}
          </Svg>
        </>
      )}
      {width > 0 && <DragLabel showRef={showLabel} live={live} held={held} geo={geo} c={c} />}
      {!readOnly && (
        <GestureDetector gesture={drag}>
          <View
            style={StyleSheet.absoluteFill}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`Custom EQ, ${bands[b]} hertz`}
            accessibilityHint="Swipe up or down to change it"
            accessibilityValue={{ min: -max, max, now: gains[b], text: `${signed(gains[b])} dB` }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => key(e.nativeEvent.actionName === "increment" ? 1 : -1)}
          />
        </GestureDetector>
      )}
    </View>
  );
}

/** The point in the finger: big and filled, where the finger has it. Hidden (r 0) the rest of the time. */
function MovingPoint({ held, live, geo, c }: { held: SharedValue<number>; live: SharedValue<number>; geo: Geo; c: Colors }) {
  const on = pointRadius(true, true); // worked out here: the worklet below can't call a plain function
  const props = useAnimatedProps(() => {
    const b = held.get();
    return { r: b < 0 ? 0 : on, cx: bandX(geo, Math.max(b, 0)), cy: gainY(geo, live.get()) };
  });
  return <AnimatedCircle animatedProps={props} r={0} fill={c.signal} stroke={c.surface} strokeWidth={3} />;
}

/** The value of the point in the finger, beside it as it moves. Its own state, so a dB step re-renders only this. */
function DragLabel({ showRef, live, held, geo, c }: { showRef: RefObject<((v: number | null) => void) | undefined>; live: SharedValue<number>; held: SharedValue<number>; geo: Geo; c: Colors }) {
  const [v, setV] = useState<number | null>(null);
  useEffect(() => {
    showRef.current = setV;
    return () => {
      showRef.current = undefined;
    };
  }, [showRef]);
  const r = pointRadius(true, true);
  const style = useAnimatedStyle(() => {
    const b = held.get();
    if (b < 0) return { opacity: 0 };
    const g = live.get();
    const baseline = labelY(Math.round(g), gainY(geo, g), r, geo.H - B);
    return {
      opacity: 1,
      transform: [{ translateX: bandX(geo, b) * geo.scale - LABEL_W / 2 }, { translateY: (baseline - 12.5) * geo.scale }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[s.label, style]}>
      <Text style={[s.labelText, { color: c.signalInk, fontSize: 13 * geo.scale, lineHeight: 16 * geo.scale }]}>
        {v === null ? "" : signed(v)}
      </Text>
    </Animated.View>
  );
}

const LABEL_W = 64;

const s = StyleSheet.create({
  wrap: { width: "100%", aspectRatio: 600 / 240 },
  label: { position: "absolute", left: 0, top: 0, width: LABEL_W },
  labelText: { fontFamily: F.semibold, textAlign: "center", includeFontPadding: false },
});
