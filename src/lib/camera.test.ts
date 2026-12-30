import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera, readCameraSettings, watchPicture } from './camera';

const MIN = 60_000;

class FakeTrack extends EventTarget {
  muted = false;
  readyState: 'live' | 'ended' = 'live';
  constructor(private changed: () => void) {
    super();
  }
  get running() {
    return this.readyState === 'live' && !this.muted;
  }
  setMuted(m: boolean) {
    if (this.readyState === 'ended' || this.muted === m) return;
    this.muted = m;
    this.changed();
    queueMicrotask(() => this.dispatchEvent(new Event(m ? 'mute' : 'unmute')));
  }
  stop() {
    this.readyState = 'ended';
    this.changed();
  }
  /** another app takes the camera */
  taken() {
    this.stop();
    this.dispatchEvent(new Event('ended'));
  }
}

/**
 * A phone browser's camera rules. iPhone's are from WebKit's source (MediaSession::updateCaptureState,
 * UserMediaPermissionRequestManagerProxy, Document::updateCaptureAccordingToMutedState; December 2026): a grant is
 * forgotten 1 minute after the camera last ran (10 in a tap), a paused camera doesn't count as running, resuming one
 * needs a tap with the app in front, and the camera is off while the app is in the background.
 */
class FakePhone {
  asks = 0;
  answer: 'allow' | 'deny' | 'no camera' = 'allow';
  /** the user takes this long to answer */
  answerMs = 0;
  /** resuming "works" but the camera stays off */
  stuck = false;
  tracks: FakeTrack[] = [];
  hidden = false;
  private inTap = false;
  private granted = false;
  private pageMuted = false;
  private idleSince = 0;

  constructor(private iphone: boolean) {}

  api = {
    getUserMedia: async () => {
      const limit = this.inTap ? 10 * MIN : MIN;
      const remembered = this.granted && (!this.iphone || this.running || Date.now() - this.idleSince <= limit);
      if (!remembered) {
        this.asks++;
        if (this.answerMs) await new Promise((r) => setTimeout(r, this.answerMs));
        if (this.answer === 'deny') throw new DOMException('denied', 'NotAllowedError');
        if (this.answer === 'no camera') throw new DOMException('none', 'NotFoundError');
      }
      this.granted = true;
      this.pageMuted = false;
      const t = new FakeTrack(() => this.track());
      this.tracks.push(t);
      this.apply();
      return { getTracks: () => [t], getVideoTracks: () => [t] } as unknown as MediaStream;
    },
    setCameraActive: async (on: boolean) => {
      if (on && (this.hidden || !this.inTap)) throw new DOMException('must be called from a user gesture handler', 'InvalidStateError');
      if (!this.iphone) return; // Chrome: only tells the browser's own buttons
      this.pageMuted = !on;
      if (!(on && this.stuck)) this.apply();
    },
    hidden: () => this.hidden,
  };

