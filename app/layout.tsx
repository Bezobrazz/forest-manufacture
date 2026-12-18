import type { Metadata } from "next";
import "./globals.css";

import { Toaster } from "@/components/ui/sonner";
import { ConditionalFooter } from "@/components/conditional-footer";
import { ConditionalHeader } from "@/components/conditional-header";
import { PackingBagLowStockBanner } from "@/components/packing-bag-low-stock-banner";
import { RuntimeErrorHandler } from "@/components/runtime-error-handler";
import { ThemeProvider } from "@/components/theme-provider";

export const metadata: Metadata = {
  title: "Облік Виробництва",
  description: "ERP для виробництва Форест Україна",
  generator: "My ERP",
  icons: {
    icon: "/favicon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="uk" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <RuntimeErrorHandler />
          <PackingBagLowStockBanner />
          <ConditionalHeader />
          <main className="flex-1">{children}</main>
          <ConditionalFooter />
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
