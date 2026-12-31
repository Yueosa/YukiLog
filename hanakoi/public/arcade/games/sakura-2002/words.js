/**
 * 《夜樱 2002》分级中英双模词库引擎：
 * - `geek`（极客终端）：Rust / Linux / 网络协议 / 架构与内核英文词；
 * - `starlight`（星夜词库）：夜空 / 樱花 / 幻想星流英文词；
 * - `poetry`（古风诗意）：诗词意象 / 成语典故 / 经典名句，逐字精确拼音映射；
 * - `cyber`（赛博日常）：开发热词 / 赛博科技 / 轻松日常短句，逐字精确拼音映射；
 * - 严格去重、广覆首字母、零 lü/nü 歧义，支持中英双模防撞首字母智能抽词。
 */

export const VALID_VARIANTS_2002 = Object.freeze(['geek', 'starlight', 'poetry', 'cyber']);

export function isChineseVariant2002(variant) {
  return variant === 'poetry' || variant === 'cyber';
}

export function normalizeVariant2002(raw) {
  return VALID_VARIANTS_2002.includes(raw) ? raw : 'geek';
}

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

function buildChineseBank(shortPairs, mediumPairs, longPairs) {
  const seenText = new Set();
  const seenWord = new Set();

  function cleanTier(pairs) {
    const out = [];
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const text = String(pair[0] || '').trim();
      const chars = [...text];
      const syllables = String(pair[1] || '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      if (!chars.length || chars.length !== syllables.length) continue;
      if (!chars.every((c) => /^[\u4e00-\u9fff]$/.test(c))) continue;
      if (!syllables.every((s) => /^[a-z]+$/.test(s))) continue;

      const word = syllables.join('');
      if (seenText.has(text) || seenWord.has(word)) continue;
      seenText.add(text);
      seenWord.add(word);

      const charEnds = [];
      let cursor = 0;
      for (const s of syllables) {
        cursor += s.length;
        charEnds.push(cursor);
      }

      out.push(
        Object.freeze({
          word,
          displayText: text,
          isChinese: true,
          syllables: Object.freeze(syllables),
          charEnds: Object.freeze(charEnds),
        }),
      );
    }
    return Object.freeze(out);
  }

  return Object.freeze({
    short: cleanTier(shortPairs),
    medium: cleanTier(mediumPairs),
    long: cleanTier(longPairs),
  });
}

