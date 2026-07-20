import { PART1 } from "./part1";
import { PART2 } from "./part2";
import { PART3 } from "./part3";
import { PART4 } from "./part4";
import { PART5 } from "./part5";
import { PART6 } from "./part6";
import type { SiteCategory } from "./types";

export type { SiteCategory } from "./types";

/** 30 个领域分类 · 每类 100 站，共 3000 个知名网站 */
export const SITE_CATEGORIES: SiteCategory[] = [
  ...PART1,
  ...PART2,
  ...PART3,
  ...PART4,
  ...PART5,
  ...PART6,
];

export const SITE_TOTAL = SITE_CATEGORIES.reduce((n, c) => n + c.sites.length, 0);
