import assert from "node:assert/strict";
import { test } from "node:test";

import { forget, type KnownEarbuds, noteIncompatible, pickFound, playingKnown, remember, target } from "./earbuds-list.ts";

// the user's two pairs, as Android reports them (2026-12-16): the EQ35 uses one address for sound and control, the EQ2 two
const EQ35 = { id: "23:41:B8:AF:FD:36", name: "HOCO EQ35 ANC", usedAt: 1 };
const EQ2 = { id: "6B:FD:34:78:C3:45", name: "HOCO EQ2", usedAt: 2 };
const EQ35_SOUND = { address: "23:41:B8:AF:FD:36", name: "HOCO EQ35 ANC" };
const EQ2_SOUND = { address: "6B:FD:34:08:75:88", name: "HOCO EQ2" };
const known: KnownEarbuds[] = [EQ2, EQ35]; // newest first: the EQ2 was used last

test("remembering puts a pair first, keeps its name when none is given, and forgets drop it", () => {
  const list = remember(known, EQ35.id, "", 5);
  assert.deepEqual(list.map((k) => k.id), [EQ35.id, EQ2.id]);
  assert.equal(list[0].name, "HOCO EQ35 ANC");
  assert.equal(remember([], "new", " HOCO EQ2 ", 1)[0].name, "HOCO EQ2");
  assert.deepEqual(forget(list, EQ35.id).map((k) => k.id), [EQ2.id]);
});

test("the pair playing on the phone is found by address, or by name when its addresses differ", () => {
  assert.equal(playingKnown(known, [EQ35_SOUND]), EQ35);
  assert.equal(playingKnown(known, [EQ2_SOUND]), EQ2); // the EQ2's sound address isn't its control address
  assert.equal(playingKnown(known, []), undefined);
});

test("Shono reaches for the pair playing here first, even when another pair was used last", () => {
  assert.deepEqual(target(known, [EQ35_SOUND]), { id: EQ35.id, soundName: "HOCO EQ35 ANC", playing: true });
  assert.deepEqual(target(known, []), { id: EQ2.id, playing: false }); // nothing playing: the one used last
  assert.deepEqual(target(known, undefined), { id: EQ2.id, playing: false }); // can't tell
  // a device not met yet, any brand: tried at its sound address, unless it's known not to speak JieLi
  assert.deepEqual(target([], [{ address: "AA", name: "Fantech X" }]), { id: "AA", soundName: "Fantech X", playing: true });
  assert.deepEqual(target([], [{ address: "BB", name: "Car stereo" }], ["bb"]), { id: undefined, playing: false });
  assert.deepEqual(target(known, [{ address: "BB", name: "Car stereo" }], ["BB"]), { id: EQ2.id, playing: false });
});

test("a device that doesn't speak JieLi is noted once", () => {
  assert.deepEqual(noteIncompatible(noteIncompatible([], "BB"), "bb"), ["BB"]);
});

test("a scan with several pairs takes the one playing here, otherwise asks", () => {
  const found = [
    { id: EQ2.id, name: "HOCO EQ2" },
    { id: EQ35.id, name: "HOCO EQ35 ANC" },
  ];
  assert.equal(pickFound([found[0]]), EQ2.id);
  assert.equal(pickFound(found, "HOCO EQ35 ANC"), EQ35.id);
  assert.equal(pickFound(found), undefined);
  assert.equal(pickFound(found, "Car stereo"), undefined);
});
