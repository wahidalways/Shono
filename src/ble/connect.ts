import { AppState, PermissionsAndroid, Platform, TurboModuleRegistry } from "react-native";
import type { Peripheral } from "react-native-ble-manager";

import type { Transport } from "@/jieli/client";
import { SAMPLE_PAIRS, sampleTransport } from "@/jieli/sample";
import { type FoundEarbuds, forget, type KnownEarbuds, noteIncompatible, pickFound, remember, type SoundDevice, target } from "@/utils/earbuds-list";
import { loadPref, savePref } from "@/utils/prefs";

import { later, sleep } from "@/utils/later";

import { logLine, onSoundDevicesChanged, soundDevices } from "../../modules/shono-keeper";

/** Expo Go has no Bluetooth module: there Shono talks to sample earbuds, so every screen can be tried without a build. */
const NO_BLUETOOTH = !TurboModuleRegistry.get("BleManager");
export const usingSample = () => NO_BLUETOOTH;
const ble = async () => (await import("react-native-ble-manager")).default; // loaded only where it exists
type Ble = Awaited<ReturnType<typeof ble>>;

// The JieLi RCSP channel, as 128-bit UUIDs (Android reports them in this form)
const SERVICE = "0000ae00-0000-1000-8000-00805f9b34fb";
const WRITE = "0000ae01-0000-1000-8000-00805f9b34fb";
const NOTIFY = "0000ae02-0000-1000-8000-00805f9b34fb";
const SCAN_S = 8;
const COLLECT_MS = 1500; // after a scan finds one pair, how long it listens for others (so you can pick)
const CONNECT_TIMEOUT_MS = 8000;
const FAST_FAIL_MS = 2000; // a link that fails sooner was refused (Android's GATT error 133, common while the sound connects)
const RETRY_MS = 600; // and a second try a moment later usually works
const SETUP_MS = 8000; // a fresh link runs at full speed this long: the handshake, the reads, a put-back at power-up
const MTU = 247; // what the earbuds agreed to on Windows

let started: Promise<void> | undefined;

// Every pair Shono has talked to, newest first (utils/earbuds-list.ts), remembered across restarts: reconnecting goes
// straight to them, since Android doesn't let an app in the background scan without filters while the screen is off.
// Any brand: whatever speaks JieLi's control protocol. Shono used to keep one address (LAST_KEY, read once to carry over).
const KNOWN_KEY = "budpilot.earbuds";
const LAST_KEY = "budpilot.lastEarbuds";
const INCOMPATIBLE_KEY = "budpilot.notEarbuds"; // devices found not to speak JieLi (a car stereo, a speaker)
const MISSES_TO_GIVE_UP = 3; // tries at a device never met that just time out: then it's taken for one that can't

let knownList: KnownEarbuds[] | undefined;
let incompatibleList: string[] | undefined;
const knownChanged = new Set<() => void>();
const misses = new Map<string, number>();

/** The pairs Shono has talked to, newest first. */
export function knownEarbuds(): KnownEarbuds[] {
  if (knownList) return knownList;
  const saved = loadPref<KnownEarbuds[]>(KNOWN_KEY);
  const last = loadPref<string>(LAST_KEY);
  return (knownList = saved ?? (last ? [{ id: last, name: "", usedAt: 0 }] : []));
}
/** Calls back when that list changes; returns the unsubscribe. */
export function onKnownEarbudsChanged(cb: () => void) {
  knownChanged.add(cb);
  return () => void knownChanged.delete(cb);
}
function saveKnown(next: KnownEarbuds[]) {
  knownList = next;
  savePref(KNOWN_KEY, next);
  knownChanged.forEach((cb) => cb());
}
/** Notes a pair as just used (after its handshake, with the name it reports). */
export function rememberEarbuds(id: string, name: string) {
  misses.delete(id);
  saveKnown(remember(knownEarbuds(), id, name, Date.now()));
}
export const forgetEarbuds = (id: string) => saveKnown(forget(knownEarbuds(), id));

