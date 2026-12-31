/**
 * 夜航电玩厅前端可插拔游戏注册表（Arcade Game Plugin Registry）。
 * - 元数据与格式化函数均来源于无环叶子模块 `./catalog.js`；
 * - 本模块仅负责绑定各游戏插件的按需懒加载入口 `loader: () => import('./games/...')`，
 *   任何 `games/*` 严禁反向导入本模块。
 */

import { ARCADE_GAMES as CATALOG_GAMES, formatArcadeNumber } from './catalog.js';

const GAME_LOADERS = Object.freeze({
  '2048': () => import('./games/sakura-2048.js'),
  '2099': () => import('./games/sakura-2099/sakura-2099.js'),
  '1999': () => import('./games/sakura-1999/sakura-1999.js'),
  '2002': () => import('./games/sakura-2002/sakura-2002.js'),
  '2067': () => import('./games/sakura-2067/sakura-2067.js'),
  '2077': () => import('./games/sakura-2077/sakura-2077.js'),
});

export { formatArcadeNumber };

export const ARCADE_GAMES = Object.freeze(
  CATALOG_GAMES.map((game) =>
    Object.freeze({
      ...game,
      loader: GAME_LOADERS[game.id],
    }),
  ),
);

export function findArcadeGame(id) {
  return ARCADE_GAMES.find((game) => game.id === id) || null;
}