  get running() {
    return this.tracks.some((t) => t.running);
  }
  private wasRunning = false;
  private track() {
    if (this.wasRunning && !this.running) this.idleSince = Date.now();
    this.wasRunning = this.running;
  }
  private apply() {
    for (const t of this.tracks) t.setMuted(this.pageMuted || (this.iphone && this.hidden));
    this.track();
  }
  tap(f: () => unknown) {
    this.inTap = true;
    f();
    this.inTap = false;
  }
  setHidden(h: boolean) {
    this.hidden = h;
    this.apply();
  }
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const setup = async (kind: 'iphone' | 'chrome' = 'iphone') => {
  const phone = new FakePhone(kind === 'iphone');
  const cam = new Camera(phone.api);
  phone.tap(() => cam.start());
  await wait(100);
  expect(cam.get().state).toBe('on');
  expect(phone.asks).toBe(1);
  return { phone, cam };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('camera permission on iPhone: asked once while the app is open', () => {
  it('leaving Scan and tapping back to it, ten times over an hour and a half', async () => {
    const { phone, cam } = await setup();
    for (let i = 0; i < 10; i++) {
      void cam.pause();
      await wait(10 * MIN);
      expect(cam.get().state).toBe('paused');
      expect(phone.running).toBe(false); // off between scans, not just unused
      phone.tap(() => cam.start());
      await wait(100);
      expect(cam.get().state).toBe('on');
      expect(phone.running).toBe(true);
    }
    expect(phone.asks).toBe(1);
  });

  it('(stopping it instead, as before, asks again every time)', async () => {
    const { phone, cam } = await setup();
    for (let i = 0; i < 3; i++) {
      cam.stop();
      await wait(11 * MIN);
      phone.tap(() => cam.start());
      await wait(100);
    }
    expect(phone.asks).toBe(4);
  });

  it('leaving and coming straight back', async () => {
    const { phone, cam } = await setup();
    void cam.pause();
    phone.tap(() => cam.start());
    await wait(3000);
    expect([cam.get().state, phone.running, phone.asks]).toEqual(['on', true, 1]);
  });

  it('coming back without a tap (a swipe) waits for one instead of asking', async () => {
    const { phone, cam } = await setup();
    void cam.pause();
    await wait(2 * MIN);
    void cam.start();
    await wait(5000);
    expect([cam.get().state, phone.asks]).toEqual(['paused', 1]);
    phone.tap(() => cam.start());
    await wait(100);
    expect([cam.get().state, phone.running, phone.asks]).toEqual(['on', true, 1]);
  });

  it('the app in the background: off, and on again by itself when it is back', async () => {
    const { phone, cam } = await setup();
    phone.setHidden(true);
    void cam.background();
    await wait(30 * MIN);
    expect(phone.running).toBe(false);
    phone.setHidden(false);
    void cam.start();
    await wait(100);
    expect([cam.get().state, phone.running, phone.asks]).toEqual(['on', true, 1]);
  });

  it('a paused camera stays paused while the app is in the background', async () => {
    const { phone, cam } = await setup();
    void cam.pause();
    await wait(1000);
    phone.setHidden(true);
    void cam.background();
    await wait(30 * MIN);
    phone.setHidden(false);
    await wait(1000);
    expect([cam.get().state, phone.running]).toEqual(['paused', false]);
    phone.tap(() => cam.start());
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['on', 1]);
  });

  it('leaving while the phone is still asking: allowed, then paused, and no second question', async () => {
    const phone = new FakePhone(true);
    phone.answerMs = 5000;
    const cam = new Camera(phone.api);
    phone.tap(() => cam.start());
    phone.tap(() => cam.start()); // a second tap on Start doesn't ask twice
    await wait(1000);
    void cam.pause();
    await wait(20 * MIN);
    expect([cam.get().state, phone.running]).toEqual(['paused', false]);
    phone.tap(() => cam.start());
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['on', 1]);
  });

  it('if iOS ended the camera while the app was in the background, it is requested anew by itself', async () => {
    const { phone, cam } = await setup();
    phone.setHidden(true);
    void cam.background();
    await wait(30 * MIN);
    phone.hidden = false; // back in the app, but this camera doesn't come back…
    void cam.start();
    await wait(100);
    expect(cam.get().state).toBe('starting');
    phone.tracks[0].taken(); // …and iOS says so only now
    await wait(100);
    expect([cam.get().state, phone.running]).toEqual(['on', true]);
  });

  it('after "Don’t Allow", opening Scan doesn’t ask again; Start camera does', async () => {
    const phone = new FakePhone(true);
    const cam = new Camera(phone.api);
    phone.answer = 'deny';
    phone.tap(() => cam.open());
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['denied', 1]);
    void cam.pause(); // to another tab and back
    phone.tap(() => cam.open());
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['denied', 1]);
    phone.answer = 'allow';
    phone.tap(() => cam.start());
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['on', 2]);
  });

  it('if resuming leaves the picture dark, it starts the camera anew instead', async () => {
    const { phone, cam } = await setup();
    void cam.pause();
    await wait(20 * MIN);
    phone.stuck = true;
    phone.tap(() => cam.start());
    await wait(5000);
    expect([cam.get().state, phone.running]).toEqual(['on', true]);
    expect(phone.tracks[0].readyState).toBe('ended'); // the old one is given back
  });
});

describe('camera in browsers that remember the permission but cannot pause (Chrome)', () => {
  it('is really stopped when Scan is left, and when the app goes to the background', async () => {
    const { phone, cam } = await setup('chrome');
    void cam.pause();
    await wait(2000);
    expect([cam.get().state, phone.running]).toEqual(['off', false]);
    void cam.start();
    await wait(100);
    void cam.pause();
    expect(phone.running).toBe(false); // known now: stopped at once
    void cam.start();
    await wait(100);
    phone.setHidden(true);
    void cam.background();
    await wait(2000);
    expect(phone.running).toBe(false);
    expect(phone.asks).toBe(1);
  });
});

