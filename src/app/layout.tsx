import type { Metadata, Viewport } from "next";
import { Nunito, Silkscreen } from "next/font/google";
import { ServiceWorkerRegister } from "./sw-register";
import "./globals.css";

const body = Nunito({ subsets: ["latin"], variable: "--font-nunito", display: "swap" });
const pixel = Silkscreen({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-silkscreen",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MeAwake",
  description: "Raise a cozy pixel duck together across timezones.",
  applicationName: "MeAwake",
  appleWebApp: { capable: true, title: "MeAwake", statusBarStyle: "default" },
  formatDetection: { telephone: false },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#DCE8D8",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${body.variable} ${pixel.variable}`}>
      <body className="safe-area antialiased">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
