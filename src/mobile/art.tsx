// Icons the phone screens add to ui/icons, and the device photos.
import { Image, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useColors } from "@/theme";

type P = { color: string; size?: number };
const line = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const CheckIcon = ({ color, size = 14 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M5 12.5l4.2 4.2L19 7" stroke={color} strokeWidth={2.8} {...line} />
  </Svg>
);
export const ChevronRight = ({ color, size = 16 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M9 6l6 6-6 6" stroke={color} strokeWidth={2} {...line} />
  </Svg>
);
export const InfoIcon = ({ color, size = 16 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.7} fill="none" />
    <Path d="M12 11v5M12 8h.01" stroke={color} strokeWidth={1.9} {...line} />
  </Svg>
);

const stroke = (d: string, color: string, size: number, w = 1.8) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d={d} stroke={color} strokeWidth={w} {...line} />
  </Svg>
);
export const SunIcon = ({ color, size = 22 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={1.8} fill="none" />
    <Path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" stroke={color} strokeWidth={1.8} {...line} />
  </Svg>
);
export const MoonIcon = ({ color, size = 22 }: P) => stroke("M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z", color, size);
export const BluetoothIcon = ({ color, size = 30 }: P) => stroke("m7 7 10 10-5 5V2l5 5L7 17", color, size);
export const PinIcon = ({ color, size = 30 }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12Z" stroke={color} strokeWidth={1.8} {...line} />
    <Circle cx={12} cy={9} r={2.5} stroke={color} strokeWidth={1.8} fill="none" />
  </Svg>
);
export const BackIcon = ({ color, size = 24 }: P) => stroke("M15 6l-6 6 6 6", color, size, 2);

// The Home tab: the earbuds' case, iOS style (the user's pick, "B · Case", artifacts/shono-logos.html): a rounded case
// with its lid line and light; an outline at rest, filled when chosen (the lid line and the light left open). Drawn to
// the Ionicons' weight beside it.
const CASE_ON = "M8.5 6h7a5 5 0 0 1 5 4.2H3.5A5 5 0 0 1 8.5 6ZM3.5 11.4h17V14a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5ZM11 14.6a1 1 0 1 0 2 0a1 1 0 1 0-2 0Z";
export const CaseGlyph = ({ color, size = 25, on }: P & { on: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    {on ? (
      <Path d={CASE_ON} fill={color} fillRule="evenodd" />
    ) : (
      <>
        <Path d="M8.5 6h7a5 5 0 0 1 5 5v3a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-3a5 5 0 0 1 5-5ZM3.8 10.5h16.4" stroke={color} strokeWidth={1.6} {...line} />
        <Circle cx={12} cy={14.6} r={1} fill={color} />
      </>
    )}
  </Svg>
);


// The device photos and the makers' logos (public/device-photos). Only models with photos are listed; any other pair
// gets a simple drawing (DevicePic), so a HOCO EQ2 doesn't show an EQ35.
const EQ35 = {
  left: require("../../public/device-photos/eq35/hd/left.webp"),
  right: require("../../public/device-photos/eq35/hd/right.webp"),
  case: require("../../public/device-photos/eq35/hd/case.webp"),
};
export const PHOTOS = {
  ...EQ35,
  /** the case without the maker's logo, for the screens before a device is found */
  casePlain: require("../../public/device-photos/eq35/hd/case-plain.webp"),
};
export type DevicePart = "left" | "right" | "case";
const MODELS: { match: RegExp; photos: Record<DevicePart, number> }[] = [{ match: /\bEQ35\b/i, photos: EQ35 }];

/** The photos of the model these earbuds report, if Shono has them. */
export function photosOf(name: string) {
  return MODELS.find((m) => m.match.test(name))?.photos;
}

/** One part of the earbuds: its photo when Shono knows the model, otherwise a plain drawing. No `name` yet (nothing
 * connected so far): the plain case photo. `h` its height; it fills the width it's given. */
export function DevicePic({ name, part, h, opacity = 1 }: { name?: string; part: DevicePart; h: number; opacity?: number }) {
  const c = useColors();
  const photo = name === undefined ? (part === "case" ? PHOTOS.casePlain : PHOTOS[part]) : photosOf(name)?.[part];
  if (photo) return <Image source={photo} resizeMode="contain" style={{ width: "100%", height: h, opacity }} />;
  const ink = c.ink2;
  return (
    <View style={{ width: "100%", height: h, alignItems: "center", justifyContent: "center", opacity }}>
      {part === "case" ? (
        <Svg width={h * 0.9} height={h * 0.9} viewBox="0 0 24 24">
          <Path d="M8.5 6h7a5 5 0 0 1 5 5v3a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-3a5 5 0 0 1 5-5Z" fill={c.well} stroke={ink} strokeWidth={0.8} />
          <Path d="M3.6 10.5h16.8" stroke={ink} strokeWidth={0.6} {...line} />
          <Circle cx={12} cy={14.6} r={0.7} fill={c.ok} />
        </Svg>
      ) : (
        <Svg width={h * 0.8} height={h * 0.8} viewBox="0 0 24 24" style={part === "right" ? { transform: [{ scaleX: -1 }] } : undefined}>
          <Path d="M14.2 11.5l1.7 8.6a1.7 1.7 0 0 1-3.3.7l-2.4-7.6" fill={c.well} stroke={ink} strokeWidth={0.8} strokeLinejoin="round" />
          <Circle cx={11} cy={8.5} r={5.2} fill={c.well} stroke={ink} strokeWidth={0.8} />
          <Circle cx={9.4} cy={7.4} r={1.6} fill="none" stroke={ink} strokeWidth={0.6} />
        </Svg>
      )}
    </View>
  );
}
const LOGOS: Record<string, { src: number; aspect: number }> = {
  HOCO: { src: require("../../public/device-photos/hoco-logo.png"), aspect: 237 / 75 },
};

/** The connected earbuds' maker (its logo) and model, from the name they report ("HOCO EQ35 ANC"). */
export function brandOf(name: string) {
  const [first, ...rest] = name.trim().split(/\s+/);
  const logo = LOGOS[first?.toUpperCase() ?? ""];
  return logo ? { logo, model: rest.join(" ") } : { logo: undefined, model: name };
}
