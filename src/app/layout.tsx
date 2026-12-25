import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Maildock - 本地多邮箱安全工作台",
  description: "本地单用户多邮箱 Web 客户端（支持 163、Gmail、QQ 等邮箱）",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