const incompatible = () => (incompatibleList ??= loadPref<string[]>(INCOMPATIBLE_KEY) ?? []);
/** A device that turned out not to speak JieLi: not tried again (unless a scan finds it offering JieLi's service). */
export function markIncompatible(address: string) {
  if (knownEarbuds().some((k) => k.id === address)) return; // a pair that worked before: it was a bad moment, not a bad device
  incompatibleList = noteIncompatible(incompatible(), address);
  savePref(INCOMPATIBLE_KEY, incompatibleList);
  logLine(`${address} doesn't speak JieLi's protocol: not tried again`);
}
function compatibleAgain(address: string) {
  if (!incompatible().some((a) => a.toUpperCase() === address.toUpperCase())) return;
  incompatibleList = incompatible().filter((a) => a.toUpperCase() !== address.toUpperCase());
  savePref(INCOMPATIBLE_KEY, incompatibleList);
}

/** The address of the pair used last (for Last seen), once Shono has found one. */
export const knownEarbudsAddress = () => knownEarbuds()[0]?.id;

const hasJieliService = (p: Peripheral) => !!p.advertising?.serviceUUIDs?.some((u) => u.toLowerCase() === SERVICE || u.toLowerCase() === "ae00");
/** Whether a device a scan found may be earbuds Shono can talk to: it offers JieLi's control service, it's a pair Shono
 * knows, it's what plays on the phone, or it's from a maker known to use JieLi chips. */
function mayBeEarbuds(p: Peripheral, soundName?: string) {
  const name = (p.name ?? p.advertising?.localName ?? "").trim();
  const same = (n: string) => !!n && n.toLowerCase() === name.toLowerCase();
  if (hasJieliService(p) || knownEarbuds().some((k) => k.id === p.id || same(k.name))) return true;
  if (incompatible().some((a) => a.toUpperCase() === p.id.toUpperCase())) return false;
  return (!!soundName && same(soundName)) || name.toUpperCase().startsWith("HOCO");
}

/** What plays on this phone right now: which pair to reach first, and whether it plays here. "unknown": Shono can't
 * tell (no Bluetooth access yet, Bluetooth off, or no native module). */
async function soundNow(): Promise<(ReturnType<typeof target> & { sound: SoundDevice[] }) | "unknown"> {
  if (NO_BLUETOOTH || !(await hasBluetoothAccess()) || (await bluetoothState()) !== "on") return "unknown";
  const sound = await soundDevices();
  if (!sound) return "unknown";
  return { ...target(knownEarbuds(), sound, incompatible()), sound };
}

/** Whether earbuds Shono can talk to play on this phone (undefined: can't tell), and which (`id`: their control
 * address), now and whenever it changes. Shono follows the sound: it holds that pair's one control link while they
 * play here, and lets another device have it otherwise. */
export function watchSoundHere(cb: (here: boolean | undefined, id?: string) => void): () => void {
  if (NO_BLUETOOTH || Platform.OS !== "android") {
    cb(undefined); // can't tell, now and later (sample earbuds in Expo Go)
    return () => {};
  }
  let alive = true;
  let asked = 0; // a slower, older answer must not overwrite a newer one
  const look = async () => {
    const mine = ++asked;
    const now = await soundNow();
    if (!alive || mine !== asked) return;
    if (now === "unknown") cb(undefined);
    else cb(now.playing, now.playing ? now.id : undefined);
  };
  void look();
  const sub = onSoundDevicesChanged(() => void look());
  const known = onKnownEarbudsChanged(() => void look()); // a pair just met: its sound may be what plays
  return () => {
    alive = false;
    sub.remove();
    known();
  };
}

const startBle = async () => {
  const BleManager = await ble();
  started ??= BleManager.start({ showAlert: false });
  await started;
  return BleManager;
};

