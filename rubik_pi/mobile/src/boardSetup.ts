import { Asset } from 'expo-asset';
import BoardSsh from '../modules/board-ssh';
import setupBundle from '../assets/board-setup/rubik-field-setup.bin';
import { setupBundleBytes, setupBundleSha256 } from './boardSetupBundle';

// Installs the field-capture service on a board that only has Ubuntu, Tailscale and internet access:
// SSH login with the board's account, upload of the bundled installer, and install.sh run as root.

export type SetupStep = 'connect' | 'upload' | 'check' | 'install' | 'done';
export type SetupProgress = {
  step: SetupStep;
  uploadedBytes: number;
  log: string[];
  qualcomm?: QualcommStatus;
};
export type SetupResult = { url: string; token: string; boardId: string; warnings: string[] };
export type SetupRequest = { host: string; username: string; password: string; boardId: string };

// Matches QNN_PACKAGES in rubik_pi/board_setup/install.sh.
const qualcommPackages = ['qairt-libs', 'qairt-dsp-binaries', 'qcom-fastrpc1'] as const;
export type QualcommStatus = {
  packages: { name: typeof qualcommPackages[number]; version: string | null }[];
  htp: boolean;
  cdsp: boolean;
};

export const setupSizeMB = Math.round(setupBundleBytes / 1e6);
const EXIT = '__RUBIK_EXIT:';
const DONE = /__RUBIK_DONE:(\d+)/;
const ARCHIVE = 'rubik-field-setup.tar.gz';
const FOLDER = 'rubik-field-setup';
const PASSWORD_FILE = '.rubik-setup-pw';
const ASKPASS = '.rubik-setup-askpass';
const LOG = 'rubik-setup.log';
const POLL_MS = 2000;
const INSTALL_LIMIT_MS = 40 * 60 * 1000;

export class SetupError extends Error {
  constructor(message: string, readonly log: string[] = []) { super(message); }
}

export function validateSetupRequest({ host, username, password, boardId }: SetupRequest) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host.trim());
  const octets = match?.slice(1).map(Number);
  if (!octets || octets.some(part => part > 255)) return '보드의 Tailscale 또는 사설 IPv4 주소를 입력해 주세요.';
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(username.trim())) return '보드의 Ubuntu 계정 이름을 확인해 주세요.';
  if (!password) return '보드 계정의 비밀번호를 입력해 주세요.';
  if (boardId.trim() && !/^[A-Za-z0-9._-]{1,64}$/.test(boardId.trim())) return '보드 이름은 영문·숫자·._- 64자 이내로 입력해 주세요.';
  return null;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Install output shown in the app never includes the connection key.
const visibleLines = (text: string) => text.split('\n').map(line => line.trimEnd())
  .filter(line => line && !line.startsWith('RUBIK_FIELD_SETUP_RESULT') && !line.startsWith(EXIT) && !DONE.test(line)
    && !/\b[0-9a-f]{64}\b/.test(line));

function friendly(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/auth/i.test(message)) return '계정 또는 비밀번호가 맞지 않습니다.';
  if (/timed? ?out|timeout|refused|unreachable|no route|connect/i.test(message)) {
    return `보드에 SSH로 접속하지 못했습니다. 휴대폰과 보드의 Tailscale 연결, 보드 주소를 확인해 주세요. (${message})`;
  }
  return message;
}

// iOS NMSSH returns the output without the remote exit status.
async function runSetupCommand(id: string, command: string, timeoutSeconds = 60) {
  const { output } = await BoardSsh.exec(id, `${command}\necho "${EXIT}$?"`, timeoutSeconds);
  const marker = output.lastIndexOf(EXIT);
  const code = marker < 0 ? -1 : Number.parseInt(output.slice(marker + EXIT.length), 10);
  return { code, output: marker < 0 ? output : output.slice(0, marker) };
}

