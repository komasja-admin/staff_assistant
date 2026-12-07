import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pakej ini dijalankan terus oleh Node (tidak dibundel) kerana guna modul asli atau fail fon.
  serverExternalPackages: [
    "better-sqlite3",
    "pdfmake",
    "exceljs",
    "pptxgenjs",
    "mammoth",
    "unpdf",
    "jszip",
    "docx",
    "bcryptjs",
  ],
};

export default nextConfig;
