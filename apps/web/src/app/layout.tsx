import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SiteSentinel",
  description: "Website monitoring and visual quality workspace",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
