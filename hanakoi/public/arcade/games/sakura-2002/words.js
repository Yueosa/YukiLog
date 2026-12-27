/**
 * 《夜樱 2002》分级纯字母词库引擎：
 * - `geek`（极客终端）：Rust / Linux / 网络协议 / 架构与内核 230+ 词；
 * - `starlight`（星夜词库）：夜空 / 樱花 / 幻想星流 230+ 词；
 * - 全词库 100% 纯小写 `[a-z]`、严格去重、覆盖 26 个首字母，支持零撞首字母智能抽词。
 */

function uniqueClean(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const w = String(raw || '').trim().toLowerCase();
    if (!/^[a-z]{3,14}$/.test(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return Object.freeze(out);
}

const GEEK_SHORT = uniqueClean([
  'git', 'vim', 'ssh', 'awk', 'sed', 'cat', 'zsh', 'nix', 'tcp', 'udp',
  'dns', 'api', 'sql', 'cpu', 'ram', 'tty', 'tar', 'gcc', 'rpc', 'tls',
  'jwt', 'dom', 'css', 'svg', 'zig', 'jit', 'eof', 'pid', 'uid', 'gid',
  'env', 'cli', 'tui', 'gui', 'sdk', 'ide', 'orm', 'cdn', 'waf', 'vpn',
  'nat', 'arp', 'mtu', 'rtt', 'qos', 'uri', 'url', 'hex', 'bin', 'bit',
  'asm', 'elf', 'abi', 'ast', 'cfg', 'wasm', 'rust', 'arch', 'curl',
  'grep', 'tmux', 'sudo', 'pipe', 'fork', 'heap', 'lock', 'byte', 'node',
  'http', 'json', 'yaml', 'toml', 'hash', 'salt', 'hmac', 'cors', 'csrf',
  'smtp', 'imap', 'cron', 'init', 'kern', 'proc', 'slab', 'page', 'mmap',
  'sync', 'drop', 'impl', 'enum', 'move', 'send', 'loop', 'self', 'type',
  'qemu', 'quic', 'xorg', 'yarn', 'zlib', 'zstd', 'unix', 'uuid', 'void',
  'vlan', 'kill', 'kube', 'join', 'jump', 'flag', 'port', 'host', 'ping',
  'diff', 'pull', 'push', 'blob', 'tree', 'head', 'bash', 'fish', 'make',
  'lint', 'mock', 'stub', 'hook', 'edge', 'mesh', 'raft', 'etcd', 'grpc',
  'llvm', 'miri', 'clip', 'zero', 'zone', 'utf', 'axum', 'helm', 'udev', 'user',
]);

const GEEK_MEDIUM = uniqueClean([
  'cargo', 'tokio', 'nginx', 'linux', 'docker', 'kernel', 'socket',
  'thread', 'mutex', 'atomic', 'cipher', 'digest', 'vector', 'matrix', 'stream',
  'buffer', 'parser', 'tokens', 'shadow', 'canvas', 'shader', 'pacman', 'makepkg',
  'systemd', 'journal', 'wayland', 'neovim', 'ripgrep', 'seaorm', 'postgres', 'migrate',
  'webhook', 'reverse', 'timeout', 'payload', 'sandbox', 'compile', 'generic', 'closure',
  'lifetime', 'trait', 'borrow', 'channel', 'futures', 'runtime', 'symlink', 'crontab',
  'iptables', 'firewall', 'query', 'queue', 'quorum', 'xargs', 'xxhash', 'yield',
  'unicode', 'ubuntu', 'upstream', 'virtual', 'version', 'valgrind', 'kotlin', 'kqueue',
  'gateway', 'proxy', 'router', 'packet', 'subnet', 'beacon', 'broker', 'worker',
  'cluster', 'replica', 'sharding', 'caching', 'latency', 'metrics', 'tracing', 'logging',
  'profile', 'monitor', 'circuit', 'backoff', 'retries', 'publish', 'consume', 'session',
  'cookie', 'header', 'bearer', 'oauth', 'pubkey', 'keygen', 'signet', 'verify',
  'encode', 'decode', 'deflate', 'brotli', 'gzipped', 'archive', 'tarball', 'package',
  'library', 'module', 'exports', 'imports', 'promise', 'awaiter', 'polling', 'reactor',
  'epoll', 'uring', 'syscall', 'futex', 'spinlock', 'deadlock', 'starve', 'malloc',
  'dealloc', 'pointer', 'fatptr', 'slice', 'string', 'option', 'result', 'pattern',
  'matches', 'iterate', 'collect', 'flatten', 'filters', 'mapping', 'folding', 'reducer',
  'codegen', 'linker', 'debugger', 'symbols', 'stack', 'frames', 'unwind', 'panics',
  'branch', 'commit', 'rebase', 'cherry', 'bisect', 'reflog', 'stash', 'remote',
  'podman', 'compose', 'network', 'volumes', 'ingress', 'ansible', 'rollback',
  'openssl', 'caddy', 'redis', 'sqlite', 'duckdb',
  'graphql', 'restapi', 'openapi', 'swagger', 'postman', 'httpbin',
]);

const GEEK_LONG = uniqueClean([
  'postgresql', 'kubernetes', 'typescript', 'javascript', 'webassembly', 'framebuffer',
  'wireguard', 'tailscale', 'clickhouse',
  'backpressure', 'middleware', 'serialization', 'concurrency', 'cryptography',
  'authentication', 'architecture', 'optimization', 'microkernel', 'hypervisor',
  'bootloader', 'orchestrator', 'deterministic', 'polymorphism', 'asynchronous',
  'observability', 'idempotency', 'transaction', 'deserializer', 'multithreaded',
  'benchmarking', 'virtualization', 'containerize', 'loadbalancer', 'ratelimiter',
  'microservice', 'eventdriven', 'distributed', 'replication', 'consistency',
  'availability', 'faulttolerant', 'cryptographic', 'zeroallocation', 'memorysafety',
  'typeinference', 'monomorphize', 'metaprogram', 'compilation', 'interpreter',
  'garbagecollect', 'threadpool', 'workstealing', 'nonblocking', 'multiplexer',
  'certificate', 'handshaking', 'compression', 'decompression', 'deduplicate',
  'fingerprinting', 'sandboxing', 'permissions', 'capabilities', 'configuration',
  'provisioning', 'orchestration', 'autoscaling', 'healthcheck', 'circuitbreak',
  'bluegreen', 'canarydeploy', 'websocket', 'telemetry', 'instrumented',
  'flamegraph', 'profilers', 'disassembler', 'crosscompile', 'reproducible',
]);

const STARLIGHT_SHORT = uniqueClean([
  'luna', 'star', 'mist', 'glow', 'dawn', 'dusk', 'wind', 'moon', 'echo', 'haze',
  'aura', 'beam', 'calm', 'dew', 'eden', 'fade', 'fawn', 'fern', 'flux',
  'gale', 'gaze', 'gild', 'glen', 'halo', 'hush', 'iris', 'isle', 'jade', 'jazz',
  'june', 'keen', 'kelp', 'kind', 'kite', 'kith', 'lace', 'lake', 'lark', 'leaf',
  'lily', 'loom', 'lore', 'lull', 'lush', 'lyre', 'morn', 'mote', 'muse', 'myth',
  'neon', 'nova', 'nook', 'oath', 'ode', 'opal', 'orbs', 'pale', 'peak', 'pear',
  'pine', 'plum', 'poem', 'pond', 'pure', 'quip', 'rain', 'rays', 'reed', 'rift',
  'rime', 'ring', 'rise', 'rose', 'ruby', 'rune', 'rush', 'sage', 'sail', 'sash',
  'sea', 'seed', 'serf', 'silk', 'sky', 'snow', 'soar', 'soft', 'song', 'soul',
  'spun', 'swan', 'sway', 'tale', 'teal', 'tide', 'tint', 'tone', 'twig', 'vale',
  'vane', 'vast', 'veil', 'vein', 'vibe', 'vine', 'void', 'wail', 'wake', 'wand',
  'wane', 'warm', 'wave', 'weep', 'west', 'whim', 'wisp', 'wren', 'xeno', 'yawn',
  'yore', 'yule', 'zeal', 'zero', 'zest', 'zing', 'zone', 'ursa', 'upon',
]);

const STARLIGHT_MEDIUM = uniqueClean([
  'amber', 'blush', 'bloom', 'petal', 'orbit', 'comet', 'spark', 'prism', 'velvet', 'aurora',
  'zenith', 'nebula', 'sakura', 'mirage', 'solace', 'shimmer', 'whisper', 'phantom',
  'crystal', 'luminous', 'nocturne', 'solstice', 'astral', 'breeze', 'canopy', 'cascade',
  'cerulean', 'chalice', 'charm', 'cherry', 'chime', 'cinder', 'cirrus', 'cobalt',
  'cosmos', 'cradle', 'crescent', 'crimson', 'cygnus', 'dancer', 'daydream', 'delight',
  'dewdrop', 'diamond', 'drifter', 'dreamer', 'eclipse', 'elegance', 'elixir', 'ember',
  'emerald', 'enchant', 'enigma', 'equinox', 'essence', 'ethereal', 'evening', 'fabled',
  'feather', 'firefly', 'flurry', 'flutter', 'foliage', 'forever', 'frosty', 'galaxy',
  'garden', 'garland', 'gentle', 'glacier', 'gleaming', 'glimmer', 'glisten', 'gossamer',
  'graceful', 'halcyon', 'harmony', 'haven', 'heavenly', 'horizon', 'hyacinth', 'icicle',
  'illusion', 'indigo', 'infinite', 'ivory', 'jasmine', 'jewel', 'journey', 'jubilant',
  'karma', 'kindle', 'kismet', 'kingdom', 'lantern', 'lavender', 'legend', 'lilac',
  'lotus', 'lucid', 'lullaby', 'luster', 'lyric', 'magenta', 'meadow',
  'melody', 'memory', 'meteor', 'midnight', 'milkyway', 'misty', 'monarch', 'moonbeam',
  'morning', 'mosaic', 'mystic', 'nectar', 'nirvana', 'nimbus', 'oceanic', 'odyssey',
  'opaline', 'orchard', 'orion', 'paradox', 'pastel', 'pavilion', 'pebble', 'pensive',
  'phoenix', 'polar', 'prelude', 'promise', 'pulsar', 'quasar', 'quartz', 'quell',
  'quiet', 'quill', 'quiver', 'radiant', 'rainbow', 'rapture', 'reverie', 'rhapsody',
  'ripple', 'river', 'saffron', 'sapphire', 'scarlet', 'serene', 'shadow', 'silken',
  'silver', 'skylark', 'slumber', 'snowfall', 'sonata', 'sonnet', 'sparkle', 'spectra',
  'spiral', 'spirit', 'splendor', 'stardust', 'starry', 'stellar', 'summer',
  'sunrise', 'sunset', 'sylvan', 'tempest', 'tender', 'thistle', 'tranquil', 'twilight',
  'serenade', 'sunbeam', 'galaxies', 'overture', 'phantasm', 'radiance', 'sonorous',
  'starlit', 'yuletide',
  'umbra', 'unity', 'uplift', 'uranus', 'utopia', 'valor', 'vapor', 'vernal',
  'vesper', 'violet', 'voyage', 'wander', 'willow', 'winter', 'wisteria', 'wistful',
  'wonder', 'xenia', 'xenon', 'yearn', 'yonder', 'zephyr', 'zircon', 'zodiac',
]);

const STARLIGHT_LONG = uniqueClean([
  'celestial', 'starlight', 'ephemeral', 'labyrinth', 'moonlight',
  'lingering', 'stillness',
  'constellation', 'iridescent', 'wanderlust', 'fluorescent', 'crystalline', 'astronomy',
  'luminescent', 'shimmering', 'glistening', 'whispering', 'moonflower', 'nightingale',
  'daydreaming', 'kaleidoscope', 'bioluminesce', 'everlasting', 'transcendent', 'enchantment',
  'bewitching', 'incandescent', 'phosphorescent', 'quicksilver', 'starcluster',
  'blossoming', 'windchimes', 'cherrytree', 'dreamscape', 'etherwind', 'fairytale',
  'firelights', 'frostbloom', 'glasswing', 'glittering', 'goldenhour',
  'heartbeats', 'hibernation', 'horizonless', 'hypernova', 'illuminate', 'imagination',
  'immortality', 'interstellar', 'labyrinthine', 'lanternlight', 'lightyears', 'lilacmist',
  'luminosity', 'magnificent', 'melancholy', 'miraculous', 'moonshadow', 'morningstar',
  'nebulosity', 'nightbloom', 'northstar', 'opalescent', 'paradisiac',
  'periwinkle', 'petalfall', 'photosphere', 'planetary', 'poetically',
  'prismatic', 'reminiscence', 'resplendent', 'reverberate', 'rosewater',
  'sakurawind', 'sanctuary', 'scintillate', 'serendipity', 'silhouette', 'silvermoon',
  'snowcrystal', 'soliloquy', 'soulmates', 'sparkling', 'spellbound',
  'starflower', 'stargazer', 'starshower', 'starweaver', 'stillwater',
  'stratosphere', 'sunshower', 'supernova', 'symphonic', 'translucent', 'ultraviolet',
  'undulating', 'unfolding', 'vermilion', 'watercolor', 'wildflower', 'wintertide',
  'wonderland',
]);

export const WORD_BANKS = Object.freeze({
  geek: Object.freeze({
    short: GEEK_SHORT,
    medium: GEEK_MEDIUM,
    long: GEEK_LONG,
  }),
  starlight: Object.freeze({
    short: STARLIGHT_SHORT,
    medium: STARLIGHT_MEDIUM,
    long: STARLIGHT_LONG,
  }),
});

export function normalizeVariant2002(raw) {
  return raw === 'starlight' ? 'starlight' : 'geek';
}

/**
 * 智能抽取词条：
 * - 支持指定 `requiredFirstLetter`（用于准备页按任意键即刻开火！）；
 * - 强力避让场上已存在的首字母 `excludedFirstLetters` 与近期刚出现过的词 `recentWords`；
 * - 若首选分级无合适词，平滑向相邻分级回退，杜绝首字母撞车与死锁。
 */
export function pickWord2002(
  variant,
  tier = 'short',
  excludedFirstLetters = new Set(),
  recentWords = new Set(),
  requiredFirstLetter = '',
) {
  const bank = WORD_BANKS[normalizeVariant2002(variant)] || WORD_BANKS.geek;
  const fallbackOrder =
    tier === 'short'
      ? [bank.short, bank.medium, bank.long]
      : tier === 'long'
        ? [bank.long, bank.medium, bank.short]
        : [bank.medium, bank.short, bank.long];

  const req = requiredFirstLetter ? String(requiredFirstLetter).toLowerCase() : '';
  if (req && /^[a-z]$/.test(req)) {
    for (const pool of fallbackOrder) {
      const fresh = pool.filter((w) => w[0] === req && !recentWords.has(w));
      if (fresh.length) return fresh[Math.floor(Math.random() * fresh.length)];
      const anyReq = pool.filter((w) => w[0] === req);
      if (anyReq.length) return anyReq[Math.floor(Math.random() * anyReq.length)];
    }
  }

  // Pass 1: exact tier, unique first letter, not recent
  for (const pool of fallbackOrder) {
    const strict = pool.filter((w) => !excludedFirstLetters.has(w[0]) && !recentWords.has(w));
    if (strict.length) {
      return strict[Math.floor(Math.random() * strict.length)];
    }
  }

  // Pass 2: unique first letter (allow recent)
  for (const pool of fallbackOrder) {
    const uniqueFirst = pool.filter((w) => !excludedFirstLetters.has(w[0]));
    if (uniqueFirst.length) {
      return uniqueFirst[Math.floor(Math.random() * uniqueFirst.length)];
    }
  }

  // Pass 3: any word not recent in preferred tier
  const primary = fallbackOrder[0];
  const notRecent = primary.filter((w) => !recentWords.has(w));
  const finalPool = notRecent.length ? notRecent : primary;
  return finalPool[Math.floor(Math.random() * finalPool.length)];
}
