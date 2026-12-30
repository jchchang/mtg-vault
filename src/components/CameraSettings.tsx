import { useEffect, useState } from 'react';
import { canKeepCamera, isAppleMobile, saveCameraSettings, useCameraSettings } from '../lib/camera';
import { Toggle } from './ui';

/** opened from the Home Screen icon (not in a browser tab): iPhone treats the two differently */
const isHomeScreenApp = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

const ACCESS: Record<PermissionState, string> = { granted: 'Allowed', prompt: 'Asks first', denied: 'Blocked' };

/** What the browser says about this app's camera access; null where it doesn't tell. */
function useCameraAccess(): PermissionState | null {
  const [state, setState] = useState<PermissionState | null>(null);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let alive = true;
    const read = () => alive && status && setState(status.state);
    navigator.permissions
      ?.query({ name: 'camera' as PermissionName })
      .then((s) => {
        status = s;
        read();
        s.addEventListener('change', read);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      status?.removeEventListener('change', read);
    };
  }, []);
  return state;
}

/** When the camera starts, whether it is kept between scans, and how to stop iPhone asking (Scan tab and Profile). */
export function CameraSettingsPanel() {
  const { auto, keep } = useCameraSettings();
  const access = useCameraAccess();
  return (
    <div className="stack" data-testid="camera-settings">
      <div className="row-between">
        <span>Start the camera when I open Scan</span>
        <Toggle checked={auto === true} onChange={(v) => saveCameraSettings({ auto: v })} label="Start the camera when I open Scan" />
      </div>
      {/* only iPhone and iPad need it (other browsers remember the permission), from iOS 18.4 */}
      {isAppleMobile && canKeepCamera ? (
        <div>
          <div className="row-between">
            <span>Keep the camera ready while the app is open</span>
            <Toggle checked={keep} onChange={(v) => saveCameraSettings({ keep: v })} label="Keep the camera ready while the app is open" />
          </div>
          <p className="tiny dim" style={{ margin: '4px 0 0' }}>
            When you leave Scan the camera turns off, but the app holds on to it, so iPhone doesn't ask again until you close the app.
            With this off, it may ask each time you come back to Scan.
          </p>
        </div>
      ) : null}
      {access ? (
        <div className="row-between small" data-testid="camera-access">
          <span className="muted">Camera access</span>
          <span className="bold">{ACCESS[access]}</span>
        </div>
      ) : null}
      {!isAppleMobile ? (
        <p className="tiny dim" style={{ margin: 0 }}>To change camera access, use your browser's settings for this site.</p>
      ) : isHomeScreenApp() ? (
        <details className="more">
          <summary>Stop iPhone asking each time I open the app</summary>
          <div className="small muted">
            <p>
              iPhone doesn't remember camera access for apps on the Home Screen. One iPhone setting stops the question: open{' '}
              <b>Settings → Apps → Safari → Camera</b> and choose <b>Allow</b>, then close this app and open it again.
            </p>
            <p style={{ marginBottom: 0 }}>
              It counts for every website you open, not only this one: they could then use the camera without asking (the green dot
              still shows whenever it is on). Choose <b>Ask</b> there to undo it.
            </p>
          </div>
        </details>
      ) : (
        <details className="more">
          <summary>Stop iPhone asking each time I open this page</summary>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Tap the page menu next to the address, then <b>Website Settings → Camera → Allow</b>. This counts for this site only. An app
            on the Home Screen doesn't use it: look here again after opening it from there.
          </p>
        </details>
      )}
    </div>
  );
}
