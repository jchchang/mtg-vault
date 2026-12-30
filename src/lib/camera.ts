/**
 * The Scan tab's camera, one for the whole app, so that the phone has to ask for it only once while the app is open.
 *
 * iPhone forgets a web app's camera permission a minute after its camera stops, and asks again at the next start. So
 * when the camera view is left, the camera is paused instead of stopped: it is off, but the app keeps hold of it, and
 * resuming doesn't ask. The rules (WebKit source, December 2026; the tests have a model of them):
 *  - mediaSession.setCameraActive(false) turns the camera off and mutes its track. setCameraActive(true) turns it on
 *    again, but only when called directly in a tap (see setBeforeShow in router.ts).
 *  - While the app is in the background iOS turns the camera off itself, and on again when the app is back.
 * A browser that can't pause (Chrome) gets a real stop, as before; those remember the permission on their own.
 */
import { useSyncExternalStore } from 'react';

/** paused = off, but resumes without asking; stopped = it ended by itself (another app took it) */
export type CamState = 'off' | 'starting' | 'on' | 'paused' | 'stopped' | 'denied' | 'nocamera' | 'unsupported';

export interface CameraApi {
  getUserMedia: ((c: MediaStreamConstraints) => Promise<MediaStream>) | null;
  setCameraActive: ((on: boolean) => Promise<void>) | null;
  /** the app is in the background */
  hidden: () => boolean;
}

/** On iPhones with several lenses Safari takes the combined camera, which changes to the close-up lens by itself. */
const BACK_CAMERA: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
};
/** how long a browser gets to really turn the camera off / on */
const OFF_MS = 1000;
const ON_MS = 2500;

export class Camera {
  private view: { state: CamState; stream: MediaStream | null };
  private subs = new Set<() => void>();
  /** counts commands: whatever an earlier one was still waiting for no longer matters */
  private turn = 0;
  /** getUserMedia is running (the phone may be asking), and what to do with the camera when it comes */
  private asking = false;
  private next: 'on' | 'paused' | 'off' = 'on';
  /** paused by us: only setCameraActive(true) brings it back */
  private held = false;
  private canPause: boolean;

  constructor(private api: CameraApi) {
    this.view = { state: api.getUserMedia ? 'off' : 'unsupported', stream: null };
    this.canPause = !!api.setCameraActive;
  }

  get = () => this.view;
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };

  /** Turns the camera on. Call it directly in the tap: a paused camera can only resume there, elsewhere it stays paused. */
  async start(): Promise<void> {
    const { state } = this.view;
    this.next = 'on';
    if (this.asking) return this.set('starting');
    if (state === 'unsupported' || state === 'on' || state === 'starting') return;
    const track = this.track();
    if (!track) return this.ask();
    const turn = ++this.turn;
    this.set('starting');
    if (this.held) {
      try {
        await this.api.setCameraActive!(true);
      } catch (e) {
        if (turn !== this.turn) return;
        if ((e as DOMException)?.name === 'InvalidStateError') return this.set('paused'); // not in a tap
        this.release();
        return this.set('denied');
      }
      if (turn !== this.turn) return;
      this.held = false;
    }
    const lit = await until(track, false, ON_MS);
    if (turn !== this.turn) return;
    if (lit) this.set('on');
    else return this.ask(); // still dark: start it anew
  }

  /** Turns the camera on because Scan was opened: like start(), but after a "Don't Allow" it doesn't ask again. */
  async open(): Promise<void> {
    if (this.view.state !== 'denied') return this.start();
  }

  /** Turns the camera off but keeps it, so it can resume without asking. Stops it where the browser can't do that. */
  async pause(): Promise<void> {
    if (this.asking) {
      this.next = 'paused';
      return;
    }
    const track = this.track();
    if (!track || (this.held && this.view.state === 'paused')) return;
    if (!this.canPause) return this.stop();
    const turn = ++this.turn;
    this.held = true;
    this.set('paused');
    await this.api.setCameraActive!(false).catch(() => undefined);
    if (turn !== this.turn || (await until(track, true, OFF_MS)) || turn !== this.turn) return;
    this.canPause = false;
    this.stop();
  }

  /** The app went to the background. iOS turns the camera off by itself, and on again later; elsewhere it is stopped. */
  async background(): Promise<void> {
    const track = this.track();
    if (this.asking || !track || this.held) return;
    const turn = ++this.turn;
    this.set('off');
    if ((await until(track, true, OFF_MS)) || turn !== this.turn || !this.api.hidden()) return;
    this.stop();
  }

  /** Gives the camera back; the phone may ask again at the next start. */
  stop(): void {
    this.turn++;
    this.next = 'off';
    this.release();
    if (this.view.state !== 'unsupported') this.set('off');
  }

  /** The camera should be on but there is no picture: start it anew. */
  restart(): void {
    if (this.view.state === 'on') void this.ask();
  }

  private async ask(): Promise<void> {
    this.turn++;
    this.release();
    this.asking = true;
    this.set('starting');
    let stream: MediaStream;
    try {
      stream = await this.api.getUserMedia!(BACK_CAMERA);
    } catch (e) {
      this.asking = false;
      const name = (e as DOMException)?.name;
      return this.set(this.next !== 'on' ? 'off' : name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'nocamera');
    }
    this.asking = false;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => this.ended(stream));
    if (this.next === 'off') return stream.getTracks().forEach((t) => t.stop());
    this.view = { ...this.view, stream };
    if (this.next === 'paused') return this.pause();
    this.set('on');
    if (this.api.hidden()) return this.background();
  }

  private ended(stream: MediaStream) {
    if (this.view.stream !== stream) return;
    const { state } = this.view;
    this.turn++;
    this.release();
    if (state === 'starting') void this.ask(); // it was to come back from a pause or the background, but won't
    else this.set(state === 'on' ? 'stopped' : 'off');
  }

  private track = () => this.view.stream?.getVideoTracks()[0];

  private release() {
    this.held = false;
    this.view.stream?.getTracks().forEach((t) => t.stop());
    this.view = { ...this.view, stream: null };
  }

  private shown = { state: 'off' as CamState, stream: null as MediaStream | null };
  private set(state: CamState): void {
    this.view = { ...this.view, state };
    if (this.shown.state === state && this.shown.stream === this.view.stream) return;
    this.shown = this.view;
    this.subs.forEach((f) => f());
  }
}

