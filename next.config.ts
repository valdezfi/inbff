import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",

  // Keep these packages as native Node.js requires — not bundled by Next.js.
  // stripe: CJS/module interop can cause bundling issues.
  // mysql2: should remain a Node.js server dependency.
  serverExternalPackages: ["stripe", "mysql2"],
};

export default nextConfig;
