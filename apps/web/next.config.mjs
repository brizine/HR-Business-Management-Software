/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@crewdesk/shared"],
  async redirects() {
    return [
      // Settings → Website moved into Marketing → Website, on its Getting requests tab. A real redirect (not a page
      // that sends you on), so the old address never shows in the recently-visited trail.
      { source: "/settings/website", destination: "/marketing?tab=getting", permanent: false },
    ];
  },
};