/** Waits for a track to be muted / unmuted; false when that doesn't happen in time. */
function until(track: MediaStreamTrack, muted: boolean, ms: number): Promise<boolean> {
  if (track.muted === muted) return Promise.resolve(true);
  return new Promise((resolve) => {
    const event = muted ? 'mute' : 'unmute';
    const done = () => {
      clearTimeout(timer);
      track.removeEventListener(event, done);
      resolve(track.muted === muted);
    };
    const timer = setTimeout(done, ms);
    track.addEventListener(event, done);
  });
}

const nav = typeof navigator === 'undefined' ? undefined : navigator;
/** the browser has the call that pauses a camera (iOS 18.4; Chrome has it too, but it doesn't turn the camera off there) */
export const canKeepCamera = typeof nav?.mediaSession?.setCameraActive === 'function';

/** iPhone or iPad (iPads call themselves Macs, but have a touch screen) */
export const isAppleMobile = !!nav && (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Mac/.test(nav.userAgent) && nav.maxTouchPoints > 1));

export const camera = new Camera({
  getUserMedia: typeof nav?.mediaDevices?.getUserMedia === 'function' ? (c) => nav.mediaDevices.getUserMedia(c) : null,
  setCameraActive: canKeepCamera ? (on) => nav!.mediaSession.setCameraActive(on) : null,
  hidden: () => document.visibilityState === 'hidden',
});

export const useCamera = () => useSyncExternalStore(camera.subscribe, camera.get);

/**
 * Calls `dark` once if the video gets no new picture within `ms` (a camera that says it is on but isn't).
 * Returns a function that ends the watch.
 */
export function watchPicture(v: HTMLVideoElement, ms: number, dark: () => void): () => void {
  const from = v.currentTime;
  let seen = false;
  const frame = v.requestVideoFrameCallback?.(() => {
    seen = true;
  });
  const timer = setTimeout(() => {
    if (!seen && v.currentTime === from) dark();
  }, ms);
  return () => {
    clearTimeout(timer);
    if (frame != null) v.cancelVideoFrameCallback?.(frame);
  };
}

// ---------------- settings: kept on this device, as the permission is the device's too ----------------

export interface CameraSettings {
  /** start the camera when Scan is opened; null = not decided: the first Start camera turns it on */
  auto: boolean | null;
  /** pause the camera between scans instead of giving it back (which makes iPhone ask again) */
  keep: boolean;
}

export function readCameraSettings(raw: string | null): CameraSettings {
  let v: Partial<Record<keyof CameraSettings, unknown>> = {};
  try {
    v = JSON.parse(raw || '{}') ?? {};
  } catch {
    /* damaged: defaults */
  }
  return { auto: typeof v.auto === 'boolean' ? v.auto : null, keep: typeof v.keep === 'boolean' ? v.keep : true };
}

const SETTINGS_KEY = 'mtgvault:camera';
let settings: CameraSettings | null = null;
const settingSubs = new Set<() => void>();
export const cameraSettings = (): CameraSettings => (settings ??= readCameraSettings(typeof localStorage === 'undefined' ? null : localStorage.getItem(SETTINGS_KEY)));

export function saveCameraSettings(patch: Partial<CameraSettings>) {
  settings = { ...cameraSettings(), ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode / storage full: applies until the app is closed */
  }
  settingSubs.forEach((f) => f());
}

export const useCameraSettings = (): CameraSettings =>
  useSyncExternalStore((f) => {
    settingSubs.add(f);
    return () => {
      settingSubs.delete(f);
    };
  }, cameraSettings);