/** Whether Bluetooth is on. Sample earbuds and other platforms: always on. */
export type BluetoothState = "on" | "off" | "unknown";
const stateOf = (s: string): BluetoothState => (s === "on" ? "on" : s === "off" || s === "turning_off" ? "off" : "unknown");
export async function bluetoothState(): Promise<BluetoothState> {
  if (NO_BLUETOOTH || Platform.OS !== "android") return "on";
  return stateOf(await (await startBle()).checkState());
}
/** Calls back whenever Bluetooth is switched on or off; returns the unsubscribe. */
export async function watchBluetooth(cb: (s: BluetoothState) => void): Promise<() => void> {
  if (NO_BLUETOOTH || Platform.OS !== "android") return () => {};
  // The library sends this event on every checkState() too, not only on a real switch. A listener that asks for the
  // state again (the Bluetooth gate does) then looped forever: ~150 checks a second, over a whole CPU core, day and
  // night, which warmed the phone and held up Shono's timers and Bluetooth news. So only a real change calls back.
  let last: BluetoothState | undefined;
  const sub = (await startBle()).onDidUpdateState((e) => {
    const s = stateOf(e.state);
    if (s === last) return;
    last = s;
    cb(s);
  });
  return () => sub.remove();
}
/** Android's own "turn on Bluetooth" dialog; true once it's on. */
export async function turnOnBluetooth(): Promise<boolean> {
  if (NO_BLUETOOTH || Platform.OS !== "android") return true;
  return (await startBle()).enableBluetooth().then(
    () => true,
    () => false,
  );
}
/** Whether Shono may use Bluetooth (the access the first run asks for); the turn-on dialog needs it on Android 12+. */
export async function hasBluetoothAccess(): Promise<boolean> {
  if (NO_BLUETOOTH || Platform.OS !== "android") return true;
  const P = PermissionsAndroid.PERMISSIONS;
  const wanted = needsLocation() ? [P.ACCESS_FINE_LOCATION] : [P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT];
  return (await Promise.all(wanted.map((p) => PermissionsAndroid.check(p)))).every(Boolean);
}

/** Android 11 and older only let apps scan for Bluetooth devices with location access (and Location switched on). */
export const needsLocation = () => Platform.OS === "android" && Number(Platform.Version) < 31;

/** Asks for what scanning needs: Nearby devices on Android 12+, location on 11 and older. "blocked": the person chose
 * "Don't ask again", so only Android's settings can allow it now. Expo Go's sample earbuds need nothing. */
export async function requestBluetoothAccess(): Promise<"granted" | "denied" | "blocked"> {
  if (NO_BLUETOOTH || Platform.OS !== "android") return "granted";
  const P = PermissionsAndroid.PERMISSIONS;
  const wanted = needsLocation() ? [P.ACCESS_FINE_LOCATION] : [P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT];
  const got = await PermissionsAndroid.requestMultiple(wanted);
  if (wanted.every((p) => got[p] === PermissionsAndroid.RESULTS.GRANTED)) return "granted";
  return wanted.some((p) => got[p] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? "blocked" : "denied";
}

/** Scans for earbuds Shono may talk to (see mayBeEarbuds): once one shows up it listens COLLECT_MS more for others, so
 * several pairs can be offered to pick from; up to SCAN_S in all. */
async function find(BleManager: Ble, soundName?: string): Promise<FoundEarbuds[]> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, FoundEarbuds>();
    let done = false;
    let stopSoon = () => {};
    const finish = (err?: unknown) => {
      if (done) return;
      done = true;
      discovered.remove();
      stopped.remove();
      stopSoon();
      void BleManager.stopScan().catch(() => {});
      if (found.size) resolve([...found.values()]);
      else reject(err ?? new Error("Couldn't find your earbuds. Take them out of the case and close other apps that control them."));
    };
    const discovered = BleManager.onDiscoverPeripheral((p) => {
      if (done || found.has(p.id) || !mayBeEarbuds(p, soundName)) return;
      const knownName = knownEarbuds().find((k) => k.id === p.id)?.name;
      found.set(p.id, { id: p.id, name: knownName || (p.name ?? p.advertising?.localName ?? "").trim() || "Earbuds" });
      if (found.size === 1) stopSoon = later(() => finish(), COLLECT_MS);
    });
    const stopped = BleManager.onStopScan(() => finish());
    BleManager.scan({ seconds: SCAN_S }).catch((e) => finish(e));
  });
}

