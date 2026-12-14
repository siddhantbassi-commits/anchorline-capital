import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer", "pg", "@electric-sql/pglite"],
};

export default config;
