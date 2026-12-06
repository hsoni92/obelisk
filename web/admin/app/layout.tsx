import { AppToasts } from "@/components/providers/toast-provider";
import { StoreProvider } from "@/components/providers/store-provider";
import { ThemeSync } from "@/components/theme/theme-sync";
import { themeInitScript } from "@/lib/theme";
import { PwaRegister } from "@/components/pwa/pwa-register";
import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

// Inter: designed for screen UI; sharp at small sizes (hinted, large x-height).
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Obelisk Admin",
  description: "Obelisk middleware appliance control plane",
  applicationName: "Obelisk Admin",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Obelisk",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ebebed" },
    { media: "(prefers-color-scheme: dark)", color: "#101412" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} font-sans`}
      >
        <Script
          id="obelisk-theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: themeInitScript }}
        />
        <ThemeSync />
        <PwaRegister />
        <StoreProvider>
          {children}
          <AppToasts />
        </StoreProvider>
      </body>
    </html>
  );
}