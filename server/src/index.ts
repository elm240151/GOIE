// 服务端入口：http + Socket.IO；prod 时托管 client/dist；启动时自动加载全部角色。
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { listRoles, type RoleRegistry } from '@gdys/shared';
import { loadAllRoles } from '@gdys/shared/roles/loader.node';
import { RoomManager } from './roomManager';
import { JsonFileScoreStore } from './scoreStore';
import { registerHandlers } from './socketHandlers';
import { SupabaseAnalyticsStore } from './supabaseStore';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const here = fileURLToPath(new URL('.', import.meta.url));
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
const analyticsStore = new SupabaseAnalyticsStore();
const rooms = new RoomManager({ roles, scoreStore, analyticsStore });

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

/** prod：托管 client/dist（SPA 回退 index.html）；/avatars/* 优先实时读取 client/public/avatars 且不缓存 */
function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  try {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    const isAvatar = urlPath.startsWith('/avatars/');
    let file: string;
    if (isAvatar) {
      const rel = urlPath.slice('/avatars/'.length);
      const liveFile = normalize(join(publicAvatarsDir, rel));
      if (!liveFile.startsWith(publicAvatarsDir)) {
        res.writeHead(403).end();
        return;
      }
      if (existsSync(liveFile) && statSync(liveFile).isFile()) {
        file = liveFile;
      } else {
        const distFile = normalize(join(distDir, urlPath));
        if (!distFile.startsWith(distDir) || !existsSync(distFile) || !statSync(distFile).isFile()) {
          res.writeHead(404).end();
          return;
        }
        file = distFile;
      }
    } else {
      file = normalize(join(distDir, urlPath === '/' ? 'index.html' : urlPath));
      if (!file.startsWith(distDir)) {
        res.writeHead(403).end();
        return;
      }
      if (!existsSync(file) || !statSync(file).isFile()) {
        // 带扩展名的资源缺失 → 404（避免把 index.html 当 js/css 吐回去）；无扩展名才按 SPA 路由回退
        if (extname(urlPath)) {
          res.writeHead(404).end();
          return;
        }
        file = join(distDir, 'index.html');
      }
    }
    // 缓存策略：index.html 与 /avatars/* 永远现取（换头像直接刷新浏览器即生效，无需重启/重建）；
    // 带 hash 的构建产物可长缓存。
    const noCache = file.endsWith('.html') || isAvatar;
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': noCache ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    res.end(readFileSync(file));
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
});
registerHandlers(io, rooms);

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
