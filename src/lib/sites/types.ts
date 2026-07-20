/** 网站导航静态数据集类型：条目为 [名称, 域名]，URL 统一为 https://域名 */
export interface SiteCategory {
  id: string;
  name: string;
  /** 分类简述 */
  desc?: string;
  sites: Array<[string, string]>;
}
