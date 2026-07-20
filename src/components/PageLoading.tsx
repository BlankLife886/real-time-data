/** 路由级加载骨架：让页面切换立即有响应，数据到达后无缝替换 */
export function PageLoading({ label = "数据加载中" }: { label?: string }) {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <div className="skeleton skeleton-bar w-40" />
      <section className="panel page-panel">
        <div className="panel-body">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="skeleton skeleton-row" />
          ))}
        </div>
      </section>
      <p className="page-loading-hint">{label}…</p>
    </div>
  );
}
