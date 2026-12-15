// In-app update (0.2.3): when J Pool runs as the phone app and a newer build is on the "phone" release, a small
// Update button shows in the top corner. A tap opens the newest jpool.apk in the phone's browser, which downloads it,
// and Android asks to install it over this one. Each build knows its own number (VITE_BUILD, the workflow's run
// number, the same as the app's versionCode), and the release title carries the newest one: "Phone build v0.2.3
// (build 7)". In a plain browser, or a build made by hand (no number), it does nothing.

const RELEASE = 'https://api.github.com/repos/jasonhopkinstf-sketch/JPool/releases/tags/phone';
const APK = 'https://github.com/jasonhopkinstf-sketch/JPool/releases/download/phone/jpool.apk';

/** The build number and version in a release title, or null when it has none. */
export function parseTitle(title) {
  const m = /v([\d.]+)\s*\(build (\d+)\)/.exec(title || '');
  return m ? { version: m[1], build: Number(m[2]) } : null;
}

export async function checkForUpdate() {
  const own = Number(import.meta.env.VITE_BUILD || 0);
  const native = typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.();
  if (!native || !own) return;
  try {
    const res = await fetch(RELEASE, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    const newest = parseTitle((await res.json()).name);
    if (!newest || newest.build <= own) return;
    const b = document.createElement('button');
    b.id = 'update';
    b.textContent = `Update to v${newest.version}`;
    b.style.cssText = 'position:fixed;top:10px;right:10px;z-index:1000;padding:8px 14px;border:0;border-radius:18px;' +
      'background:#2e7d32;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.4)';
    // leaving the app's own page makes Capacitor hand the address to the browser
    b.onclick = () => { b.textContent = 'Downloading…'; window.location.href = APK; };
    document.body.appendChild(b);
  } catch {
    // no network, or GitHub refused: try again next time the app opens
  }
}
