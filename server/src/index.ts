// 服务端入口：http + Socket.IO；prod 时托管 client/dist；启动时自动加载全部角色。
import { existsSync, readFileSync, statSync, type Stats } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Server } from 'socket.io';
import { listRoles, type RoleRegistry } from '@gdys/shared';
import { loadAllRoles } from '@gdys/shared/roles/loader.node';
import { RoomManager } from './roomManager';
import { BpRoomManager } from './bpRoomManager';
import { JsonFileScoreStore } from './scoreStore';
import { registerHandlers } from './socketHandlers';
import { SupabaseAnalyticsStore } from './supabaseStore';
import { JsonFileBpMatchStore } from './bpMatch';
import { createPlayerStore } from './playerStore';
import { AuthManager } from './authManager';
import { ShopGachaService } from './shopGachaService';
import { AdminService } from './adminService';

const here = fileURLToPath(new URL('.', import.meta.url));

/** 轻量读取项目根目录与 server/.env（不覆盖外部已注入的环境变量） */
function loadEnvFiles(): void {
  const candidates = [join(here, '..', '..', '.env'), join(here, '..', '.env')];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
    } catch {
      /* 忽略 .env 读取异常 */
    }
  }
}

loadEnvFiles();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const distDir = join(here, '..', '..', 'client', 'dist');
const publicAvatarsDir = join(here, '..', '..', 'client', 'public', 'avatars');

/** 列出本机局域网 IPv4 地址（常用物理网卡优先，便于直接发给同局域网朋友连接） */
function getLanAddresses(): { name: string; address: string }[] {
  const nets = networkInterfaces();
  const list: { name: string; address: string; score: number }[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const info of addrs ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      // 给常见局域网物理网卡排前面，虚拟网卡（vEthernet/VMware/WSL 等）放后面
      const lower = name.toLowerCase();
      const isVirtual = /vethernet|vmware|virtualbox|vbox|wsl|hyper-v|docker|loopback|tailscale|clash|mihomo|tun|utun/.test(lower);
      const isPrivateLan = info.address.startsWith('192.168.') || info.address.startsWith('10.');
      const score = (isVirtual ? 0 : 10) + (isPrivateLan ? 5 : 0);
      list.push({ name, address: info.address, score });
    }
  }
  return list.sort((a, b) => b.score - a.score).map(({ name, address }) => ({ name, address }));
}

await loadAllRoles();
const roles: RoleRegistry = new Map(listRoles().map((r) => [r.id, r]));
const scoreStore = new JsonFileScoreStore(join(here, '..', 'data', 'scores.json'));
const bpStore = new JsonFileBpMatchStore(join(here, '..', 'data', 'bp-matches.json'));
const playerStore = createPlayerStore(join(here, '..', 'data', 'players.json'));
const authManager = new AuthManager({ store: playerStore });
const shopGachaService = new ShopGachaService({ store: playerStore });
const adminService = new AdminService(playerStore, authManager);
const analyticsStore = new SupabaseAnalyticsStore();
const rooms = new RoomManager({ roles, scoreStore, analyticsStore, bpStore });
const bpRooms = new BpRoomManager((payload) => rooms.saveBpMatch(payload));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.xml']);

function isWithinDir(filePath: string, dirPath: string): boolean {
  const base = normalize(dirPath);
  const prefix = base.endsWith(sep) ? base : base + sep;
  return filePath === base || filePath.startsWith(prefix);
}

/** prod：托管 client/dist（SPA 回退 index.html）；启用 Gzip、ETag 协商与分层缓存 */
function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  try {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    const isAvatar = urlPath.startsWith('/avatars/');
    let file: string;
    let stat: Stats;
    if (isAvatar) {
      const rel = urlPath.slice('/avatars/'.length);
      const liveFile = normalize(join(publicAvatarsDir, rel));
      if (!isWithinDir(liveFile, publicAvatarsDir)) {
        res.writeHead(403).end();
        return;
      }
      if (existsSync(liveFile) && (stat = statSync(liveFile)).isFile()) {
        file = liveFile;
      } else {
        const distFile = normalize(join(distDir, urlPath));
        if (!isWithinDir(distFile, distDir) || !existsSync(distFile) || !(stat = statSync(distFile)).isFile()) {
          res.writeHead(404).end();
          return;
        }
        file = distFile;
      }
    } else {
      file = normalize(join(distDir, urlPath === '/' ? 'index.html' : urlPath));
      if (!isWithinDir(file, distDir)) {
        res.writeHead(403).end();
        return;
      }
      if (!existsSync(file) || !(stat = statSync(file)).isFile()) {
        // 带扩展名的资源缺失 → 404（避免把 index.html 当 js/css 吐回去）；无扩展名才按 SPA 路由回退
        if (extname(urlPath)) {
          res.writeHead(404).end();
          return;
        }
        file = join(distDir, 'index.html');
        stat = statSync(file);
      }
    }

    const ext = extname(file).toLowerCase();
    const isHtml = ext === '.html';
    const isHashedAsset = !isAvatar && (urlPath.startsWith('/assets/') || ext === '.js' || ext === '.css');
    // 缓存策略：
    // - HTML：no-cache 配合 ETag 协商，发版即时生效且未变更走 304
    // - /avatars/*：24 小时缓存
    // - 打包带哈希 JS/CSS：1 年强缓存 immutable
    const cacheControl = isHtml
      ? 'no-cache'
      : isAvatar
        ? 'public, max-age=86400'
        : isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=86400';

    const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
    const ifNoneMatch = req.headers['if-none-match'];
    const baseHeaders: Record<string, string> = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': cacheControl,
      ETag: etag,
      Vary: 'Accept-Encoding',
    };

    if (ifNoneMatch === etag) {
      res.writeHead(304, baseHeaders).end();
      return;
    }

    if (req.method === 'HEAD') {
      res.writeHead(200, baseHeaders).end();
      return;
    }

    const raw = readFileSync(file);
    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
    const canGzip = COMPRESSIBLE_EXTS.has(ext) && raw.length >= 1024 && /\bgzip\b/i.test(acceptEncoding);

    if (canGzip) {
      const gz = gzipSync(raw, { level: 6 });
      res.writeHead(200, {
        ...baseHeaders,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gz.length),
      });
      res.end(gz);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': String(raw.length),
    });
    res.end(raw);
  } catch {
    res.writeHead(500).end();
  }
}

const httpServer = createServer((req, res) => {
  if (existsSync(distDir)) serveStatic(req, res);
  else {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('干瞪眼服务器运行中（请先执行 npm run build 构建前端，或访问开发模式 Vite 端口）');
  }
});

const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingTimeout: 20000,
  pingInterval: 10000,
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: true,
  },
});
registerHandlers(io, rooms, bpRooms, authManager, shopGachaService, adminService);

httpServer.listen(PORT, HOST, () => {
  const lans = getLanAddresses();
  console.log('');
  console.log('==================================================');
  console.log(`  干瞪眼服务器已启动（已加载 ${roles.size} 个角色）`);
  console.log(`  监听地址:   http://${HOST}:${PORT}`);
  console.log(`  本机访问:   http://localhost:${PORT}`);
  if (lans.length > 0) {
    for (const { name, address } of lans) {
      console.log(`  外网/内网:  http://${address}:${PORT}  (${name})`);
    }
  } else {
    console.log('  外网/内网:  未检测到非回环 IPv4 地址');
  }
  console.log('==================================================');
  console.log('');
});
