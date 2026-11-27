import { NativeModule, requireNativeModule } from 'expo';

type BoardSshEvents = {
  onUploadProgress: (event: { id: string; sent: number; total: number }) => void;
};

declare class BoardSshModule extends NativeModule<BoardSshEvents> {
  connect(host: string, port: number, username: string, password: string): Promise<{ id: string; fingerprint: string }>;
  /** Exit code on Android; always -1 on iOS, so callers read an exit marker from the output instead. */
  exec(id: string, command: string, timeoutSeconds: number): Promise<{ code: number; output: string }>;
  upload(id: string, localUri: string, remotePath: string): Promise<void>;
  writePrivateFile(id: string, remotePath: string, text: string): Promise<void>;
  disconnect(id: string): void;
}

export default requireNativeModule<BoardSshModule>('BoardSsh');
