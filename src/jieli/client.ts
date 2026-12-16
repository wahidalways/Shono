import { later } from "../utils/later.ts";
import { jlAuthResponse } from "./auth.ts";
import { ALLOWED_CUSTOM, BLOCKED_OPS, encodeFrame, FLAG_COMMAND, FLAG_WANTS_REPLY, FrameReader, OP } from "./rcsp.ts";

/** A connected BLE link to the earbuds' AE01 (write) / AE02 (notify) characteristics. */
export interface Transport {
  /** The pair's control address (Android), to reach the same earbuds again; missing where it can't be known. */
  id?: string;
  name: string;
  write(bytes: Uint8Array): Promise<void>;
  onData(cb: (bytes: Uint8Array) => void): void;
  onDisconnect(cb: () => void): void;
  close(): Promise<void>;
}

type Pending = { resolve: (data: Uint8Array) => void; reject: (e: Error) => void; cancel: () => void; op: number };

const PASS = [0x02, 0x70, 0x61, 0x73, 0x73]; // 02 "pass"
const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
const same = (a: Uint8Array, b: ArrayLike<number>) => a.length === b.length && a.every((v, i) => v === b[i]);

export class RcspClient {
  onPush: (op: number, data: Uint8Array) => void = () => {};
  private t: Transport;
  private reader = new FrameReader();
  private sn = 0;
  private pending = new Map<number, Pending>();
  private rawWaiter?: (b: Uint8Array) => void;

  constructor(t: Transport) {
    this.t = t;
    t.onData((b) => this.handle(b));
  }

  /** Mutual JieLi auth: we challenge the earbuds, then they challenge us. */
  async handshake() {
    const rand = Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)); // the scheme has a fixed key, so no CSPRNG needed
    const answer = await this.exchange([0x00, ...rand]);
    if (!same(answer, [0x01, ...jlAuthResponse(rand)])) throw new Error("These earbuds did not pass the JieLi handshake.");
    const challenge = await this.exchange(PASS);
    if (challenge[0] !== 0x00 || challenge.length !== 17) throw new Error("The earbuds sent an unexpected handshake message.");
    const verdict = await this.exchange([0x01, ...jlAuthResponse(challenge.subarray(1))]);
    if (!same(verdict, PASS)) throw new Error("The earbuds rejected the handshake.");
  }

  /** Sends a custom (0xFF) command, only for payloads on the allow list. */
  custom(data: number[], ms = 3000): Promise<Uint8Array> {
    if (!ALLOWED_CUSTOM.some((p) => p.every((b, i) => data[i] === b))) {
      return Promise.reject(new Error("That custom command isn't on Shono's allow list."));
    }
    return this.send(OP.custom, data, ms);
  }

  /** Sends a command and resolves with the reply data (after status and sn). */
  request(op: number, data: number[], ms = 3000): Promise<Uint8Array> {
    if (BLOCKED_OPS.has(op)) return Promise.reject(new Error(`Command ${hex(op)} is blocked: it can change firmware or reset the earbuds.`));
    return this.send(op, data, ms);
  }

  private send(op: number, data: number[], ms: number): Promise<Uint8Array> {
    const sn = (this.sn = (this.sn + 1) & 0xff);
    return new Promise((resolve, reject) => {
      const cancel = later(() => {
        this.pending.delete(sn);
        reject(new Error(`The earbuds did not answer command ${hex(op)}.`));
      }, ms);
      this.pending.set(sn, { resolve, reject, cancel, op });
      this.t.write(encodeFrame(FLAG_COMMAND | FLAG_WANTS_REPLY, op, [sn, ...data])).catch((e) => {
        cancel();
        this.pending.delete(sn);
        reject(e);
      });
    });
  }

  private exchange(bytes: number[], ms = 5000): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const cancel = later(() => {
        this.rawWaiter = undefined;
        reject(new Error("The earbuds did not answer the handshake."));
      }, ms);
      this.rawWaiter = (b) => {
        cancel();
        resolve(b);
      };
      this.t.write(Uint8Array.from(bytes)).catch(reject);
    });
  }

  private handle(bytes: Uint8Array) {
    const waiter = this.rawWaiter;
    if (waiter) {
      this.rawWaiter = undefined;
      waiter(bytes);
      return;
    }
    for (const f of this.reader.push(bytes)) {
      if (f.flags & FLAG_COMMAND) {
        const sn = f.payload[0];
        if (f.flags & FLAG_WANTS_REPLY) void this.t.write(encodeFrame(0, f.op, [0, sn])).catch(() => {});
        this.onPush(f.op, f.payload.subarray(1));
        continue;
      }
      const [status, sn] = f.payload;
      const p = this.pending.get(sn);
      if (!p) continue;
      p.cancel();
      this.pending.delete(sn);
      if (status === 0) p.resolve(f.payload.subarray(2));
      else p.reject(new Error(`The earbuds refused command ${hex(p.op)} (status ${status}).`));
    }
  }
}
