import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

export const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, '');
const registrationKey = 'signal-api-registration-v1';
const invitePattern = /^live-ped-nav-field:\/\/invite\/?\?code=([a-f0-9]{64})$/;
const bundledInvite = process.env.EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE;
export const hasBundledInvite = !!bundledInvite && /^[a-f0-9]{64}$/.test(bundledInvite);

type Registration = {
  origin: string;
  token?: string;
  pending?: { code: string; device: string };
};

let registrationQueue = Promise.resolve();
let bundledRegistration: Promise<boolean> | undefined;

async function readRegistration(origin: string): Promise<Registration> {
  const stored = await SecureStore.getItemAsync(registrationKey);
  if (!stored) return { origin };
  const registration: Registration = JSON.parse(stored);
  return registration.origin === origin ? registration : { origin };
}

export function inviteCode(url: string) {
  return invitePattern.exec(url)?.[1];
}

export function redeemBundledInvite() {
  if (!hasBundledInvite || !bundledInvite) return Promise.resolve(false);
  bundledRegistration ??= redeemInvite(bundledInvite, true).finally(() => { bundledRegistration = undefined; });
  return bundledRegistration;
}

export function redeemInvite(code: string, onlyUnregistered = false) {
  const registration = registrationQueue.then(() => registerDevice(code, onlyUnregistered));
  registrationQueue = registration.then(() => undefined, () => undefined);
  return registration;
}

async function registerDevice(code: string, onlyUnregistered: boolean) {
  if (!baseUrl?.startsWith('https://')) throw new Error('HTTPS 서버 주소가 필요합니다.');
  const registration = await readRegistration(baseUrl);
  if (onlyUnregistered && registration.token) return false;
  if (registration.pending?.code !== code) {
    const bytes = await Crypto.getRandomBytesAsync(32);
    const device = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    registration.pending = { code, device };
    await SecureStore.setItemAsync(registrationKey, JSON.stringify(registration));
  }
  const { device } = registration.pending;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const result = await fetch(`${baseUrl}/v1/invites/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, device }),
      signal: controller.signal,
    });
    if (result.status === 403) throw new Error(onlyUnregistered ? '이 APK의 신규 등록이 닫혔습니다.' : '초대 링크가 이미 사용되었거나 만료되었습니다.');
    if (!result.ok) throw new Error('이 기기를 등록하지 못했습니다.');
    await SecureStore.setItemAsync(registrationKey, JSON.stringify({ origin: baseUrl, token: device }));
    return true;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchSignalApi(path: string, options: RequestInit = {}) {
  if (!baseUrl) throw new Error('서버 주소가 설정되지 않았습니다.');
  const headers = new Headers(options.headers);
  if (baseUrl.startsWith('https://')) {
    let { token } = await readRegistration(baseUrl);
    if (!token && hasBundledInvite && !options.signal?.aborted) {
      await redeemBundledInvite();
      ({ token } = await readRegistration(baseUrl));
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(`${baseUrl}${path}`, { ...options, headers });
}
