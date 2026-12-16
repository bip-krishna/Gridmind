/** @type {import("next").NextConfig} */
const nextConfig = {
  serverExternalPackages: ["better-sqlite3", "node-pty"],
  outputFileTracingRoot: import.meta.dirname,
  experimental: {
    serverActions: {},
  },
};

export default nextConfig;
