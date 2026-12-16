// Tablets turn with the device, so held sideways they get the Dashboard. In the APK, Shono's own module does this
// (ShonoKeeperModule.kt, turnOnTablets). Expo Go doesn't have that module, so app.json's upright lock stayed and a
// sideways tablet showed the phone layout in a strip with grey bars on both sides. Phones stay upright either way.
import * as ScreenOrientation from "expo-screen-orientation";
import { Dimensions } from "react-native";

import { keeperAvailable } from "../../modules/shono-keeper";

const TABLET_DP = 600; // the app's own phone/tablet line (shell.tsx)
// Letterboxed in that strip, Android reports the strip as the whole screen (577 × 720 dp on a Xiaomi Pad 6), so its
// size can't tell. Its shape can: a phone's screen is about half as wide as it is tall, a tablet's (or an unfolded
// foldable's) 0.6 or more
const TABLET_SHAPE = 0.6;

export function turnTabletsWithoutKeeper() {
  if (keeperAvailable()) return; // the APK: Shono's module has it
  const { width, height } = Dimensions.get("screen");
  const short = Math.min(width, height);
  if (short >= TABLET_DP || short / Math.max(width, height) >= TABLET_SHAPE) void ScreenOrientation.unlockAsync().catch(() => {});
}
