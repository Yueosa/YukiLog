/**
 * 公开站 SPA 路由表、按需懒加载器与来源文案注册（public/shell/routes.js）。
 * - 全部页面模块仅通过动态 import() 懒加载，严格保持 public/app.js 静态依赖闭包零页面/电玩/LianMarkup/管理端泄漏。
 */

import {
  registerRouteOriginResolver,
  setDefaultBackLabel,
} from '../../shared/core/nav-state.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';

export function registerPublicRouteOrigins() {
  registerRouteOriginResolver((path) => {
    const o = PUBLIC_COPY.navOrigins;
    if (path === '/') return o.home;
    if (path === '/articles') return o.articles;
    if (path.startsWith('/articles/')) return o.article;
    if (path === '/series') return o.series;
    if (path.startsWith('/series/')) return o.seriesDetail;
    if (path === '/dynamics' || path.startsWith('/dynamics/')) return o.dynamics;
    if (path === '/friends') return o.friends;
    if (path === '/search') return o.search;
    if (path === '/arcade') return o.arcade;
    return COMMON_COPY.nav.backPrev;
  });
  setDefaultBackLabel(PUBLIC_COPY.navOrigins.articles);
}

const ROUTE_LOADERS = Object.freeze({
  home: () => import('../pages/home.js'),
  articles: () => import('../pages/articles.js'),
  article: () => import('../pages/article-detail.js'),
  series: () => import('../pages/series.js'),
  'series-detail': () => import('../pages/series.js'),
  dynamics: () => import('../pages/dynamics.js'),
  friends: () => import('../pages/friends.js'),
  search: () => import('../pages/search.js'),
  arcade: () => import('../arcade/hub.js'),
  'not-found': () => import('../pages/not-found.js'),
});

const routeModulePromises = new Map();

export function ensureRouteLoaded(routeName) {
  const key = routeName === 'series-detail' ? 'series' : (ROUTE_LOADERS[routeName] ? routeName : 'home');
  if (!routeModulePromises.has(key)) {
    routeModulePromises.set(key, ROUTE_LOADERS[key]());
  }
  return routeModulePromises.get(key);
}

export function matchRoute(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { name: 'home' };
  if (path === '/articles') return { name: 'articles' };
  if (path.startsWith('/articles/')) return { name: 'article', slug: decodeURIComponent(path.slice('/articles/'.length)) };
  if (path === '/series') return { name: 'series' };
  if (path.startsWith('/series/')) return { name: 'series-detail', slug: decodeURIComponent(path.slice('/series/'.length)) };
  if (path === '/dynamics') return { name: 'dynamics', focus: '' };
  if (path.startsWith('/dynamics/')) {
    return { name: 'dynamics', focus: decodeURIComponent(path.slice('/dynamics/'.length)) };
  }
  if (path === '/friends') return { name: 'friends' };
  if (path === '/search') return { name: 'search' };
  if (path === '/arcade') return { name: 'arcade' };
  if (path === '/404') return { name: 'not-found', missingPath: '' };
  return { name: 'not-found', missingPath: path };
}

export function activeNavKey(route) {
  if (route.name === 'article') return 'articles';
  if (route.name === 'series-detail') return 'series';
  return route.name;
}

export function pageTagForRoute(route) {
  switch (route.name) {
    case 'home': return ['yukilog-page-home', null];
    case 'articles': return ['yukilog-page-articles', null];
    case 'article': return ['yukilog-page-article', route.slug];
    case 'series': return ['yukilog-page-series', null];
    case 'series-detail': return ['yukilog-page-series-detail', route.slug];
    case 'dynamics': return ['yukilog-page-dynamics', null];
    case 'friends': return ['yukilog-page-friends', null];
    case 'search': return ['yukilog-page-search', null];
    case 'arcade': return ['yukilog-arcade-hub', null];
    case 'not-found': return ['yukilog-page-not-found', null];
    default: return ['yukilog-page-not-found', null];
  }
}
