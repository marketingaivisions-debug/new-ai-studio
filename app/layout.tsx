import type { Metadata } from "next";
import { Inter, Roboto_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "sonner";
import ApiKeyBridge from "@/components/lovable/ApiKeyBridge";
import ConnectAiGate from "@/components/lovable/ConnectAiGate";
import SessionGuard from "@/components/auth/SessionGuard";
import PlanPopup from "@/components/lovable/PlanPopup";
import VisitBar from "@/components/lovable/VisitBar";
import { brand } from "@/config/brand";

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

export const metadata: Metadata = {
  title: `${brand.name} - ${brand.tagline}`,
  description: brand.description,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      {/* lm-night: the home page's dark look on every page, menu and dialog (styles/lumen.css) */}
      <body className={`${inter.variable} ${geistSans.variable} ${geistMono.variable} ${robotoMono.variable} font-sans lm-night`}>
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