export type ConnectOptions = {
  /** Android's question for Bluetooth access may show (the user tapped Connect); otherwise a missing access fails. */
  ask?: boolean;
  /** This pair and no other: the same earbuds again after a drop, or a pair the user picked. */
  to?: string;
  /** Look for earbuds afresh (a scan), not the ones playing here or used last: "Look for other earbuds". */
  look?: boolean;
  /** A scan found several pairs and none plays here: asks the user which (undefined: they didn't pick). Without it,
   * Shono doesn't guess: the try fails. */
  pick?: (found: FoundEarbuds[]) => Promise<string | undefined>;
};

/** Expo Go: three sample pairs "nearby" (SAMPLE_PAIRS), picked the way real ones are: the pair asked for, else the pair
 * used last, else (none yet, or "Look for other earbuds") the user's pick from all three. */
async function connectSample({ to, look, pick }: ConnectOptions): Promise<Transport> {
  await new Promise((r) => setTimeout(r, 700)); // like finding real ones
  const byId = (id?: string) => SAMPLE_PAIRS.find((p) => p.id === id);
  let id = to ?? (look ? undefined : knownEarbuds()[0]?.id);
  if (id && !byId(id)) id = SAMPLE_PAIRS[0].id; // remembered before there were several samples
  if (!id) {
    id = pick ? await pick(SAMPLE_PAIRS.map((p) => ({ ...p }))) : undefined;
    if (!id) throw new Error("Pick your earbuds to connect.");
  }
  const pair = byId(id) ?? SAMPLE_PAIRS[0];
  return { ...sampleTransport(pair.name), id: pair.id };
}

/** Finds earbuds over Bluetooth LE and opens the JieLi channel: the pair playing on this phone first, then the pair
 * used last (no scan needed), then, with Shono on screen, a scan; several found: the one playing here, or the user's
 * pick. The link's `id` is the pair's control address. */
