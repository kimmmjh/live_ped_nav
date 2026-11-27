export const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.replace(/\/$/, '');
const readKey = process.env.EXPO_PUBLIC_SIGNAL_READ_KEY;

export function fetchSignalApi(path: string, options: RequestInit = {}) {
  if (!baseUrl) throw new Error('서버 주소가 설정되지 않았습니다.');
  const headers = new Headers(options.headers);
  if (readKey && baseUrl.startsWith('https://')) {
    headers.set('Authorization', `Bearer ${readKey}`);
  }
  return fetch(`${baseUrl}${path}`, { ...options, headers });
}