async function readQualcommStatus(id: string): Promise<QualcommStatus> {
  const { code, output } = await runSetupCommand(id, [
    'command -v dpkg-query >/dev/null 2>&1 || exit 1',
    `for package in ${qualcommPackages.join(' ')}; do`,
    '  version=missing',
    '  if [ "$(dpkg-query -W -f=\'${db:Status-Status}\' "$package" 2>/dev/null)" = installed ]; then',
    '    version=$(dpkg-query -W -f=\'${Version}\' "$package")',
    '  fi',
    '  printf "RUBIK_QNN %s %s\\n" "$package" "$version"',
    'done',
    'if test -e /usr/lib/libQnnHtp.so; then echo "RUBIK_QNN htp yes"; else echo "RUBIK_QNN htp no"; fi',
    'if test -e /dev/fastrpc-cdsp; then echo "RUBIK_QNN cdsp yes"; else echo "RUBIK_QNN cdsp no"; fi',
  ].join('\n'), 15);
  const items = new Map(Array.from(output.matchAll(/^RUBIK_QNN ([a-z0-9-]+) ([0-9A-Za-z.+:~_-]+)\s*$/gm),
    match => [match[1], match[2]]));
  if (code !== 0 || !qualcommPackages.every(name => items.has(name))
    || !['yes', 'no'].includes(items.get('htp') ?? '') || !['yes', 'no'].includes(items.get('cdsp') ?? '')) {
    throw new SetupError('Qualcomm 패키지 상태를 읽지 못했습니다. 보드의 Ubuntu 및 SSH 연결을 확인해 주세요.');
  }
  return {
    packages: qualcommPackages.map(name => ({ name, version: items.get(name) === 'missing' ? null : items.get(name)! })),
    htp: items.get('htp') === 'yes',
    cdsp: items.get('cdsp') === 'yes',
  };
}

export async function checkBoardQualcomm({ host, username, password }: SetupRequest) {
  let id: string | undefined;
  try {
    id = (await BoardSsh.connect(host.trim(), 22, username.trim(), password)).id;
    return await readQualcommStatus(id);
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError(friendly(error));
  } finally {
    if (id) {
      try { BoardSsh.disconnect(id); } catch { /* already closed */ }
    }
  }
}