export async function connectEarbuds({ ask = false, to, look = false, pick }: ConnectOptions = {}): Promise<Transport> {
  if (NO_BLUETOOTH) return connectSample({ to, look, pick });
  const BleManager = await startBle();
  if (!(ask ? (await requestBluetoothAccess()) === "granted" : await hasBluetoothAccess()))
    throw new Error(needsLocation() ? "Shono needs location access to look for your earbuds." : "Shono needs Nearby devices access to reach your earbuds.");
  if ((await BleManager.checkState()) !== "on") throw new Error("Bluetooth is off. Turn it on to reach your earbuds.");
  // give up on an attempt after a while, like on Windows: a pending connect can sit on earbuds that went away
  const attempt = async (address: string) => {
    let cancel = () => {};
    await Promise.race([
      BleManager.connect(address),
      new Promise<never>((_, reject) => {
        cancel = later(() => {
          void BleManager.disconnect(address).catch(() => {});
          reject(new Error("The earbuds didn't answer."));
        }, CONNECT_TIMEOUT_MS);
      }),
    ]).finally(() => cancel());
  };
  const link = async (address: string) => {
    const started = Date.now();
    await attempt(address).catch(async (e) => {
      if (Date.now() - started > FAST_FAIL_MS) throw e; // timed out: the earbuds aren't reachable right now
      await sleep(RETRY_MS);
      await attempt(address);
    });
  };
  /** A device never met that keeps not answering is taken for one without Bluetooth LE (a car stereo) after a few tries. */
  const missed = (address: string) => {
    if (knownEarbuds().some((k) => k.id === address)) return;
    const n = (misses.get(address) ?? 0) + 1;
    misses.set(address, n);
    if (n >= MISSES_TO_GIVE_UP) markIncompatible(address);
  };

  const now = await soundNow();
  const aim = now === "unknown" ? target(knownEarbuds(), undefined) : now;
  const first = to ?? (look ? undefined : aim.id);
  let id: string | undefined;
  if (first && (await link(first).then(() => true, () => false))) id = first;
  else if (first && !to) missed(first);
  if (!id) {
    // a pair the user (or a relink) named, and it didn't answer: no other pair instead
    if (to) throw new Error("The earbuds didn't answer.");
    // in the background Android shows a scan nothing while the screen is off: fail now, so the next direct try comes
    // sooner (it used to scan 8 s in vain after every miss)
    if (AppState.currentState !== "active") throw new Error("The earbuds didn't answer.");
    const found = await find(BleManager, aim.soundName);
    let choice = look ? (found.length === 1 ? found[0].id : undefined) : pickFound(found, aim.soundName);
    if (!choice && pick) choice = await pick(found);
    if (!choice) throw new Error(found.length > 1 ? "Pick your earbuds to connect." : "Couldn't find your earbuds.");
    await link(choice);
    id = choice;
  }
  // full speed while the link opens; the app's pace (below) once it's set up. In the background the low-power pace
  // used to start at once, so the handshake, the reads and the put-back after power-up took several seconds
  void BleManager.requestConnectionPriority(id, 1).catch(() => {});
  const mtu = await BleManager.requestMTU(id, MTU).catch(() => 23);
  const info = await BleManager.retrieveServices(id, [SERVICE]);
  // no JieLi control service: these aren't earbuds Shono can talk to (a speaker, a car stereo, another brand's protocol)
  const services = info.services?.map((x) => x.uuid.toLowerCase()) ?? [];
  if (services.length && !services.some((u) => u === SERVICE || u === "ae00")) {
    await BleManager.disconnect(id).catch(() => {});
    markIncompatible(id);
    throw new Error("Those earbuds don't work with Shono yet.");
  }
  compatibleAgain(id);

  // the link's pace once it's set up: low power in the background (the radios of both phone and earbuds wake ~3-6x
  // less; a put-back takes ~0.3-0.5 s there), balanced on screen (the user's choice)
  let settled = false;
  const pace = (state: string) => {
    if (settled) void BleManager.requestConnectionPriority(id, state === "active" ? 0 : 2).catch(() => {});
  };
  const settle = later(() => {
    settled = true;
    pace(String(AppState.currentState));
  }, SETUP_MS);
  let onData: (b: Uint8Array) => void = () => {};
  let onDrop: () => void = () => {};
  const subs = [
    AppState.addEventListener("change", pace),
    BleManager.onDidUpdateValueForCharacteristic((e) => {
      const c = e.characteristic.toLowerCase();
      if (e.peripheral !== id || (c !== NOTIFY && c !== "ae02")) return;
      const bytes = Uint8Array.from(e.value);
      // what the earbuds start themselves (not answers to Shono's reads), for the log: FE DC BA, then the flags. Not
      // their routine battery news (C2) or a volume step (09 with FF 02 01): those came constantly, and the volume is
      // logged as "earbuds' volume" anyway
      const routine = bytes[4] === 0xc2 || (bytes[4] === 0x09 && bytes[8] === 0xff && bytes[9] === 0x02 && bytes[10] === 0x01);
      if (bytes[3] & 0x80 && !routine) logLine(`earbuds said ${Array.from(bytes.subarray(3, 24), (x) => x.toString(16).padStart(2, "0")).join(" ")}`);
      onData(bytes);
    }),
    BleManager.onDisconnectPeripheral((e) => {
      if (e.peripheral !== id) return;
      subs.forEach((s) => s.remove()); // each link's listeners fire only for its own drop
      settle();
      onDrop();
    }),
  ];
  try {
    await BleManager.startNotification(id, SERVICE, NOTIFY);
  } catch (e) {
    subs.forEach((s) => s.remove());
    settle();
    await BleManager.disconnect(id).catch(() => {});
    throw e;
  }
  // one write at a time, each frame in one packet (the library splits at 20 bytes unless told the MTU)
  let writing: Promise<unknown> = Promise.resolve();
  return {
    id,
    name: "Earbuds",
    write: (b) => {
      const done = writing.then(() => BleManager.writeWithoutResponse(id, SERVICE, WRITE, Array.from(b), mtu - 3, 0));
      writing = done.catch(() => {});
      return done;
    },
    onData: (cb) => (onData = cb),
    onDisconnect: (cb) => (onDrop = cb),
    close: async () => {
      subs.forEach((s) => s.remove());
      settle();
      await BleManager.disconnect(id).catch(() => {});
      onDrop(); // ignored by Shono when it closed the link on purpose (link.current is cleared first)
    },
  };
}