function toEntry(item) {
  if (item && typeof item === 'object') return item;
  const word = String(item || '');
  return Object.freeze({
    word,
    displayText: word,
    isChinese: false,
    syllables: null,
    charEnds: null,
  });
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

const POETRY_BANK = buildChineseBank(
  [
    // short: 2 字古风意象（全 23 个拼音首字母广覆）
    ['暗香', 'an xiang'], ['傲雪', 'ao xue'], ['安澜', 'an lan'], ['哀鸿', 'ai hong'],
    ['白露', 'bai lu'], ['碧落', 'bi luo'], ['冰轮', 'bing lun'], ['白云', 'bai yun'],
    ['薄雾', 'bo wu'], ['苍穹', 'cang qiong'], ['残阳', 'can yang'], ['初雪', 'chu xue'],
    ['翠微', 'cui wei'], ['春山', 'chun shan'], ['沧海', 'cang hai'], ['长亭', 'chang ting'],
    ['禅心', 'chan xin'], ['断桥', 'duan qiao'], ['东风', 'dong feng'], ['黛瓦', 'dai wa'],
    ['丹青', 'dan qing'], ['灯火', 'deng huo'], ['峨眉', 'e mei'], ['鹅毛', 'e mao'],
    ['恩泽', 'en ze'], ['飞花', 'fei hua'], ['浮云', 'fu yun'], ['枫林', 'feng lin'],
    ['风铃', 'feng ling'], ['芳菲', 'fang fei'], ['扶桑', 'fu sang'], ['孤舟', 'gu zhou'],
    ['桂影', 'gui ying'], ['古道', 'gu dao'], ['归鸿', 'gui hong'], ['孤烟', 'gu yan'],
    ['寒梅', 'han mei'], ['红叶', 'hong ye'], ['画舫', 'hua fang'], ['花溪', 'hua xi'],
    ['海棠', 'hai tang'], ['红尘', 'hong chen'], ['惊鸿', 'jing hong'], ['剑气', 'jian qi'],
    ['江月', 'jiang yue'], ['锦瑟', 'jin se'], ['金风', 'jin feng'], ['镜湖', 'jing hu'],
    ['空山', 'kong shan'], ['客舟', 'ke zhou'], ['枯藤', 'ku teng'], ['昆仑', 'kun lun'],
    ['落樱', 'luo ying'], ['流萤', 'liu ying'], ['落霞', 'luo xia'], ['兰舟', 'lan zhou'],
    ['梨花', 'li hua'], ['琉璃', 'liu li'], ['凌波', 'ling bo'], ['明月', 'ming yue'],
    ['暮雪', 'mu xue'], ['墨韵', 'mo yun'], ['梅影', 'mei ying'], ['梦蝶', 'meng die'],
    ['南山', 'nan shan'], ['凝露', 'ning lu'], ['暖玉', 'nuan yu'], ['南柯', 'nan ke'],
    ['藕花', 'ou hua'], ['鸥影', 'ou ying'], ['蓬莱', 'peng lai'], ['飘雪', 'piao xue'],
    ['琵琶', 'pi pa'], ['平沙', 'ping sha'], ['清风', 'qing feng'], ['青岚', 'qing lan'],
    ['秋水', 'qiu shui'], ['琴音', 'qin yin'], ['青衫', 'qing shan'], ['琼楼', 'qiong lou'],
    ['如梦', 'ru meng'], ['若水', 'ruo shui'], ['融雪', 'rong xue'], ['素雪', 'su xue'],
    ['疏影', 'shu ying'], ['山岚', 'shan lan'], ['霜华', 'shuang hua'], ['松涛', 'song tao'],
    ['水墨', 'shui mo'], ['桃花', 'tao hua'], ['天涯', 'tian ya'], ['听雨', 'ting yu'],
    ['亭台', 'ting tai'], ['踏雪', 'ta xue'], ['晚霞', 'wan xia'], ['微澜', 'wei lan'],
    ['梧桐', 'wu tong'], ['望月', 'wang yue'], ['晚风', 'wan feng'], ['星河', 'xing he'],
    ['细雨', 'xi yu'], ['杏花', 'xing hua'], ['晓风', 'xiao feng'], ['星辰', 'xing chen'],
    ['新茶', 'xin cha'], ['玉笛', 'yu di'], ['夜樱', 'ye ying'], ['烟雨', 'yan yu'],
    ['幽兰', 'you lan'], ['云海', 'yun hai'], ['银河', 'yin he'], ['月华', 'yue hua'],
    ['竹影', 'zhu ying'], ['紫藤', 'zi teng'], ['纸鸢', 'zhi yuan'], ['醉月', 'zui yue'],
    ['簪花', 'zan hua'],
  ],
  [
    // medium: 3–4 字成语与诗意词组
    ['暗香浮动', 'an xiang fu dong'], ['安然无恙', 'an ran wu yang'], ['傲骨凌霜', 'ao gu ling shuang'],
    ['白驹过隙', 'bai ju guo xi'], ['碧海青天', 'bi hai qing tian'], ['冰清玉洁', 'bing qing yu jie'],
    ['百花齐放', 'bai hua qi fang'], ['步月登云', 'bu yue deng yun'], ['春风十里', 'chun feng shi li'],
    ['沧海桑田', 'cang hai sang tian'], ['春华秋实', 'chun hua qiu shi'], ['残月如钩', 'can yue ru gou'],
    ['翠竹清风', 'cui zhu qing feng'], ['长风破浪', 'chang feng po lang'], ['灯火阑珊', 'deng huo lan shan'],
    ['洞庭秋月', 'dong ting qiu yue'], ['淡墨轻岚', 'dan mo qing lan'], ['丹枫迎秋', 'dan feng ying qiu'],
    ['峨眉月色', 'e mei yue se'], ['鹅毛大雪', 'e mao da xue'], ['浮生若梦', 'fu sheng ruo meng'],
    ['繁花似锦', 'fan hua si jin'], ['风花雪月', 'feng hua xue yue'], ['飞花逐月', 'fei hua zhu yue'],
    ['风轻云淡', 'feng qing yun dan'], ['高山流水', 'gao shan liu shui'], ['桂子飘香', 'gui zi piao xiang'],
    ['古道西风', 'gu dao xi feng'], ['孤帆远影', 'gu fan yuan ying'], ['海阔天空', 'hai kuo tian kong'],
    ['花好月圆', 'hua hao yue yuan'], ['红袖添香', 'hong xiu tian xiang'], ['皓月千里', 'hao yue qian li'],
    ['寒潭映月', 'han tan ying yue'], ['镜花水月', 'jing hua shui yue'], ['惊涛骇浪', 'jing tao hai lang'],
    ['剑胆琴心', 'jian dan qin xin'], ['江山如画', 'jiang shan ru hua'], ['金风玉露', 'jin feng yu lu'],
    ['空谷幽兰', 'kong gu you lan'], ['空山新雨', 'kong shan xin yu'], ['开卷有益', 'kai juan you yi'],
    ['落霞孤鹜', 'luo xia gu wu'], ['流水落花', 'liu shui luo hua'], ['落樱缤纷', 'luo ying bin fen'],
    ['兰亭集序', 'lan ting ji xu'], ['柳暗花明', 'liu an hua ming'], ['流光溢彩', 'liu guang yi cai'],
    ['明月清风', 'ming yue qing feng'], ['暮雪千山', 'mu xue qian shan'], ['梦笔生花', 'meng bi sheng hua'],
    ['梅兰竹菊', 'mei lan zhu ju'], ['南柯一梦', 'nan ke yi meng'], ['鸟语花香', 'niao yu hua xiang'],
    ['藕花深处', 'ou hua shen chu'], ['翩若惊鸿', 'pian ruo jing hong'], ['平沙落雁', 'ping sha luo yan'],
    ['蓬莱仙境', 'peng lai xian jing'], ['青衫烟雨', 'qing shan yan yu'], ['清风徐来', 'qing feng xu lai'],
    ['秋水伊人', 'qiu shui yi ren'], ['曲水流觞', 'qu shui liu shang'], ['琴瑟和鸣', 'qin se he ming'],
    ['千山暮雪', 'qian shan mu xue'], ['人间清欢', 'ren jian qing huan'], ['如沐春风', 'ru mu chun feng'],
    ['日暮苍山', 'ri mu cang shan'], ['水墨丹青', 'shui mo dan qing'], ['松风明月', 'song feng ming yue'],
    ['山河锦绣', 'shan he jin xiu'], ['疏影横斜', 'shu ying heng xie'], ['岁月静好', 'sui yue jing hao'],
    ['桃李春风', 'tao li chun feng'], ['天涯海角', 'tian ya hai jiao'], ['踏雪寻梅', 'ta xue xun mei'],
    ['听雨眠舟', 'ting yu mian zhou'], ['万里无云', 'wan li wu yun'], ['宛若游龙', 'wan ruo you long'],
    ['晚风轻拂', 'wan feng qing fu'], ['梧桐细雨', 'wu tong xi yu'], ['星河长明', 'xing he chang ming'],
    ['行云流水', 'xing yun liu shui'], ['雪中送炭', 'xue zhong song tan'], ['心旷神怡', 'xin kuang shen yi'],
    ['月下独酌', 'yue xia du zhuo'], ['云卷云舒', 'yun juan yun shu'], ['烟雨江南', 'yan yu jiang nan'],
    ['一叶知秋', 'yi ye zhi qiu'], ['玉树临风', 'yu shu lin feng'], ['夜樱飞雪', 'ye ying fei xue'],
    ['竹影摇风', 'zhu ying yao feng'], ['醉卧沙场', 'zui wo sha chang'], ['紫气东来', 'zi qi dong lai'],
    ['折柳赠别', 'zhe liu zeng bie'],
  ],
  [
    // long: 5–7 字经典诗词名句
    ['满船清梦压星河', 'man chuan qing meng ya xing he'],
    ['人间有味是清欢', 'ren jian you wei shi qing huan'],
    ['醉后不知天在水', 'zui hou bu zhi tian zai shui'],
    ['山中何事松花落', 'shan zhong he shi song hua luo'],
    ['星垂平野阔', 'xing chui ping ye kuo'],
    ['明月松间照', 'ming yue song jian zhao'],
    ['清泉石上流', 'qing quan shi shang liu'],
    ['长风破浪会有时', 'chang feng po lang hui you shi'],
    ['直挂云帆济沧海', 'zhi gua yun fan ji cang hai'],
    ['海内存知己', 'hai nei cun zhi ji'],
    ['天涯若比邻', 'tian ya ruo bi lin'],
    ['春风得意马蹄疾', 'chun feng de yi ma ti ji'],
    ['大漠孤烟直', 'da mo gu yan zhi'],
    ['长河落日圆', 'chang he luo ri yuan'],
    ['千里共婵娟', 'qian li gong chan juan'],
    ['但愿人长久', 'dan yuan ren chang jiu'],
    ['空山新雨后', 'kong shan xin yu hou'],
    ['天气晚来秋', 'tian qi wan lai qiu'],
    ['小荷才露尖尖角', 'xiao he cai lu jian jian jiao'],
    ['春眠不觉晓', 'chun mian bu jue xiao'],
    ['处处闻啼鸟', 'chu chu wen ti niao'],
    ['夜来风雨声', 'ye lai feng yu sheng'],
    ['花落知多少', 'hua luo zhi duo shao'],
    ['白日依山尽', 'bai ri yi shan jin'],
    ['黄河入海流', 'huang he ru hai liu'],
    ['欲穷千里目', 'yu qiong qian li mu'],
    ['更上一层楼', 'geng shang yi ceng lou'],
    ['人闲桂花落', 'ren xian gui hua luo'],
    ['夜静春山空', 'ye jing chun shan kong'],
    ['月出惊山鸟', 'yue chu jing shan niao'],
    ['举头望明月', 'ju tou wang ming yue'],
    ['低头思故乡', 'di tou si gu xiang'],
    ['孤舟蓑笠翁', 'gu zhou suo li weng'],
    ['独钓寒江雪', 'du diao han jiang xue'],
    ['竹杖芒鞋轻胜马', 'zhu zhang mang xie qing sheng ma'],
    ['一蓑烟雨任平生', 'yi suo yan yu ren ping sheng'],
    ['青山一道同云雨', 'qing shan yi dao tong yun yu'],
    ['明月何曾是两乡', 'ming yue he ceng shi liang xiang'],
    ['采菊东篱下', 'cai ju dong li xia'],
    ['悠然见南山', 'you ran jian nan shan'],
    ['落花人独立', 'luo hua ren du li'],
    ['微雨燕双飞', 'wei yu yan shuang fei'],
    ['海上生明月', 'hai shang sheng ming yue'],
    ['天涯共此时', 'tian ya gong ci shi'],
    ['晚来天欲雪', 'wan lai tian yu xue'],
    ['能饮一杯无', 'neng yin yi bei wu'],
    ['飞流直下三千尺', 'fei liu zhi xia san qian chi'],
    ['疑是银河落九天', 'yi shi yin he luo jiu tian'],
  ],
);

const CYBER_BANK = buildChineseBank(
  [
    // short: 2 字现代科技与轻松日常热词（全 23 个拼音首字母广覆）
    ['熬夜', 'ao ye'], ['安利', 'an li'], ['暗黑', 'an hei'], ['按键', 'an jian'],
    ['暴击', 'bao ji'], ['摆烂', 'bai lan'], ['崩溃', 'beng kui'], ['编码', 'bian ma'],
    ['备份', 'bei fen'], ['重构', 'chong gou'], ['重启', 'chong qi'],
    ['超频', 'chao pin'], ['测试', 'ce shi'], ['插件', 'cha jian'], ['存档', 'cun dang'],
    ['打卡', 'da ka'], ['弹幕', 'dan mu'], ['代码', 'dai ma'], ['带宽', 'dai kuan'],
    ['登录', 'deng lu'], ['耳机', 'er ji'], ['二刷', 'er shua'],
    ['恶搞', 'e gao'], ['发呆', 'fa dai'], ['防抖', 'fang dou'], ['封装', 'feng zhuang'],
    ['翻车', 'fan che'], ['挂机', 'gua ji'], ['高刷', 'gao shua'],
    ['高光', 'gao guang'], ['光纤', 'guang xian'], ['构建', 'gou jian'], ['缓存', 'huan cun'],
    ['回滚', 'hui gun'], ['黑客', 'hei ke'], ['互关', 'hu guan'],
    ['脚本', 'jiao ben'], ['接口', 'jie kou'], ['加密', 'jia mi'], ['架构', 'jia gou'],
    ['键盘', 'jian pan'], ['加班', 'jia ban'], ['咖啡', 'ka fei'], ['开黑', 'kai hei'],
    ['开源', 'kai yuan'], ['扩容', 'kuo rong'], ['卡顿', 'ka dun'],
    ['量子', 'liang zi'], ['连击', 'lian ji'], ['离线', 'li xian'], ['蓝屏', 'lan ping'],
    ['路由', 'lu you'], ['灵感', 'ling gan'], ['摸鱼', 'mo yu'], ['漫游', 'man you'],
    ['模板', 'mo ban'], ['秒杀', 'miao sha'], ['满血', 'man xue'],
    ['奶茶', 'nai cha'], ['内核', 'nei he'], ['内卷', 'nei juan'], ['内存', 'nei cun'],
    ['脑洞', 'nao dong'], ['欧皇', 'ou huang'], ['偶发', 'ou fa'], ['评测', 'ping ce'],
    ['排障', 'pai zhang'], ['配置', 'pei zhi'], ['跑路', 'pao lu'],
    ['前端', 'qian duan'], ['全栈', 'quan zhan'], ['切片', 'qie pian'], ['驱动', 'qu dong'],
    ['热更', 're geng'], ['日志', 'ri zhi'], ['容器', 'rong qi'],
    ['入坑', 'ru keng'], ['赛博', 'sai bo'], ['上分', 'shang fen'], ['松弛', 'song chi'],
    ['算法', 'suan fa'], ['算力', 'suan li'], ['沙盒', 'sha he'], ['闪退', 'shan tui'],
    ['通宵', 'tong xiao'], ['同步', 'tong bu'], ['躺平', 'tang ping'], ['提交', 'ti jiao'],
    ['推流', 'tui liu'], ['外卖', 'wai mai'], ['网关', 'wang guan'],
    ['微调', 'wei tiao'], ['无损', 'wu sun'], ['芯片', 'xin pian'],
    ['协议', 'xie yi'], ['像素', 'xiang su'], ['显卡', 'xian ka'], ['线程', 'xian cheng'],
    ['星际', 'xing ji'], ['续航', 'xu hang'], ['异步', 'yi bu'], ['延迟', 'yan chi'],
    ['源码', 'yuan ma'], ['云端', 'yun duan'], ['夜宵', 'ye xiao'], ['硬核', 'ying he'],
    ['早八', 'zao ba'], ['终端', 'zhong duan'], ['帧数', 'zhen shu'], ['主机', 'zhu ji'],
    ['注释', 'zhu shi'], ['自研', 'zi yan'],
  ],
  [
    // medium: 3–4 字赛博科技与轻松日常短语
    ['暗夜模式', 'an ye mo shi'], ['安全沙盒', 'an quan sha he'], ['熬夜冠军', 'ao ye guan jun'],
    ['并行计算', 'bing xing ji suan'], ['版本回滚', 'ban ben hui gun'], ['边界条件', 'bian jie tiao jian'],
    ['边缘节点', 'bian yuan jie dian'], ['白嫖快乐', 'bai piao kuai le'], ['超频运行', 'chao pin yun xing'],
    ['沉浸体验', 'chen jin ti yan'], ['持续集成', 'chi xu ji cheng'], ['磁盘阵列', 'ci pan zhen lie'],
    ['吃瓜群众', 'chi gua qun zhong'], ['代码重构', 'dai ma chong gou'], ['带薪摸鱼', 'dai xin mo yu'],
    ['电子宠物', 'dian zi chong wu'], ['底层原理', 'di ceng yuan li'], ['动态规划', 'dong tai gui hua'],
    ['断点调试', 'duan dian tiao shi'], ['二次开发', 'er ci kai fa'], ['耳机降噪', 'er ji jiang zao'],
    ['防线守护', 'fang xian shou hu'], ['分布架构', 'fen bu jia gou'], ['反手点赞', 'fan shou dian zan'],
    ['高能预警', 'gao neng yu jing'], ['光速编译', 'guang su bian yi'],
    ['固件升级', 'gu jian sheng ji'], ['高效摸鱼', 'gao xiao mo yu'], ['高刷屏幕', 'gao shua ping mu'],
    ['火力全开', 'huo li quan kai'], ['灰度发布', 'hui du fa bu'], ['毫秒响应', 'hao miao xiang ying'],
    ['核心模块', 'he xin mo kuai'], ['精神状态', 'jing shen zhuang tai'],
    ['架构演进', 'jia gou yan jin'], ['极限拉扯', 'ji xian la che'], ['极客精神', 'ji ke jing shen'],
    ['机械键盘', 'ji xie jian pan'], ['静态类型', 'jing tai lei xing'], ['咖啡续命', 'ka fei xu ming'],
    ['开源社区', 'kai yuan she qu'], ['跨端同步', 'kua duan tong bu'], ['快乐源泉', 'kuai le yuan quan'],
    ['快速迭代', 'kuai su die dai'], ['灵魂出窍', 'ling hun chu qiao'], ['量子纠缠', 'liang zi jiu chan'],
    ['零延迟', 'ling yan chi'], ['离线可用', 'li xian ke yong'], ['流式渲染', 'liu shi xuan ran'],
    ['路由转发', 'lu you zhuan fa'], ['盲打大神', 'mang da da shen'], ['满血复活', 'man xue fu huo'],
    ['秒开页面', 'miao kai ye mian'], ['模型推理', 'mo xing tui li'], ['敏捷开发', 'min jie kai fa'],
    ['内存安全', 'nei cun an quan'], ['奶茶去冰', 'nai cha qu bing'], ['脑洞大开', 'nao dong da kai'],
    ['逆向工程', 'ni xiang gong cheng'], ['欧气满满', 'ou qi man man'], ['偶然发现', 'ou ran fa xian'],
    ['配置拉满', 'pei zhi la man'], ['屏幕护眼', 'ping mu hu yan'], ['平滑过渡', 'ping hua guo du'],
    ['全栈开发', 'quan zhan kai fa'], ['全屏沉浸', 'quan ping chen jin'], ['情绪价值', 'qing xu jia zhi'],
    ['奇思妙想', 'qi si miao xiang'], ['热插拔', 're cha ba'], ['人工智能', 'ren gong zhi neng'],
    ['人间清醒', 'ren jian qing xing'], ['赛博朋克', 'sai bo peng ke'], ['丝滑流畅', 'si hua liu chang'],
    ['数据驱动', 'shu ju qu dong'], ['神仙操作', 'shen xian cao zuo'], ['松弛生活', 'song chi sheng huo'],
    ['深度思考', 'shen du si kao'], ['甜品显卡', 'tian pin xian ka'],
    ['提神醒脑', 'ti shen xing nao'], ['弹性扩容', 'tan xing kuo rong'], ['无缝衔接', 'wu feng xian jie'],
    ['网络冲浪', 'wang luo chong lang'], ['完美通关', 'wan mei tong guan'], ['微服务', 'wei fu wu'],
    ['像素艺术', 'xiang su yi shu'], ['星际漫游', 'xing ji man you'],
    ['系统内核', 'xi tong nei he'], ['心流状态', 'xin liu zhuang tai'], ['效能拉满', 'xiao neng la man'],
    ['夜间模式', 'ye jian mo shi'], ['原生组件', 'yuan sheng zu jian'], ['云端漫步', 'yun duan man bu'],
    ['异步协程', 'yi bu xie cheng'], ['硬核折腾', 'ying he zhe teng'], ['终端美学', 'zhong duan mei xue'],
    ['自动部署', 'zi dong bu shu'], ['状态同步', 'zhuang tai tong bu'], ['真香警告', 'zhen xiang jing gao'],
    ['早起失败', 'zao qi shi bai'], ['自我迭代', 'zi wo die dai'],
  ],
  [
    // long: 5–7 字爽快长句
    ['面向工资编程', 'mian xiang gong zi bian cheng'],
    ['今晚绝不熬夜', 'jin wan jue bu ao ye'],
    ['一次编译通过', 'yi ci bian yi tong guo'],
    ['别改能跑的代码', 'bie gai neng pao de dai ma'],
    ['星海与代码同在', 'xing hai yu dai ma tong zai'],
    ['咖啡因驱动开发', 'ka fei yin qu dong kai fa'],
    ['优雅永不过时', 'you ya yong bu guo shi'],
    ['重启能解千愁', 'chong qi neng jie qian chou'],
    ['今晚早点睡觉', 'jin wan zao dian shui jiao'],
    ['全栈不写烂代码', 'quan zhan bu xie lan dai ma'],
    ['先写测试再上线', 'xian xie ce shi zai shang xian'],
    ['明天一定不拖延', 'ming tian yi ding bu tuo yan'],
    ['赛博夜空不打烊', 'sai bo ye kong bu da yang'],
    ['键盘敲出火星子', 'jian pan qiao chu huo xing zi'],
    ['我的电脑没问题', 'wo de dian nao mei wen ti'],
    ['本地运行很正常', 'ben di yun xing hen zheng chang'],
    ['需求刚刚又改了', 'xu qiu gang gang you gai le'],
    ['记得随手做备份', 'ji de sui shou zuo bei fen'],
    ['纯原生零依赖', 'chun yuan sheng ling yi lai'],
    ['代码干净无警告', 'dai ma gan jing wu jing gao'],
    ['喝完这杯再干活', 'he wan zhe bei zai gan huo'],
    ['下班准时跑路', 'xia ban zhun shi pao lu'],
    ['手速快过光速', 'shou su kuai guo guang su'],
    ['周末只想躺平', 'zhou mo zhi xiang tang ping'],
    ['架构清晰心情好', 'jia gou qing xi xin qing hao'],
    ['写完这页就收工', 'xie wan zhe ye jiu shou gong'],
    ['连击不断火力猛', 'lian ji bu duan huo li meng'],
    ['全屏沉浸式打字', 'quan ping chen jin shi da zi'],
    ['像素宇宙永不眠', 'xiang su yu zhou yong bu mian'],
    ['今天也要很松弛', 'jin tian ye yao hen song chi'],
    ['星光陪伴敲代码', 'xing guang pei ban qiao dai ma'],
    ['稳住心态别手抖', 'wen zhu xin tai bie shou dou'],
    ['喝口奶茶压压惊', 'he kou nai cha ya ya jing'],
    ['开源改变世界', 'kai yuan gai bian shi jie'],
    ['性能压榨到极致', 'xing neng ya zha dao ji zhi'],
    ['丝滑手感停不下', 'si hua shou gan ting bu xia'],
    ['数据安全记心间', 'shu ju an quan ji xin jian'],
    ['文档记得同步改', 'wen dang ji de tong bu gai'],
    ['算法题一遍过', 'suan fa ti yi bian guo'],
    ['夜航电玩厅开业', 'ye hang dian wan ting kai ye'],
    ['满能清空全场', 'man neng qing kong quan chang'],
    ['极客浪漫永存', 'ji ke lang man yong cun'],
    ['拒绝无意义内卷', 'ju jue wu yi yi nei juan'],
    ['万物皆可模块化', 'wan wu jie ke mo kuai hua'],
    ['灵感在深夜降临', 'ling gan zai shen ye jiang lin'],
  ],
);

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
  poetry: POETRY_BANK,
  cyber: CYBER_BANK,
});

