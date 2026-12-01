import { NativeModule, requireNativeModule } from 'expo';

type BoardSshEvents = {
  onUploadProgress: (event: { id: string; sent: number; total: number }) => void;
};

declare class BoardSshModule extends NativeModule<BoardSshEvents> {
  connect(host: string, port: number, username: string, password: string): Promise<{ id: string; fingerprint: string }>;
  /** Remote exit status and combined stdout/stderr on both platforms. */
  exec(id: string, command: string, timeoutSeconds: number): Promise<{ code: number; output: string }>;
  upload(id: string, localUri: string, remotePath: string): Promise<void>;
  writePrivateFile(id: string, remotePath: string, text: string): Promise<void>;
  disconnect(id: string): void;
}

export default requireNativeModule<BoardSshModule>('BoardSsh');
