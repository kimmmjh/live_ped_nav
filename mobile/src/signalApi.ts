export const baseUrl = process.env.EXPO_PUBLIC_SIGNAL_API_URL?.trim().replace(/\/$/, '');
const readKey = process.env.EXPO_PUBLIC_SIGNAL_READ_KEY;

type ApiJson = any;

// Settle explicitly on cancellation, even if the native fetch/body reader never rejects.
// All current API consumers expect JSON; keep the deadline active through body parsing.
export function fetchSignalApi(path: string, options: RequestInit = {}) {
  if (!baseUrl) throw new Error('서버 주소가 설정되지 않았습니다.');
  const controller = new AbortController();
  let requestOptions = { ...options, signal: controller.signal };
  // Local development needs no auth: preserve the original plain fetch options.
  if (readKey && baseUrl.startsWith('https://')) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${readKey}`);
    requestOptions = { ...requestOptions, headers };
  }
  return new Promise<{ok:boolean;status:number;json:()=>Promise<ApiJson>}>((resolve,reject)=>{
    let settled=false;
    const finish=(error?:Error,result?:{ok:boolean;status:number;json:()=>Promise<ApiJson>})=>{
      if(settled) return;
      settled=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);
      if(error) reject(error);else resolve(result!);
    };
    const abort=()=>{
      const error=new Error('서버 응답 대기 시간이 초과됐거나 요청이 취소됐습니다.');error.name='AbortError';
      finish(error);controller.abort();
    };
    const timer=setTimeout(abort,35000);
    options.signal?.addEventListener('abort',abort);
    if(options.signal?.aborted){abort();return;}
    void (async()=>{
      try {
        const response=await fetch(`${baseUrl}${path}`,requestOptions);
        const data=await response.json();
        finish(undefined,{ok:response.ok,status:response.status,json:async()=>data});
      } catch(error) {finish(error instanceof Error?error:new Error('서버 응답을 읽지 못했습니다.'));}
    })();
  });
}
