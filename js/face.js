// Face ID / Touch ID / fingerprint / Windows Hello unlock, using the device's own lock (WebAuthn).
// Each person turns it on for one device; the face or finger never leaves the device.
const KEY = 'cg-face';
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const all = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
const put = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} };
let can = null;
export async function faceAvailable() {
  if (can !== null) return can;
  try { can = !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { can = false; }
  return can;
}
export const faceOn = id => !!all()[id];
export const faceList = () => Object.keys(all());
export const faceName = () => /iPhone|iPad|Mac/.test(navigator.userAgent) ? 'Face ID / Touch ID' : /Android/.test(navigator.userAgent) ? 'fingerprint / face unlock' : 'Windows Hello / fingerprint';
export function faceOff(id) { const o = all(); delete o[id]; put(o); }
export async function faceEnrol(staff) {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'Capital Grill POS', id: location.hostname },
    user: { id: new TextEncoder().encode(String(staff.id).slice(0, 64)), name: staff.name, displayName: staff.name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000, attestation: 'none' } });
  const o = all(); o[staff.id] = b64(cred.rawId); put(o);
}
// Resolves true only when the device confirmed the person's face or finger.
export async function faceCheck(id) {
  const c = all()[id]; if (!c) return false;
  try {
    const r = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: unb64(c), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
    return !!(r && r.response && (r.response.authenticatorData.byteLength >= 37) && (new Uint8Array(r.response.authenticatorData)[32] & 4));
  } catch (e) { return false; }
}
