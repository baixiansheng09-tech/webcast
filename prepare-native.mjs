/* 把静态原型复制到 Capacitor 的 webDir（www/），供 cap sync 打包进原生工程。
   只复制前端资源，server.mjs / package.json 等不进入 App 包。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'www');
const ITEMS = ['index.html', 'css', 'js', 'assets'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function copy(src, dst) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    fs.readdirSync(src).forEach(function (name) { copy(path.join(src, name), path.join(dst, name)); });
  } else fs.copyFileSync(src, dst);
}

ITEMS.forEach(function (name) {
  const src = path.join(ROOT, name);
  if (fs.existsSync(src)) copy(src, path.join(OUT, name));
});

console.log('[webcast] www/ 已生成，可执行 cap sync');
