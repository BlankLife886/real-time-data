import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* 原生模块不打包，运行时直接 require（SQLite 落库用） */
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
