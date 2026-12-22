/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  async rewrites() {
    return [
      { source: "/admin", destination: "/admin.html" },
      { source: "/revendeur", destination: "/reseller.html" },
    ];
  },
};
