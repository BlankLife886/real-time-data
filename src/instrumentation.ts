/**
 * Next.js 服务启动钩子。数据层依赖 Node API（child_process / fs / better-sqlite3），
 * 必须按运行时条件动态加载，避免被打进 Edge instrumentation 包。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { scheduleWarmup } = await import("./instrumentation-node");
    scheduleWarmup();
  }
}
