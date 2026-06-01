import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const monogram = localFont({
  src: "../public/fonts/monogram.ttf",
  variable: "--font-monogram",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Frankenstartup Workboard",
  description: "Live multi-agent demo voor BWise AI Talk",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="nl" className={`${monogram.variable} h-full`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
