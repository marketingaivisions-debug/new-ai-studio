import type { Metadata } from "next";
import { Inter, Montserrat, Roboto_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "sonner";
import ApiKeyBridge from "@/components/lovable/ApiKeyBridge";
import ConnectAiGate from "@/components/lovable/ConnectAiGate";
import SessionGuard from "@/components/auth/SessionGuard";
import PlanPopup from "@/components/lovable/PlanPopup";
import VisitBar from "@/components/lovable/VisitBar";
import { brand, brandIcon, brandVars } from "@/config/brand";

const inter = Inter({ 
  subsets: ["latin"],
  variable: "--font-inter"
});

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

const robotoMono = Roboto_Mono({
  subsets: ["latin"],
  variable: "--font-roboto-mono",
});

// Headings and the product name: the letters of the company's logo
const brandFont = Montserrat({
  subsets: ["latin"],
  variable: "--font-brand",
});

export const metadata: Metadata = {
  title: `${brand.name} - ${brand.tagline}`,
  description: brand.description,
  icons: { icon: brandIcon },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" style={brandVars as React.CSSProperties}>
      {/* lm-night: the home page's dark look on every page, menu and dialog (styles/lumen.css) */}
      <body className={`${inter.variable} ${brandFont.variable} ${geistSans.variable} ${geistMono.variable} ${robotoMono.variable} font-sans lm-night`}>
        <ApiKeyBridge />
        <SessionGuard />
        <VisitBar />
        <ConnectAiGate>{children}</ConnectAiGate>
        <PlanPopup />
        <Toaster position="bottom-right" richColors theme="dark" />
      </body>
    </html>
  );
}
