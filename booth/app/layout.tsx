import "./globals.css";
import { Pixelify_Sans } from "next/font/google";

const pixel = Pixelify_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-pixel",
  display: "swap",
});

export const metadata = {
  title: "booth",
  description: "The VR booth and Kid Pix.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={pixel.variable}>
      <body>{children}</body>
    </html>
  );
}
