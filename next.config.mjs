/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  async rewrites() {
    return [
      { source: "/", destination: "/landing.html" },
      { source: "/admin", destination: "/admin.html" },
      { source: "/revendeur", destination: "/reseller.html" },
      { source: "/conso", destination: "/conso.html" },
    ];
  },
};
