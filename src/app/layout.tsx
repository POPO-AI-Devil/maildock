import type { Metadata, Viewport } from "next";
import { PwaRegistrar } from "@/components/PwaRegistrar";
import { THEME_EARLY_INIT_SCRIPT } from "@/lib/themes";
import "./globals.css";

export const metadata: Metadata = {
  title: "Maildock - 多邮箱安全工作台",
  description: "单用户多邮箱安全 Web 客户端（支持 163、Gmail、QQ 等邮箱）",
  applicationName: "Maildock",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Maildock",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png", sizes: "256x256" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#2563eb",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      data-theme="paper-light"
      data-scheme="light"
      data-density="comfortable"
      data-glass="liquid"
      data-backdrop="aurora"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_EARLY_INIT_SCRIPT }} />
      </head>
      <body>
        <PwaRegistrar />
        {children}
      </body>
    </html>
  );
}
