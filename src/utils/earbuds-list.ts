// Which earbuds Shono talks to, when it knows more than one pair (the user has a HOCO EQ35 ANC and a HOCO EQ2), and
// which devices it tries at all: any that speak JieLi's control protocol, whatever their brand. Here so a test catches
// a change; connect.ts and use-earbuds.ts follow these rules.

/** A pair Shono has talked to: their control link's address (`id`), the name they report, and when they were last used. */
export type KnownEarbuds = { id: string; name: string; usedAt: number };
/** A device connected to the phone for sound (music or calls). */
export type SoundDevice = { address: string; name: string };
/** A pair a scan found. */
export type FoundEarbuds = { id: string; name: string };

const MAX_KNOWN = 8;
const MAX_INCOMPATIBLE = 32;
const sameName = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
const sameAddress = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** Remembers a pair as just used: first in the list (the list is newest first). */
export function remember(list: KnownEarbuds[], id: string, name: string, now: number): KnownEarbuds[] {
  const old = list.find((k) => k.id === id);
  const entry = { id, name: name.trim() || old?.name || "", usedAt: now };
  return [entry, ...list.filter((k) => k.id !== id)].slice(0, MAX_KNOWN);
}

export const forget = (list: KnownEarbuds[], id: string) => list.filter((k) => k.id !== id);

/** Notes a device that turned out not to speak JieLi (no control service, or no handshake), so it isn't tried again. */
export const noteIncompatible = (list: string[], address: string) =>
  list.some((a) => sameAddress(a, address)) ? list : [address, ...list].slice(0, MAX_INCOMPATIBLE);

/** The known pair whose sound is on the phone. Earbuds like the EQ35 use one address for both sound and control; others
 * (the EQ2) use two, so a pair also counts by the name it reports. Several playing: the one used last. */
export const playingKnown = (list: KnownEarbuds[], sound: SoundDevice[]) =>
  list.find((k) => sound.some((d) => sameAddress(d.address, k.id) || sameName(d.name, k.name)));

/** The earbuds to reach first, without a scan: the pair playing on the phone; or a device playing here that Shono hasn't
 * met (any brand: it may speak JieLi), tried at its sound address, which works for earbuds that use one address for
 * both; otherwise the pair used last. `soundName`: the name of what's playing here, so a scan can pick it out.
 * `playing`: whether `id` is what's playing. `incompatible`: devices already found not to speak JieLi. */
export function target(
  list: KnownEarbuds[],
  sound: SoundDevice[] | undefined,
  incompatible: string[] = [],
): { id?: string; soundName?: string; playing: boolean } {
  const known = sound && playingKnown(list, sound);
  if (known) return { id: known.id, soundName: known.name || undefined, playing: true };
  const fresh = sound?.find((d) => !incompatible.some((a) => sameAddress(a, d.address)));
  if (fresh) return { id: fresh.address, soundName: fresh.name || undefined, playing: true };
  return { id: list[0]?.id, playing: false };
}

/** Of the pairs a scan found, the one to use without asking; undefined: ask which. One found: that one. Several: the
 * pair playing on the phone, by name; otherwise the user picks (Shono used to take whichever answered first, and held
 * the EQ2 while the EQ35 played). */
export function pickFound(found: FoundEarbuds[], soundName?: string): string | undefined {
  if (found.length === 1) return found[0].id;
  const playing = soundName ? found.filter((f) => sameName(f.name, soundName)) : [];
  return playing.length === 1 ? playing[0].id : undefined;
}
