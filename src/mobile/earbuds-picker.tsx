// Picking earbuds when there are more than one pair: the "Which earbuds?" sheet when a scan finds several and none of
// them plays here, and the switcher opened from the earbuds' name on Home (the user: "if I'm connected to one, I want
// to choose another one"). Any brand is listed: Shono tries what it finds and leaves out pairs that turned out not to work.
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import type { BudPilot } from "@/screens/home/use-bud-pilot";
import { useColors } from "@/theme";

import { Button, Press, tick, Txt } from "./kit";
import { Sheet } from "./sheet";

// open from anywhere (Home's name, the tablet's earbuds tile) without passing a setter down
let switcherOpen = false;
const listeners = new Set<() => void>();
const setSwitcher = (open: boolean) => {
  switcherOpen = open;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const openEarbudsPicker = () => setSwitcher(true);

/** Both sheets; shown once, by the shell. */
export function EarbudsSheets({ b, tablet }: { b: BudPilot; tablet: boolean }) {
  const open = useSyncExternalStore(subscribe, () => switcherOpen);
  const { known, linkedId, found, choose, switchTo, lookForOthers, forget } = b.earbuds;
  const close = () => setSwitcher(false);
  return (
    <>
      <Sheet open={!!found?.length && !open} tablet={tablet} title="Which earbuds?" sub="Shono found more than one pair. Pick yours." onClose={() => choose(undefined)}>
        <View style={s.list}>
          {found?.map((f) => (
            <Row key={f.id} name={f.name || "Unknown earbuds"} onPress={() => choose(f.id)} />
          ))}
        </View>
        <Button label="Not now" kind="out" onPress={() => choose(undefined)} />
      </Sheet>
      <Sheet open={open} tablet={tablet} title="Your earbuds" sub="Tap a pair to switch to it." onClose={close}>
        <View style={s.list}>
          {known.map((k) => {
            const on = k.id === linkedId && b.status === "connected";
            return (
              <Row
                key={k.id}
                name={k.name || "Unknown earbuds"}
                on={on}
                onPress={() => {
                  close();
                  if (!on) void switchTo(k.id);
                }}
                onForget={on ? undefined : () => void forget(k.id)}
              />
            );
          })}
          {!known.length && <Txt v="sub">No earbuds yet. Open the case and look for them.</Txt>}
        </View>
        <Button
          label="Look for other earbuds"
          kind="pri"
          onPress={() => {
            close();
            void lookForOthers();
          }}
        />
      </Sheet>
    </>
  );
}

function Row({ name, on, onPress, onForget }: { name: string; on?: boolean; onPress: () => void; onForget?: () => void }) {
  const c = useColors();
  return (
    <View style={s.rowWrap}>
      <Press
        accessibilityRole="radio"
        accessibilityState={{ selected: !!on }}
        accessibilityLabel={on ? `${name}, connected` : `Connect to ${name}`}
        onPress={() => {
          tick();
          onPress();
        }}
        style={[s.row, { backgroundColor: on ? c.tint : c.well, borderColor: on ? c.tintEdge : "transparent" }]}
      >
        <Ionicons name="headset-outline" size={20} color={on ? c.signalInk : c.ink} />
        <Txt v="strong" numberOfLines={1} style={[s.grow, { color: on ? c.signalInk : c.ink }]}>
          {name}
        </Txt>
        {on && (
          <Txt v="small" style={{ color: c.signalInk }}>
            Connected
          </Txt>
        )}
      </Press>
      {onForget && (
        <Press accessibilityRole="button" accessibilityLabel={`Forget ${name}`} onPress={onForget} style={s.forget}>
          <Ionicons name="close" size={18} color={c.ink2} />
        </Press>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: 8, marginBottom: 14 },
  rowWrap: { flexDirection: "row", alignItems: "center", gap: 6 },
  row: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 14, borderWidth: 1 },
  grow: { flex: 1 },
  forget: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20 },
});
