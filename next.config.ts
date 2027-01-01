import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  // 明确指定项目根，避免 Next 向上推断 workspace root（生产镜像中会导致
  // 多余目录追踪、放大构建内存/超时压力，进而触发平台回收）
  outputFileTracingRoot: process.cwd(),
  /* config options here */
  serverExternalPackages: ['coze-coding-dev-sdk'],
  // 全局安全响应头：降低点击劫持、MIME 嗅探、引用泄漏与权限滥用面
  async headers() {
    // 防点击劫持用 CSP frame-ancestors（替代不支持多域白名单的 X-Frame-Options）。
    // 生产环境仅放行同源 + 扣子预览宿主(*.coze.site/*.coze.cn) + 本地；
    // 开发/预览环境放行任意 https/http 宿主，确保平台实时预览 iframe（宿主域可能不在 *.coze.site）永不被拦。
    const isProd = process.env.NODE_ENV === 'production';
    const frameAncestors = isProd
      ? "'self' https://*.coze.site https://*.coze.cn http://localhost:* https://localhost:*"
      : "'self' https: http:";
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            // 保留 Next/Coze 所需的脚本策略，同时锁定表单提交、base URL 和插件对象。
            // 需要接入更严格的 nonce CSP 时，应在部署层配合 Next middleware 一起切换，
            // 不能只在静态配置里删除 unsafe-inline，否则会破坏当前 App Router 运行时。
            value: `frame-ancestors ${frameAncestors}; base-uri 'self'; object-src 'none'; form-action 'self'`,
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=(), browsing-topics=()',
          },
          ...(isProd
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=15552000; includeSubDomains' }]
            : []),
          { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
        ],
      },
    ];
  },
  webpack: (config, { dev }) => {
    if (dev && config.cache && config.cache.type === 'filesystem') {
      config.cache.cacheDirectory = path.resolve(
        'node_modules/.cache/next-webpack',
      );
    }
    return config;
  },
  allowedDevOrigins: ['*.dev.coze.site'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