function entryWord(item) {
  return typeof item === 'string' ? item : item.word;
}

function entryKey(item) {
  return typeof item === 'string' ? item : item.displayText;
}

function isRecent(item, recentWords) {
  return recentWords.has(entryKey(item)) || recentWords.has(entryWord(item));
}

/**
 * 智能抽取词条对象（统一中英结构）：
 * - 返回 `{ word, displayText, isChinese, syllables, charEnds }`；
 * - 支持指定 `requiredFirstLetter`（英文/拼音首字母即刻开火）或 `requiredFirstChar`（中文首字即刻开火）；
 * - 强力避让场上已存在的首字母 `excludedFirstLetters` 与近期刚出现过的词 `recentWords`。
 */
export function pickEntry2002(
  variant,
  tier = 'short',
  excludedFirstLetters = new Set(),
  recentWords = new Set(),
  requiredFirstLetter = '',
  requiredFirstChar = '',
) {
  const bank = WORD_BANKS[normalizeVariant2002(variant)] || WORD_BANKS.geek;
  const fallbackOrder =
    tier === 'short'
      ? [bank.short, bank.medium, bank.long]
      : tier === 'long'
        ? [bank.long, bank.medium, bank.short]
        : [bank.medium, bank.short, bank.long];

  const reqChar = requiredFirstChar ? String(requiredFirstChar).trim() : '';
  if (reqChar && /^[\u4e00-\u9fff]$/.test(reqChar)) {
    for (const pool of fallbackOrder) {
      const fresh = pool.filter((item) => entryKey(item)[0] === reqChar && !isRecent(item, recentWords));
      if (fresh.length) return toEntry(fresh[Math.floor(Math.random() * fresh.length)]);
      const anyChar = pool.filter((item) => entryKey(item)[0] === reqChar);
      if (anyChar.length) return toEntry(anyChar[Math.floor(Math.random() * anyChar.length)]);
    }
  }

  const req = requiredFirstLetter ? String(requiredFirstLetter).toLowerCase() : '';
  if (req && /^[a-z]$/.test(req)) {
    for (const pool of fallbackOrder) {
      const fresh = pool.filter((item) => entryWord(item)[0] === req && !isRecent(item, recentWords));
      if (fresh.length) return toEntry(fresh[Math.floor(Math.random() * fresh.length)]);
      const anyReq = pool.filter((item) => entryWord(item)[0] === req);
      if (anyReq.length) return toEntry(anyReq[Math.floor(Math.random() * anyReq.length)]);
    }
  }

  // Pass 1: exact tier, unique first letter, not recent
  for (const pool of fallbackOrder) {
    const strict = pool.filter(
      (item) => !excludedFirstLetters.has(entryWord(item)[0]) && !isRecent(item, recentWords),
    );
    if (strict.length) {
      return toEntry(strict[Math.floor(Math.random() * strict.length)]);
    }
  }

  // Pass 2: unique first letter (allow recent)
  for (const pool of fallbackOrder) {
    const uniqueFirst = pool.filter((item) => !excludedFirstLetters.has(entryWord(item)[0]));
    if (uniqueFirst.length) {
      return toEntry(uniqueFirst[Math.floor(Math.random() * uniqueFirst.length)]);
    }
  }

  // Pass 3: any word not recent in preferred tier
  const primary = fallbackOrder[0];
  const notRecent = primary.filter((item) => !isRecent(item, recentWords));
  const finalPool = notRecent.length ? notRecent : primary;
  return toEntry(finalPool[Math.floor(Math.random() * finalPool.length)]);
}

/** 向后兼容纯字符串抽词接口（返回小写字母/拼音串）。 */
export function pickWord2002(
  variant,
  tier = 'short',
  excludedFirstLetters = new Set(),
  recentWords = new Set(),
  requiredFirstLetter = '',
) {
  return pickEntry2002(variant, tier, excludedFirstLetters, recentWords, requiredFirstLetter).word;
}
