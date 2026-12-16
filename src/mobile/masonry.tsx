import { type ComponentRef, type ReactNode, type Ref, useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { Easing, LinearTransition } from "react-native-reanimated";

export type Brick = { key: string; node: ReactNode };

type Placed = { for: string; cols: Record<string, number> };

/** How long the cards' sizes rest before they're shared out again (a card fading into its connected form changes
 * size over a few frames). */
const SETTLE = 160;
const MOVE = LinearTransition.duration(240).easing(Easing.out(Easing.cubic));

/** Each card, in order, into the column that is shortest so far. Before a card has been measured it counts as one of
 * the same size as the others, so the first guess shares them out evenly. */
function shareOut(keys: string[], heights: Record<string, number>, columns: number, gap: number) {
  const bottoms = Array<number>(columns).fill(0);
  const cols: Record<string, number> = {};
  for (const k of keys) {
    let c = 0;
    for (let i = 1; i < columns; i++) if (bottoms[i] < bottoms[c] - 1) c = i; // a tie goes to the left
    cols[k] = c;
    bottoms[c] += (heights[k] ?? 300) + gap;
  }
  return cols;
}

/**
 * Cards in columns, each as tall as what it holds (the user: stretched cards "don't look good"): every card goes,
 * in order, into the column that is shortest so far, so the columns end close together with no card padded out to
 * match. The cards are shared out again only when the columns or the cards change, or `regroup` does (the earbuds
 * connecting), and only once their sizes have settled; a card growing in place (Latency check opening) just moves
 * the ones under it. They're placed absolutely in one view, so a card that changes column keeps its state (a column
 * per view would rebuild it), and they slide to their new places.
 */
export function Masonry({ bricks, columns, width, gap, regroup, viewRef }: { bricks: Brick[]; columns: number; width: number; gap: number; regroup: string; viewRef?: Ref<ComponentRef<typeof View>> }) {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [placed, setPlaced] = useState<Placed>({ for: "", cols: {} });
  const keys = bricks.map((b) => b.key);
  const keyList = keys.join(",");
  const want = `${columns}|${keyList}|${regroup}`;
  const measured = keys.every((k) => heights[k] !== undefined);

  useEffect(() => {
    if (placed.for === want || !measured) return;
    // the first time at once (nothing is on screen yet); after that once the sizes have rested
    const t = setTimeout(() => setPlaced({ for: want, cols: shareOut(keyList.split(","), heights, columns, gap) }), placed.for ? SETTLE : 0);
    return () => clearTimeout(t);
  }, [want, measured, heights, placed.for, keyList, columns, gap]);

  // until they're shared out again, the cards keep their columns, if they still have them
  const kept = keys.every((k) => placed.cols[k] !== undefined && placed.cols[k] < columns);
  const cols = kept ? placed.cols : shareOut(keys, heights, columns, gap);
  const colW = (width - gap * (columns - 1)) / columns;
  const bottoms = Array<number>(columns).fill(0);
  const at = keys.map((k) => {
    const c = cols[k];
    const top = bottoms[c];
    bottoms[c] += (heights[k] ?? 0) + gap;
    return { left: c * (colW + gap), top };
  });
  const height = Math.max(0, ...bottoms.map((b) => b - gap));

  return (
    <View ref={viewRef} collapsable={false} style={{ height }}>
      {bricks.map((b, i) => (
        <Animated.View
          key={b.key}
          // no slide into the first places: the board simply appears
          layout={placed.for ? MOVE : undefined}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            setHeights((old) => (Math.abs((old[b.key] ?? -1) - h) < 0.5 ? old : { ...old, [b.key]: h }));
          }}
          // hidden until measured, so it never shows over another card for a frame
          style={{ position: "absolute", width: colW, left: at[i].left, top: at[i].top, opacity: heights[b.key] === undefined ? 0 : 1 }}
        >
          {b.node}
        </Animated.View>
      ))}
    </View>
  );
}
