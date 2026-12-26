// Benachrichtigungen aufs Gerät (Web Push)
const ios = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function support() {
  if (!('serviceWorker' in navigator)) return { ok: false, why: 'Dieser Browser kann keine Benachrichtigungen.' };
  if (!('PushManager' in window) || !('Notification' in window)) {
    if (ios && !standalone) return { ok: false, why: 'Auf dem iPad erst das Heft über Teilen → „Zum Home-Bildschirm“ als App ablegen und von dort öffnen.', homescreen: true };
    return { ok: false, why: 'Dieser Browser kann keine Benachrichtigungen.' };
  }
  if (Notification.permission === 'denied') return { ok: false, why: 'Benachrichtigungen sind für das Heft gesperrt (Einstellungen des Geräts → Mitteilungen).' };
  return { ok: true };
}

const b64 = (s) => {
  const p = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

async function reg() {
  return navigator.serviceWorker.ready;
}

export async function current() {
  if (!support().ok) return null;
  return (await reg()).pushManager.getSubscription();
}

export async function enable(api) {
  const s = support();
  if (!s.ok) throw new Error(s.why);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt.');
  const { publicKey } = await api('/push');
  const r = await reg();
  let sub = await r.pushManager.getSubscription();
  if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) });
  const device = ios ? 'iPad/iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer';
  await api('/push/subscribe', { body: { subscription: sub.toJSON(), device } });
  return sub;
}

export async function disable(api) {
  const sub = await current();
  if (!sub) return;
  await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => null);
  await sub.unsubscribe().catch(() => null);
}

// Beim Start: Abo an das angemeldete Konto binden (z. B. nach Wechsel des Benutzers)
export async function refresh(api) {
  try {
    const sub = await current();
    if (sub && Notification.permission === 'granted') await api('/push/subscribe', { body: { subscription: sub.toJSON() } });
  } catch {}
}