export async function installBoard(
  request: SetupRequest, signal: AbortSignal, onProgress: (progress: SetupProgress) => void,
): Promise<SetupResult> {
  const host = request.host.trim();
  const username = request.username.trim();
  const boardId = request.boardId.trim();
  let log: string[] = [];
  let uploadedBytes = 0;
  let step = 'connect' as SetupStep;
  let qualcomm: QualcommStatus | undefined;
  const report = (next: Partial<SetupProgress> = {}) => {
    step = next.step ?? step;
    uploadedBytes = next.uploadedBytes ?? uploadedBytes;
    log = next.log ?? log;
    qualcomm = next.qualcomm ?? qualcomm;
    onProgress({ step, uploadedBytes, log, qualcomm });
  };
  const stopIfCancelled = () => { if (signal.aborted) throw new SetupError('설치를 취소했어요. 보드에서 이미 시작된 설치는 끝까지 진행됩니다.', log); };

  report();
  let id: string;
  try {
    id = (await BoardSsh.connect(host, 22, username, request.password)).id;
  } catch (error) {
    throw new SetupError(friendly(error));
  }
  const reconnect = async () => {
    try { BoardSsh.disconnect(id); } catch { /* already closed */ }
    id = (await BoardSsh.connect(host, 22, username, request.password)).id;
  };
  const run = (command: string, timeoutSeconds = 60) => runSetupCommand(id, command, timeoutSeconds);
  const cleanupSecrets = () => run(`rm -f "$HOME/${PASSWORD_FILE}" "$HOME/${ASKPASS}"`).catch(() => undefined);

  try {
    const system = await run('uname -m; . /etc/os-release; echo "$PRETTY_NAME"; command -v sudo');
    if (!system.output.includes('aarch64')) throw new SetupError('RUBIK Pi(ARM64) Ubuntu가 아닌 것 같습니다.', visibleLines(system.output));
    if (!system.output.includes('/sudo')) throw new SetupError('보드에 sudo가 없습니다.', visibleLines(system.output));
    report({ qualcomm: await readQualcommStatus(id) });
    stopIfCancelled();

    // sudo reads the password from a private file through SUDO_ASKPASS, never from a command line.
    await BoardSsh.writePrivateFile(id, PASSWORD_FILE, `${request.password}\n`);
    const askpass = await run(`printf '#!/bin/sh\\ncat "$HOME/${PASSWORD_FILE}"\\n' > "$HOME/${ASKPASS}" && chmod 700 "$HOME/${ASKPASS}"`);
    if (askpass.code !== 0) throw new SetupError('보드에 임시 파일을 만들지 못했습니다.', visibleLines(askpass.output));
    const sudo = await run(`SUDO_ASKPASS="$HOME/${ASKPASS}" sudo -A -k true`, 30);
    if (sudo.code !== 0) throw new SetupError('이 계정은 sudo를 쓸 수 없거나 비밀번호가 다릅니다.', visibleLines(sudo.output));
    stopIfCancelled();

    report({ step: 'upload', uploadedBytes: 0 });
    const asset = await Asset.fromModule(setupBundle).downloadAsync();
    if (!asset.localUri) throw new SetupError('앱에 포함된 설치 파일을 열 수 없습니다.');
    const subscription = BoardSsh.addListener('onUploadProgress', event => {
      if (event.id === id) report({ uploadedBytes: event.sent });
    });
    try {
      await BoardSsh.upload(id, asset.localUri, ARCHIVE);
    } finally {
      subscription.remove();
    }
    report({ uploadedBytes: setupBundleBytes });
    stopIfCancelled();

    report({ step: 'check' });
    const unpack = await run([
      'cd "$HOME"',
      `echo "${setupBundleSha256}  ${ARCHIVE}" | sha256sum -c --quiet`,
      `rm -rf "${FOLDER}" && mkdir "${FOLDER}"`,
      `tar -xzf "${ARCHIVE}" -C "${FOLDER}" --strip-components=1`,
      `cd "${FOLDER}" && sha256sum -c --quiet SHA256SUMS`,
    ].join(' && '), 180);
    if (unpack.code !== 0) throw new SetupError('보드에 받은 설치 파일이 손상됐습니다. 다시 시도해 주세요.', visibleLines(unpack.output));
    stopIfCancelled();

    // Detached from the SSH session, so the install finishes even if the phone sleeps or disconnects.
    report({ step: 'install', log: [] });
    const args = `--app-result${boardId ? ` --board-id ${boardId}` : ''}`;
    const start = await run(`cd "$HOME/${FOLDER}" && rm -f "$HOME/${LOG}" && nohup setsid sh -c '`
      + `SUDO_ASKPASS="$HOME/${ASKPASS}" sudo -A ./install.sh ${args} > "$HOME/${LOG}" 2>&1; `
      + `echo "__RUBIK_DONE:$?" >> "$HOME/${LOG}"; rm -f "$HOME/${PASSWORD_FILE}" "$HOME/${ASKPASS}"`
      + `' > /dev/null 2>&1 < /dev/null &`);
    if (start.code !== 0) throw new SetupError('설치를 시작하지 못했습니다.', visibleLines(start.output));

    const deadline = Date.now() + INSTALL_LIMIT_MS;
    let finished: number | null = null;
    while (finished === null) {
      await sleep(POLL_MS);
      if (Date.now() > deadline) throw new SetupError('설치가 40분 안에 끝나지 않았습니다. 보드의 ~/rubik-setup.log를 확인해 주세요.', log);
      let tail;
      try {
        tail = await run(`tail -n 60 "$HOME/${LOG}" 2>/dev/null`, 30);
      } catch {
        await reconnect().catch(() => undefined);  // The phone may have slept; the board keeps installing.
        continue;
      }
      const done = DONE.exec(tail.output);
      report({ log: visibleLines(tail.output).slice(-40) });
      if (done) finished = Number(done[1]);
    }
    if (finished !== 0) {
      await cleanupSecrets();
      throw new SetupError(`설치 스크립트가 실패했습니다(종료 코드 ${finished}). 아래 기록을 확인해 주세요.`, log);
    }

    const result = await run(`grep '^RUBIK_FIELD_SETUP_RESULT ' "$HOME/${LOG}" | tail -n 1`);
    const fields = Object.fromEntries(result.output.trim().split(/\s+/).slice(1).map(pair => pair.split('=') as [string, string]));
    if (!fields.token || !fields.port) throw new SetupError('설치는 끝났지만 연결 키를 읽지 못했습니다.', log);
    const warnings = log.filter(line => line.includes('[주의]')).map(line => line.replace(/^\s*\[주의\]\s*/, ''));
    // The log holds the connection key; keep the unpacked folder so the installer can be re-run.
    await run(`rm -f "$HOME/${LOG}" "$HOME/${ARCHIVE}"`).catch(() => undefined);
    report({ step: 'done' });
    return { url: `http://${host}:${fields.port}`, token: fields.token, boardId: fields.board_id ?? boardId, warnings };
  } catch (error) {
    if (step !== 'install') await cleanupSecrets();
    if (error instanceof SetupError) throw error;
    throw new SetupError(friendly(error), log);
  } finally {
    try { BoardSsh.disconnect(id); } catch { /* already closed */ }
  }
}