describe('camera on, off and failing', () => {
  it('stop() gives it back, also while the phone is still asking', async () => {
    const { phone, cam } = await setup();
    cam.stop();
    expect([cam.get().state, cam.get().stream, phone.tracks[0].readyState]).toEqual(['off', null, 'ended']);
    phone.answerMs = 5000;
    await wait(20 * MIN);
    phone.tap(() => cam.start());
    await wait(1000);
    cam.stop();
    await wait(10000);
    expect([cam.get().state, phone.running]).toEqual(['off', false]);
  });

  it('not allowed, no camera, or no camera support', async () => {
    const phone = new FakePhone(true);
    const cam = new Camera(phone.api);
    phone.answer = 'deny';
    phone.tap(() => cam.start());
    await wait(100);
    expect(cam.get().state).toBe('denied');
    phone.answer = 'no camera';
    phone.tap(() => cam.start()); // trying again asks again
    await wait(100);
    expect([cam.get().state, phone.asks]).toEqual(['nocamera', 2]);
    const none = new Camera({ getUserMedia: null, setCameraActive: null, hidden: () => false });
    void none.start();
    expect(none.get().state).toBe('unsupported');
  });

  it('another app takes the camera: says so while it was in use, just off while it was paused', async () => {
    const { phone, cam } = await setup();
    phone.tracks[0].taken();
    expect([cam.get().state, cam.get().stream]).toEqual(['stopped', null]);
    phone.tap(() => cam.start());
    await wait(100);
    void cam.pause();
    await wait(1000);
    phone.tracks[1].taken();
    expect(cam.get().state).toBe('off');
  });

  it('tells its listeners about every change', async () => {
    const phone = new FakePhone(true);
    const cam = new Camera(phone.api);
    const seen: string[] = [];
    const off = cam.subscribe(() => seen.push(cam.get().state));
    phone.tap(() => cam.start());
    await wait(100);
    void cam.pause();
    await wait(2000);
    off();
    cam.stop();
    expect(seen).toEqual(['starting', 'on', 'paused']);
  });
});

describe('camera settings kept on this device', () => {
  it('the camera is kept ready unless switched off; starting by itself is undecided until the first start', () => {
    expect(readCameraSettings(null)).toEqual({ auto: null, keep: true });
    expect(readCameraSettings('{"keep":false}')).toEqual({ auto: null, keep: false });
    expect(readCameraSettings('{"auto":true}')).toEqual({ auto: true, keep: true });
    expect(readCameraSettings('{"auto":false,"keep":true}')).toEqual({ auto: false, keep: true });
  });

  it('damaged or foreign values fall back to the defaults', () => {
    for (const junk of ['', 'nonsense', 'null', '[]', '7', '{"auto":"yes","keep":0}']) expect(readCameraSettings(junk)).toEqual({ auto: null, keep: true });
  });
});

describe('no picture although the camera is on', () => {
  /** a <video> whose frames are made by hand; `rvfc` false = an older browser that only has currentTime */
  const video = (rvfc: boolean) => {
    const cbs = new Map<number, () => void>();
    let n = 0;
    const v = {
      currentTime: 5,
      frame: () => {
        v.currentTime += 0.04;
        for (const f of cbs.values()) f();
        cbs.clear();
      },
      ...(rvfc ? { requestVideoFrameCallback: (f: () => void) => (cbs.set(++n, f), n), cancelVideoFrameCallback: (i: number) => void cbs.delete(i) } : {}),
    };
    return v;
  };
  for (const rvfc of [true, false]) {
    it(`is noticed after the given time, not when a picture came or the watch ended (${rvfc ? 'frame callbacks' : 'currentTime'})`, async () => {
      const dark = vi.fn();
      const a = video(rvfc);
      watchPicture(a as unknown as HTMLVideoElement, 2000, dark);
      await wait(1000);
      a.frame();
      await wait(5000);
      expect(dark).toHaveBeenCalledTimes(0);
      const end = watchPicture(video(rvfc) as unknown as HTMLVideoElement, 2000, dark);
      await wait(1000);
      end();
      await wait(5000);
      expect(dark).toHaveBeenCalledTimes(0);
      watchPicture(video(rvfc) as unknown as HTMLVideoElement, 2000, dark);
      await wait(2100);
      expect(dark).toHaveBeenCalledTimes(1);
    });
  }

  it('starting it anew replaces the stream, and does nothing when the camera is not on', async () => {
    const { phone, cam } = await setup();
    const first = cam.get().stream;
    cam.restart();
    await wait(100);
    expect(cam.get().state).toBe('on');
    expect(cam.get().stream).not.toBe(first);
    expect(phone.tracks.map((t) => t.readyState)).toEqual(['ended', 'live']);
    void cam.pause();
    await wait(1000);
    cam.restart();
    await wait(1000);
    expect([cam.get().state, phone.tracks.length]).toEqual(['paused', 2]);
  });
});
