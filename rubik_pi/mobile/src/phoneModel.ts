import { Asset } from 'expo-asset';
import { createUploadTask, FileSystemSessionType, FileSystemUploadType } from 'expo-file-system/legacy';
import modelPart1 from '../assets/field-models/photo-human-test-20261125-part1.bin';
import modelPart2 from '../assets/field-models/photo-human-test-20261125-part2.bin';
import { preparePhoneModel, type BoardConnection, type PhoneModelStatus } from './fieldCapture';

// Must match BUNDLE_ID and PARTS in Rubik_Pi_3/src/field_capture/phone_models.py.
export const phoneModelBundle = 'sidewalk_cascade_photo_human_test_20261125';
const modelParts = [
  { part: 1, size: 67108864, module: modelPart1 },
  { part: 2, size: 7050268, module: modelPart2 },
];
export const modelBytes = modelParts.reduce((sum, item) => sum + item.size, 0);

/** Shows a model version or bundle id by the update date it carries, e.g. "2026. 11. 25."; other names pass through. */
export function modelDateText(version: string) {
  const match = /(20\d{2})(\d{2})(\d{2})/.exec(version);
  return match ? `${match[1]}. ${Number(match[2])}. ${Number(match[3])}.` : version;
}

export const modelErrors: Record<string, string> = {
  model_upload_interrupted: '모델 파일 전송이 끊겼습니다. 같은 네트워크에서 다시 시도해 주세요.',
  phone_model_busy: '보드에서 이미 모델을 전송하거나 준비 중입니다.',
  capture_in_progress: '촬영을 중지한 뒤 모델을 설치해 주세요.',
  model_storage_full: '보드의 저장 공간이 부족합니다.',
  model_write_failed: '보드에 파일을 저장하지 못했습니다. 보드 저장소와 서비스 로그를 확인해 주세요.',
  model_part_hash_mismatch: '전송한 모델의 파일 검증에 실패했습니다. 다시 시도해 주세요.',
  model_prepare_failed: '보드에서 모델을 실행할 수 없습니다. QNN 설정과 서비스 로그를 확인해 주세요.',
  phone_model_version_mismatch: '보드와 앱에 설정된 모델 버전이 다릅니다.',
  unauthorized: '보드 연결 키를 확인해 주세요.',
};

export async function transferPhoneModel(
  connection: BoardConnection, status: PhoneModelStatus, signal: AbortSignal, onProgress: (bytes: number) => void,
) {
  if (status.bundle_id !== phoneModelBundle) throw new Error(modelErrors.phone_model_version_mismatch);
  const received = new Set(status.received);
  let completed = modelParts.filter(item => received.has(item.part)).reduce((sum, item) => sum + item.size, 0);
  onProgress(completed);
  for (const item of modelParts) {
    if (signal.aborted) return;
    if (received.has(item.part)) continue;
    const asset = await Asset.fromModule(item.module).downloadAsync();
    if (signal.aborted) return;
    if (!asset.localUri) throw new Error('앱에 포함된 모델 파일을 열 수 없습니다.');
    const offset = completed;
    const upload = createUploadTask(`${connection.url}/v1/phone-model/${phoneModelBundle}/part${item.part}`, asset.localUri, {
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/octet-stream' },
      httpMethod: 'POST',
      uploadType: FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystemSessionType.FOREGROUND,
    }, progress => onProgress(offset + Math.min(item.size, progress.totalBytesSent)));
    const cancel = () => { void upload.cancelAsync().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, 910_000);
    try {
      const result = await upload.uploadAsync().catch(() => null);
      if (signal.aborted) return;
      if (!result) throw new Error(modelErrors.model_upload_interrupted);
      if (result.status !== 200) {
        let code: string | undefined;
        try { code = JSON.parse(result.body).error; } catch {}
        throw new Error((code && modelErrors[code]) || '보드에서 모델 파일을 받지 못했습니다.');
      }
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
    }
    completed += item.size;
    onProgress(completed);
  }
  if (!signal.aborted) await preparePhoneModel(connection, phoneModelBundle);
}
