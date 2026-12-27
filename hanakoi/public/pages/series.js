/**
 * 公开站系列路由轻量聚合导出入口（保持 public/app.js 原有 ./pages/series.js 动态导入路径零改动）：
 * - <yukilog-page-series>        → ./series-list.js
 * - <yukilog-page-series-detail> → ./series-detail.js
 */

export { YukilogPageSeries } from './series-list.js';
export { YukilogPageSeriesDetail } from './series-detail.js';
