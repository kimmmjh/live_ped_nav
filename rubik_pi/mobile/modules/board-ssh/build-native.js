const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { delimiter, dirname, join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');

const version = '1.26.11';
const archives = {
  'darwin-x64': ['darwin-amd64.tar.gz', '394baae971332f2bc783d6e2004ae57101479bd3b06ed8209a3fe3570d4ce498'],
  'darwin-arm64': ['darwin-arm64.tar.gz', 'e3a42e67a7a8acf450ebada2b074c7ca863000ca514907b7185b45e8f5cdff57'],
  'linux-x64': ['linux-amd64.tar.gz', '9849f4e04ee35303714e34fbc3ac8ab44ea3e448a95aa182f91e3b9b79c710ec'],
  'linux-arm64': ['linux-arm64.tar.gz', '6c2f29b458b5add0835f18b776f69c8881a6d88428f1484a6da55755e620757e'],
  'win32-x64': ['windows-amd64.zip', '71ae086f0137e665f855a811cc119152b6a783e0bbc1b906e709f46d80141eb0'],
  'win32-arm64': ['windows-arm64.zip', 'a4c7e96d431ad186392a25e00db525839c6ee3840e80385e3c187e41e4f1f8d2'],
};
const engine = join(__dirname, 'engine');
const cache = resolve(__dirname, '../../.expo/board-ssh');
const suffix = process.platform === 'win32' ? '.exe' : '';

function run(program, args, options) {
  const result = spawnSync(program, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} ${args[0]} failed (${result.status ?? result.signal})`);
}

async function getGo() {
  if (process.env.BOARD_SSH_GO) return resolve(process.env.BOARD_SSH_GO);
  const archive = archives[`${process.platform}-${process.arch}`];
  if (!archive) throw new Error('Set BOARD_SSH_GO to a Go 1.26+ executable on this build host.');
  const [platformFile, expected] = archive;
  const destination = join(cache, `go${version}`);
  const go = join(destination, 'go', 'bin', `go${suffix}`);
  const marker = join(destination, '.verified');
  if (await readFile(marker, 'utf8').catch(() => '') === expected) return go;

  await mkdir(destination, { recursive: true });
  const fileName = `go${version}.${platformFile}`;
  const file = join(destination, fileName);
  const response = await fetch(`https://go.dev/dl/${fileName}`);
  if (!response.ok || !response.body) throw new Error(`Go SDK download failed (HTTP ${response.status})`);
  await pipeline(response.body, createWriteStream(file));
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  if (hash.digest('hex') !== expected) throw new Error('Go SDK SHA-256 verification failed');
  run('tar', ['-xf', file, '-C', destination]);
  await writeFile(marker, expected);
  await rm(file);
  return go;
}

async function buildNative(platform) {
  const output = join(__dirname, platform, 'generated');
  const inputFiles = [__filename, ...['boardssh.go', 'go.mod', 'go.sum'].map((file) => join(engine, file))];
  const hash = createHash('sha256');
  for (const file of inputFiles) hash.update(await readFile(file));
  const digest = hash.digest('hex');
  const marker = join(output, '.source');
  if (await readFile(marker, 'utf8').catch(() => '') === digest) return;

  const go = await getGo();
  const tools = join(cache, 'bin');
  await mkdir(tools, { recursive: true });
  const env = { ...process.env, GOBIN: tools, PATH: [tools, dirname(go), process.env.PATH].join(delimiter) };
  const options = { cwd: engine, env };
  run(go, ['install', 'golang.org/x/mobile/cmd/gobind'], options);

  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const bind = ['tool', 'gomobile', 'bind', '-trimpath'];
  if (platform === 'android') {
    const aar = join(output, 'boardssh.aar');
    run(go, [...bind, '-ldflags=-s -w -extldflags=-Wl,-z,max-page-size=16384', '-target=android', '-androidapi=24',
      '-javapkg=expo.modules.boardssh.nativebridge', '-o', aar, '.'], options);
    const jar = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin', `jar${suffix}`) : `jar${suffix}`;
    run(jar, ['xf', aar, 'classes.jar', 'jni'], { cwd: output, env });
    await rm(aar);
  } else {
    run(go, [...bind, '-ldflags=-s -w', '-target=ios', '-iosversion=16.4',
      '-o', join(output, 'Boardssh.xcframework'), '.'], options);
  }
  await writeFile(marker, digest);
}

module.exports = buildNative;

if (require.main === module) {
  const platform = process.argv[2];
  if (platform !== 'android' && platform !== 'ios') {
    throw new Error('Usage: node modules/board-ssh/build-native.js android|ios');
  }
  buildNative(platform).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
