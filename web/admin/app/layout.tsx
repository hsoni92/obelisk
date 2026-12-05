import { AppToasts } from "@/components/providers/toast-provider";
import { StoreProvider } from "@/components/providers/store-provider";
import { ThemeSync } from "@/components/theme/theme-sync";
import { themeInitScript } from "@/lib/theme";
import { PwaRegister } from "@/components/pwa/pwa-register";
import type { Metadata, Viewport } from "next";
import { Outfit, Roboto_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

const robotoMono = Roboto_Mono({
  variable: "--font-roboto-mono",
  subsets: ["latin"],
  weight: ["400"],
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
        className={`${outfit.variable} ${robotoMono.variable} font-sans antialiased`}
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